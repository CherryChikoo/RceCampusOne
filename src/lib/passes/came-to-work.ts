/**
 * "Came to work" on a leave day (pure; client-safe). The leave ends at the gate's entry scan, and
 * the time until then is still a pass, by the same rule as running over a pass:
 * - within 5 minutes of the college start: no pass at all (the leave is cancelled)
 * - up to 1 hour 5 minutes late: a 1-Hour Permission (coming in late)
 * - by the afternoon start (+5 minutes): a Half-Day CL (the morning off)
 * - later: the Full-Day CL stays
 */
import { OVERSTAY_GRACE_MINUTES, istTimeOn } from "./overstay-rule";
import { PERMISSION_MINUTES, type HalfDayTimings } from "./faculty-window";

export type CameToWorkOutcome = "NONE" | "ONE_HOUR" | "HALF_DAY_CL" | "FULL_DAY_CL";

export function cameToWorkOutcome(arrival: Date, t: HalfDayTimings): { outcome: CameToWorkOutcome; lateMinutes: number } {
  const start = istTimeOn(arrival, t.morningStart);
  const afternoon = istTimeOn(arrival, t.afternoonStart);
  const late = start ? Math.max(0, Math.floor((arrival.getTime() - start.getTime()) / 60_000)) : 0;
  if (late <= OVERSTAY_GRACE_MINUTES) return { outcome: "NONE", lateMinutes: late };
  if (late <= PERMISSION_MINUTES + OVERSTAY_GRACE_MINUTES) return { outcome: "ONE_HOUR", lateMinutes: late };
  if (afternoon && arrival.getTime() <= afternoon.getTime() + OVERSTAY_GRACE_MINUTES * 60_000) return { outcome: "HALF_DAY_CL", lateMinutes: late };
  return { outcome: "FULL_DAY_CL", lateMinutes: late };
}

export const CAME_TO_WORK_LABEL: Record<CameToWorkOutcome, string> = {
  NONE: "Leave cancelled (on time)",
  ONE_HOUR: "1-Hour Permission",
  HALF_DAY_CL: "Half-Day CL",
  FULL_DAY_CL: "Full-Day CL (stays)",
};
