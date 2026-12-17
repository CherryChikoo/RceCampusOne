import type { Prisma, PrismaClient } from "@prisma/client";
import { OPEN_TRIP_WHERE } from "./return-scan";

type Db = PrismaClient | Prisma.TransactionClient;
type Owner = { studentId?: string | null; facultyId?: string | null };

/**
 * A trip (faculty / outing pass scanned out, no return yet) is over once the
 * same person goes through the gate again: they were back on campus, even if
 * they came back on another pass (e.g. after being changed between day scholar
 * and hosteller). Such passes are completed, so they no longer block new
 * requests or show as "out" / "Delayed return". The books still show when the
 * person came back (their next gate scan).
 */
async function completeTrips(db: Db, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  await db.qrCredential.updateMany({ where: { permissionId: { in: ids } }, data: { usedForEntry: true, active: false } });
  const done = await db.permission.updateMany({ where: { id: { in: ids }, status: "EXITED" }, data: { status: "COMPLETED" } });
  return done.count;
}

/**
 * At a gate scan (exit or entry): the person's other open trips are over.
 * `exceptPermissionId` = the pass being scanned now (it may itself become a trip) — or all the
 * passes of a faculty trip scanned together (they go out as one).
 */
export async function closeSupersededTrips(db: Db, owner: Owner, exceptPermissionId?: string | string[]): Promise<number> {
  const ownerWhere = owner.studentId ? { studentId: owner.studentId } : owner.facultyId ? { facultyId: owner.facultyId } : null;
  if (!ownerWhere) return 0;
  const open = await db.permission.findMany({
    where: {
      ...ownerWhere,
      ...OPEN_TRIP_WHERE,
      ...(Array.isArray(exceptPermissionId)
        ? exceptPermissionId.length
          ? { id: { notIn: exceptPermissionId } }
          : {}
        : exceptPermissionId
        ? { id: { not: exceptPermissionId } }
        : {}),
    },
    select: { id: true },
  });
  return completeTrips(db, open.map((p) => p.id));
}

/**
 * Open trips whose person has gone through the gate again since — e.g. trips
 * left open before this rule existed. All of them (pass cleanup, nightly cron),
 * or one person's (checked right before they request a new pass).
 */
export async function closeAllSupersededTrips(db: Db, owner?: Owner): Promise<number> {
  const ownerWhere = owner?.studentId ? { studentId: owner.studentId } : owner?.facultyId ? { facultyId: owner.facultyId } : {};
  const open = await db.permission.findMany({
    where: { ...ownerWhere, ...OPEN_TRIP_WHERE },
    take: 500,
    select: {
      id: true,
      studentId: true,
      facultyId: true,
      movements: { where: { type: "EXIT" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
    },
  });
  const withExit = open.filter((p) => p.movements[0]?.createdAt);
  if (!withExit.length) return 0;
  // One query for every person's later gate scans (instead of one lookup per open trip)
  const studentIds = [...new Set(withExit.flatMap((p) => (p.studentId ? [p.studentId] : [])))];
  const facultyIds = [...new Set(withExit.flatMap((p) => (!p.studentId && p.facultyId ? [p.facultyId] : [])))];
  const earliest = withExit.reduce((min, p) => (p.movements[0].createdAt < min ? p.movements[0].createdAt : min), withExit[0].movements[0].createdAt);
  const scans = await db.movement.findMany({
    where: {
      createdAt: { gt: earliest },
      OR: [...(studentIds.length ? [{ studentId: { in: studentIds } }] : []), ...(facultyIds.length ? [{ facultyId: { in: facultyIds } }] : [])],
    },
    select: { studentId: true, facultyId: true, createdAt: true, permissionId: true },
  });
  const byPerson = new Map<string, { createdAt: Date; permissionId: string | null }[]>();
  for (const m of scans) {
    const key = m.studentId ? `s:${m.studentId}` : m.facultyId ? `f:${m.facultyId}` : null;
    if (!key) continue;
    const list = byPerson.get(key);
    if (list) list.push(m);
    else byPerson.set(key, [m]);
  }
  const superseded: string[] = [];
  for (const p of withExit) {
    const exitAt = p.movements[0].createdAt;
    const list = byPerson.get(p.studentId ? `s:${p.studentId}` : `f:${p.facultyId}`);
    if (list?.some((m) => m.createdAt > exitAt && m.permissionId !== p.id)) superseded.push(p.id);
  }
  return completeTrips(db, superseded);
}
