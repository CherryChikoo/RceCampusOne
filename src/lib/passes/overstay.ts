/**
 * Over time on a faculty 1-Hour Permission or Half-Day CL — what the pass became and why (server only).
 * The rule itself is in overstay-rule.ts.
 *
 * One row per pass that ran over: the type it was, what it became (a second hour, or a
 * Half-Day CL), the minutes and the reason — and, if the HOD undid it, who and why. A
 * Half-Day / Full-Day also changes the pass itself (type Half-Day CL 0.5 day, or Full-Day CL 1 day),
 * so every book and count follows; a second hour keeps the type and counts as 2 passes.
 *
 * Settled at the return scan / "Mark In" (inside the same save), or — not back by college
 * closing — by the regular clean-up (autoExpireOutdatedPermissions). The table is made by the
 * server itself the first time it is needed (like pass_raised_by): nobody runs any SQL.
 */
import { prisma } from "@/lib/db/prisma";
import { allowPassChange } from "@/lib/db/pass-change";
import type { Prisma } from "@prisma/client";
import { istDateString, istDateToInstant } from "@/lib/time/ist";
import type { HalfDayTimings } from "./faculty-window";
import { lastOfTrip, tripAround } from "./faculty-trips";
import { hourDueAt, istTimeOn, overstayOf, overstayReason, permissionWeight, type OverstayCalc, type OverstayOutcome } from "./overstay-rule";

export type OverstayInfo = {
  outcome: OverstayOutcome;
  originalType: string;
  session: "MORNING" | "AFTERNOON" | null;
  lateMinutes: number;
  minutesOut: number;
  reason: string;
  at: string;
  undone: { at: string; by: string; reason: string } | null;
};

const SQL = [
  `CREATE TABLE IF NOT EXISTS "pass_overstay" (
    "permission_id" TEXT NOT NULL,
    "faculty_id" TEXT,
    "original_type" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "session" TEXT,
    "late_minutes" INTEGER NOT NULL,
    "minutes_out" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMP(3),
    "undone_by_name" TEXT,
    "undone_reason" TEXT,
    CONSTRAINT "pass_overstay_pkey" PRIMARY KEY ("permission_id"),
    CONSTRAINT "pass_overstay_permission_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "pass_overstay_faculty_idx" ON "pass_overstay"("faculty_id", "created_at" DESC)`,
  // Only the server reads it (never the browser's database key)
  `ALTER TABLE "pass_overstay" ENABLE ROW LEVEL SECURITY`,
];

let ready: Promise<boolean> | null = null;

/** Makes sure the table exists (once per server copy; tried again later if it failed). true = ready to use. */
export function ensureOverstayTable(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try {
        const rows = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'pass_overstay') AS ok`
        );
        if (rows[0]?.ok) return true;
      } catch {
        // fall through to the setup steps
      }
      let ok = true;
      for (const sql of SQL) {
        try {
          await prisma.$executeRawUnsafe(sql);
        } catch (err) {
          ok = false;
          console.warn("[overstay] setup step failed:", (err as Error)?.message);
        }
      }
      if (!ok) ready = null;
      return ok;
    })().catch(() => {
      ready = null;
      return false;
    });
  }
  return ready;
}

type PassForOverstay = {
  id: string;
  facultyId: string | null;
  studentId?: string | null;
  requestType: string | null;
  type: string;
  destination?: string | null;
  expectedExit: Date | null;
  expectedReturn: Date | null;
};

/**
 * Inside the save of a return / arrival: works out whether the 1-Hour Permission ran over and,
 * if so, records it (a Half-Day also changes the pass). Returns what it became, or null when
 * it stayed one hour, is not a faculty 1-Hour Permission, or was already settled.
 * Call ensureOverstayTable() BEFORE the transaction starts (making the table inside it could wait on its own locks),
 * and only call this when it returned true. Runs in a savepoint: if it fails, the gate save still goes through
 * (the pass just is not changed) — a guard's scan is never blocked by this.
 */
export async function applyOverstay(
  tx: Prisma.TransactionClient,
  p: PassForOverstay,
  at: Date,
  timings: HalfDayTimings,
  /** Already worked out (a Half-Day CL left early at the exit scan); otherwise from `at` */
  precomputed?: OverstayCalc | null
): Promise<OverstayCalc | null> {
  if (!p.facultyId || p.studentId || (p.requestType !== "ONE_HOUR" && p.requestType !== "HALF_DAY_CL")) return null;
  const calc = precomputed ?? overstayOf(p, at, timings);
  if (!calc) return null;
  await tx.$executeRawUnsafe(`SAVEPOINT pass_overstay_sp`);
  try {
    const inserted = await tx.$queryRaw<{ permission_id: string }[]>`INSERT INTO "pass_overstay"
      ("permission_id", "faculty_id", "original_type", "outcome", "session", "late_minutes", "minutes_out", "reason")
      VALUES (${p.id}, ${p.facultyId}, ${p.requestType}, ${calc.outcome}, ${calc.session}, ${calc.lateMinutes}, ${calc.minutesOut}, ${overstayReason(p, calc)})
      ON CONFLICT ("permission_id") DO NOTHING RETURNING "permission_id"`;
    // The pass's type changes: a portal workflow change, kept in the pass's change history
    if (inserted.length && (calc.outcome === "HALF_DAY" || calc.outcome === "FULL_DAY")) {
      await allowPassChange(tx, `Over time: ${p.requestType} became ${calc.outcome === "HALF_DAY" ? "Half-Day CL" : "Full-Day CL"} (${calc.lateMinutes} min late)`);
    }
    if (inserted.length && calc.outcome === "HALF_DAY") {
      await tx.permission.update({ where: { id: p.id }, data: { requestType: "HALF_DAY_CL", numberOfDays: 0.5 } });
    }
    if (inserted.length && calc.outcome === "FULL_DAY") {
      await tx.permission.update({ where: { id: p.id }, data: { requestType: "FULL_DAY_CL", numberOfDays: 1 } });
    }
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT pass_overstay_sp`);
    return inserted.length ? calc : null;
  } catch (err) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT pass_overstay_sp`);
    console.warn("[overstay] not saved:", (err as Error)?.message);
    return null;
  }
}

type Row = {
  permission_id: string;
  original_type: string;
  outcome: string;
  session: string | null;
  late_minutes: number;
  minutes_out: number;
  reason: string;
  created_at: Date;
  undone_at: Date | null;
  undone_by_name: string | null;
  undone_reason: string | null;
};

const toInfo = (r: Row): OverstayInfo => ({
  outcome: r.outcome === "HALF_DAY" || r.outcome === "FULL_DAY" ? r.outcome : "TWO_HOURS",
  originalType: r.original_type,
  session: r.session === "MORNING" || r.session === "AFTERNOON" ? r.session : null,
  lateMinutes: r.late_minutes,
  minutesOut: r.minutes_out,
  reason: r.reason,
  at: new Date(r.created_at).toISOString(),
  undone: r.undone_at ? { at: new Date(r.undone_at).toISOString(), by: r.undone_by_name ?? "", reason: r.undone_reason ?? "" } : null,
});

/** Postgres "relation does not exist" (the table is made on the first over-time pass) */
function isMissingTable(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string }; message?: string } | null;
  return e?.meta?.code === "42P01" || e?.code === "42P01" || /does not exist/i.test(e?.message ?? "");
}

/** What these passes became (only the ones that ran over are in the map). Never throws. */
export async function overstaysFor(permissionIds: string[]): Promise<Map<string, OverstayInfo>> {
  const ids = [...new Set(permissionIds.filter(Boolean))];
  const map = new Map<string, OverstayInfo>();
  if (!ids.length) return map;
  // Made once per server copy (a quick check after that); not ready = nothing ran over
  if (!(await ensureOverstayTable())) return map;
  try {
    const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM "pass_overstay" WHERE "permission_id" = ANY(${ids}::text[])`;
    for (const r of rows) map.set(r.permission_id, toInfo(r));
  } catch (err) {
    if (!isMissingTable(err)) console.warn("[overstay] lookup failed:", (err as Error)?.message);
  }
  return map;
}

/** Adds `overstay` (or null) to each row that has an id */
export async function withOverstay<T extends { id: string }>(rows: T[]): Promise<(T & { overstay: OverstayInfo | null })[]> {
  const map = await overstaysFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, overstay: map.get(r.id) ?? null }));
}

/** HOD (or the approver) takes it back: the pass is its original type again, with who and why kept */
export async function undoOverstayRow(tx: Prisma.TransactionClient, permissionId: string, byName: string, reason: string): Promise<OverstayInfo | null> {
  const rows = await tx.$queryRaw<Row[]>`UPDATE "pass_overstay" SET "undone_at" = now(), "undone_by_name" = ${byName}, "undone_reason" = ${reason}
    WHERE "permission_id" = ${permissionId} AND "undone_at" IS NULL RETURNING *`;
  const row = rows[0];
  if (!row) return null;
  if (row.outcome !== "TWO_HOURS") {
    await allowPassChange(tx, `Over time undone by ${byName}: ${reason}`);
    await tx.permission.update({ where: { id: permissionId }, data: { requestType: row.original_type, numberOfDays: row.original_type === "HALF_DAY_CL" ? 0.5 : 0 } });
  }
  return toInfo(row);
}

/**
 * This month's 1-Hour Permissions of a faculty member (one that ran into a second hour counts as
 * 2), Half-Day CLs and Full-Day CLs (converted ones included). Passes approved, used or in use.
 */
export async function facultyMonthUsage(facultyId: string, now: Date = new Date()) {
  const ym = istDateString(now).slice(0, 7);
  const start = istDateToInstant(`${ym}-01`);
  const [y, m] = ym.split("-").map(Number);
  const next = istDateToInstant(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`);
  const rows = await prisma.permission.findMany({
    where: {
      facultyId,
      studentId: null,
      exitDate: { gte: start, lt: next },
      status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
      requestType: { in: ["ONE_HOUR", "HALF_DAY_CL", "FULL_DAY_CL", "MULTI_DAY_CL", "OD"] },
    },
    select: { id: true, requestType: true },
  });
  const ov = await overstaysFor(rows.map((r) => r.id));
  let permissions = 0;
  let halfDays = 0;
  let fullDays = 0;
  let converted = 0;
  let multiDays = 0;
  let ods = 0;
  for (const r of rows) {
    if (r.requestType === "MULTI_DAY_CL") {
      multiDays += 1;
      continue;
    }
    if (r.requestType === "OD") {
      ods += 1;
      continue;
    }
    const o = ov.get(r.id);
    if (o && !o.undone && o.outcome !== "TWO_HOURS") converted += 1;
    if (r.requestType === "ONE_HOUR") permissions += permissionWeight(o ? { outcome: o.outcome, undone: !!o.undone } : null);
    else if (r.requestType === "HALF_DAY_CL") halfDays += 1;
    else fullDays += 1;
  }
  return { permissions, halfDays, fullDays, multiDays, ods, converted };
}

/**
 * 1-Hour Permissions / Half-Day CLs still out after college closed (not back, no "Mark In"): counted up to
 * closing and settled now. Runs with the regular clean-up (every few minutes at most, and nightly).
 * Returns the passes that changed (for the alerts).
 */
export async function settleOpenOverstays(timings: HalfDayTimings): Promise<string[]> {
  const now = new Date();
  const open = await prisma.permission.findMany({
    where: {
      requestType: { in: ["ONE_HOUR", "HALF_DAY_CL"] },
      facultyId: { not: null },
      studentId: null,
      type: { not: "ENTRY" },
      status: "EXITED",
      exitDate: { gte: new Date(now.getTime() - 7 * 86_400_000) },
      expectedReturn: { not: null, lt: now },
    },
    select: { id: true, facultyId: true, studentId: true, requestType: true, type: true, destination: true, expectedExit: true, expectedReturn: true },
    take: 200,
  });
  const closed = open.filter((p) => {
    const due = hourDueAt(p);
    const close = due ? istTimeOn(due, timings.afternoonEnd) : null;
    return !!close && close.getTime() < now.getTime() && overstayOf(p, now, timings);
  });
  if (!closed.length) return [];
  if (!(await ensureOverstayTable())) return [];
  // A pass joined with a later one (one trip): only the last pass of the trip can run over
  const facultyIds = [...new Set(closed.map((p) => p.facultyId!).filter(Boolean))];
  const outAll = await prisma.permission.findMany({
    where: { facultyId: { in: facultyIds }, studentId: null, status: "EXITED", type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } },
    select: { id: true, facultyId: true, requestType: true, type: true, exitDate: true, endDate: true, expectedExit: true, expectedReturn: true },
    take: 1000,
  });
  const notLast = new Set<string>();
  for (const p of closed) {
    const trip = tripAround(outAll.filter((x) => x.facultyId === p.facultyId), p.id);
    const last = lastOfTrip(trip);
    if (last && last.id !== p.id) notLast.add(p.id);
  }
  const done = await overstaysFor(closed.map((p) => p.id));
  const changed: string[] = [];
  for (const p of closed) {
    if (done.has(p.id) || notLast.has(p.id)) continue;
    try {
      const calc = await prisma.$transaction((tx) => applyOverstay(tx, p, now, timings));
      if (calc) changed.push(p.id);
    } catch (err) {
      console.warn("[overstay] settle failed:", (err as Error)?.message);
    }
  }
  return changed;
}
