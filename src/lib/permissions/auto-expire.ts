import { prisma } from "@/lib/db/prisma";
import { istStartOfDay } from "@/lib/time/ist";
import { closeAllSupersededTrips } from "@/lib/passes/close-trips";
import { settleOpenOverstays } from "@/lib/passes/overstay";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { notifyOverstay } from "@/lib/realtime/notify";

let lastRunTime = 0;

/** Full / Multiple-Day CL: leave (scanned only if they leave from college, never a return) */
const LEAVE_TYPES = ["FULL_DAY_CL", "MULTI_DAY_CL"] as const;

/** A faculty leave whose last day has not ended yet */
const runningLeave = (today: Date) => ({
  facultyId: { not: null },
  requestType: { in: [...LEAVE_TYPES] },
  OR: [{ endDate: { gte: today } }, { endDate: null, exitDate: { gte: today } }],
});
// Opportunistic cleanup from request handlers, at most every 5 minutes per
// instance. Correctness does not depend on it: QR expiry and pass dates are
// re-checked at scan time, and the nightly cron does the full sweep.
const THROTTLE_INTERVAL_MS = 5 * 60_000;

let claimTableReady: Promise<boolean> | null = null;

/** Tiny one-row table that remembers when the sweep last ran (self-created, like the other helper tables) */
function ensureClaimTable(): Promise<boolean> {
  if (!claimTableReady) {
    claimTableReady = (async () => {
      try {
        // Already set up (the usual case): one quick look, no table changes
        const rows = await prisma.$queryRaw<{ rls: boolean }[]>`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = to_regclass('public.auto_expire_run')`;
        if (rows[0]?.rls) return true;
        await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "auto_expire_run" ("id" text PRIMARY KEY, "last_run" timestamptz NOT NULL DEFAULT 'epoch')`);
        await prisma.$executeRawUnsafe(`ALTER TABLE "auto_expire_run" ENABLE ROW LEVEL SECURITY`);
        await prisma.$executeRawUnsafe(`INSERT INTO "auto_expire_run" ("id") VALUES ('sweep') ON CONFLICT ("id") DO NOTHING`);
        return true;
      } catch (err: any) {
        console.warn("[autoExpire] claim table setup failed:", err?.message);
        claimTableReady = null;
        return false;
      }
    })();
  }
  return claimTableReady;
}

/** True for exactly one caller across ALL server instances per interval (atomic UPDATE); false = someone else ran it lately or the table is missing */
async function claimSweep(): Promise<boolean> {
  try {
    if (!(await ensureClaimTable())) return false;
    const rows = await prisma.$queryRaw<{ id: string }[]>`UPDATE "auto_expire_run" SET "last_run" = now()
      WHERE "id" = 'sweep' AND "last_run" < now() - interval '5 minutes' RETURNING "id"`;
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Automatically expires outdated permissions and QR credentials.
 *
 * Rules (all day boundaries are IST):
 * 1. An APPROVED pass whose QR validity window (expiresAt) has passed is EXPIRED.
 * 2. A PENDING or un-used APPROVED pass whose scheduled date (exitDate) is before
 *    today is EXPIRED. Advance requests for future dates are left alone.
 */
export async function autoExpireOutdatedPermissions(force: boolean = false) {
  const now = Date.now();
  if (!force && now - lastRunTime < THROTTLE_INTERVAL_MS) {
    return { skipped: true };
  }
  lastRunTime = now;
  // Across all instances: only one of them runs the sweep per 5 minutes (a forced run always goes)
  if (!force && !(await claimSweep())) return { skipped: true };

  try {
    const nowDate = new Date();
    const today = istStartOfDay(nowDate);

    // 0. Leave (Full / Multiple-Day CL) approved and never scanned (not in college that day, or a
    //    future leave): once its last day is over the leave was taken — Completed, never "Expired"
    const leaveDone = await prisma.permission.findMany({
      where: {
        status: "APPROVED",
        facultyId: { not: null },
        requestType: { in: [...LEAVE_TYPES] },
        OR: [{ endDate: { lt: today } }, { endDate: null, exitDate: { lt: today } }],
      },
      select: { id: true },
    });
    if (leaveDone.length) {
      const ids = leaveDone.map((p) => p.id);
      await prisma.$transaction([
        prisma.permission.updateMany({ where: { id: { in: ids }, status: "APPROVED" }, data: { status: "COMPLETED" } }),
        prisma.qrCredential.updateMany({ where: { permissionId: { in: ids } }, data: { active: false } }),
      ]);
    }

    // 1. QR validity window ended
    const expiredQrs = await prisma.qrCredential.findMany({
      where: { active: true, expiresAt: { lt: nowDate } },
      select: { id: true, permissionId: true },
    });

    let expiredByTimeLimit = 0;
    if (expiredQrs.length > 0) {
      const [updatedPerms] = await prisma.$transaction([
        prisma.permission.updateMany({
          // (a leave still running is never expired here: an older QR may end on its first day)
          where: { id: { in: expiredQrs.map((q) => q.permissionId) }, status: "APPROVED", NOT: runningLeave(today) },
          data: { status: "EXPIRED" },
        }),
        prisma.qrCredential.updateMany({
          where: { id: { in: expiredQrs.map((q) => q.id) } },
          data: { active: false },
        }),
      ]);
      expiredByTimeLimit = updatedPerms.count;
    }

    // 2. Scheduled day is over
    const [expiredByDayEnd] = await prisma.$transaction([
      prisma.permission.updateMany({
        // Faculty passes over several days (leave, OD) run until their last day
        // (an approved emergency pass has no time limit: it waits until used or cancelled)
        where: { status: { in: ["PENDING", "APPROVED"] }, exitDate: { lt: today }, NOT: [{ facultyId: { not: null }, endDate: { gte: today } }, { status: "APPROVED", approvalMode: "EMERGENCY" }] },
        data: { status: "EXPIRED" },
      }),
      prisma.qrCredential.updateMany({
        where: { active: true, usedForExit: false, usedForEntry: false, permission: { exitDate: { lt: today }, NOT: [{ facultyId: { not: null }, endDate: { gte: today } }, { status: "APPROVED", approvalMode: "EMERGENCY" }] } },
        data: { active: false },
      }),
    ]);

    // 3. Trips the person has come back from on another pass (scanned at the gate since)
    const closedTrips = await closeAllSupersededTrips(prisma);

    // 4. Faculty 1-Hour Permissions not back by college closing: counted up to closing (a second hour or a Half-Day CL)
    let overstays = 0;
    try {
      const changed = await settleOpenOverstays(await getHalfDayTimings());
      for (const id of changed) notifyOverstay(id);
      overstays = changed.length;
    } catch (err: any) {
      console.warn("[autoExpire] over-time settle failed:", err?.message);
    }

    return { success: true, expiredByTimeLimit, expiredByDayEnd: expiredByDayEnd.count, closedTrips, overstays };
  } catch (error: any) {
    console.error("[autoExpireOutdatedPermissions Error]", error?.message);
    return { success: false, error: "Auto-expire failed" };
  }
}

type ActivePassOwner = { studentId: string } | { facultyId: string };

async function resolveActivePass(owner: ActivePassOwner, withApproverNames: boolean) {
  const now = new Date();
  const today = istStartOfDay(now);

  const existingActive = await prisma.permission.findFirst({
    where: { ...owner, status: { in: ["PENDING", "APPROVED"] } },
    include: {
      qr: true,
      ...(withApproverNames
        ? {
            approval: {
              include: {
                faculty: { select: { profile: { select: { name: true } } } },
                warden: { select: { profile: { select: { name: true } } } },
              },
            },
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
  });

  if (!existingActive) return null;

  const qrEnded =
    existingActive.status === "APPROVED" &&
    existingActive.qr &&
    (!existingActive.qr.active || existingActive.qr.expiresAt <= now);
  // Faculty passes over several days (leave, OD) run until their last day
  const lastDay = existingActive.facultyId ? existingActive.endDate ?? existingActive.exitDate : existingActive.exitDate;
  const dayEnded = lastDay < today;
  // An approved leave that is over was taken (Completed), never "Expired"
  const leaveTaken =
    existingActive.status === "APPROVED" && !!existingActive.facultyId && LEAVE_TYPES.includes(existingActive.requestType as (typeof LEAVE_TYPES)[number]);

  if (qrEnded || dayEnded) {
    await prisma.$transaction([
      prisma.permission.updateMany({
        where: { id: existingActive.id, status: { in: ["PENDING", "APPROVED"] } },
        data: { status: leaveTaken ? "COMPLETED" : "EXPIRED" },
      }),
      prisma.qrCredential.updateMany({
        where: { permissionId: existingActive.id },
        data: { active: false },
      }),
    ]);
    return null;
  }

  return existingActive;
}

/**
 * Returns the student's current PENDING/APPROVED pass, expiring it first if its
 * time window or scheduled day has ended (so students are never falsely blocked).
 */
export async function resolveStudentActivePass(studentId: string) {
  return resolveActivePass({ studentId }, true) as Promise<any>;
}

/** Same as resolveStudentActivePass, for faculty passes. */
/**
 * A faculty member may hold several passes: ends every one of theirs whose QR or last day is over
 * (leave taken = Completed, anything else = Expired) — before a new request is checked.
 */
export async function expireStaleFacultyPasses(facultyId: string) {
  const now = new Date();
  const today = istStartOfDay(now);
  const open = await prisma.permission.findMany({
    where: { facultyId, status: { in: ["PENDING", "APPROVED"] } },
    select: { id: true, status: true, requestType: true, approvalMode: true, exitDate: true, endDate: true, qr: { select: { active: true, expiresAt: true } } },
    take: 100,
  });
  const done: string[] = [];
  const expired: string[] = [];
  for (const p of open) {
    const qrEnded = p.status === "APPROVED" && p.qr && (!p.qr.active || p.qr.expiresAt <= now);
    const dayEnded = (p.endDate ?? p.exitDate) < today && !(p.status === "APPROVED" && p.approvalMode === "EMERGENCY");
    if (!qrEnded && !dayEnded) continue;
    const leaveTaken = p.status === "APPROVED" && LEAVE_TYPES.includes(p.requestType as (typeof LEAVE_TYPES)[number]);
    (leaveTaken ? done : expired).push(p.id);
  }
  if (!done.length && !expired.length) return;
  await prisma.$transaction([
    prisma.permission.updateMany({ where: { id: { in: done }, status: "APPROVED" }, data: { status: "COMPLETED" } }),
    prisma.permission.updateMany({ where: { id: { in: expired }, status: { in: ["PENDING", "APPROVED"] } }, data: { status: "EXPIRED" } }),
    prisma.qrCredential.updateMany({ where: { permissionId: { in: [...done, ...expired] } }, data: { active: false } }),
  ]);
}

export async function resolveFacultyActivePass(facultyId: string) {
  return resolveActivePass({ facultyId }, false) as Promise<any>;
}
