/**
 * Timing rules of the faculty "Permission" (1 hour) and Half-Day CL passes.
 * Pure helpers (safe on server and client). Nothing here touches the database.
 *
 * Stored on the pass (no schema change):
 * - Permission (ONE_HOUR): expectedExit = the time they plan to go out (or come in, for an
 *   Entry pass), expectedReturn = that + 1 hour (Exit pass only). At the exit scan both are
 *   moved to start FROM THE SCAN (late exit).
 * - Half-Day CL: expectedExit / expectedReturn = the session window (Admin sets the timings).
 *   Morning = an ENTRY pass (they come in when the session ends), Afternoon = an EXIT pass
 *   (they leave when it starts). One scan and the pass is closed.
 */

export const PERMISSION_MINUTES = 60;

/**
 * Faculty 1-hour Permission going out late in the day: when its hour ends at or after the college
 * end time (Admin's afternoon end, e.g. 4:50 PM), they need not come back that day — the exit scan
 * closes the pass (one scan, like a Half-Day CL). collegeEndHm = "HH:MM".
 */
export function hourEndsAfterCollege(returnAt: Date, collegeEndHm: string): boolean {
  const [h, m] = collegeEndHm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return false;
  // The IST day of the return time, then the college end on that day
  const ist = new Date(returnAt.getTime() + 330 * 60_000);
  const dayStartUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000;
  return returnAt.getTime() >= dayStartUtc + (h * 60 + m) * 60_000;
}
/** Permission: the gate accepts the scan from this long before the planned start */
export const EARLY_SCAN_GRACE_MINUTES = 15;

export type HalfDayTimings = {
  morningStart: string;
  morningEnd: string;
  afternoonStart: string;
  afternoonEnd: string;
};

export const DEFAULT_HALF_DAY_TIMINGS: HalfDayTimings = {
  morningStart: "09:00",
  morningEnd: "12:30",
  afternoonStart: "12:30",
  afternoonEnd: "16:50",
};

type PassLike = {
  requestType?: string | null;
  type?: string | null;
  expectedExit?: string | Date | null;
  expectedReturn?: string | Date | null;
};

const clock = (v: string | Date) =>
  new Date(v).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/**
 * Half-Day CL: the morning half is an ENTRY pass, the afternoon half an EXIT pass. A Custom
 * one is recorded in `destination` ("Custom"); older passes (no destination) follow the type.
 */
export function halfDaySession(p: PassLike & { destination?: string | null }): "MORNING" | "AFTERNOON" | "CUSTOM" | null {
  if (p.requestType !== "HALF_DAY_CL") return null;
  if (p.destination === "Custom") return "CUSTOM";
  return p.type === "ENTRY" ? "MORNING" : "AFTERNOON";
}

/** "Morning", "Afternoon" or "Custom · 10:00 AM – 1:30 PM" (English; pass through t() for Morning / Afternoon / Custom) */
export function halfDayText(p: PassLike & { destination?: string | null }, t: (s: string) => string): string | null {
  const s = halfDaySession(p);
  if (!s) return null;
  const label = t(s === "MORNING" ? "Morning" : s === "AFTERNOON" ? "Afternoon" : "Custom");
  return s === "CUSTOM" && facultyWindowText(p) ? `${label} · ${facultyWindowText(p)}` : label;
}

/** "3:00 PM – 4:00 PM", or null when the pass has no time window */
export function facultyWindowText(p: PassLike): string | null {
  if (p.requestType === "OD") {
    // "1 Dec, 10:00 AM – 4:00 PM" (one day) or "1 Dec, 10:00 AM – 2 Dec, 4:00 PM"
    if (!p.expectedExit || !p.expectedReturn) return null;
    const day = (v: string | Date) => new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
    const sameDay = day(p.expectedExit) === day(p.expectedReturn);
    return `${day(p.expectedExit)}, ${clock(p.expectedExit)} – ${sameDay ? "" : `${day(p.expectedReturn)}, `}${clock(p.expectedReturn)}`;
  }
  if (p.requestType !== "ONE_HOUR" && p.requestType !== "HALF_DAY_CL") return null;
  if (!p.expectedExit) return null;
  // Permission to come in: just the arrival time
  if (!p.expectedReturn) return clock(p.expectedExit);
  return `${clock(p.expectedExit)} – ${clock(p.expectedReturn)}`;
}

/** The moment this pass is meant to be scanned at the gate (null = no planned time) */
export function plannedScanAt(p: PassLike): Date | null {
  // Permission, and OD (start time of the first day; no early limit)
  if (p.requestType === "ONE_HOUR" || p.requestType === "OD") return p.expectedExit ? new Date(p.expectedExit) : null;
  if (p.requestType === "HALF_DAY_CL") {
    const at = p.type === "ENTRY" ? p.expectedReturn : p.expectedExit;
    return at ? new Date(at) : null;
  }
  return null;
}

/** Whole minutes the gate scan is after the planned moment (0 = on time or early) */
export function scanDelayMinutes(p: PassLike, now: Date = new Date()): number {
  const at = plannedScanAt(p);
  if (!at) return 0;
  return Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
}

/**
 * The earliest gate scan allowed, or null. Permission: a little before the planned start.
 * Afternoon Half-Day CL: not before the session starts.
 */
export function earliestScanAt(_p: PassLike): Date | null {
  // No early limit (user decision): an approved faculty pass scans at any time on its day
  return null;
}

/** "HH:mm" + date string → UTC instant is done with istDateTime; this adds minutes to an instant */
export function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * 60_000);
}
