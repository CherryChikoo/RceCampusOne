"use server";

import { prisma } from "@/lib/db/prisma";
import { notifyLive } from "@/lib/realtime/notify";
import { requireRole } from "@/lib/auth/helpers";
import { revalidatePath } from "next/cache";
import { invalidateSecurityCache } from "./security";
import { invalidateAdminCaches } from "./admin";
import { outsiderSchema } from "@/lib/validation/schemas";
import { isSafeStoragePath } from "@/lib/storage/storage-admin";
import type { Prisma } from "@prisma/client";
import { parsePageParam } from "@/lib/time/ist";
import { departmentHostName, ensureVisitDepartment, resolveDepartment } from "@/lib/visits/department";
import { MAX_CODE_TRIES, PASS_EXIT_SELECT, canOverrideVisitExit, checkVisitExit, closeVisitPass, newVisitCode, notifyHost, resolveHost } from "@/lib/visits/passes";
import { isVisitorCategory, missingVisitorDetail } from "@/lib/visits/visitor-categories";
import { notifyDepartmentVisits, notifyVisitorForDepartment, notifyVisitorForHost } from "@/lib/realtime/notify";
import { everyWord, phoneWords } from "@/lib/search/words";

/** What Security sees about a visitor's meeting */
const MEETING_SELECT = {
  select: {
    hostName: true, status: true, metAt: true, exitMethod: true, code: true, attempts: true, overrideReason: true, exitedByName: true,
    receptionOutcome: true, receptionNote: true, receptionByName: true, receptionAt: true,
  },
} as const;

type MeetingRow = Prisma.VisitPassGetPayload<typeof MEETING_SELECT>;

/** The meeting as Security sees it: never the code itself, only whether one is needed / locked */
function meetingForSecurity(p: MeetingRow | null) {
  if (!p) return null;
  return {
    hostName: p.hostName,
    status: p.status,
    metAt: p.metAt,
    exitMethod: p.exitMethod,
    overrideReason: p.overrideReason,
    exitedByName: p.exitedByName,
    needsCode: p.status !== "EXITED" && !!p.code,
    locked: p.attempts >= MAX_CODE_TRIES,
    receptionOutcome: p.receptionOutcome,
    receptionNote: p.receptionNote,
    receptionByName: p.receptionByName,
    receptionAt: p.receptionAt,
  };
}


// No in-memory copies of these lists: several server instances run at once,
// and a copy kept by one is not cleared by a change made on another (a saved
// record would vanish and come back on reload). The queries take milliseconds.
function clearOutsidersCache() {}

export async function invalidateOutsidersCache() {
  await requireRole("SECURITY", "ADMIN");
  clearOutsidersCache();
}

async function afterOutsiderChange() {
  await invalidateSecurityCache();
  await invalidateAdminCaches();
  clearOutsidersCache();
  revalidatePath("/security");
  revalidatePath("/security/visitors");
  revalidatePath("/admin/activity");
  notifyLive("visitors");
}

export async function registerOutsider(data: Record<string, unknown>) {
  // The guard is taken from the session, never from the form
  const user = await requireRole("SECURITY", "ADMIN");

  const parsed = outsiderSchema.safeParse(data ?? {});
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0].message };
  }
  const input = parsed.data;

  if (input.photoUrl && !isSafeStoragePath(input.photoUrl)) {
    return { success: false, error: "Invalid photo reference" };
  }

  // Entry time is always the live time of registration (never typed in)
  const entryTime = new Date();

  // Name and mobile number are needed; the vehicle and address are optional
  if (!input.name || input.name.trim().length < 2) return { success: false, error: "Visitor name is required" };
  if (!input.phone) return { success: false, error: "Mobile number is required" };
  // Address, and a purpose or a person to visit / meet: the same rules as Security's form
  // and the visitor's phone form (QR arrivals come here too). Main Admin's own
  // add-visitor tool (Activity) has no address box, so it keeps the older checks.
  if (user.role !== "ADMIN") {
    const missing = missingVisitorDetail({
      ...input,
      // The category is not newly checked here (an empty one is saved as Guest, as before)
      category: isVisitorCategory(input.category) ? input.category : "GUEST",
      hostDepartment: input.hostProfileId ? "" : input.hostDepartment,
    });
    if (missing) return { success: false, error: missing };
  }

  // Meeting a faculty / staff member: they mark "Meeting completed" when it is over
  const host = input.hostProfileId ? await resolveHost(input.hostProfileId) : null;
  if (input.hostProfileId && !host) return { success: false, error: "Choose the faculty / staff member from the list" };
  // Does not know whom to meet: the whole department (a person, when one was chosen, wins)
  let dept: string | null = null;
  if (!host && input.hostDepartment) {
    dept = await resolveDepartment(input.hostDepartment);
    if (!dept) return { success: false, error: "Choose the department from the list" };
    await ensureVisitDepartment();
  }

  try {
    // A double tap or a retried request must not log the same visitor twice:
    // the same person (name + mobile), still inside, registered in the last
    // 2 minutes is the same registration.
    const recent = await prisma.outsider.findFirst({
      where: {
        phone: input.phone,
        name: { equals: input.name.trim(), mode: "insensitive" },
        status: "INSIDE",
        entryTime: { gte: new Date(Date.now() - 2 * 60_000) },
      },
      select: { id: true },
    });
    if (recent) return { success: true, outsiderId: recent.id, duplicate: true };

    // The visitor and their meeting are saved together
    const outsider = await prisma.$transaction(async (tx) => {
      const created = await tx.outsider.create({
        data: {
          name: input.name || "",
          phone: input.phone || "",
          category: input.category || "GUEST",
          purpose: input.purpose || "",
          visitingStudent: input.visitingStudent || null,
          gate: input.gate || null,
          vehicleNumber: input.vehicleNumber || null,
          photoUrl: input.photoUrl || null,
          address: input.address || null,
          department: input.department || null,
          remarks: input.remarks || null,
          recordedById: user.profileId,
          recordedByName: user.name,
          status: "INSIDE",
          entryTime,
        },
        select: { id: true },
      });
      if (host || dept) {
        await tx.visitPass.create({
          select: { id: true },
          data: {
            outsiderId: created.id,
            register: "VISITORS",
            hostProfileId: host?.id ?? null,
            hostName: host ? host.name : departmentHostName(dept!),
            department: host ? null : dept,
            visitorName: input.name!.trim(),
            visitorPhone: input.phone || null,
            purpose: input.purpose || null,
            code: newVisitCode(),
          },
        });
      }
      return created;
    });

    // Saved: a problem refreshing lists or telling the host must not report "failed"
    // (the guard would register the same visitor again)
    try {
      await afterOutsiderChange();
      if (host) {
        void notifyHost(host.id);
        notifyVisitorForHost(host.id, input.name ?? "", outsider.id);
      } else if (dept) {
        notifyVisitorForDepartment(dept, input.name ?? "", outsider.id);
      }
    } catch (err: any) {
      console.error("[visitor] saved, but refresh / notify failed:", err?.message);
    }
    return { success: true, outsiderId: outsider.id };
  } catch (error: any) {
    console.error("Failed to register outsider:", error?.message);
    return { success: false, error: "Failed to register visitor." };
  }
}

/**
 * Visitor leaves. If they came to meet a faculty / staff member, only with the 4-digit exit code
 * (from the host, or Reception when the host was busy / away). The answer is `needsCode` until
 * then; 5 wrong codes lock it. Head Security / Admin can let them out with a reason instead.
 */
export async function markOutsiderExited(id: string, opts?: { code?: string; overrideReason?: string }) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (typeof id !== "string" || !id) return { success: false, error: "Invalid visitor" };

  const canOverride = await canOverrideVisitExit(user);
  await ensureVisitDepartment();
  const result = await prisma.$transaction(async (tx) => {
    const visitor = await tx.outsider.findUnique({
      where: { id },
      select: { status: true, visitPass: { select: { ...PASS_EXIT_SELECT, department: true } } },
    });
    if (!visitor || visitor.status !== "INSIDE") return { success: false as const, error: "Visitor not found or already marked as exited." };
    const check = await checkVisitExit(visitor.visitPass, opts ?? {}, canOverride, tx);
    if (!check.ok)
      return { success: false as const, error: check.error, needsCode: true as const, locked: check.locked, triesLeft: check.triesLeft, canOverride, hostName: check.hostName };
    const updated = await tx.outsider.updateMany({ where: { id, status: "INSIDE" }, data: { status: "EXITED", exitTime: new Date() } });
    if (updated.count !== 1) return { success: false as const, error: "Visitor not found or already marked as exited." };
    await closeVisitPass(tx, check, user);
    return { success: true as const, hostProfileId: visitor.visitPass?.hostProfileId ?? null, department: visitor.visitPass?.department ?? null };
  });

  if (!result.success) return result;
  await afterOutsiderChange();
  void notifyHost(result.hostProfileId);
  notifyDepartmentVisits(result.department);
  return { success: true };
}

/** Visitors per page on the Inside now screen (not exported: a "use server" file exports only actions) */
const INSIDE_PAGE_SIZE = 20;

/** What the Inside now list and its details pop-up show of a visitor */
const INSIDE_SELECT = {
  id: true, name: true, phone: true, category: true, purpose: true, visitingStudent: true, gate: true,
  vehicleNumber: true, photoUrl: true, status: true, entryTime: true, exitTime: true, address: true,
  department: true, remarks: true, recordedByName: true, visitPass: MEETING_SELECT,
} satisfies Prisma.OutsiderSelect;

/**
 * Visitors still on campus (including ones who arrived on earlier days), one
 * page at a time, newest first; `q` searches name, phone, vehicle and purpose.
 * `total` is how many match on every page (the hub's "Inside now" count is
 * page 1's total).
 */
export async function getOutsiders(params?: { q?: string; page?: number }) {
  const user = await requireRole("SECURITY", "ADMIN");
  const requested = parsePageParam(String(params?.page ?? 1));
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";

  try {
    const where: Prisma.OutsiderWhereInput = {
      status: "INSIDE",
      ...everyWord(q, (w) => [
        { name: { contains: w, mode: "insensitive" } },
        ...phoneWords(w).map((v) => ({ phone: { contains: v } })),
        { vehicleNumber: { contains: w, mode: "insensitive" } },
        { purpose: { contains: w, mode: "insensitive" } },
      ]),
    };
    const findPage = (page: number) =>
      prisma.outsider.findMany({ where, orderBy: { entryTime: "desc" }, skip: (page - 1) * INSIDE_PAGE_SIZE, take: INSIDE_PAGE_SIZE, select: INSIDE_SELECT });

    let page = requested;
    let inside: Awaited<ReturnType<typeof findPage>>;
    let total: number;
    if (page === 1) {
      // Usually everyone fits on the first page: then no count query
      inside = await findPage(1);
      total = inside.length < INSIDE_PAGE_SIZE ? inside.length : await prisma.outsider.count({ where });
    } else {
      [inside, total] = await Promise.all([findPage(page), prisma.outsider.count({ where })]);
      // The page's last visitors just left: the last page instead
      const last = Math.max(1, Math.ceil(total / INSIDE_PAGE_SIZE));
      if (page > last) {
        page = last;
        inside = await findPage(page);
      }
    }

    const canOverride = await canOverrideVisitExit(user);
    return { success: true, page, pageSize: INSIDE_PAGE_SIZE, total, inside: inside.map((v) => ({ ...v, visitPass: meetingForSecurity(v.visitPass) })), canOverride };
  } catch (error: any) {
    console.error("Failed to fetch outsiders:", error?.message);
    return { success: false, error: "Failed to fetch outsiders." };
  }
}

// ─── Main Admin: correct or remove any visitor record, any day ───────────────

const VISITOR_CATEGORIES = ["GUEST", "PARENT", "VENDOR", "WORKER"] as const;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** "2026-10-19T10:51" (India time, from the edit form) → Date */
const istDateTime = (v: string) => new Date(`${v}:00+05:30`);

export async function adminUpdateVisitor(id: string, input: Record<string, unknown>) {
  await requireRole("ADMIN");
  if (typeof id !== "string" || !id) return { error: "Visitor not found" };
  const text = (k: string, max: number) => (typeof input?.[k] === "string" ? (input[k] as string).trim().slice(0, max) : "");

  const name = text("name", 100);
  const phone = text("phone", 20);
  const purpose = text("purpose", 500);
  const category = text("category", 20);
  const entry = text("entryTime", 16);
  const exit = text("exitTime", 16);
  if (!name) return { error: "Enter the visitor's name" };
  if (!/^\+?[0-9][0-9\s-]{8,16}[0-9]$/.test(phone)) return { error: "Enter a valid phone number" };
  if (!purpose) return { error: "Enter the purpose of the visit" };
  if (!(VISITOR_CATEGORIES as readonly string[]).includes(category)) return { error: "Choose a category" };
  if (!DATETIME_RE.test(entry)) return { error: "Enter the entry date and time" };
  if (exit && !DATETIME_RE.test(exit)) return { error: "Enter a valid exit date and time" };
  const entryTime = istDateTime(entry);
  const exitTime = exit ? istDateTime(exit) : null;
  if (exitTime && exitTime < entryTime) return { error: "Exit time can't be before the entry time" };

  // Visitor records are permanent; a Main Admin correction is the one allowed change, marked
  // with its reason so the database keeps the old values (visitor_changes)
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('gp.visitor_change', 'Main Admin correction', true)`;
    return tx.outsider.updateMany({
    where: { id },
    data: {
      name,
      phone,
      purpose,
      category,
      visitingStudent: text("visitingStudent", 100) || null,
      department: text("department", 100) || null,
      address: text("address", 300) || null,
      vehicleNumber: text("vehicleNumber", 30) || null,
      gate: text("gate", 100) || null,
      remarks: text("remarks", 500) || null,
      entryTime,
      exitTime,
      // Exit time decides whether they are still inside
      status: exitTime ? "EXITED" : "INSIDE",
    },
    });
  }).catch((err) => {
    console.error("[adminUpdateVisitor] failed:", err?.message);
    return null;
  });
  if (!updated) return { error: "Could not save. Please try again." };
  if (updated.count !== 1) return { error: "Visitor not found" };
  await afterOutsiderChange();
  return { success: true };
}

export async function adminDeleteVisitor(id: string) {
  await requireRole("ADMIN");
  if (typeof id !== "string" || !id) return { error: "Visitor not found" };
  // The database copies the record into visitor_changes before removing it (recoverable)
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('gp.visitor_change', 'Main Admin deleted', true)`;
    return tx.outsider.deleteMany({ where: { id } });
  }).catch((err) => {
    console.error("[adminDeleteVisitor] failed:", err?.message);
    return null;
  });
  if (!deleted) return { error: "Could not delete. Please try again." };
  if (deleted.count !== 1) return { error: "Visitor not found" };
  await afterOutsiderChange();
  return { success: true };
}
