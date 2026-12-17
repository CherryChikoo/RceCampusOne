/**
 * Over time on a faculty 1-Hour Permission or Half-Day CL. Pure helpers (safe on server and client).
 * (OD is college duty: never changed. Full / Multiple-Day CL have no return scan: nothing to measure.)
 *
 * Half-Day CL: crossing its time by more than OVERSTAY_GRACE_MINUTES makes it a Full-Day CL (two
 * halves = a day). Morning / Custom arrival: came in later than the end time. Custom leave + back:
 * back later than planned (the window starts at the exit scan, like the hour). Leaving for an
 * afternoon off (one scan): left earlier than the start time.
 *
 * 1-Hour Permission:
 *
 * The hour counts from the exit scan (Exit pass: back by = exit scan + 1 hour) or is the hour
 * before the planned arrival (Entry pass: "arrive up to an hour late").
 * - Late by at most OVERSTAY_GRACE_MINUTES: still one hour.
 * - Late by more (even 1 minute past the grace): a second hour — the pass counts as 2 passes.
 * - Late by more than that second hour (+ grace): converted to a Half-Day CL instead of two hours.
 * Time after college closes (Admin's timings) is not counted.
 */
import { PERMISSION_MINUTES, insideCollegeHours, collegeHoursOf, type HalfDayTimings } from "./faculty-window";

export const OVERSTAY_GRACE_MINUTES = 5;

export type OverstayOutcome = "TWO_HOURS" | "HALF_DAY" | "FULL_DAY";

export type OverstayCalc = {
  outcome: OverstayOutcome;
  /** Minutes past the end of the hour (only up to college closing) */
  lateMinutes: number;
  /** The whole time counted: the hour + lateMinutes */
  minutesOut: number;
  /** Half-Day CL: the session most of the time away falls in */
  session: "MORNING" | "AFTERNOON" | null;
  /** The time away counted: start of the hour → back (or college closing) */
  from: Date;
  to: Date;
  /** Counted only up to college closing (they were not back by then) */
  cappedAtClose: boolean;
  /** Half-Day CL left before its start time (afternoon off, one scan) */
  leftEarly?: boolean;
};

type HourPass = {
  requestType?: string | null;
  type?: string | null;
  destination?: string | null;
  expectedExit?: Date | string | null;
  expectedReturn?: Date | string | null;
};

/** null (one hour), a second hour, or a half-day */
export function overstayOutcome(lateMinutes: number): OverstayOutcome | null {
  if (lateMinutes <= OVERSTAY_GRACE_MINUTES) return null;
  if (lateMinutes <= PERMISSION_MINUTES + OVERSTAY_GRACE_MINUTES) return "TWO_HOURS";
  return "HALF_DAY";
}

/** "HH:MM" on the IST day of `at`, as an instant */
export function istTimeOn(at: Date, hm: string): Date | null {
  const [h, m] = hm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const ist = new Date(at.getTime() + 330 * 60_000);
  const dayStart = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000;
  return new Date(dayStart + (h * 60 + m) * 60_000);
}

/**
 * The end of the time allowed: back by (Exit pass) or arrive by (Entry pass).
 * 1-Hour Permission: Entry = expectedExit (arrival), Exit = expectedReturn.
 * Half-Day CL: expectedReturn (the arrival time, or the back time). null = not measured.
 */
export function hourDueAt(p: HourPass): Date | null {
  if (p.requestType === "ONE_HOUR") {
    const at = p.type === "ENTRY" ? p.expectedExit : p.expectedReturn;
    return at ? new Date(at) : null;
  }
  if (p.requestType === "HALF_DAY_CL") return p.expectedReturn ? new Date(p.expectedReturn) : null;
  return null;
}

/** Half-Day CL "Custom" leave + back: the window starts at the exit scan (same length) */
export function halfDayShift(p: HourPass, scanAt: Date): { exit: Date; back: Date } | null {
  if (p.requestType !== "HALF_DAY_CL" || p.type !== "EXIT" || p.destination !== "Custom" || !p.expectedExit || !p.expectedReturn) return null;
  const len = new Date(p.expectedReturn).getTime() - new Date(p.expectedExit).getTime();
  return len > 0 ? { exit: scanAt, back: new Date(scanAt.getTime() + len) } : null;
}

/**
 * Half-Day CL exit with no return scan (afternoon off, or back after college hours): leaving
 * earlier than the start time by more than the grace makes it a Full-Day CL. null = fine, or a
 * return scan is expected (then the return is measured instead).
 */
export function halfDayEarlyExitOf(p: HourPass, scanAt: Date, timings: HalfDayTimings): OverstayCalc | null {
  if (p.requestType !== "HALF_DAY_CL" || p.type !== "EXIT" || !p.expectedExit) return null;
  const back = halfDayShift(p, scanAt)?.back ?? (p.expectedReturn ? new Date(p.expectedReturn) : null);
  if (back && insideCollegeHours(back, collegeHoursOf(timings))) return null;
  const start = new Date(p.expectedExit);
  const early = Math.max(0, Math.floor((start.getTime() - scanAt.getTime()) / 60_000));
  if (early <= OVERSTAY_GRACE_MINUTES) return null;
  const close = istTimeOn(start, timings.afternoonEnd) ?? start;
  return { outcome: "FULL_DAY", lateMinutes: early, minutesOut: Math.max(0, Math.floor((close.getTime() - scanAt.getTime()) / 60_000)), session: null, from: scanAt, to: close, cappedAtClose: false, leftEarly: true };
}

/** What the pass becomes if they are back (or arrive) at `at`. null = still one hour. */
export function overstayOf(p: HourPass, at: Date, timings: HalfDayTimings): OverstayCalc | null {
  const due = hourDueAt(p);
  if (!due) return null;
  const close = istTimeOn(due, timings.afternoonEnd);
  const cappedAtClose = !!close && close.getTime() < at.getTime();
  const end = cappedAtClose ? close! : at;
  const lateMinutes = Math.max(0, Math.floor((end.getTime() - due.getTime()) / 60_000));
  if (p.requestType === "HALF_DAY_CL") {
    if (lateMinutes <= OVERSTAY_GRACE_MINUTES) return null;
    const from = p.expectedExit ? new Date(p.expectedExit) : due;
    const to = new Date(due.getTime() + lateMinutes * 60_000);
    return { outcome: "FULL_DAY", lateMinutes, minutesOut: Math.floor((to.getTime() - from.getTime()) / 60_000), session: null, from, to, cappedAtClose };
  }
  const outcome = overstayOutcome(lateMinutes);
  if (!outcome) return null;
  const from = new Date(due.getTime() - PERMISSION_MINUTES * 60_000);
  const to = new Date(due.getTime() + lateMinutes * 60_000);
  let session: OverstayCalc["session"] = null;
  if (outcome === "HALF_DAY") {
    const mid = new Date((from.getTime() + to.getTime()) / 2);
    const morningEnd = istTimeOn(mid, timings.morningEnd);
    session = morningEnd && mid.getTime() < morningEnd.getTime() ? "MORNING" : "AFTERNOON";
  }
  return { outcome, lateMinutes, minutesOut: PERMISSION_MINUTES + lateMinutes, session, from, to, cappedAtClose };
}

/** "45 min", "2 h 10 min" */
export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const clock = (d: Date) =>
  d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** Short title: "Counted as 2 hours" / "Became Half-Day CL (Morning)" (English; pass through t()) */
export function overstayTitle(o: { outcome: OverstayOutcome; session?: string | null }): string {
  if (o.outcome === "TWO_HOURS") return "Counted as 2 hours";
  if (o.outcome === "FULL_DAY") return "Became Full-Day CL";
  return o.session === "MORNING" ? "Became Half-Day CL (Morning)" : o.session === "AFTERNOON" ? "Became Half-Day CL (Afternoon)" : "Became Half-Day CL";
}

/** Why, kept on the pass: "Out 1 h 12 min (1 hour allowed) · 10:00 AM – 11:12 AM" */
export function overstayReason(p: HourPass, c: OverstayCalc): string {
  const window = `${clock(c.from)} – ${clock(c.to)}`;
  const closing = c.cappedAtClose ? " · not back by college closing (counted up to closing)" : "";
  if (p.requestType === "HALF_DAY_CL") {
    if (c.leftEarly) return `Left ${durationText(c.lateMinutes)} before the half-day started (${clock(new Date(c.from.getTime() + c.lateMinutes * 60_000))})`;
    const due = clock(new Date(c.to.getTime() - c.lateMinutes * 60_000));
    return p.type === "ENTRY"
      ? `Came in ${durationText(c.lateMinutes)} after the half-day ended (${due})${closing}`
      : `Back ${durationText(c.lateMinutes)} after the half-day ended (${due}) · out ${window}${closing}`;
  }
  if (p.type === "ENTRY") {
    return `Came in ${durationText(c.lateMinutes)} after the planned time (1 hour allowed) · away ${window}${closing}`;
  }
  return `Out ${durationText(c.minutesOut)} (1 hour allowed) · ${window}${closing}`;
}

/** "1-Hour Permission" / "Half-Day CL" (the type it was) */
export const originalTypeLabel = (t: string) => (t === "HALF_DAY_CL" ? "Half-Day CL" : "1-Hour Permission");

/** Short tag for lists: "2 hours · counts as 2", "Was 1 hour", "Was half day" (English; pass through t()) */
export function overstayTag(o: { outcome: OverstayOutcome; originalType?: string | null }): string {
  if (o.outcome === "TWO_HOURS") return "2 hours · counts as 2";
  return o.originalType === "HALF_DAY_CL" || o.outcome === "FULL_DAY" ? "Was half day" : "Was 1 hour";
}

/** How many passes it counts as (a 1-Hour Permission that ran into a second hour = 2) */
export function permissionWeight(o: { outcome: OverstayOutcome; undone?: boolean } | null | undefined): number {
  return o && !o.undone && o.outcome === "TWO_HOURS" ? 2 : 1;
}
