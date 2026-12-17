/**
 * Half-Day CL session timings (one row, id "default", edited by Admin).
 * Works with the defaults when the table is missing (SQL not run yet).
 * Plain SQL, so it needs no regenerated Prisma client.
 */
import { prisma } from "@/lib/db/prisma";
import { DEFAULT_HALF_DAY_TIMINGS, type HalfDayTimings } from "@/lib/passes/faculty-window";

// Kept in memory for a minute: the timings change a few times a year, but are read on many requests.
// Saving them (below) clears the copy on this instance; other instances catch up within the minute.
const CACHE_MS = 60_000;
let cached: { value: HalfDayTimings; at: number } | null = null;

export async function getHalfDayTimings(): Promise<HalfDayTimings> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const value = await readHalfDayTimings();
  cached = { value, at: Date.now() };
  return value;
}

async function readHalfDayTimings(): Promise<HalfDayTimings> {
  try {
    const rows = await prisma.$queryRaw<
      { morning_start: string; morning_end: string; afternoon_start: string; afternoon_end: string }[]
    >`SELECT morning_start, morning_end, afternoon_start, afternoon_end FROM faculty_pass_config WHERE id = 'default' LIMIT 1`;
    const row = rows[0];
    if (!row) return DEFAULT_HALF_DAY_TIMINGS;
    return {
      morningStart: row.morning_start,
      morningEnd: row.morning_end,
      afternoonStart: row.afternoon_start,
      afternoonEnd: row.afternoon_end,
    };
  } catch {
    return DEFAULT_HALF_DAY_TIMINGS;
  }
}

/** Saves the timings (Admin). Returns false when the table does not exist yet. */
export async function saveHalfDayTimings(v: HalfDayTimings): Promise<boolean> {
  try {
    await prisma.$executeRaw`
      INSERT INTO faculty_pass_config (id, morning_start, morning_end, afternoon_start, afternoon_end, updated_at)
      VALUES ('default', ${v.morningStart}, ${v.morningEnd}, ${v.afternoonStart}, ${v.afternoonEnd}, now())
      ON CONFLICT (id) DO UPDATE SET morning_start = EXCLUDED.morning_start, morning_end = EXCLUDED.morning_end,
        afternoon_start = EXCLUDED.afternoon_start, afternoon_end = EXCLUDED.afternoon_end, updated_at = now()`;
    cached = null;
    return true;
  } catch {
    return false;
  }
}
