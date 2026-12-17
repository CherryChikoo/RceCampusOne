/**
 * Several faculty passes at once (pure helpers, safe on server and client).
 *
 * A faculty member may hold any number of passes. Passes of the same direction whose times touch
 * or overlap — the next one starts within JOIN_GAP_MINUTES of the previous one's end — are ONE
 * TRIP: one exit scan marks all of them, one return scan (if they come back while college is open)
 * closes all of them, and only the end of the last one counts for over time.
 * e.g. a 1-Hour Permission 10–11 + a Half-Day CL from 11: out once at 10, never back at 11.
 * Passes with a longer gap stay separate (come back, then scan out again on the next one).
 * Only approved passes (or emergency ones, approved at once) join — a request still waiting
 * does not count until it is accepted.
 */
import { PERMISSION_MINUTES } from "./faculty-window";

export const JOIN_GAP_MINUTES = 15;

const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;

export type WindowPass = {
  id: string;
  requestType?: string | null;
  type?: string | null;
  status?: string | null;
  exitDate?: Date | string | null;
  endDate?: Date | string | null;
  expectedExit?: Date | string | null;
  expectedReturn?: Date | string | null;
};

const d = (v: Date | string | null | undefined) => (v ? new Date(v) : null);

/** Start of the IST day of `at` */
function istDayStart(at: Date): Date {
  const ist = new Date(at.getTime() + IST_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_MS);
}

/**
 * The time a pass covers. 1-Hour: the hour (Entry: the hour before the arrival). Half-Day / OD:
 * their times. Full / Multiple-Day CL: whole days. null = no times (older passes).
 */
export function passWindow(p: WindowPass): { start: Date; end: Date } | null {
  const exit = d(p.expectedExit);
  const back = d(p.expectedReturn);
  if (p.requestType === "FULL_DAY_CL" || p.requestType === "MULTI_DAY_CL") {
    const first = d(p.exitDate);
    if (!first) return null;
    const last = d(p.endDate) ?? first;
    return { start: istDayStart(first), end: new Date(istDayStart(last).getTime() + DAY_MS) };
  }
  if (p.requestType === "ONE_HOUR") {
    if (!exit) return null;
    if (p.type === "ENTRY") return { start: new Date(exit.getTime() - PERMISSION_MINUTES * 60_000), end: exit };
    return { start: exit, end: back ?? new Date(exit.getTime() + PERMISSION_MINUTES * 60_000) };
  }
  if (exit && back && back > exit) return { start: exit, end: back };
  return null;
}

/** Same direction: exit-type passes (including leave) join each other; arrivals join arrivals */
const direction = (p: WindowPass) => (p.type === "ENTRY" ? "ENTRY" : "EXIT");

/**
 * The trip `anchorId` belongs to: passes of the same direction joined by time (sorted by start).
 * Always contains the anchor (alone when nothing joins it).
 */
export function tripAround<T extends WindowPass>(passes: T[], anchorId: string): T[] {
  const anchor = passes.find((p) => p.id === anchorId);
  if (!anchor) return [];
  const aw = passWindow(anchor);
  if (!aw) return [anchor];
  const list = passes
    .filter((p) => direction(p) === direction(anchor))
    .map((p) => ({ p, w: passWindow(p) }))
    .filter((x): x is { p: T; w: { start: Date; end: Date } } => !!x.w)
    .sort((a, b) => a.w.start.getTime() - b.w.start.getTime());
  // Walk the joined groups; return the one with the anchor
  const gap = JOIN_GAP_MINUTES * 60_000;
  let group: T[] = [];
  let groupEnd = -Infinity;
  for (const x of list) {
    if (group.length && x.w.start.getTime() > groupEnd + gap) {
      if (group.some((p) => p.id === anchorId)) return group;
      group = [];
      groupEnd = -Infinity;
    }
    group.push(x.p);
    groupEnd = Math.max(groupEnd, x.w.end.getTime());
  }
  return group.some((p) => p.id === anchorId) ? group : [anchor];
}

/** The pass of a trip that ends last (it carries the return time and any over time) */
export function lastOfTrip<T extends WindowPass>(trip: T[]): T | null {
  let best: T | null = null;
  let bestEnd = -Infinity;
  for (const p of trip) {
    const end = passWindow(p)?.end.getTime() ?? -Infinity;
    if (!best || end >= bestEnd) {
      best = p;
      bestEnd = end;
    }
  }
  return best;
}

/** An open pass that already covers ALL of this time (a new pass inside it would add nothing) */
export function coveringPass<T extends WindowPass>(passes: T[], win: { start: Date; end: Date }, dir: "EXIT" | "ENTRY"): T | null {
  for (const p of passes) {
    if (direction(p) !== dir && !(p.requestType === "FULL_DAY_CL" || p.requestType === "MULTI_DAY_CL")) continue;
    const w = passWindow(p);
    if (w && w.start.getTime() <= win.start.getTime() && w.end.getTime() >= win.end.getTime()) return p;
  }
  return null;
}

/**
 * A pass they already hold whose time overlaps the new one (any direction; leave covers whole days).
 * Not allowed: a new pass starts at or after the end of the one before (touching is fine, and then
 * both share one gate scan) or ends at or before the start of the next.
 */
export function overlappingPass<T extends WindowPass>(passes: T[], win: { start: Date; end: Date }): T | null {
  for (const p of passes) {
    const w = passWindow(p);
    if (w && w.start.getTime() < win.end.getTime() && win.start.getTime() < w.end.getTime()) return p;
  }
  return null;
}
