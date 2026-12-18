"use server";

/**
 * Security Daily Book as a duty plan: which security staff work shift A, B
 * or C on a date (today or later), set by Head Security.
 *
 * Rules
 * - Head Security and the Main Admin plan duties; the Supervisor views;
 *   other Security accounts can't see it (same as Staff Attendance).
 * - Only today and later dates can be changed; past days are read-only.
 * - One person can be in more than one shift on a day (overtime).
 * - Each assignment is one small register entry (date + shift + person).
 *   Removing one deletes it and leaves a line in the duty log (who / when).
 *
 * Free plan: opening a date is one small read (that day's rows, the staff
 * list and their ranks); adding / removing is one tiny write plus a live ping.
 */

import { randomUUID } from "crypto";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { notifyLive } from "@/lib/realtime/notify";
import { istDateString, istDateToInstant } from "@/lib/time/ist";

const DUTY_KEY = "SECURITY_DUTY";
const DUTY_LOG_KEY = "SECURITY_DUTY_LOG";
/** A remarks note for a day (each save is kept; the newest is shown) */
const DUTY_REMARK_KEY = "SECURITY_DUTY_REMARK";
const RANK_KEY = "SECURITY_RANK";
const LIVE_TOPIC = "reg:SECURITY_DAILY";
const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[0-9a-f-]{36}$/i;
const SHIFTS = ["A", "B", "C"] as const;
type Shift = (typeof SHIFTS)[number];

/** Start / End taps are saved as records linked to the duty (never changed) */
type Tap = { data: unknown; createdAt: Date };
type TapData = { action?: string; photo?: string; reason?: string };
function dutyTimes(taps: Tap[]) {
  const first = (action: string) => taps.find((x) => (x.data as TapData | null)?.action === action);
  const start = first("start");
  const end = first("end");
  // Pauses in order; each one is closed by the next Resume
  const pauses: { at: string; reason: string; resumedAt: string | null }[] = [];
  for (const x of taps) {
    const d = (x.data ?? {}) as TapData;
    if (d.action === "pause") pauses.push({ at: x.createdAt.toISOString(), reason: String(d.reason ?? ""), resumedAt: null });
    else if (d.action === "resume") {
      const open = pauses[pauses.length - 1];
      if (open && !open.resumedAt) open.resumedAt = x.createdAt.toISOString();
    }
  }
  const last = pauses[pauses.length - 1];
  return {
    startedAt: start?.createdAt.toISOString() ?? null,
    endedAt: end?.createdAt.toISOString() ?? null,
    startPhoto: ((start?.data ?? {}) as TapData).photo ?? null,
    endPhoto: ((end?.data ?? {}) as TapData).photo ?? null,
    pauses,
    paused: !!start && !end && !!last && !last.resumedAt,
  };
}
const tapSelect = { where: { kind: "COMPLETION" }, orderBy: { createdAt: "asc" as const }, select: { data: true, createdAt: true } };
/** Ranks first in this order, then the rest by name */
const RANK_ORDER = ["SUP", "H.G", "S.G"];

/** Who is asking and what they may do (same rules as Staff Attendance). */
async function dutyAccess() {
  const user = await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const me =
    user.role === "SECURITY"
      ? await prisma.securityStaff.findUnique({
          where: { profileId: user.profileId },
          select: { isHead: true, employeeId: true, gate: { select: { name: true } } },
        })
      : null;
  const isHead = !!me?.isHead;
  return {
    canView: user.role === "ADMIN" || user.role === "SECURITY_SUPERVISOR" || user.role === "GUARD_SUPERVISOR" || isHead,
    // The Security Supervisor plans the duties and shifts, but never starts / ends a duty (canRecord)
    canPlan: user.role === "ADMIN" || user.role === "GUARD_SUPERVISOR" || isHead,
    canRecord: user.role === "ADMIN" || isHead,
    who: {
      recordedById: user.profileId,
      recordedByName: user.name,
      recordedByRole: user.role,
      recordedByEmployeeId: me?.employeeId ?? null,
      recordedAtGate: me?.gate?.name ?? null,
    },
  };
}

const dayStart = (date: string) => istDateToInstant(date);

/** One date: the people in each shift, plus every active staff member (with rank) for "Add security". */
export async function getSecurityDutyDay(date?: string) {
  const today = istDateString();
  const day = typeof date === "string" && DATE_RE.test(date) ? date : today;
  const start = dayStart(day);

  // Who is asking and the three reads at the same time (one wait); nothing is returned unless allowed
  const [{ canView, canPlan, canRecord }, rows, staff, ranks, remark] = await Promise.all([
    dutyAccess(),
    prisma.registerEntry.findMany({
      where: { register: DUTY_KEY, kind: "ORIGINAL", entryDate: { gte: start, lt: new Date(start.getTime() + DAY_MS) } },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: { id: true, data: true, supplements: tapSelect },
    }),
    prisma.securityStaff.findMany({
      select: { id: true, isHead: true, profile: { select: { name: true, active: true } } },
      take: 1000,
    }),
    prisma.registerEntry.findMany({
      where: { register: RANK_KEY, kind: "ORIGINAL" },
      orderBy: { createdAt: "desc" },
      take: 2000,
      select: { data: true },
    }),
    prisma.registerEntry.findFirst({
      where: { register: DUTY_REMARK_KEY, kind: "ORIGINAL", entryDate: { gte: start, lt: new Date(start.getTime() + DAY_MS) } },
      orderBy: { createdAt: "desc" },
      select: { data: true, recordedByName: true, createdAt: true },
    }),
  ]);
  if (!canView) return { error: "Only Head Security can see the duty plan" };

  // Latest rank per staff member (set on the Staff Attendance sheet)
  const rankOf = new Map<string, string>();
  for (const r of ranks) {
    const d = (r.data ?? {}) as { staffId?: string; rank?: string };
    if (d.staffId && !rankOf.has(d.staffId)) rankOf.set(d.staffId, d.rank ?? "");
  }
  const byId = new Map(staff.map((s) => [s.id, s]));
  const rank = (id: string) => rankOf.get(id) || (byId.get(id)?.isHead ? "H.G" : "S.G");
  const order = (a: { name: string; rank: string }, b: { name: string; rank: string }) => {
    const ra = RANK_ORDER.indexOf(a.rank);
    const rb = RANK_ORDER.indexOf(b.rank);
    return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || a.name.localeCompare(b.name);
  };

  const duties = rows
    .map((r) => {
      const d = (r.data ?? {}) as { shift?: string; staffId?: string; staffName?: string };
      if (!d.staffId || !SHIFTS.includes(d.shift as Shift)) return null;
      return {
        id: r.id,
        shift: d.shift as Shift,
        staffId: d.staffId,
        name: byId.get(d.staffId)?.profile.name ?? d.staffName ?? "—",
        rank: rank(d.staffId),
        ...dutyTimes(r.supplements),
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort(order);

  return {
    success: true,
    date: day,
    today,
    editable: canPlan && day >= today,
    canAct: canRecord,
    duties,
    remark: remark
      ? { text: String((remark.data as { text?: string } | null)?.text ?? ""), by: remark.recordedByName ?? "", at: remark.createdAt.toISOString() }
      : null,
    staff: staff
      .filter((s) => s.profile.active)
      .map((s) => ({ id: s.id, name: s.profile.name, rank: rank(s.id) }))
      .sort(order),
  };
}

/** Put a person in a shift on a date (today or later). */
export async function addSecurityDuty(input: { date: string; shift: string; staffId: string }, _clientToken?: string) {
  const date = typeof input?.date === "string" && DATE_RE.test(input.date) ? input.date : null;
  if (!date) return { error: "Choose the date" };
  if (date < istDateString()) return { error: "Past days can't be changed" };
  const shift = SHIFTS.includes(input?.shift as Shift) ? (input.shift as Shift) : null;
  if (!shift) return { error: "Choose the shift" };
  if (typeof input?.staffId !== "string" || !ID_RE.test(input.staffId)) return { error: "Staff member not found" };

  // Two lookups at the same time (one wait instead of two)
  const [{ canPlan, who }, staff] = await Promise.all([
    dutyAccess(),
    prisma.securityStaff.findUnique({
      where: { id: input.staffId },
      select: { id: true, profile: { select: { name: true, active: true } } },
    }),
  ]);
  if (!canPlan) return { error: "Only Head Security or the Main Admin can change the duty plan" };
  if (!staff || !staff.profile.active) return { error: "Staff member not found" };

  try {
    await prisma.registerEntry.create({
      data: {
        register: DUTY_KEY,
        kind: "ORIGINAL",
        entryDate: dayStart(date),
        data: { shift, staffId: staff.id, staffName: staff.profile.name },
        searchText: `${staff.profile.name} ${shift}`.toLowerCase().slice(0, 500),
        // One record per date + shift + person: a second add is refused by the database
        clientToken: `duty-${date}-${shift}-${staff.id}`,
        ...who,
      },
    });
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[addSecurityDuty] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
  notifyLive(LIVE_TOPIC);
  return { success: true };
}

/** Take a person off a shift (today or later); the removal is kept in the duty log. */
export async function removeSecurityDuty(id: string) {
  if (typeof id !== "string" || !ID_RE.test(id)) return { error: "Not found" };
  const [{ canPlan, who }, row] = await Promise.all([
    dutyAccess(),
    prisma.registerEntry.findFirst({
      where: { id, register: DUTY_KEY },
      select: { id: true, entryDate: true, data: true, _count: { select: { supplements: true } } },
    }),
  ]);
  if (!canPlan) return { error: "Only Head Security or the Main Admin can change the duty plan" };
  if (!row) return { success: true };
  if (row._count.supplements > 0) return { error: "This person has already started this duty, so it can't be removed" };
  if (istDateString(row.entryDate) < istDateString()) return { error: "Past days can't be changed" };

  await prisma.$transaction([
    prisma.registerEntry.create({
      data: {
        register: DUTY_LOG_KEY,
        kind: "ORIGINAL",
        entryDate: row.entryDate,
        data: { action: "removed", ...((row.data ?? {}) as object) },
        searchText: "removed",
        clientToken: randomUUID(),
        ...who,
      },
    }),
    prisma.registerEntry.delete({ where: { id: row.id } }),
  ]);
  notifyLive(LIVE_TOPIC);
  return { success: true };
}

/** Write / change the remarks for a day (today or later); an empty text clears them. */
export async function saveSecurityDutyRemark(date: string, text: string) {
  const day = typeof date === "string" && DATE_RE.test(date) ? date : null;
  if (!day) return { error: "Choose the date" };
  if (day < istDateString()) return { error: "Past days can't be changed" };
  const value = typeof text === "string" ? text.trim() : "";
  if (value.length > 1000) return { error: "Keep the remarks under 1000 characters" };
  const { canPlan, who } = await dutyAccess();
  if (!canPlan) return { error: "Only Head Security or the Main Admin can change the duty plan" };
  await prisma.registerEntry.create({
    data: {
      register: DUTY_REMARK_KEY,
      kind: "ORIGINAL",
      entryDate: dayStart(day),
      data: { text: value },
      searchText: value.toLowerCase().slice(0, 500),
      clientToken: randomUUID(),
      ...who,
    },
  });
  notifyLive(LIVE_TOPIC);
  return { success: true };
}

// ─── Start / Pause / Resume / End (done by Head Security or Admin) ──

const PHOTO_PATH_RE = /^registers\/[A-Za-z0-9_\-./]+$/;
const cleanPhoto = (v: unknown) => (typeof v === "string" && v.length <= 300 && PHOTO_PATH_RE.test(v) && !v.includes("..") ? v : null);

/**
 * Head Security (or Admin) marks a guard's duty: start / end with a photo,
 * pause with a typed reason, resume. Order is checked here; a double tap is
 * refused by the database (one token per step) and answered as success.
 */
export async function recordDutyAction(input: { id: string; action: string; photo?: string; reason?: string }) {
  const id = input?.id;
  const action = input?.action;
  if (typeof id !== "string" || !ID_RE.test(id)) return { error: "Duty not found" };
  if (action !== "start" && action !== "end" && action !== "pause" && action !== "resume") return { error: "Duty not found" };

  let photo: string | null = null;
  if (action === "start" || action === "end") {
    photo = cleanPhoto(input.photo);
    if (!photo) return { error: "Take the photo first" };
  }
  let reason = "";
  if (action === "pause") {
    reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length < 2) return { error: "Type the reason for the pause" };
    if (reason.length > 300) return { error: "Keep the reason under 300 characters" };
  }

  const [{ canRecord, who }, row] = await Promise.all([
    dutyAccess(),
    prisma.registerEntry.findFirst({
      where: { id, register: DUTY_KEY, kind: "ORIGINAL" },
      select: { id: true, entryDate: true, supplements: tapSelect },
    }),
  ]);
  if (!canRecord) return { error: "Only Head Security or the Main Admin can start or end a duty" };
  if (!row) return { error: "Duty not found" };

  const t = dutyTimes(row.supplements);
  let token: string;
  if (action === "start") {
    if (t.startedAt) return { success: true, duplicate: true };
    if (istDateString(row.entryDate) !== istDateString()) return { error: "You can start this duty only on its date" };
    token = `duty-start-${row.id}`;
  } else if (!t.startedAt) {
    return { error: "Start the duty first" };
  } else if (t.endedAt) {
    return { success: true, duplicate: true };
  } else if (action === "end") {
    token = `duty-end-${row.id}`;
  } else if (action === "pause") {
    if (t.paused) return { success: true, duplicate: true };
    token = `duty-pause-${row.id}-${t.pauses.length + 1}`;
  } else {
    if (!t.paused) return { success: true, duplicate: true };
    token = `duty-resume-${row.id}-${t.pauses.length}`;
  }

  try {
    await prisma.registerEntry.create({
      data: {
        register: DUTY_KEY,
        kind: "COMPLETION",
        parentId: row.id,
        entryDate: row.entryDate,
        data: action === "pause" ? { action, reason } : photo ? { action, photo } : { action },
        searchText: action === "pause" ? `pause ${reason}`.toLowerCase().slice(0, 500) : action,
        clientToken: token,
        ...who,
      },
    });
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[recordDutyAction] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
  notifyLive(LIVE_TOPIC);
  return { success: true };
}
