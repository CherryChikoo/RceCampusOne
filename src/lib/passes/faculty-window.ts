/**
 * Timing rules of the faculty "Permission" (1 hour) and Half-Day CL passes.
 * Pure helpers (safe on server and client). Nothing here touches the database.
 *
 * Stored on the pass (no schema change):
 * - Permission (ONE_HOUR): expectedExit = the time they plan to go out (or come in, for an
 *   Entry pass), expectedReturn = that + 1 hour (Exit pass only). At the exit scan both are
 *   moved to start FROM THE SCAN (late exit).
 * - Half-Day CL: expectedExit / expectedReturn = the window (Admin sets the timings).
 *   Entry: Morning off / Custom arrival (they come in at the end time, one scan).
 *   Exit: Afternoon off / Custom leave + back (a return scan only if back inside college hours).
 * - OD: start and end; Entry = starts outside, comes in at the end time.
 * Return scans: see facultyNeedsReturn.
 */

export const PERMISSION_MINUTES = 60;

/** College hours (Admin's timings): starts at the Morning start, ends at the Afternoon end. "HH:MM" */
export type CollegeHours = { startHm: string; endHm: string };
export const collegeHoursOf = (t: HalfDayTimings): CollegeHours => ({ startHm: t.morningStart, endHm: t.afternoonEnd });

const minutesOf = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
};

/** Coming back at this moment falls inside college hours (start ≤ time < end) of its own IST day */
export function insideCollegeHours(at: Date, hours: CollegeHours): boolean {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const start = minutesOf(hours.startHm);
  const end = minutesOf(hours.endHm);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return true;
  return minute >= start && minute < end;
}

/**
 * THE faculty rule: an Exit pass needs a return scan only when they come back while college is
 * still open. Otherwise the exit scan closes it (one scan).
 * - 1-Hour: back = 1 hour after the exit scan (returnAt), e.g. 4:00 PM out -> 5:00 PM, after 4:50: one scan
 * - Half-Day CL / OD: back = the end time chosen (Afternoon off ends at college end: one scan)
 * - Full-Day / Multiple-Day CL: leave, never a return scan (the exit scan is only when they leave from college)
 * Entry passes are always one scan (when they come in).
 */
export function facultyNeedsReturn(p: PassLike, hours: CollegeHours, returnAt?: Date | null): boolean {
  if (p.type === "ENTRY") return false;
  if (p.requestType === "FULL_DAY_CL" || p.requestType === "MULTI_DAY_CL") return false;
  if (p.requestType === "ONE_HOUR" || p.requestType === "HALF_DAY_CL" || p.requestType === "OD") {
    const back = returnAt ?? (p.expectedReturn ? new Date(p.expectedReturn) : null);
    return !!back && insideCollegeHours(back, hours);
  }
  return true;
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
  // OD that starts outside: they come in at the end time
  if (p.requestType === "OD" && p.type === "ENTRY") return p.expectedReturn ? new Date(p.expectedReturn) : null;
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
