/**
 * Over time on a faculty 1-Hour Permission. Pure helpers (safe on server and client).
 *
 * The hour counts from the exit scan (Exit pass: back by = exit scan + 1 hour) or is the hour
 * before the planned arrival (Entry pass: "arrive up to an hour late").
 * - Late by at most OVERSTAY_GRACE_MINUTES: still one hour.
 * - Late by more (even 1 minute past the grace): a second hour — the pass counts as 2 passes.
 * - Late by more than that second hour (+ grace): converted to a Half-Day CL instead of two hours.
 * Time after college closes (Admin's timings) is not counted.
 */
import { PERMISSION_MINUTES, type HalfDayTimings } from "./faculty-window";

export const OVERSTAY_GRACE_MINUTES = 5;

export type OverstayOutcome = "TWO_HOURS" | "HALF_DAY";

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
};

type HourPass = {
  requestType?: string | null;
  type?: string | null;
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

/** The end of the hour: back by (Exit pass) or arrive by (Entry pass). null = not a 1-Hour Permission */
export function hourDueAt(p: HourPass): Date | null {
  if (p.requestType !== "ONE_HOUR") return null;
  const at = p.type === "ENTRY" ? p.expectedExit : p.expectedReturn;
  return at ? new Date(at) : null;
}

/** What the pass becomes if they are back (or arrive) at `at`. null = still one hour. */
export function overstayOf(p: HourPass, at: Date, timings: HalfDayTimings): OverstayCalc | null {
  const due = hourDueAt(p);
  if (!due) return null;
  const close = istTimeOn(due, timings.afternoonEnd);
  const cappedAtClose = !!close && close.getTime() < at.getTime();
  const end = cappedAtClose ? close! : at;
  const lateMinutes = Math.max(0, Math.floor((end.getTime() - due.getTime()) / 60_000));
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
  return o.session === "MORNING" ? "Became Half-Day CL (Morning)" : o.session === "AFTERNOON" ? "Became Half-Day CL (Afternoon)" : "Became Half-Day CL";
}

/** Why, kept on the pass: "Out 1 h 12 min (1 hour allowed) · 10:00 AM – 11:12 AM" */
export function overstayReason(p: HourPass, c: OverstayCalc): string {
  const window = `${clock(c.from)} – ${clock(c.to)}`;
  const closing = c.cappedAtClose ? " · not back by college closing (counted up to closing)" : "";
  if (p.type === "ENTRY") {
    return `Came in ${durationText(c.lateMinutes)} after the planned time (1 hour allowed) · away ${window}${closing}`;
  }
  return `Out ${durationText(c.minutesOut)} (1 hour allowed) · ${window}${closing}`;
}

/** How many passes it counts as (a 1-Hour Permission that ran into a second hour = 2) */
export function permissionWeight(o: { outcome: OverstayOutcome; undone?: boolean } | null | undefined): number {
  return o && !o.undone && o.outcome === "TWO_HOURS" ? 2 : 1;
}
