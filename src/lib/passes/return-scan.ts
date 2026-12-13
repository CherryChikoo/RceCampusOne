import type { Prisma } from "@prisma/client";
import { facultyNeedsReturn, type CollegeHours } from "@/lib/passes/faculty-window";

/**
 * One pass for the whole trip: security scans the QR when the person leaves,
 * and the SAME QR again when they come back, recording the return on that pass.
 *
 * Applies to:
 * - faculty exit passes (same result as "Mark In" in the Faculty Book), and
 * - hostellers' outing passes (outings / going home).
 * Day scholars still use a separate Entry pass; hostel passes (college → hostel)
 * are scanned by the warden, not at the gate.
 *
 * Which student passes are outings is decided by the PASS, not by what the
 * student is now: an outing pass is approved by a warden (a day scholar's pass by
 * the HOD). So changing a student between day scholar and hosteller never turns
 * an old one-way exit into a pending return, nor drops a real outing's return.
 */
export function canScanReturn(
  p: {
    facultyId: string | null;
    studentId: string | null;
    /** Who the pass was routed to: "WARDEN" = a hosteller's outing pass */
    approverType?: string | null;
    passKind?: string | null;
    type: string;
    status: string;
    qr: { usedForExit: boolean; usedForEntry: boolean } | null;
  },
  hasEntryMovement: boolean
): boolean {
  const outOnThisPass =
    p.type !== "ENTRY" &&
    p.passKind !== "HOSTEL" &&
    p.status === "EXITED" &&
    !!p.qr?.usedForExit &&
    !p.qr.usedForEntry &&
    !hasEntryMovement;
  if (!outOnThisPass) return false;
  if (p.facultyId && !p.studentId) return true;
  return !!p.studentId && p.approverType === "WARDEN";
}

/**
 * Which gate scans a pass has: "ENTRY" (comes in only), "EXIT" (goes out only: a day scholar's
 * exit pass, a hostel pass, a Half-Day CL, which closes on its one scan) or "BOTH" (goes out and comes
 * back on the same QR: a hosteller's outing, a faculty Permission / OD / leave).
 */
export function passTrip(
  p: {
    type: string;
    passKind?: string | null;
    requestType?: string | null;
    facultyId?: string | null;
    studentId?: string | null;
    approverType?: string | null;
    expectedReturn?: Date | string | null;
    status?: string | null;
  },
  /** College hours (Admin's timings): a faculty pass coming back after them is exit only */
  hours?: CollegeHours
): "ENTRY" | "EXIT" | "BOTH" {
  if (p.type === "ENTRY") return "ENTRY";
  if (p.passKind === "HOSTEL") return "EXIT";
  if (p.facultyId && !p.studentId) {
    // Scanned out and still open: the exit scan already decided a return is due
    if (p.status === "EXITED") return "BOTH";
    if (p.requestType === "FULL_DAY_CL" || p.requestType === "MULTI_DAY_CL") return "EXIT";
    if (!hours) return p.requestType === "HALF_DAY_CL" ? "EXIT" : "BOTH";
    return facultyNeedsReturn(p, hours) ? "BOTH" : "EXIT";
  }
  return p.studentId && p.approverType === "WARDEN" ? "BOTH" : "EXIT";
}

/** Lifetime of one displayed return code (the screen refreshes it every 45 s). */
export const RETURN_QR_TTL_MS = 120_000;

/**
 * Passes on which someone is out right now and has not come back: a faculty or
 * hosteller exit pass that was scanned out, with no return yet. (Day scholars'
 * exit passes end at the exit, and hostel passes are one-way, so neither counts.)
 * While one is open, no new pass can be requested — the return QR is shown.
 */
export const OPEN_TRIP_WHERE: Prisma.PermissionWhereInput = {
  status: "EXITED",
  type: { not: "ENTRY" },
  qr: { usedForExit: true, usedForEntry: false },
  movements: { none: { type: "ENTRY" } },
  AND: [
    { OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }] },
    // Faculty, or a student's outing pass (warden-approved; see canScanReturn)
    { OR: [{ facultyId: { not: null } }, { studentId: { not: null }, approverType: "WARDEN" }] },
  ],
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the person is due back on campus: the planned return time on the pass
 * (hosteller outings), else the end of its last day (leave over several days,
 * faculty permissions). Null = no planned return.
 */
export function returnDueAt(p: {
  expectedReturn?: Date | string | null;
  endDate?: Date | string | null;
  exitDate?: Date | string | null;
}): Date | null {
  if (p.expectedReturn) return new Date(p.expectedReturn);
  const last = p.endDate ?? p.exitDate;
  if (!last) return null;
  // endDate / exitDate are stored as the start of an IST day: due by that day's end
  return new Date(new Date(last).getTime() + DAY_MS);
}

/**
 * Minutes late: of a return made at `returnedAt`, or of someone still out now.
 * 0 when on time (or no planned return). The return QR never expires because
 * of this — a late return is only marked "Delayed return".
 */
export function delayMinutes(dueAt: Date | null, returnedAt: Date | string | null = null): number {
  if (!dueAt) return 0;
  const at = returnedAt ? new Date(returnedAt).getTime() : Date.now();
  return Math.max(0, Math.floor((at - dueAt.getTime()) / 60_000));
}

/** "45 min", "2 h 10 min", "3 days 4 h" */
export function formatDelay(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours ? `${days} day${days === 1 ? "" : "s"} ${hours} h` : `${days} day${days === 1 ? "" : "s"}`;
  return mins ? `${hours} h ${mins} min` : `${hours} h`;
}

/**
 * When an approved pass's QR stops working for LEAVING (the return QR has no
 * time limit): the approver's chosen time (15 minutes unless they chose longer),
 * counted from the planned exit time — or from the approval, if that is later.
 * A pass with no planned time: from the approval (today) or the whole day (a
 * future day). Never past the end of the exit day.
 */
export function exitQrExpiresAt(input: {
  exitDayStart: Date;
  exitDayEnd: Date;
  expectedExit?: Date | null;
  chosenMinutes: number;
  now?: Date;
}): Date {
  const now = input.now ?? new Date();
  const planned = input.expectedExit?.getTime() ?? null;
  // A future day with no planned time: that whole day
  if (planned === null && input.exitDayStart > now) return input.exitDayEnd;
  const from = Math.max(now.getTime(), planned ?? now.getTime());
  return new Date(Math.min(input.exitDayEnd.getTime(), from + input.chosenMinutes * 60_000));
}
