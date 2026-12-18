"use server";

/**
 * VIP Protocol. Security lets a VIP guest in at once (the host is called). The host — a
 * Director, Dean, Admin, or a staff login Admin allowed — fills the guest's details before the
 * visit or after the meeting, with date, time and how long, and marks the guest out when they
 * leave. Every guard sees these guests in the VIP register (live).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { requireAuth, requireRole, type AuthUser } from "@/lib/auth/helpers";
import { getRoleLine } from "@/lib/auth/titles";
import { notifyGuardsVipGuest, notifyLive } from "@/lib/realtime/notify";
import { istDateString, istDateTime, istDayRange, istDayRangeFromParam, isValidTime } from "@/lib/time/ist";
import { everyWord } from "@/lib/search/words";
import { ensureVipTables } from "@/lib/vip/tables";
import {
  VIP_ALWAYS_ROLES,
  VIP_GRANTABLE_ROLES,
  VIP_MAX_MINUTES,
  VIP_TOPIC,
  type VipGuest,
  type VipGuestInput,
} from "@/lib/vip/shared";

/** field: the form box to jump to and highlight (its element id) */
type Fail = { error: string; field?: string };
const FAILED: Fail = { error: "Could not load VIP guests. Please try again." };

const always = (role: string) => (VIP_ALWAYS_ROLES as readonly string[]).includes(role);
const grantable = (role: string) => (VIP_GRANTABLE_ROLES as readonly string[]).includes(role);

async function canAddVip(user: AuthUser): Promise<boolean> {
  if (!always(user.role) && !grantable(user.role)) return false;
  if (always(user.role)) {
    await ensureVipTables();
    return true;
  }
  // Both at once (one wait, not two); the very first time on a new database the table check runs first
  const [, row] = await Promise.all([
    ensureVipTables(),
    prisma.vipAccess.findUnique({ where: { profileId: user.profileId }, select: { profileId: true } }).catch(() => undefined),
  ]);
  if (row !== undefined) return !!row;
  const again = await prisma.vipAccess.findUnique({ where: { profileId: user.profileId }, select: { profileId: true } });
  return !!again;
}

/** Can the signed-in person add VIP guests? (Admin also manages who else can.) */
export async function getVipAccess(): Promise<{ allowed: boolean; manage: boolean; hasOpen: boolean }> {
  const user = await requireAuth();
  try {
    const allowed = await canAddVip(user);
    // Access taken away while a guest is still in: the page stays, so they can still be marked out
    const hasOpen =
      !allowed && grantable(user.role)
        ? !!(await prisma.vipGuest.findFirst({ where: { hostId: user.profileId, leftAt: null, cancelledAt: null }, select: { id: true } }))
        : false;
    return { allowed, manage: user.role === "ADMIN", hasOpen };
  } catch {
    return { allowed: always(user.role), manage: user.role === "ADMIN", hasOpen: false };
  }
}

// ── Reading ─────────────────────────────────────────────────────────────

type Row = Prisma.VipGuestGetPayload<object>;

/** For the guards: each guest with their host's name, title and phone. mine = the host's own list
 *  (the host is the signed-in person: no lookups needed, so it loads faster) */
async function shape(rows: Row[], mine?: { id: string; name: string }): Promise<VipGuest[]> {
  if (mine) return rows.map((r) => toGuest(r, { id: mine.id, name: mine.name, title: "", phone: null }));
  const hostIds = [...new Set(rows.map((r) => r.hostId))];
  const hosts = hostIds.length
    ? await prisma.profile.findMany({ where: { id: { in: hostIds } }, select: { id: true, name: true, role: true, phone: true } })
    : [];
  const titles = new Map(await Promise.all(hosts.map(async (h) => [h.id, await getRoleLine(h.id, h.role).catch(() => "")] as const)));
  const byId = new Map(hosts.map((h) => [h.id, h]));
  return rows.map((r) => {
    const h = byId.get(r.hostId);
    return toGuest(r, { id: r.hostId, name: h?.name ?? "—", title: titles.get(r.hostId) || "", phone: h?.phone ?? null });
  });
}

function toGuest(r: Row, host: VipGuest["host"]): VipGuest {
    return {
      id: r.id,
      ref: r.ref,
      guestName: r.guestName,
      designation: r.designation,
      organisation: r.organisation,
      phone: r.phone,
      people: r.people,
      purpose: r.purpose,
      vehicleNo: r.vehicleNo,
      notes: r.notes,
      visitAt: r.visitAt.toISOString(),
      durationMin: r.durationMin,
      leftAt: r.leftAt?.toISOString() ?? null,
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
      host,
    };
}

const PAGE = 20;

/**
 * The host's own guests, 20 a page. OPEN = expected or still inside (soonest first);
 * HISTORY = left or cancelled (newest first).
 */
export async function getMyVipGuests(view: "OPEN" | "HISTORY", page = 1) {
  const user = await requireAuth();
  try {
    // Only this person’s own guests (none for anyone who never added one)
    await ensureVipTables();
    const pg = Math.max(1, Math.min(500, Math.floor(Number(page) || 1)));
    const where: Prisma.VipGuestWhereInput =
      view === "HISTORY"
        ? { hostId: user.profileId, OR: [{ leftAt: { not: null } }, { cancelledAt: { not: null } }] }
        : { hostId: user.profileId, leftAt: null, cancelledAt: null };
    const [rows, total] = await Promise.all([
      prisma.vipGuest.findMany({ where, orderBy: { visitAt: view === "HISTORY" ? "desc" : "asc" }, skip: (pg - 1) * PAGE, take: PAGE }),
      prisma.vipGuest.count({ where }),
    ]);
    return { success: true as const, guests: await shape(rows, { id: user.profileId, name: user.name }), total, page: pg, pageSize: PAGE };
  } catch (err) {
    console.error("[vip] my guests failed:", (err as Error)?.message);
    return FAILED;
  }
}

/**
 * The guards' VIP register: everyone inside now, everyone expected in the next 7 days,
 * and those who left or were cancelled today.
 */
export async function getVipRegister() {
  await requireRole("SECURITY", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ADMIN");
  try {
    await ensureVipTables();
    const now = new Date();
    const { start } = istDayRange(now);
    const weekAhead = new Date(now.getTime() + 7 * 86_400_000);
    const [open, closed] = await Promise.all([
      prisma.vipGuest.findMany({
        // Started up to 30 days ago (a Multiple days visit), kept below while it lasts + 3 days
        where: { leftAt: null, cancelledAt: null, visitAt: { gte: new Date(now.getTime() - 31 * 86_400_000), lt: weekAhead } },
        orderBy: { visitAt: "asc" },
        take: 200,
      }),
      prisma.vipGuest.findMany({
        where: { OR: [{ leftAt: { gte: start } }, { cancelledAt: { gte: start } }] },
        orderBy: { updatedAt: "desc" },
        take: 100,
      }),
    ]);
    const recent = now.getTime() - 3 * 86_400_000;
    const stillShown = open.filter((g) => g.visitAt.getTime() + g.durationMin * 60_000 >= recent);
    return { success: true as const, guests: await shape([...stillShown, ...closed]) };
  } catch (err) {
    console.error("[vip] register failed:", (err as Error)?.message);
    return FAILED;
  }
}

/**
 * VIP register for a past day (Security's date box): every guest whose visit was on that day
 * (a Multiple days visit shows on each of its days). Free plan: one small read, only when a date is picked.
 */
export async function getVipDay(date: string) {
  await requireRole("SECURITY", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ADMIN");
  if (date !== "ALL" && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))) return { error: "Choose a date" };
  try {
    await ensureVipTables();
    // All dates: the latest 300 visits, newest first
    if (date === "ALL") {
      const rows = await prisma.vipGuest.findMany({ orderBy: { visitAt: "desc" }, take: 300 });
      return { success: true as const, guests: await shape(rows) };
    }
    const { start, end } = istDayRangeFromParam(date);
    const rows = await prisma.vipGuest.findMany({
      where: { visitAt: { gte: new Date(start.getTime() - 31 * 86_400_000), lt: end } },
      orderBy: { visitAt: "asc" },
      take: 300,
    });
    const onDay = rows.filter((g) => {
      const stop = g.cancelledAt ?? g.leftAt ?? new Date(g.visitAt.getTime() + g.durationMin * 60_000);
      return stop.getTime() > start.getTime() || g.visitAt.getTime() >= start.getTime();
    });
    return { success: true as const, guests: await shape(onDay) };
  } catch (err) {
    console.error("[vip] day failed:", (err as Error)?.message);
    return FAILED;
  }
}

// ── Adding, changing, marking out ───────────────────────────────────────

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function phoneOf(v: unknown): string | null | false {
  const digits = typeof v === "string" ? v.replace(/\D/g, "") : "";
  if (!digits) return null;
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  // Any 10-digit number (guests may give an office or out-of-state number)
  return /^\d{10}$/.test(local) ? local : false;
}

/** Checks the form; the clean values, or what to fix */
function readInput(input: VipGuestInput, wasAt?: Date): { data: Omit<Prisma.VipGuestUncheckedCreateInput, "hostId"> } | Fail {
  const guestName = text(input?.guestName, 80);
  const designation = text(input?.designation, 80);
  const purpose = text(input?.purpose, 200);
  if (guestName.length < 2) return { error: "Enter the guest's name.", field: "vip-name" };
  if (designation.length < 2) return { error: "Enter the guest's designation.", field: "vip-desig" };
  if (purpose.length < 2) return { error: "Enter the purpose of the visit.", field: "vip-purpose" };
  const phone = phoneOf(input?.phone);
  if (phone === false) return { error: "Enter a 10-digit mobile number, or leave it empty.", field: "vip-phone" };
  const people = Math.floor(Number(input?.people));
  if (!Number.isFinite(people) || people < 1 || people > 50) return { error: "Number of people must be between 1 and 50.", field: "vip-card-visit" };
  const durationMin = Math.floor(Number(input?.durationMin));
  if (!Number.isFinite(durationMin) || durationMin < 15 || durationMin > VIP_MAX_MINUTES) return { error: "Duration must be between 15 minutes and 30 days.", field: "vip-card-when" };
  const date = typeof input?.date === "string" ? input.date : "";
  const time = typeof input?.time === "string" ? input.time : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isValidTime(time)) return { error: "Choose the date and time of the visit.", field: "vip-card-when" };
  const visitAt = istDateTime(date, time);
  if (!visitAt) return { error: "Choose the date and time of the visit.", field: "vip-card-when" };
  const weekAgo = istDateString(new Date(Date.now() - 7 * 86_400_000));
  // Editing: the visit’s own (older) date stays allowed
  const was = wasAt ? istDateString(wasAt) : null;
  const earliest = was && was < weekAgo ? was : weekAgo;
  const latest = istDateString(new Date(Date.now() + 90 * 86_400_000));
  if (date < earliest) return { error: "The visit can be at most 7 days ago.", field: "vip-card-when" };
  if (date > latest) return { error: "The visit can be at most 90 days ahead.", field: "vip-card-when" };
  // The chosen status must agree with the time (a few minutes of slack for the clock)
  const stage = input?.stage === "COMING" || input?.stage === "INSIDE" || input?.stage === "MET" ? input.stage : null;
  const slack = 5 * 60_000;
  if (stage === "COMING" && visitAt.getTime() <= Date.now() - slack) return { error: "A guest who is coming needs a time later than now.", field: "vip-card-status" };
  if (stage && stage !== "COMING" && visitAt.getTime() > Date.now() + slack) return { error: "A guest who already came needs a time that has passed.", field: "vip-card-status" };
  const vehicle = text(input?.vehicleNo, 20).toUpperCase();
  return {
    data: {
      guestName,
      designation,
      organisation: text(input?.organisation, 100) || null,
      phone,
      people,
      purpose,
      vehicleNo: vehicle || null,
      notes: text(input?.notes, 300) || null,
      visitAt,
      durationMin,
    },
  };
}

/** Met and gone: closed at the visit's end (not "now", so an old visit isn't shown as left today) */
function metLeftAt(d: { visitAt: Date | string; durationMin: number }): Date {
  const end = new Date(d.visitAt).getTime() + d.durationMin * 60_000;
  return new Date(Math.min(Date.now(), end));
}

/** Adds a VIP guest (no id) or changes one of mine that has not left yet */
export async function saveVipGuest(input: VipGuestInput, id?: string) {
  const user = await requireAuth();
  try {
    if (!(await canAddVip(user))) return { error: "VIP guests are not switched on for your login." } as Fail;
    if (id) {
      const found = await prisma.vipGuest.findUnique({ where: { id: String(id) }, select: { hostId: true, visitAt: true, leftAt: true, cancelledAt: true } });
      if (!found || found.hostId !== user.profileId) return { error: "This VIP guest was not found." } as Fail;
      if (found.leftAt || found.cancelledAt) return { error: "This visit is already closed." } as Fail;
      const read = readInput(input, found.visitAt);
      if ("error" in read) return read;
      // Already inside: the visit can't move to a later start (the gate would stop showing them as in)
      if (found.visitAt.getTime() <= Date.now() && (read.data.visitAt as Date).getTime() > Date.now() + 5 * 60_000) {
        return { error: "This guest is already inside. Their start time can't move to later.", field: "vip-card-when" } as Fail;
      }
      const row = await prisma.vipGuest.update({ where: { id: String(id) }, data: { ...read.data, ...(input?.stage === "MET" ? { leftAt: metLeftAt(read.data) } : {}) } });
      notifyLive(VIP_TOPIC);
      // The saved guest goes back, so the host's list shows it at once (no second load)
      return { success: true as const, id: String(id), guest: (await shape([row], { id: user.profileId, name: user.name }))[0] };
    }
    const read = readInput(input);
    if ("error" in read) return read;
    const met = input?.stage === "MET";
    // Save pressed again after a slow answer (the first save did go through): the same guest is
    // returned, not added twice — same host, guest name and start time in the last 15 minutes
    const twin = await prisma.vipGuest.findFirst({
      where: {
        hostId: user.profileId,
        guestName: read.data.guestName,
        visitAt: read.data.visitAt as Date,
        cancelledAt: null,
        createdAt: { gte: new Date(Date.now() - 15 * 60_000) },
      },
    });
    if (twin) return { success: true as const, id: twin.id, guest: (await shape([twin], { id: user.profileId, name: user.name }))[0] };
    const made = await prisma.vipGuest.create({ data: { ...read.data, hostId: user.profileId, ...(met ? { leftAt: metLeftAt(read.data) } : {}) } });
    notifyLive(VIP_TOPIC);
    // Already met and gone: kept on record, no alert for the guards
    if (!met) notifyGuardsVipGuest({ id: made.id, guestName: read.data.guestName, hostName: user.name, visitAt: read.data.visitAt as Date });
    return { success: true as const, id: made.id, guest: (await shape([made], { id: user.profileId, name: user.name }))[0] };
  } catch (err) {
    console.error("[vip] save failed:", (err as Error)?.message);
    return { error: "Could not save. Please try again." } as Fail;
  }
}

async function closeMine(id: string, field: "leftAt" | "cancelledAt") {
  const user = await requireAuth();
  try {
    // Only the host who added the guest; works even if their VIP access was taken away since
    await ensureVipTables();
    const found = await prisma.vipGuest.findUnique({ where: { id: String(id) }, select: { hostId: true, visitAt: true, leftAt: true, cancelledAt: true } });
    if (!found || found.hostId !== user.profileId) return { error: "This VIP guest was not found." } as Fail;
    if (found.leftAt || found.cancelledAt) return { success: true as const };
    if (field === "leftAt" && found.visitAt.getTime() > Date.now()) return { error: "The visit has not started yet. Change its time, or cancel it." } as Fail;
    if (field === "cancelledAt" && found.visitAt.getTime() <= Date.now()) return { error: "The guest is already inside: mark them as left." } as Fail;
    await prisma.vipGuest.update({ where: { id: String(id) }, data: { [field]: new Date() } });
    notifyLive(VIP_TOPIC);
    return { success: true as const };
  } catch (err) {
    console.error("[vip] close failed:", (err as Error)?.message);
    return { error: "Could not save. Please try again." } as Fail;
  }
}

/** The host marks their guest as gone out */
export async function markVipLeft(id: string) {
  return closeMine(id, "leftAt");
}

/** The host calls off a visit that has not started */
export async function cancelVipGuest(id: string) {
  return closeMine(id, "cancelledAt");
}

// ── Admin: who else can add VIP guests ──────────────────────────────────

export type VipAccessPerson = { id: string; name: string; title: string; role: string };

async function people(ids: string[]): Promise<VipAccessPerson[]> {
  if (!ids.length) return [];
  const rows = await prisma.profile.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, role: true } });
  return Promise.all(rows.map(async (p) => ({ id: p.id, name: p.name, role: p.role, title: await getRoleLine(p.id, p.role).catch(() => "") })));
}

export async function getVipAccessList() {
  await requireRole("ADMIN");
  try {
    await ensureVipTables();
    const rows = await prisma.vipAccess.findMany({ orderBy: { grantedAt: "desc" }, select: { profileId: true } });
    const list = await people(rows.map((r) => r.profileId));
    return { success: true as const, people: list.sort((a, b) => a.name.localeCompare(b.name)) };
  } catch (err) {
    console.error("[vip] access list failed:", (err as Error)?.message);
    return FAILED;
  }
}

/** Staff logins Admin can allow (not already able to) */
export async function searchVipCandidates(query: string) {
  await requireRole("ADMIN");
  try {
    await ensureVipTables();
    const words = everyWord(query, (w) => [{ name: { contains: w, mode: "insensitive" as const } }, { email: { contains: w, mode: "insensitive" as const } }]);
    if (!("AND" in words)) return { success: true as const, people: [] as VipAccessPerson[] };
    const have = await prisma.vipAccess.findMany({ select: { profileId: true } });
    const rows = await prisma.profile.findMany({
      where: { active: true, role: { in: [...VIP_GRANTABLE_ROLES] }, id: { notIn: have.map((h) => h.profileId) }, ...words },
      select: { id: true },
      orderBy: { name: "asc" },
      take: 8,
    });
    return { success: true as const, people: await people(rows.map((r) => r.id)) };
  } catch (err) {
    console.error("[vip] candidate search failed:", (err as Error)?.message);
    return FAILED;
  }
}

export async function setVipAccess(profileId: string, on: boolean) {
  const admin = await requireRole("ADMIN");
  try {
    await ensureVipTables();
    const id = String(profileId);
    if (on) {
      const p = await prisma.profile.findUnique({ where: { id }, select: { role: true, active: true } });
      if (!p || !p.active || !grantable(p.role)) return { error: "This login cannot be given VIP access." } as Fail;
      await prisma.vipAccess.upsert({ where: { profileId: id }, create: { profileId: id, grantedBy: admin.profileId }, update: {} });
    } else {
      await prisma.vipAccess.deleteMany({ where: { profileId: id } });
    }
    return { success: true as const };
  } catch (err) {
    console.error("[vip] set access failed:", (err as Error)?.message);
    return { error: "Could not save. Please try again." } as Fail;
  }
}
