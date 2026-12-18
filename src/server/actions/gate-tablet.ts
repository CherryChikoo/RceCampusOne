"use server";

/**
 * Gate tablets and guard PINs (Security card sign-in at /gate-login).
 * - Admin and Head Security enrol the tablet in their hands ("Make this a gate tablet");
 *   Admin lists and revokes tablets.
 * - Admin (any guard) and Head Security (guards of their gate) set PINs; a guard changes their own
 *   PIN by entering the old one (that counts toward the same 5-wrong-PIN lock).
 * PINs are stored only as a salted scrypt hash in security_pins (see src/lib/auth/gate-pin.ts).
 */

import { after } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { getGateDevice, gateManager, setDeviceCookie } from "@/lib/auth/gate-device";
import { randomUUID } from "crypto";
import { notifyLive, pingUsersNow } from "@/lib/realtime/notify";
import { saveNotifications } from "@/lib/notifications/send";
import { istDateToInstant, istDateString } from "@/lib/time/ist";
import { clearPinAttempts, hashPin, pinLockMinutes, pinProblem, takePinAttempt, verifyPin } from "@/lib/auth/gate-pin";

const ID_RE = /^[0-9a-f-]{36}$/i;
const NO_TABLE = "Gate tablet sign-in is not set up yet. Ask the administrator.";

/** What the tablet panel shows: may this person manage, which gate, and is this browser a gate tablet */
export async function getGateTabletInfo() {
  const mgr = await gateManager();
  // Tablet enrolment is for the Admin and Head Security; the Security Supervisor only looks after the guards
  if (!mgr || mgr.supervisor) return { canManage: false as const };
  const [gates, mine, own] = await Promise.all([
    mgr.isAdmin ? prisma.gate.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : Promise.resolve([]),
    getGateDevice(),
    mgr.gateId ? prisma.gate.findUnique({ where: { id: mgr.gateId }, select: { id: true, name: true } }) : Promise.resolve(null),
  ]);
  return {
    canManage: true as const,
    isAdmin: mgr.isAdmin,
    gates,
    gate: own,
    thisTablet: mine ? { name: mine.name, gateName: mine.gateName } : null,
  };
}

/** Turns the browser in hand into a gate tablet (Admin: chosen gate; Head Security: their own gate) */
export async function enrollGateDevice(input: { gateId?: string; name?: string }) {
  const mgr = await gateManager();
  if (!mgr || mgr.supervisor) return { error: "Only Admin or Head Security can set up a gate tablet" };
  const gateId = mgr.isAdmin ? input?.gateId : mgr.gateId;
  if (typeof gateId !== "string" || !ID_RE.test(gateId)) return { error: mgr.isAdmin ? "Choose the gate" : "Your account has no gate" };
  const gate = await prisma.gate.findFirst({ where: { id: gateId, active: true }, select: { id: true, name: true } });
  if (!gate) return { error: "Gate not found" };

  try {
    const existing = await getGateDevice();
    if (existing && existing.gateId === gate.id) return { success: true, already: true, name: existing.name };

    const count = await prisma.securityDevice.count({ where: { gateId: gate.id } });
    const typed = typeof input?.name === "string" ? input.name.trim().slice(0, 60) : "";
    const device = await prisma.securityDevice.create({
      data: { name: typed || `${gate.name} · Tab ${count + 1}`, gateId: gate.id, createdById: mgr.user.profileId },
      select: { id: true, name: true },
    });
    if (!(await setDeviceCookie(device.id))) {
      await prisma.securityDevice.delete({ where: { id: device.id } }).catch(() => {});
      return { error: "Could not set up this tablet" };
    }
    return { success: true, name: device.name };
  } catch (err: any) {
    console.error("[enrollGateDevice] failed:", err?.message);
    return { error: NO_TABLE };
  }
}

/** Admin: every enrolled tablet */
export async function listGateDevices() {
  await requireRole("ADMIN");
  try {
    const rows = await prisma.securityDevice.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, name: true, createdAt: true, lastUsedAt: true, revokedAt: true, createdById: true, gate: { select: { name: true } } },
    });
    const people = await prisma.profile.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(people.map((p) => [p.id, p.name]));
    return {
      success: true,
      devices: rows.map((r) => ({
        id: r.id,
        name: r.name,
        gate: r.gate.name,
        createdBy: nameOf.get(r.createdById) ?? "",
        createdAt: r.createdAt.toISOString(),
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        revoked: !!r.revokedAt,
      })),
    };
  } catch {
    return { success: true, devices: [] as never[], notReady: true };
  }
}

/** Admin: switch a tablet off (its token stops working at once) */
export async function revokeGateDevice(id: string) {
  await requireRole("ADMIN");
  if (typeof id !== "string" || !ID_RE.test(id)) return { error: "Tablet not found" };
  try {
    await prisma.securityDevice.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  } catch {
    return { error: "Could not revoke. Please try again." };
  }
  return { success: true };
}

const BOOK_KEY = "GUARD_PINS";
const BOOK_LINK = "/admin/registers/guard-pins";

/** Guard PIN Book: the guards (Head: own gate, Admin: all) and the history of PIN changes (never the PINs) */
export async function getGuardPinBook() {
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Head Security or the Main Admin can see this" };
  if (!mgr.allGates && !mgr.gateId) return { error: "Your account has no gate" };
  try {
    const gateWhere = mgr.allGates ? {} : { gateId: mgr.gateId ?? "none" };
    const [staff, rows] = await Promise.all([
      prisma.securityStaff.findMany({
        where: { ...gateWhere, profile: { role: "SECURITY" } },
        take: 300,
        select: {
          id: true,
          isHead: true,
          employeeId: true,
          createdAt: true,
          gate: { select: { name: true } },
          profile: { select: { id: true, name: true, active: true, userId: true, email: true, phone: true, designation: true } },
          pin: { select: { updatedAt: true } },
        },
      }),
      prisma.registerEntry.findMany({
        where: { register: BOOK_KEY, kind: "ORIGINAL", ...(mgr.allGates ? {} : { data: { path: ["gateId"], equals: mgr.gateId ?? "none" } }) },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: { id: true, data: true, createdAt: true, recordedByName: true },
      }),
    ]);
    // Why each disabled guard was switched off (a few small reads: only the disabled ones)
    const { readDisabledInfo } = await import("@/lib/auth/disabled-info");
    const offInfo = new Map(
      await Promise.all(staff.filter((s) => !s.profile.active).map(async (s) => [s.id, await readDisabledInfo(s.profile.userId)] as const))
    );
    return {
      success: true,
      canSet: true,
      guards: staff
        .map((s) => ({
          id: s.id,
          profileId: s.profile.id,
          name: s.profile.name,
          hasPin: !!s.pin,
          active: s.profile.active,
          // Tapping the guard: their details
          isHead: s.isHead,
          employeeId: s.employeeId ?? "",
          email: s.profile.email,
          phone: s.profile.phone ?? "",
          designation: s.profile.designation ?? "",
          gate: s.gate?.name ?? "",
          pinSetAt: s.pin?.updatedAt.toISOString() ?? null,
          addedAt: s.createdAt.toISOString(),
          disabled: s.profile.active ? null : offInfo.get(s.id) ?? null,
          // Head Security cannot switch off their own account or another Head (the Main Admin can)
          canSwitch: s.profile.id !== mgr.user.profileId && (mgr.isAdmin || !s.isHead),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      history: rows.map((r) => {
        const d = (r.data ?? {}) as { staffName?: string; remark?: string };
        return { id: r.id, guard: String(d.staffName ?? ""), by: r.recordedByName, at: r.createdAt.toISOString(), remark: String(d.remark ?? "") };
      }),
    };
  } catch (err: any) {
    console.error("[getGuardPinBook] failed:", err?.message);
    return { error: NO_TABLE };
  }
}

/** Writes the book line for a PIN change and tells every active Admin at once (Urgent, with a live ping) */
async function recordPinChange(
  actor: { profileId: string; name: string; role: string },
  guard: { id: string; name: string; gateId: string | null },
  remark: string,
  by: string
) {
  try {
    const entry = await prisma.registerEntry.create({
      data: {
        register: BOOK_KEY,
        kind: "ORIGINAL",
        entryDate: istDateToInstant(istDateString()),
        data: { staffId: guard.id, staffName: guard.name, gateId: guard.gateId, remark },
        searchText: `${guard.name} ${remark}`.toLowerCase().slice(0, 500),
        clientToken: `pin-${randomUUID()}`,
        recordedById: actor.profileId,
        recordedByName: actor.name,
        recordedByRole: actor.role,
      },
      select: { id: true },
    });
    notifyLive(`reg:${BOOK_KEY}`);
    const admins = await prisma.profile.findMany({ where: { role: "ADMIN", active: true }, select: { id: true, userId: true }, take: 50 });
    await saveNotifications(
      admins.map((a) => ({
        profileId: a.id,
        userId: a.userId,
        kind: "system" as const,
        level: "URGENT" as const,
        title: `PIN changed for ${guard.name}`,
        body: `By ${by}: ${remark}`,
        link: BOOK_LINK,
        dedupeKey: `pinchg:${entry.id}`,
      })),
      pingUsersNow
    );
  } catch (err: any) {
    console.warn("[recordPinChange] failed:", err?.message);
  }
}

const cleanRemark = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Whether one guard has a PIN (Admin's user screen) */
export async function getGuardPinStatus(staffId: string) {
  await requireRole("ADMIN");
  if (typeof staffId !== "string" || !ID_RE.test(staffId)) return { error: "Staff member not found" };
  try {
    const pin = await prisma.securityPin.findUnique({ where: { staffId }, select: { updatedAt: true } });
    return { success: true, hasPin: !!pin };
  } catch {
    return { success: true, hasPin: false, notReady: true };
  }
}

/** Admin (any guard) or Head Security (guards of their gate) sets or replaces a guard's PIN; also clears a lock */
export async function setGuardPin(staffId: string, pin: string, remark: string) {
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Admin or Head Security can set a PIN" };
  if (typeof staffId !== "string" || !ID_RE.test(staffId)) return { error: "Staff member not found" };
  const problem = pinProblem(pin);
  if (problem) return { error: problem };
  const note = cleanRemark(remark);
  if (note.length < 2) return { error: "Write the reason for the change" };
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  const staff = await prisma.securityStaff.findFirst({
    where: { id: staffId, profile: { role: "SECURITY", active: true }, ...(mgr.allGates ? {} : { gateId: mgr.gateId ?? "none" }) },
    select: { id: true, gateId: true, profile: { select: { name: true } }, pin: { select: { pinHash: true } } },
  });
  if (!staff) return { error: "Staff member not found" };
  try {
    if (staff.pin && (await verifyPin(pin, staff.pin.pinHash))) return { error: "This is already the current PIN" };
    const pinHash = await hashPin(pin);
    await prisma.securityPin.upsert({
      where: { staffId },
      create: { staffId, pinHash },
      update: { pinHash, failedCount: 0, lockedUntil: null, updatedAt: new Date() },
    });
  } catch (err: any) {
    console.error("[setGuardPin] failed:", err?.message);
    return { error: NO_TABLE };
  }
  await recordPinChange(mgr.user, { id: staff.id, name: staff.profile.name, gateId: staff.gateId }, note, mgr.user.name);
  return { success: true };
}

/** A guard changes their own PIN: the old one is checked first (and counts toward the lock) */
export async function changeMyPin(oldPin: string, newPin: string) {
  const user = await requireRole("SECURITY");
  if (typeof oldPin !== "string" || !/^\d{4}$/.test(oldPin)) return { error: "Wrong PIN" };
  const problem = pinProblem(newPin);
  if (problem) return { error: problem };
  try {
    const me = await prisma.securityStaff.findUnique({ where: { profileId: user.profileId }, select: { id: true, gateId: true, pin: { select: { pinHash: true } } } });
    if (!me?.pin) return { error: "No PIN is set yet. Ask Head Security to set it" };
    const used = await takePinAttempt(me.id);
    if (used === null) return { error: "Locked", lockedMinutes: (await pinLockMinutes(me.id)) || 15 };
    if (!(await verifyPin(oldPin, me.pin.pinHash))) return { error: "Wrong PIN" };
    if (oldPin === newPin) return { error: "This is already the current PIN" };
    await prisma.securityPin.update({
      where: { staffId: me.id },
      data: { pinHash: await hashPin(newPin), failedCount: 0, lockedUntil: null, updatedAt: new Date() },
    });
    await clearPinAttempts(me.id);
    await recordPinChange(user, { id: me.id, name: user.name, gateId: me.gateId }, "Changed by the guard", user.name);
  } catch (err: any) {
    console.error("[changeMyPin] failed:", err?.message);
    return { error: NO_TABLE };
  }
  return { success: true };
}

// ─── Head Security adds a new guard ──────────────────────────────────────────

const GUARD_RANKS = ["SUP", "H.G", "S.G", "L.G"] as const;

/** "K. Ramesh Babu" → "rameshbabu" (initials left out), as the other guards' sign-in names */
function emailBase(name: string): string {
  const words = name.toLowerCase().replace(/[^a-z\s.]/g, " ").split(/[\s.]+/).filter(Boolean);
  const main = words.filter((w) => w.length > 1);
  return (main.length ? main : words).join("").slice(0, 30) || "guard";
}

/**
 * Head Security (or Admin) adds a guard at their gate: a login is made at once.
 * - Sign-in name: their name @rcee.ac.in (a number is added if taken), e.g. ramesh@rcee.ac.in
 * - Gate tablet PIN: the first 4 digits of their phone (written in the Security Passwords book)
 * - Email password: their full 10-digit mobile number (owner's choice; the PIN is too short for a
 *   password). The "change your starting password" reminder shows until they change it.
 * - Every active Admin is told who was added and by whom.
 */
export async function addGuardByHead(input: { name: string; phone: string; rank: string; email?: string; photo?: string }) {
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Head Security or the Main Admin can add a guard" };
  const name = typeof input?.name === "string" ? input.name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const phone = typeof input?.phone === "string" ? input.phone.replace(/\D/g, "").slice(-10) : "";
  const rank = (GUARD_RANKS as readonly string[]).includes(input?.rank) ? input.rank : "S.G";
  if (name.length < 2) return { error: "Enter the guard's name" };
  if (!/^\d{10}$/.test(phone)) return { error: "Enter a 10-digit mobile number" };
  const gateId = mgr.allGates ? null : mgr.gateId;
  if (!mgr.allGates && !gateId) return { error: "Your account has no gate" };

  // The sign-in email: the one typed (checked), else made from the name
  const typedEmail = typeof input?.email === "string" ? input.email.trim().toLowerCase().slice(0, 100) : "";
  if (typedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail)) return { error: "Enter a valid email" };
  const photo = typeof input?.photo === "string" && input.photo.startsWith("data:image/jpeg;base64,") ? input.photo : "";

  // Same phone or same name already a guard: not added twice (two guards with one name would be mixed up)
  const [samePhone, sameName, emailTaken] = await Promise.all([
    prisma.profile.findFirst({ where: { role: "SECURITY", phone: { contains: phone } }, select: { name: true } }),
    prisma.profile.findFirst({ where: { role: "SECURITY", name: { equals: name, mode: "insensitive" } }, select: { id: true } }),
    typedEmail ? prisma.profile.findUnique({ where: { email: typedEmail }, select: { id: true } }) : Promise.resolve(null),
  ]);
  if (samePhone) return { error: `This number is already used by ${samePhone.name}` };
  if (sameName) return { error: "A guard with this name already exists. Change the name a little (for example add an initial or surname)." };
  if (emailTaken) return { error: "This email is already used by another account" };

  let email = typedEmail;
  if (!email) {
    const base = emailBase(name);
    email = `${base}@rcee.ac.in`;
    for (let n = 2; n < 50 && (await prisma.profile.findUnique({ where: { email }, select: { id: true } })); n++) email = `${base}${n}@rcee.ac.in`;
  }

  // The PIN is scrambled while the login is made (both take a moment; done side by side)
  const pin = phone.slice(0, 4);
  const pinHashP = hashPin(pin).catch(() => "");
  const { createClient } = await import("@supabase/supabase-js");
  const supa = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const [{ data: auth, error: authError }, pinHash] = await Promise.all([
    supa.auth.admin.createUser({
      email,
      password: phone,
      email_confirm: true,
      user_metadata: { name, full_name: name, display_name: name, phone, must_change_password: true },
    }),
    pinHashP,
  ]);
  if (authError || !auth?.user) return { error: "Could not make the login. Please try again." };

  // One trip to the database, all or nothing: the guard, their PIN, their rank and the PIN book line
  const profileId = randomUUID();
  const staffId = randomUUID();
  const pinSet = !!pinHash;
  const stamp = { recordedById: mgr.user.profileId, recordedByName: mgr.user.name, recordedByRole: mgr.user.role };
  const today = istDateToInstant(istDateString());
  const pinRemark = "New guard: PIN is the first 4 digits of the phone";
  const saveAll = prisma.$transaction([
    prisma.profile.create({
      data: {
        id: profileId,
        userId: auth.user.id,
        role: "SECURITY",
        name,
        email,
        phone,
        designation: rank,
        securityStaff: { create: { id: staffId, gateId, isHead: false, ...(pinSet ? { pin: { create: { pinHash } } } : {}) } },
      },
      select: { id: true },
    }),
    prisma.registerEntry.create({
      data: { register: "SECURITY_RANK", kind: "ORIGINAL", entryDate: today, data: { staffId, rank }, searchText: rank.toLowerCase(), clientToken: randomUUID(), ...stamp },
      select: { id: true },
    }),
    ...(pinSet
      ? [
          prisma.registerEntry.create({
            data: {
              register: BOOK_KEY,
              kind: "ORIGINAL",
              entryDate: today,
              data: { staffId, staffName: name, gateId, remark: pinRemark },
              searchText: `${name} ${pinRemark}`.toLowerCase().slice(0, 500),
              clientToken: `pin-${randomUUID()}`,
              ...stamp,
            },
            select: { id: true },
          }),
        ]
      : []),
  ]);
  try {
    await saveAll;
  } catch (err: any) {
    console.error("[addGuardByHead] failed:", err?.message);
    await supa.auth.admin.deleteUser(auth.user.id).catch(() => {});
    return { error: "Could not add the guard. Please try again." };
  }

  // Their photo (optional): the same small profile photo as everywhere in the portal
  if (photo) {
    try {
      const { uploadAvatarAdmin } = await import("@/lib/storage/storage-admin");
      const up = await uploadAvatarAdmin(photo, profileId);
      if (!up.error) await prisma.profile.update({ where: { id: profileId }, data: { avatarUpdatedAt: new Date() } });
    } catch (err: any) {
      console.warn("[addGuardByHead] photo not saved:", err?.message);
    }
  }

  // The Admins are told after the answer has gone back (the Head does not wait for it)
  const tellAdmins = async () => {
    try {
      const admins = await prisma.profile.findMany({ where: { role: "ADMIN", active: true }, select: { id: true, userId: true }, take: 50 });
      await saveNotifications(
        admins.map((a) => ({
          profileId: a.id,
          userId: a.userId,
          kind: "system" as const,
          level: "INFO" as const,
          title: `New guard added: ${name}`,
          body: `By ${mgr.user.name} · ${rank} · ${email}${pinSet ? " · PIN: first 4 digits of the phone" : ""}`,
          link: "/admin/users",
          dedupeKey: `guardadd:${staffId}`,
        })),
        pingUsersNow
      );
    } catch {}
  };
  try {
    after(tellAdmins);
  } catch {
    void tellAdmins();
  }
  notifyLive(`reg:${BOOK_KEY}`);
  notifyLive("attendance");
  return { success: true as const, name, email, pinSet, rank };
}

/**
 * Head Security / Admin on a gate tablet: "Remove this gate tablet" — this device stops being a gate
 * tablet (switched off on the server, its sign-in cookie cleared). It can be made a gate tablet again later.
 */
export async function removeThisGateTablet() {
  const mgr = await gateManager();
  if (!mgr || mgr.supervisor) return { error: "Only Head Security or the Main Admin can do this" };
  const device = await getGateDevice();
  if (!device) return { error: "This device is not a gate tablet" };
  if (!mgr.isAdmin && device.gateId !== mgr.gateId) return { error: "This tablet belongs to another gate" };
  try {
    await prisma.securityDevice.updateMany({ where: { id: device.id, revokedAt: null }, data: { revokedAt: new Date() } });
  } catch {
    return { error: "Could not remove. Please try again." };
  }
  try {
    const { cookies } = await import("next/headers");
    const { GATE_DEVICE_COOKIE } = await import("@/lib/auth/gate-device");
    (await cookies()).set(GATE_DEVICE_COOKIE, "", { path: "/", maxAge: 0 });
  } catch {}
  return { success: true };
}

/**
 * The guard sign-in email, checked while it is typed (Add security guard): whether "<name>@rcee.ac.in"
 * is free, and the first free one if it is not (name2, name3…). One small read.
 */
export async function checkGuardEmail(name: string, guardName?: string): Promise<{ email: string; free: boolean; suggestion: string; nameTaken: boolean } | { error: string }> {
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Head Security or the Main Admin can add a guard" };
  const base = typeof name === "string" ? name.toLowerCase().replace(/@.*$/, "").replace(/[^a-z0-9._-]/g, "").slice(0, 40) : "";
  if (!base) return { error: "Enter the name part of the email" };
  const candidates = [base, ...Array.from({ length: 20 }, (_, i) => `${base}${i + 2}`)].map((b) => `${b}@rcee.ac.in`);
  const gName = typeof guardName === "string" ? guardName.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const [rows, sameName] = await Promise.all([
    prisma.profile.findMany({ where: { email: { in: candidates } }, select: { email: true } }),
    gName.length >= 2 ? prisma.profile.findFirst({ where: { role: "SECURITY", name: { equals: gName, mode: "insensitive" } }, select: { id: true } }) : Promise.resolve(null),
  ]);
  const taken = new Set(rows.map((p) => p.email));
  const email = candidates[0];
  return { email, free: !taken.has(email), suggestion: candidates.find((c) => !taken.has(c)) ?? email, nameTaken: !!sameName };
}

/**
 * Add security guard: what the form checks against while typing, fetched once when it opens so the
 * checks are instant — every guard name, and the staff sign-in emails (students' roll-number emails
 * never look like a name). Small: a few hundred short strings. Add still checks again on the server.
 */
export async function getGuardFormLookups(): Promise<{ names: string[]; emails: string[] } | { error: string }> {
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Head Security or the Main Admin can add a guard" };
  const [guards, staff] = await Promise.all([
    prisma.profile.findMany({ where: { role: "SECURITY" }, select: { name: true }, take: 1000 }),
    prisma.profile.findMany({ where: { role: { not: "STUDENT" }, email: { endsWith: "@rcee.ac.in" } }, select: { email: true }, take: 5000 }),
  ]);
  return { names: guards.map((g) => g.name.trim().toLowerCase()), emails: staff.map((s) => s.email.toLowerCase()) };
}
