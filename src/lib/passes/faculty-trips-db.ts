/**
 * Several faculty passes at once — the database side (server only). Rules: faculty-trips.ts.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { collegeHoursOf, facultyNeedsReturn, facultyWindowText, type HalfDayTimings } from "./faculty-window";
import { lastOfTrip, overlappingPass, passWindow, tripAround } from "./faculty-trips";

type Db = PrismaClient | Prisma.TransactionClient;

export const TRIP_SELECT = {
  id: true,
  facultyId: true,
  studentId: true,
  requestType: true,
  type: true,
  status: true,
  destination: true,
  exitDate: true,
  endDate: true,
  expectedExit: true,
  expectedReturn: true,
  qr: { select: { id: true, active: true, usedForExit: true, usedForEntry: true, expiresAt: true } },
} satisfies Prisma.PermissionSelect;

export type TripPass = Prisma.PermissionGetPayload<{ select: typeof TRIP_SELECT }>;

/** Serialises trip changes of one faculty member (gate scans, Mark In, a pass joining a trip) */
export async function lockFacultyTrip(tx: Prisma.TransactionClient, facultyId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"faculty-trip:" + facultyId}))`;
}

const recent = () => new Date(Date.now() - 8 * 86_400_000);

/**
 * The passes going through the gate together with `anchor` (the anchor first, then the others).
 * - "EXIT": approved exit-type passes not used yet, whose day has started
 * - "RETURN": passes they are out on (no return yet)
 * - "ARRIVE": approved arrival passes not used yet, whose day has started
 */
export async function facultyTrip(db: Db, anchor: TripPass, mode: "EXIT" | "RETURN" | "ARRIVE"): Promise<TripPass[]> {
  if (!anchor.facultyId || anchor.studentId) return [anchor];
  const now = new Date();
  const others = await db.permission.findMany({
    where: {
      facultyId: anchor.facultyId,
      studentId: null,
      id: { not: anchor.id },
      exitDate: { gte: recent(), lte: now },
      ...(mode === "RETURN"
        ? { status: "EXITED", type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } }
        : {
            status: "APPROVED",
            type: mode === "ARRIVE" ? "ENTRY" : { not: "ENTRY" },
            qr: { active: true, usedForExit: false, usedForEntry: false, expiresAt: { gt: now } },
          }),
    },
    select: TRIP_SELECT,
    take: 20,
  });
  // Going out: a pass of theirs whose planned time is already over (never used) does not go with this
  // scan — it stays unused and ends at the day's end, not counted
  const live = mode === "EXIT" ? others.filter((o) => (passWindow(o)?.end.getTime() ?? Infinity) > now.getTime()) : others;
  if (!live.length) return [anchor];
  const trip = tripAround([anchor, ...live], anchor.id);
  return [anchor, ...trip.filter((p) => p.id !== anchor.id)];
}

/**
 * A new pass for a faculty member: refused when one of their open passes (waiting, approved or out)
 * overlaps any of its time (starting exactly when one ends is fine). Throws "COVERED:<label> (<time>)". Inside the request's save.
 */
export async function assertNotCovered(
  tx: Prisma.TransactionClient,
  facultyId: string,
  f: { requestType: string; passType: string; exitDate: Date; endDate: Date | null; expectedExit: Date | null; expectedReturn: Date | null }
) {
  const win = passWindow({ id: "new", requestType: f.requestType, type: f.passType, exitDate: f.exitDate, endDate: f.endDate, expectedExit: f.expectedExit, expectedReturn: f.expectedReturn });
  if (!win) return;
  const open = await tx.permission.findMany({
    where: {
      facultyId,
      studentId: null,
      OR: [{ status: { in: ["PENDING", "APPROVED"] } }, { status: "EXITED", movements: { none: { type: "ENTRY" } } }],
      exitDate: { gte: recent() },
    },
    select: { id: true, requestType: true, type: true, status: true, destination: true, exitDate: true, endDate: true, expectedExit: true, expectedReturn: true },
    take: 50,
  });
  const cover = overlappingPass(open, win);
  if (cover) {
    const when = facultyWindowText(cover) ?? new Date(cover.exitDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
    throw new Error(`COVERED:${passLabel(cover)} (${when})`);
  }
}

/** "1-Hour Permission" / "Half-Day CL" … */
export const passLabel = (p: { requestType?: string | null; type?: string | null }) =>
  facultyRequestTypeLabel(p.requestType) || (p.type === "ENTRY" ? "Entry pass" : "Gate pass");

/**
 * A faculty pass just approved (or made approved at once — emergency, raised by the HOD) while
 * the person is already OUT on a pass it joins by time: it is added to that trip with no new scan
 * (its exit is the trip's exit). If the trip now ends after college hours, nobody comes back to
 * scan: the whole trip is closed. Returns true when it joined. `timings`: got before the save.
 */
export async function joinOpenTrip(permissionId: string, timings: HalfDayTimings): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      const q = await tx.permission.findUnique({ where: { id: permissionId }, select: TRIP_SELECT });
      if (!q?.facultyId || q.studentId || q.status !== "APPROVED" || q.type === "ENTRY") return false;
      await lockFacultyTrip(tx, q.facultyId);
      const out = await tx.permission.findMany({
        where: {
          facultyId: q.facultyId,
          studentId: null,
          id: { not: q.id },
          status: "EXITED",
          type: { not: "ENTRY" },
          exitDate: { gte: recent() },
          movements: { none: { type: "ENTRY" } },
        },
        select: TRIP_SELECT,
        take: 20,
      });
      if (!out.length) return false;
      const trip = tripAround([q, ...out], q.id);
      const outIds = trip.filter((p) => p.id !== q.id).map((p) => p.id);
      if (!outIds.length) return false;
      const exit = await tx.movement.findFirst({
        where: { permissionId: { in: outIds }, type: "EXIT" },
        orderBy: { createdAt: "asc" },
        select: { gateId: true, securityUserId: true, createdAt: true, permission: { select: { requestType: true, type: true } } },
      });
      if (!exit) return false;
      // Same moment as the trip's exit (so the clean-up never mistakes it for a later gate scan)
      await tx.movement.create({
        data: {
          permissionId: q.id,
          facultyId: q.facultyId,
          gateId: exit.gateId,
          securityUserId: exit.securityUserId,
          type: "EXIT",
          createdAt: exit.createdAt,
          notes: `Joined the trip on ${passLabel(exit.permission)} (already out) — no new scan`,
        },
      });
      const last = lastOfTrip(trip);
      const needsReturn = !!last && facultyNeedsReturn(last, collegeHoursOf(timings));
      if (needsReturn) {
        await tx.permission.update({ where: { id: q.id }, data: { status: "EXITED" } });
        if (q.qr) await tx.qrCredential.update({ where: { id: q.qr.id }, data: { usedForExit: true, active: false } });
      } else {
        // The trip now ends after college hours: no return scan for any of it
        const ids = trip.map((p) => p.id);
        await tx.permission.updateMany({ where: { id: { in: ids }, status: { in: ["APPROVED", "EXITED"] } }, data: { status: "COMPLETED" } });
        await tx.qrCredential.updateMany({ where: { permissionId: { in: ids } }, data: { usedForExit: true, usedForEntry: true, active: false } });
      }
      return true;
    });
  } catch (err) {
    console.warn("[trip] join failed:", (err as Error)?.message);
    return false;
  }
}
