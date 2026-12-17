"use server";

import { prisma } from "@/lib/db/prisma";
import { noPhonePassIds, raisedFor } from "@/lib/passes/raised-by";
import type { Prisma } from "@prisma/client";
import { notifyLeaveDay, notifyLive, notifyOverstay, notifyPassHolder } from "@/lib/realtime/notify";
import { requireRole, getAuthUser, type AuthUser } from "@/lib/auth/helpers";
import { verifyScannedQr } from "@/lib/qr/token";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { gatePhotoFolder, isSafeStoragePath, uploadExitPhotoAdmin } from "@/lib/storage/storage-admin";
import { istDateString, istDayRangeFromParam, istStartOfDay } from "@/lib/time/ist";
import { fillMovementPeople } from "@/lib/people";
import { canScanReturn, delayMinutes, formatDelay, OPEN_TRIP_WHERE, returnDueAt } from "@/lib/passes/return-scan";
import { closeSupersededTrips } from "@/lib/passes/close-trips";
import { applyOverstay, ensureOverstayTable } from "@/lib/passes/overstay";
import { TRIP_SELECT, facultyTrip, lockFacultyTrip, passLabel, type TripPass } from "@/lib/passes/faculty-trips-db";
import { lastOfTrip, passWindow } from "@/lib/passes/faculty-trips";
import { halfDayEarlyExitOf, halfDayShift, overstayOf, overstayTitle, type OverstayCalc } from "@/lib/passes/overstay-rule";
import { PERMISSION_MINUTES, addMinutes, collegeHoursOf, earliestScanAt, facultyNeedsReturn, facultyWindowText, plannedScanAt, scanDelayMinutes } from "@/lib/passes/faculty-window";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { allowPassChange } from "@/lib/db/pass-change";
import { CAME_TO_WORK_LABEL, cameToWorkOutcome, type CameToWorkOutcome } from "@/lib/passes/came-to-work";
import { istTimeOn } from "@/lib/passes/overstay-rule";
import { everyWord, phoneWords } from "@/lib/search/words";

const istClock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

// No in-memory copies of these lists: several server instances run at once,
// and a copy kept by one is not cleared by a change made on another (a saved
// record would vanish and come back on reload). The queries take milliseconds.
export async function invalidateSecurityCache() {}

function clearSecurityCaches() {}

/** Every gate movement is attributed to the guard who actually recorded it. */
async function getSecurityStaffId(user: AuthUser): Promise<string | null> {
  const staff = await prisma.securityStaff.findUnique({
    where: { profileId: user.profileId },
    select: { id: true },
  });
  return staff?.id ?? null;
}

const ROLL_RE = /^[A-Za-z0-9/_-]{2,30}$/;

/**
 * A pass the gate can act on now: approved with a live QR (not a hostel pass), or out on a
 * trip that comes back on the same pass (faculty, a hosteller's outing) — and not a future day's.
 */
function gateOpenWhere(): Prisma.PermissionWhereInput {
  const tomorrow = new Date(istStartOfDay().getTime() + 24 * 60 * 60 * 1000);
  return {
    AND: [
      { OR: [{ AND: [{ status: "APPROVED", qr: { active: true } }, { OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }] }] }, OPEN_TRIP_WHERE] },
      { exitDate: { lt: tomorrow } },
    ],
  };
}

const PICK_SELECT = {
  id: true, status: true, type: true, expectedExit: true, expectedReturn: true, exitDate: true,
  student: { select: { studentRoll: true, department: true, profile: { select: { id: true, name: true, avatarUpdatedAt: true } } } },
  faculty: { select: { employeeId: true, department: true, profile: { select: { id: true, name: true, avatarUpdatedAt: true } } } },
} satisfies Prisma.PermissionSelect;

/** One person to pick at the gate (No phone list, or several matches for a short code) */
export type GatePick = {
  id: string;
  name: string;
  code: string;
  dept: string | null;
  photoUrl: string | null;
  isFaculty: boolean;
  /** OUT: going out now · IN: coming in (an entry pass, or back from a trip) */
  move: "OUT" | "IN";
  /** Planned time of that move (ISO) */
  at: string | null;
};

function toPick(p: Prisma.PermissionGetPayload<{ select: typeof PICK_SELECT }>): GatePick {
  const who = p.student ?? p.faculty;
  const prof = who?.profile;
  const move: "OUT" | "IN" = p.status === "EXITED" || p.type === "ENTRY" ? "IN" : "OUT";
  const at = move === "OUT" ? p.expectedExit : p.status === "EXITED" ? p.expectedReturn : p.expectedExit;
  return {
    id: p.id,
    name: prof?.name ?? "—",
    code: p.student?.studentRoll ?? p.faculty?.employeeId ?? "",
    dept: who?.department ?? null,
    photoUrl: prof?.avatarUpdatedAt ? `/avatar/${prof.id}?v=${new Date(prof.avatarUpdatedAt).getTime()}` : null,
    isFaculty: !!p.faculty,
    move,
    at: at ? at.toISOString() : null,
  };
}

/**
 * The gate's "No phone" list: passes raised for someone without a phone that can be used now
 * (soonest first). Tap one to open it — no typing. Small: a handful a day, one indexed query.
 */
export async function getNoPhonePasses(): Promise<{ passes: GatePick[] }> {
  await requireRole("SECURITY", "ADMIN");
  const ids = await noPhonePassIds();
  if (ids.length === 0) return { passes: [] };
  const rows = await prisma.permission.findMany({
    where: { AND: [{ id: { in: ids } }, gateOpenWhere()] },
    orderBy: [{ exitDate: "asc" }, { expectedExit: { sort: "asc", nulls: "last" } }],
    take: 40,
    select: PICK_SELECT,
  });
  return { passes: rows.map(toPick) };
}

/**
 * Verify a scanned QR (rotating signed token) or a manually typed roll number
 * and return the pass details for the guard.
 */
export async function verifyQrScan(token: string) {
  try {
    return await verifyScan(token);
  } catch (err) {
    // Sign-in / role redirects pass through; anything else is a clear answer, never a crash at the gate
    unstable_rethrow(err);
    console.error("[verifyQrScan] failed:", (err as Error)?.message);
    return { valid: false, error: "Could not check this pass. Scan again." };
  }
}

/** A database / unexpected error never reaches the guard as raw text: our own checks (plain Error) do */
function gateErrorText(err: any, fallback: string): string {
  const internal = typeof err?.name === "string" && err.name.startsWith("PrismaClient");
  if (internal || !err?.message) {
    console.error("[gate] save failed:", err?.message);
    return fallback;
  }
  return err.message;
}

/** (inner: `_switched` = the label of a pass whose time was over, when the scan moved to their running pass) */
async function verifyScan(token: string, _switched?: string): Promise<any> {
  await requireRole("SECURITY", "ADMIN");
  if (typeof token !== "string" || !token.trim()) {
    return { valid: false, error: "Scan a QR code or enter a roll number" };
  }
  const input = token.trim();

  let permissionId: string | null = null;
  let scannedTokenId: string | null = null;
  let manualOverride = false;
  let tokenError: string | undefined;

  if (/^ID:[A-Za-z0-9_-]{6,40}$/.test(input)) {
    // Picked from the No phone list (or from several matches): that pass, if the gate can act on it now
    const picked = await prisma.permission.findFirst({ where: { AND: [{ id: input.slice(3) }, gateOpenWhere()] }, select: { id: true } });
    if (!picked) return { valid: false, error: "This pass cannot be used now" };
    permissionId = picked.id;
    manualOverride = true;
  } else if (input.startsWith("GP1.") || input.startsWith("GP2.") || input.split(".").length === 3) {
    // Signed rotating code (compact, or a legacy JWT). Only live codes are
    // accepted, so screenshots of an old QR stop working within a minute.
    const result = await verifyScannedQr(input);
    if (result.valid && result.payload) {
      if (!result.payload.live) {
        return { valid: false, error: "Outdated QR code. Ask the pass holder to open their live pass screen." };
      }
      permissionId = result.payload.permissionId;
      scannedTokenId = result.payload.tokenId || null;
    } else {
      tokenError = result.error;
    }
  } else if (ROLL_RE.test(input)) {
    // Manual fallback typed by the guard (e.g. phone not available).
    const studentPerm = await prisma.permission.findFirst({
      where: {
        student: { studentRoll: input.toUpperCase() },
        status: "APPROVED",
        qr: { active: true },
        // Hostel passes are scanned by the warden, not at the gate
        OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (studentPerm) {
      permissionId = studentPerm.id;
      manualOverride = true;
    } else {
      // A hosteller coming back from an outing: their exit pass, used to go out
      const returning = await prisma.permission.findFirst({
        where: {
          student: { studentRoll: input.toUpperCase() },
          approverType: "WARDEN",
          status: "EXITED",
          type: { not: "ENTRY" },
          OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }],
          qr: { usedForExit: true, usedForEntry: false },
          movements: { none: { type: "ENTRY" } },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (returning) {
        permissionId = returning.id;
        manualOverride = true;
      }
    }
    if (!permissionId) {
      // A faculty member without their phone: found by employee ID — the pass the gate can act on now:
      // out on one first, then the one whose time covers now, then the soonest today (never a later day's)
      const open = await prisma.permission.findMany({
        where: { AND: [{ faculty: { employeeId: { equals: input, mode: "insensitive" } } }, gateOpenWhere()] },
        select: TRIP_SELECT,
        take: 20,
      });
      const nowMs = Date.now();
      const startOf = (p: (typeof open)[number]) => passWindow(p)?.start.getTime() ?? new Date(p.exitDate).getTime();
      const facultyPerm =
        open.find((p) => p.status === "EXITED") ??
        open.find((p) => {
          const w = passWindow(p);
          return !!w && w.start.getTime() <= nowMs && w.end.getTime() > nowMs;
        }) ??
        [...open].sort((a, b) => Math.abs(startOf(a) - nowMs) - Math.abs(startOf(b) - nowMs))[0] ??
        null;
      if (facultyPerm) {
        permissionId = facultyPerm.id;
        manualOverride = true;
      }
    }
    if (!permissionId && input.length >= 3 && input.length <= 6) {
      // Only the last few letters typed ("05G7"): the open passes whose roll number / employee ID ends with them
      const end = input.toUpperCase();
      const matches = await prisma.permission.findMany({
        where: {
          AND: [
            gateOpenWhere(),
            { OR: [{ student: { studentRoll: { endsWith: end } } }, { faculty: { employeeId: { endsWith: input, mode: "insensitive" } } }] },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 12,
        select: PICK_SELECT,
      });
      // One per person (their newest pass)
      const seen = new Set<string>();
      const picks = matches.map(toPick).filter((m) => (seen.has(m.code) ? false : (seen.add(m.code), true))).slice(0, 6);
      if (picks.length === 1) {
        permissionId = picks[0].id;
        manualOverride = true;
      } else if (picks.length > 1) {
        return { valid: false, error: "Several people match. Tap the right one.", choices: picks };
      }
    }
  }

  if (!permissionId) {
    return { valid: false, error: tokenError || "Invalid QR code or no approved pass found" };
  }

  // Fetch the full permission with student details
  const permission = await prisma.permission.findUnique({
    where: { id: permissionId },
    include: {
      student: {
        select: {
          id: true,
          studentRoll: true,
          department: true,
          year: true,
          section: true,
          status: true,
          studentType: true,
          profile: {
            select: { id: true, name: true, email: true, phone: true, avatarUpdatedAt: true },
          },
        },
      },
      faculty: {
        select: {
          id: true,
          employeeId: true,
          department: true,
          designation: true,
          profile: {
            select: { id: true, name: true, email: true, phone: true, avatarUpdatedAt: true },
          },
        },
      },
      // Who approved it (shown to the guard)
      approval: {
        select: {
          approverType: true,
          createdAt: true,
          faculty: { select: { designation: true, profile: { select: { name: true } } } },
          warden: { select: { profile: { select: { name: true } } } },
        },
      },
      qr: {
        select: {
          id: true,
          active: true,
          usedForExit: true,
          usedForEntry: true,
          expiresAt: true,
        },
      },
      // A recorded return (faculty: scanned again, or "Mark In")
      movements: { where: { type: "ENTRY" }, select: { id: true }, take: 1 },
    },
  });

  if (!permission) {
    return { valid: false, error: "Permission not found" };
  }

  // The code must match the current QR credential of this pass
  if (scannedTokenId && permission.qr && permission.qr.id !== scannedTokenId) {
    return { valid: false, error: "Outdated QR code. Ask the pass holder to refresh their pass screen." };
  }

  if (permission.passKind === "HOSTEL") {
    return { valid: false, error: "This is a hostel pass. It is scanned by the hostel warden, not at the gate." };
  }

  // Faculty going out on a pass whose planned time is over, while another approved pass of theirs is
  // running now (e.g. 1-Hour 10–11 never used, Half-Day from 11:00): the scan uses the running pass.
  // The old one stays unused (ends at the day's end, not counted).
  if (!_switched && permission.facultyId && !permission.studentId && permission.status === "APPROVED" && permission.type !== "ENTRY" && !permission.qr?.usedForExit) {
    const now = new Date();
    const mine = passWindow(permission as unknown as TripPass);
    if (mine && mine.end.getTime() <= now.getTime()) {
      const candidates = await prisma.permission.findMany({
        where: {
          facultyId: permission.facultyId,
          studentId: null,
          id: { not: permission.id },
          status: "APPROVED",
          type: { not: "ENTRY" },
          exitDate: { lte: now },
          qr: { active: true, usedForExit: false, expiresAt: { gt: now } },
        },
        select: TRIP_SELECT,
        take: 20,
      });
      const running = candidates.find((c) => {
        const w = passWindow(c);
        return !!w && w.start.getTime() <= now.getTime() && w.end.getTime() > now.getTime();
      });
      if (running) {
        const r = await verifyScan(`ID:${running.id}`, `${passLabel(permission as unknown as TripPass)}${facultyWindowText(permission as unknown as TripPass) ? ` (${facultyWindowText(permission as unknown as TripPass)})` : ""}`);
        return r.valid ? { ...r, manualOverride: false } : r;
      }
    }
  }

  if (!permission.qr) {
    return { valid: false, error: "This pass has no QR credential (not approved)" };
  }

  // Faculty on leave who have not said they came in: nothing to scan (they come in freely; to leave
  // again they tap "I came to college" on their phone, which opens the leave QR for the exit)
  if (
    permission.facultyId &&
    !permission.studentId &&
    permission.status === "APPROVED" &&
    permission.type !== "ENTRY" &&
    (permission.requestType === "FULL_DAY_CL" || permission.requestType === "MULTI_DAY_CL") &&
    !permission.qr.usedForExit &&
    permission.passKind !== "VISIT" &&
    permission.passKind !== "IN_COLLEGE"
  ) {
    return { valid: false, error: "On leave today. No scan is needed to come in. To leave, they tap \"I came to college\" on their phone and show the QR." };
  }

  if (permission.status === "APPROVED" && permission.qr.active && new Date(permission.qr.expiresAt) < new Date()) {
    await prisma.$transaction([
      prisma.permission.updateMany({
        where: { id: permission.id, status: "APPROVED" },
        // An approved leave that is over was taken (Completed), never "Expired"
        data: { status: permission.facultyId && (permission.requestType === "FULL_DAY_CL" || permission.requestType === "MULTI_DAY_CL") ? "COMPLETED" : "EXPIRED" },
      }),
      prisma.qrCredential.update({
        where: { id: permission.qr.id },
        data: { active: false },
      }),
    ]);
    return { valid: false, error: "QR code has expired" };
  }

  if (istStartOfDay(permission.exitDate) > new Date()) {
    return { valid: false, error: `This pass is valid only from ${istDateString(permission.exitDate)}.` };
  }

  // Determine what action is allowed
  let allowedAction: "EXIT" | "ENTRY" | null = null;
  if (permission.type === "ENTRY") {
    if (permission.status === "APPROVED" && !permission.qr.usedForEntry && permission.qr.active) {
      allowedAction = "ENTRY";
    }
  } else {
    // Default or EXIT type
    if (permission.status === "APPROVED" && !permission.qr.usedForExit && permission.qr.active) {
      allowedAction = "EXIT";
    } else if (canScanReturn(permission, permission.movements.length > 0)) {
      // Faculty / hosteller coming back: the same pass QR, scanned a second time
      allowedAction = "ENTRY";
    }
  }

  if (!allowedAction) {
    if (permission.type !== "ENTRY" && (permission.status === "EXITED" || permission.qr.usedForExit)) {
      // Faculty / hostellers come back on the same pass: if it is not allowed now, it was already used both ways
      const comesBack = !!permission.facultyId || permission.approverType === "WARDEN";
      return {
        valid: false,
        error: comesBack
          ? "This pass was already used (exit and return recorded)."
          : "This Exit Pass has already been used to leave campus. The student must raise a separate Entry Request to enter campus.",
      };
    }
    if (permission.type === "ENTRY" && permission.qr.usedForEntry) {
      return {
        valid: false,
        error: "This Entry Pass has already been used to enter campus.",
      };
    }
    if (permission.status === "APPROVED" && !permission.qr.active) {
      return { valid: false, error: "QR credential is inactive or revoked" };
    }
    const reasons: Record<string, string> = {
      PENDING: "Permission is still pending approval",
      REJECTED: "Permission was rejected",
      CANCELLED: "Permission was cancelled",
      EXPIRED: "Permission has expired",
      COMPLETED: "This pass has already been used and completed",
      EXITED: "Student has already exited. They must raise a separate Entry Request to return.",
    };
    return {
      valid: false,
      error: reasons[permission.status] || "No valid action available for this QR",
    };
  }

  // Faculty Permission / Half-Day CL: not before the planned time; later is fine (shown as delayed)
  let scanDelay = 0;
  let plannedAt: Date | null = null;
  if (permission.facultyId && !permission.studentId && (allowedAction === "EXIT" || permission.type === "ENTRY")) {
    const early = allowedAction === "EXIT" ? earliestScanAt(permission) : null;
    if (early && early.getTime() > Date.now()) {
      return { valid: false, error: `Too early. This pass can be used from ${istClock(early)}.` };
    }
    plannedAt = plannedScanAt(permission);
    scanDelay = scanDelayMinutes(permission);
  }

  // Who approved it, and who raised it (a pass made for the student by staff) — at the same time
  // A faculty 1-Hour Permission coming back / arriving late: what it becomes if marked now
  // Faculty: the passes going through together on this scan (joined by time), and what the last one
  // becomes if marked now (over time)
  const facultyScan = !!permission.facultyId && !permission.studentId;
  const tripMode = allowedAction === "EXIT" ? "EXIT" : permission.type === "ENTRY" ? "ARRIVE" : "RETURN";
  const [approvedBy, raised, hourTimings, trip] = await Promise.all([
    approversOf(permission),
    raisedFor([permission.id]),
    facultyScan ? getHalfDayTimings() : Promise.resolve(null),
    facultyScan ? facultyTrip(prisma, permission as unknown as TripPass, tripMode).catch(() => [permission as unknown as TripPass]) : Promise.resolve([] as TripPass[]),
  ]);
  const inTrip = trip.length > 1;
  const lastPass = inTrip ? lastOfTrip(trip) ?? permission : permission;
  // Entry / return: late past the time allowed (last pass). Half-Day exit with no return: left before its start.
  const overstayNow = !hourTimings
    ? null
    : allowedAction === "ENTRY"
    ? lastPass.requestType === "ONE_HOUR" || lastPass.requestType === "HALF_DAY_CL"
      ? overstayOf(lastPass as unknown as TripPass, new Date(), hourTimings)
      : null
    : inTrip
    ? null
    : halfDayEarlyExitOf(permission, new Date(), hourTimings);
  const raisedInfo = raised.get(permission.id);
  const holder = permission.student?.profile ?? permission.faculty?.profile ?? null;
  // Coming back on the same pass after the planned return: still allowed — shown as a delayed return
  const isReturn = allowedAction === "ENTRY" && permission.type !== "ENTRY";
  const dueAt = isReturn ? returnDueAt(lastPass) : null;
  const delayedMinutes = delayMinutes(dueAt);
  const photoUrl = holder?.avatarUpdatedAt ? `/avatar/${holder.id}?v=${new Date(holder.avatarUpdatedAt).getTime()}` : null;

  return {
    valid: true,
    allowedAction,
    manualOverride,
    /** Scanned an unused pass whose time was over: this is their running pass instead (the old one's label) */
    switchedFrom: _switched ?? null,
    /** Return after the planned time: minutes late (0 = on time), and when it was due */
    delayedMinutes,
    returnDueAt: delayedMinutes > 0 && dueAt ? dueAt.toISOString() : null,
    /** Faculty exit / entry after the planned time: minutes late (0 = on time) and the planned time */
    scanDelayMinutes: scanDelay,
    plannedAt: scanDelay > 0 && plannedAt ? plannedAt.toISOString() : null,
    /** Faculty passes going through together on this one scan (2 or more), in time order */
    tripPasses: inTrip
      ? [...trip]
          .sort((a, b) => new Date(a.expectedExit ?? a.exitDate).getTime() - new Date(b.expectedExit ?? b.exitDate).getTime())
          .map((p) => ({ id: p.id, label: passLabel(p), window: facultyWindowText(p) }))
      : null,
    /** Faculty 1-Hour Permission that ran over: counts as 2 hours, or becomes a Half-Day CL, when marked now */
    overstay: overstayNow ? { outcome: overstayNow.outcome, session: overstayNow.session, minutesOut: overstayNow.minutesOut } : null,
    /** On leave but came to work: what the time until now counts as, if scanned in now */
    cameToWork: permission.passKind === "CAME_TO_WORK" && hourTimings ? { outcome: cameToWorkOutcome(new Date(), hourTimings).outcome, label: CAME_TO_WORK_LABEL[cameToWorkOutcome(new Date(), hourTimings).outcome] } : null,
    /** On leave, came to college anyway (exit scan only; the leave stays) */
    leaveVisit: permission.passKind === "VISIT",
    /** Raised by staff for the student: who, and whether the student has no phone (found by roll number) */
    raisedBy: raisedInfo ? { name: raisedInfo.name, role: raisedInfo.role, noPhone: raisedInfo.noPhone } : null,
    /** Who approved the pass: name + role (HOD and Dean both, for two-step passes) */
    approvedBy,
    /** The holder's profile photo, to compare with the person at the gate */
    photoUrl,
    /** Faculty passes: security only verifies and marks the movement (no photo). */
    isFaculty: !!permission.facultyId && !permission.studentId,
    photoRequired: !!permission.studentId,
    permission: {
      id: permission.id,
      type: permission.type,
      status: permission.status,
      purpose: permission.purpose,
      destination: permission.destination,
      expectedExit: permission.expectedExit,
      expectedReturn: permission.expectedReturn,
      approverType: permission.approverType,
      approvedAt: permission.approvedAt,
      // Faculty Book request type / hostel outing details
      requestType: permission.requestType,
      exitDate: permission.exitDate,
      endDate: permission.endDate,
      numberOfDays: permission.numberOfDays,
      parentInformed: permission.parentInformed,
      videoCallNumber: permission.videoCallNumber,
      guardianName: permission.guardianName,
      guardianRelation: permission.guardianRelation,
      hostelInchargeDetails: permission.hostelInchargeDetails,
    },
    student: permission.student || (permission.faculty ? {
      id: permission.faculty.id,
      studentRoll: permission.faculty.employeeId || "FACULTY",
      department: permission.faculty.department,
      year: null,
      section: null,
      status: "ACTIVE" as any,
      studentType: "FACULTY" as any,
      designation: permission.faculty.designation,
      profile: permission.faculty.profile,
    } : null),
  };
}

const APPROVER_ROLE: Record<string, string> = {
  FACULTY: "Faculty mentor",
  FACULTY_ADMIN: "HOD",
  WARDEN: "Warden",
  DEAN: "Dean",
  DIRECTOR: "Principal",
};

/** Names and roles of the people who approved a pass. */
async function approversOf(p: {
  approvalMode: string;
  approverType: string;
  approvedAt: Date | null;
  hodApproverId: string | null;
  hodApprovedAt: Date | null;
  deanApproverId: string | null;
  deanApprovedAt: Date | null;
  approval: {
    approverType: string;
    createdAt: Date;
    faculty: { designation: string | null; profile: { name: string } } | null;
    warden: { profile: { name: string } } | null;
  } | null;
}): Promise<{ role: string; name: string; at: string | null }[]> {
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
  // HOD + Dean passes: both people
  if (p.approvalMode === "BOTH" && (p.hodApproverId || p.deanApproverId)) {
    const ids = [p.hodApproverId, p.deanApproverId].filter((x): x is string => !!x);
    const people = await prisma.profile.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const nameOf = (id: string | null) => people.find((x) => x.id === id)?.name ?? "";
    return [
      ...(p.hodApproverId ? [{ role: "HOD", name: nameOf(p.hodApproverId), at: iso(p.hodApprovedAt) }] : []),
      ...(p.deanApproverId ? [{ role: "Dean", name: nameOf(p.deanApproverId), at: iso(p.deanApprovedAt) }] : []),
    ];
  }
  const a = p.approval;
  if (a) {
    const name = a.faculty?.profile.name ?? a.warden?.profile.name ?? "";
    // Deans / Directors: their own title (e.g. "Dean of Academics")
    const role =
      (a.approverType === "DEAN" || a.approverType === "DIRECTOR") && a.faculty?.designation
        ? a.faculty.designation
        : APPROVER_ROLE[a.approverType] ?? a.approverType;
    return [{ role, name, at: iso(p.approvedAt ?? a.createdAt) }];
  }
  return [{ role: APPROVER_ROLE[p.approverType] ?? p.approverType, name: "", at: iso(p.approvedAt) }];
}

/** Throws if the pass is outside its valid window (scheduled IST day / QR expiry). */
function assertPassWindow(exitDate: Date, qrExpiresAt: Date) {
  const now = new Date();
  if (qrExpiresAt < now) throw new Error("This gate pass has expired");
  if (istStartOfDay(exitDate) > now) {
    throw new Error(`This pass is valid only from ${istDateString(exitDate)}.`);
  }
}

/**
 * Gate photo rule: required for student passes; faculty passes are just
 * verified and marked (a photo, if one is sent anyway, is still stored).
 * `imagePath` is either a photo already uploaded with prepareGatePhoto (fast
 * path) or the captured image itself.
 */
async function resolveGatePhoto(
  permissionId: string,
  imagePath: string | undefined,
  movement: "exit" | "entry"
): Promise<{ path: string | null } | { error: string }> {
  const owner = await prisma.permission.findUnique({
    where: { id: permissionId },
    select: { studentId: true, facultyId: true },
  });
  if (!owner) return { error: "Permission not found" };

  if (!imagePath) {
    return owner.studentId
      ? { error: movement === "exit" ? "Take the student's photo before registering the exit" : "Take the student's photo before registering the entry" }
      : { path: null };
  }
  if (typeof imagePath !== "string") return { error: "Invalid photo" };

  // Already uploaded in the background while the guard checked the details
  if (!imagePath.startsWith("data:")) {
    const folder = gatePhotoFolder(owner.studentId || owner.facultyId || "unknown");
    if (isSafeStoragePath(imagePath) && imagePath.startsWith(`${folder}/`)) return { path: imagePath };
    return { error: "Invalid photo" };
  }
  return storeGatePhoto(imagePath, permissionId, owner.studentId || owner.facultyId || "unknown");
}

/**
 * Stores a captured gate photo in Supabase Storage and returns its path.
 * If Storage is unavailable the (size-checked) inline image is kept so the
 * gate is never blocked.
 */
async function storeGatePhoto(imageData: string, permissionId: string, ownerId: string): Promise<{ path: string } | { error: string }> {
  if (imageData.length > 700_000) {
    return { error: "Captured image is too large. Please retake with lower resolution." };
  }
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(imageData)) {
    return { error: "Invalid photo format" };
  }
  const upload = await uploadExitPhotoAdmin(imageData, ownerId, permissionId);
  if (upload.path) return { path: upload.path };

  console.error("[storeGatePhoto] storage upload failed, keeping inline image:", upload.error);
  return { path: imageData };
}

/**
 * Uploads the gate photo as soon as it is taken, so "Register" only has to
 * save the movement. Returns the stored path to send with registerExit / registerEntry.
 */
export async function prepareGatePhoto(permissionId: string, imageData: string) {
  await requireRole("SECURITY");
  if (typeof permissionId !== "string" || typeof imageData !== "string") return { error: "Invalid photo" };
  const pass = await prisma.permission.findUnique({
    where: { id: permissionId },
    select: { status: true, studentId: true, facultyId: true },
  });
  if (!pass || (pass.status !== "APPROVED" && pass.status !== "EXITED")) return { error: "This pass can no longer be used" };
  return storeGatePhoto(imageData, permissionId, pass.studentId || pass.facultyId || "unknown");
}

/**
 * Register an EXIT movement
 * Uses an interactive transaction to prevent TOCTOU race conditions
 */
export async function registerExit(
  permissionId: string,
  gateId: string,
  imagePath?: string | null,
  notes?: string | null
) {
  const user = await requireRole("SECURITY");

  const securityStaffId = await getSecurityStaffId(user);
  if (!securityStaffId) {
    return { error: "Your security staff record was not found. Contact the administrator." };
  }
  const securityStaff = { id: securityStaffId };
  if (typeof permissionId !== "string" || typeof gateId !== "string") {
    return { error: "Invalid request" };
  }
  // No note (left out, null or blank) is fine; a note must be text of at most 500 characters
  if (notes === null || (typeof notes === "string" && !notes.trim())) notes = undefined;
  if (notes !== undefined && typeof notes !== "string") return { error: "Invalid note" };
  if (notes !== undefined && notes.length > 500) {
    return { error: "Notes must be at most 500 characters" };
  }
  if (imagePath === null) imagePath = undefined;

  // Photo: mandatory for student passes, not needed for faculty passes
  // (with it, side by side: whether this is a faculty Half-Day CL — its rule needs the timings and table, got before the save)
  const [photoResult, exitKind] = await Promise.all([
    resolveGatePhoto(permissionId, imagePath, "exit"),
    prisma.permission.findUnique({ where: { id: permissionId }, select: { requestType: true, facultyId: true, studentId: true } }),
  ]);
  const facultyExit = !!exitKind?.facultyId && !exitKind.studentId;
  const [exitOverstayOk, exitTimings] = facultyExit
    ? await Promise.all([exitKind?.requestType === "HALF_DAY_CL" ? ensureOverstayTable() : Promise.resolve(false), getHalfDayTimings()])
    : [false, null];
  let exitOverstay: OverstayCalc | null = null;
  // Faculty passes joined by time go out together on this one scan (see faculty-trips.ts)
  let exitTripIds: string[] = [];
  if ("error" in photoResult) return { error: photoResult.error };
  const storedImage = photoResult.path;

  try {
    // Interactive transaction: reads + checks + writes are all atomic
    await prisma.$transaction(async (tx) => {
      // One gate write per pass at a time: a second scan (another guard, a
      // double tap, a retry) waits here and then sees the pass already used.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"gate-scan:" + permissionId}))`;
      // Read permission state INSIDE the transaction
      const permission = await tx.permission.findUnique({
        where: { id: permissionId },
        include: {
          qr: true,
          student: { select: { id: true, status: true } },
        },
      });

      if (!permission) throw new Error("Permission not found");
      if (permission.passKind === "HOSTEL") throw new Error("Hostel passes are scanned by the hostel warden, not at the gate");
      if (permission.status !== "APPROVED") {
        throw new Error("This pass can't be used for an exit now");
      }
      if (permission.type === "ENTRY") {
        throw new Error("Cannot register exit with an ENTRY pass. This pass is only for entering campus.");
      }
      if (!permission.qr || !permission.qr.active) {
        throw new Error("QR credential is not active");
      }
      if (permission.qr.usedForExit) {
        throw new Error("Exit already registered for this permission");
      }
      assertPassWindow(permission.exitDate, permission.qr.expiresAt);

      // Faculty Permission / Half-Day CL: not before the planned time; a later exit is allowed and
      // recorded as delayed. Permission: the 1 hour then counts from this scan.
      const facultyTimed = !!permission.facultyId && !permission.studentId;
      const early = facultyTimed ? earliestScanAt(permission) : null;
      if (early && early.getTime() > Date.now()) throw new Error(`Too early. This pass can be used from ${istClock(early)}.`);
      const exitLate = facultyTimed ? scanDelayMinutes(permission) : 0;
      const exitDelayNote = exitLate > 0 ? `Exit delayed: ${formatDelay(exitLate)}${permission.expectedExit ? ` (planned ${istClock(permission.expectedExit)})` : ""}` : null;
      const scanNow = new Date();
      const oneHour = facultyTimed && permission.requestType === "ONE_HOUR";
      // Permission: back by one hour from this scan. A faculty pass needs a return scan only when they
      // come back while college is open (Admin's timings); otherwise this scan closes it (one scan).
      // Full-Day / Multiple-Day CL: leave, scanned only when they leave from college, never a return.
      const hourEnd = addMinutes(scanNow, PERMISSION_MINUTES);
      // Other approved passes of theirs joined to this one by time: one scan for all of them.
      // Then the times stay as planned (no moving to the scan), and the last pass decides the return.
      if (facultyTimed) await lockFacultyTrip(tx, permission.facultyId!);
      const trip = facultyTimed ? await facultyTrip(tx, permission as unknown as TripPass, "EXIT") : [];
      const siblings = trip.slice(1);
      const inTrip = siblings.length > 0;
      exitTripIds = siblings.map((p) => p.id);
      // Half-Day CL "Custom" leave + back: the window starts at this scan too (same length)
      const halfShift = facultyTimed && !inTrip ? halfDayShift(permission, scanNow) : null;
      // (faculty only; got before the save — students never wait for it)
      const timingsNow = facultyTimed ? exitTimings ?? (await getHalfDayTimings()) : null;
      const lastPass = inTrip ? lastOfTrip(trip) ?? permission : permission;
      const oneScan =
        !!timingsNow && !facultyNeedsReturn(lastPass, collegeHoursOf(timingsNow), inTrip ? null : oneHour ? hourEnd : halfShift?.back ?? null);
      const tripNote = inTrip ? `One scan for ${trip.length} passes: ${trip.map(passLabel).join(" + ")}` : null;
      // Half-Day CL with no return scan, left before its start time (past the grace): a Full-Day CL
      if (!inTrip && exitOverstayOk && timingsNow && oneScan && permission.requestType === "HALF_DAY_CL") {
        const early = halfDayEarlyExitOf(permission, scanNow, timingsNow);
        if (early) exitOverstay = await applyOverstay(tx, permission, scanNow, timingsNow, early);
      }
      const leave = permission.requestType === "FULL_DAY_CL" || permission.requestType === "MULTI_DAY_CL";
      const afterHoursNote = oneScan ? (leave ? "Leave: no return scan" : "No return needed: back after college hours") : null;

      // Verify gate exists
      const gate = await tx.gate.findUnique({ where: { id: gateId } });
      if (!gate || !gate.active) {
        throw new Error("Invalid or inactive gate");
      }

      // All checks passed — perform writes
      const exitMove = await tx.movement.create({
        data: {
          permissionId,
          studentId: permission.studentId || null,
          facultyId: permission.facultyId || null,
          gateId,
          securityUserId: securityStaff.id,
          type: "EXIT",
          imagePath: storedImage,
          notes: [exitDelayNote, tripNote, afterHoursNote, exitOverstay ? overstayTitle(exitOverstay) : null, notes].filter(Boolean).join(" · ") || null,
        },
      });
      // The joined passes: same exit (same moment, so the clean-up never takes it for a later scan)
      for (const sib of siblings) {
        await tx.movement.create({
          data: {
            permissionId: sib.id,
            facultyId: sib.facultyId,
            gateId,
            securityUserId: securityStaff.id,
            type: "EXIT",
            createdAt: exitMove.createdAt,
            notes: [tripNote, afterHoursNote].filter(Boolean).join(" · ") || null,
          },
        });
        const sibMoved = await tx.permission.updateMany({ where: { id: sib.id, status: "APPROVED" }, data: { status: oneScan ? "COMPLETED" : "EXITED" } });
        if (sibMoved.count !== 1) throw new Error("A joined pass changed at the same moment. Scan again.");
        if (sib.qr) await tx.qrCredential.update({ where: { id: sib.qr.id }, data: { usedForExit: true, ...(oneScan ? { usedForEntry: true } : {}), active: false } });
      }
      // The hour / custom half day now counts from this scan: a portal workflow change (kept in the pass's change history)
      if ((oneHour && !inTrip) || (halfShift && !exitOverstay)) {
        await allowPassChange(tx, oneHour && !inTrip ? "1-Hour Permission counted from the exit scan" : "Half-Day CL (custom) counted from the exit scan");
      }
      // Mark permission as EXITED (they are currently outside) — only from APPROVED
      const moved = await tx.permission.updateMany({
        where: { id: permissionId, status: "APPROVED" },
        data: {
          status: oneScan ? "COMPLETED" : "EXITED",
          ...(oneHour && !inTrip ? { expectedExit: scanNow, expectedReturn: hourEnd } : {}),
          ...(halfShift && !exitOverstay ? { expectedExit: halfShift.exit, expectedReturn: halfShift.back } : {}),
        },
      });
      if (moved.count !== 1) throw new Error("Exit already registered for this permission");
      // Deactivate QR immediately upon exit: this pass is finished and cannot be used again
      await tx.qrCredential.update({
        where: { id: permission.qr!.id },
        data: { 
          usedForExit: true,
          ...(oneScan ? { usedForEntry: true } : {}),
          active: false, 
        },
      });
      // Student is now OUTSIDE
      if (permission.studentId) {
        await tx.student.update({
          where: { id: permission.studentId },
          data: { status: "OUTSIDE" },
        });
      }
      // Going out now means they were back on campus: older trips they never
      // returned on (e.g. came back on another pass) are over
      await closeSupersededTrips(tx, permission, [permissionId, ...exitTripIds]);

    });
  } catch (err: any) {
    if (err?.code === "P2002") return { error: "Exit already registered for this permission" };
    return { error: gateErrorText(err, "Could not save the exit. Scan again.") };
  }

  // Saved: a problem refreshing pages or notifying must not tell the guard it failed
  try {
    clearSecurityCaches();
    notifyLive("gate");
    notifyPassHolder(permissionId, ...exitTripIds);
    revalidatePath("/security");
    revalidatePath("/security/log");
    revalidatePath("/student");
    revalidatePath("/admin");
    revalidatePath("/faculty");
    revalidatePath("/warden");
  } catch (err: any) {
    console.error("[gate] saved, but refresh / notify failed:", err?.message);
  }
  return { success: true };
}

/**
 * Register an ENTRY movement
 */
export async function registerEntry(
  permissionId: string,
  gateId: string,
  imagePath?: string | null,
  notes?: string | null
) {
  const user = await requireRole("SECURITY");

  const securityStaffId = await getSecurityStaffId(user);
  if (!securityStaffId) {
    return { error: "Your security staff record was not found. Contact the administrator." };
  }
  const securityStaff = { id: securityStaffId };
  if (typeof permissionId !== "string" || typeof gateId !== "string") {
    return { error: "Invalid request" };
  }
  // No note (left out, null or blank) is fine; a note must be text of at most 500 characters
  if (notes === null || (typeof notes === "string" && !notes.trim())) notes = undefined;
  if (notes !== undefined && typeof notes !== "string") return { error: "Invalid note" };
  if (notes !== undefined && notes.length > 500) {
    return { error: "Notes must be at most 500 characters" };
  }
  if (imagePath === null) imagePath = undefined;

  // Photo: mandatory for student passes, not needed for faculty passes
  // (with it, side by side: whether this is a faculty 1-Hour Permission — see below)
  const [photoResult, kindOf] = await Promise.all([
    resolveGatePhoto(permissionId, imagePath, "entry"),
    prisma.permission.findUnique({ where: { id: permissionId }, select: { requestType: true, facultyId: true, studentId: true } }),
  ]);
  if ("error" in photoResult) return { error: photoResult.error };
  const storedImage = photoResult.path;

  // Set when this is a return after the planned time (kept on the movement)
  let lateNote: string | null = null;
  // Faculty 1-Hour Permission that ran over: a second hour, or a Half-Day CL (see overstay-rule.ts).
  // Its table and the college timings are got BEFORE the save (never inside it: no second connection
  // or table setup while the save holds its locks). Student passes skip this.
  let overstay: OverstayCalc | null = null;
  // (any faculty pass: passes joined with it may end in a 1-Hour Permission or a Half-Day CL)
  const hourPass = !!kindOf?.facultyId && !kindOf.studentId;
  const [overstayOk, hourTimings] = hourPass ? await Promise.all([ensureOverstayTable(), getHalfDayTimings()]) : [false, null];
  // Faculty passes joined by time come back (or arrive) together on this one scan
  let entryTripIds: string[] = [];
  let overstayPassId = permissionId;
  // On leave but came to work: what the time until this scan counted as (told to the HOD after the save)
  let cameToWork: { outcome: CameToWorkOutcome; lateMinutes: number } | null = null;
  try {
    // Interactive transaction: reads + checks + writes are all atomic
    await prisma.$transaction(async (tx) => {
      // One gate write per pass at a time (see registerExit)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"gate-scan:" + permissionId}))`;
      const permission = await tx.permission.findUnique({
        where: { id: permissionId },
        include: {
          qr: true,
          student: { select: { id: true, status: true, studentType: true } },
        },
      });

      if (!permission) throw new Error("Permission not found");
      if (permission.type !== "ENTRY") {
        // Faculty / hosteller exit pass scanned again = their return on the same pass.
        // Same lock as "Mark In", so the two can never both record a return.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"faculty-return:" + permissionId}))`;
        const entries = await tx.movement.count({ where: { permissionId, type: "ENTRY" } });
        if (!canScanReturn(permission, entries > 0)) {
          throw new Error("Cannot register entry with an EXIT pass. A separate Entry Request is required to enter campus.");
        }
        // (No pass-window check: a late return is still a return, kept on record as delayed)
        const late = delayMinutes(returnDueAt(permission));
        if (late > 0) lateNote = `Delayed return: ${formatDelay(late)} late`;
      } else {
        if (permission.status !== "APPROVED") {
          throw new Error("This pass can't be used for an entry now");
        }
        if (!permission.qr || !permission.qr.active) {
          throw new Error("QR credential is not active or has expired");
        }
        if (permission.qr.usedForEntry) {
          throw new Error("Entry already registered for this permission");
        }
        assertPassWindow(permission.exitDate, permission.qr.expiresAt);
        // Faculty coming in later than planned: allowed, recorded as delayed
        const entryLate = permission.facultyId && !permission.studentId ? scanDelayMinutes(permission) : 0;
        if (permission.passKind === "CAME_TO_WORK" && hourTimings) {
          cameToWork = cameToWorkOutcome(new Date(), hourTimings);
          lateNote = `Came to work during leave: ${CAME_TO_WORK_LABEL[cameToWork.outcome]}${cameToWork.lateMinutes > 0 ? ` (${formatDelay(cameToWork.lateMinutes)} after college start)` : ""}`;
        } else if (entryLate > 0) lateNote = `Entry delayed: ${formatDelay(entryLate)}${plannedScanAt(permission) ? ` (planned ${istClock(plannedScanAt(permission)!)})` : ""}`;
      }

      // Passes joined with this one by time: all close on this scan; the LAST one carries the
      // planned return / arrival (and any over time)
      const facultyPass = !!permission.facultyId && !permission.studentId;
      if (facultyPass) await lockFacultyTrip(tx, permission.facultyId!);
      const trip = facultyPass ? await facultyTrip(tx, permission as unknown as TripPass, permission.type !== "ENTRY" ? "RETURN" : "ARRIVE") : [];
      const siblings = trip.slice(1);
      entryTripIds = siblings.map((p) => p.id);
      const target = siblings.length ? lastOfTrip(trip) ?? permission : permission;
      const tripNote = siblings.length ? `One scan for ${trip.length} passes: ${trip.map(passLabel).join(" + ")}` : null;
      if (target.id !== permission.id) {
        const late = permission.type !== "ENTRY" ? delayMinutes(returnDueAt(target)) : scanDelayMinutes(target);
        lateNote = late > 0 ? `${permission.type !== "ENTRY" ? "Delayed return" : "Entry delayed"}: ${formatDelay(late)} late (${passLabel(target)})` : null;
      }
      lateNote = [tripNote, lateNote].filter(Boolean).join(" · ") || null;

      // Ran over its time: settled now, with the reason (before any other write of this save)
      if (overstayOk && hourTimings && facultyPass && (target.requestType === "ONE_HOUR" || target.requestType === "HALF_DAY_CL")) {
        overstay = await applyOverstay(tx, target as unknown as TripPass, new Date(), hourTimings);
        overstayPassId = target.id;
        if (overstay) lateNote = [lateNote, overstayTitle(overstay)].filter(Boolean).join(" · ");
      }

      const gate = await tx.gate.findUnique({ where: { id: gateId } });
      if (!gate || !gate.active) {
        throw new Error("Invalid or inactive gate");
      }

      // All checks passed — perform writes
      const entryMove = await tx.movement.create({
        data: {
          permissionId,
          studentId: permission.studentId || null,
          facultyId: permission.facultyId || null,
          gateId,
          securityUserId: securityStaff.id,
          type: "ENTRY",
          imagePath: storedImage,
          notes: [lateNote, notes].filter(Boolean).join(" · ") || null,
        },
      });
      for (const sib of siblings) {
        await tx.movement.create({
          data: {
            permissionId: sib.id,
            facultyId: sib.facultyId,
            gateId,
            securityUserId: securityStaff.id,
            type: "ENTRY",
            createdAt: entryMove.createdAt,
            notes: tripNote,
          },
        });
        const sibDone = await tx.permission.updateMany({
          where: { id: sib.id, status: permission.type === "ENTRY" ? "APPROVED" : "EXITED" },
          data: { status: "COMPLETED" },
        });
        if (sibDone.count !== 1) throw new Error("A joined pass changed at the same moment. Scan again.");
        if (sib.qr) await tx.qrCredential.update({ where: { id: sib.qr.id }, data: { usedForEntry: true, ...(permission.type === "ENTRY" ? { usedForExit: true } : {}), active: false } });
      }
      // Complete the pass only from the state that was checked above
      const done = await tx.permission.updateMany({
        where: { id: permissionId, status: permission.type === "ENTRY" ? "APPROVED" : "EXITED" },
        data: { status: "COMPLETED" },
      });
      if (done.count !== 1) throw new Error("Entry already registered for this permission");
      await tx.qrCredential.update({
        where: { id: permission.qr!.id },
        data: { usedForEntry: true, active: false },
      });
      // Came to work: today's leave becomes what the time until now counts as
      if (cameToWork && hourTimings) {
        const now = new Date();
        const start = istTimeOn(now, hourTimings.morningStart) ?? now;
        const afternoon = istTimeOn(now, hourTimings.afternoonStart) ?? now;
        const c = cameToWork as { outcome: CameToWorkOutcome };
        await allowPassChange(tx, `Came to work during leave: ${CAME_TO_WORK_LABEL[c.outcome]}`);
        if (c.outcome === "NONE") {
          await tx.permission.update({ where: { id: permissionId }, data: { status: "CANCELLED", cancelledAt: now, numberOfDays: 0 } });
        } else if (c.outcome === "ONE_HOUR") {
          await tx.permission.update({ where: { id: permissionId }, data: { requestType: "ONE_HOUR", numberOfDays: 0, expectedExit: addMinutes(start, PERMISSION_MINUTES), expectedReturn: addMinutes(start, PERMISSION_MINUTES) } });
        } else if (c.outcome === "HALF_DAY_CL") {
          await tx.permission.update({ where: { id: permissionId }, data: { requestType: "HALF_DAY_CL", numberOfDays: 0.5, expectedExit: start, expectedReturn: afternoon } });
        }
      }
      if (permission.studentId) {
        await tx.student.update({
          where: { id: permission.studentId },
          data: { status: "INSIDE" },
        });
      }
      // Back on campus: any other trip they never returned on is over
      await closeSupersededTrips(tx, permission, [permissionId, ...entryTripIds]);

    });
  } catch (err: any) {
    if (err?.code === "P2002") return { error: "Entry already registered for this permission" };
    return { error: gateErrorText(err, "Could not save the entry. Scan again.") };
  }

  // Saved: a problem refreshing pages or notifying must not tell the guard it failed
  try {
    clearSecurityCaches();
    notifyLive("gate");
    notifyPassHolder(permissionId, ...entryTripIds);
    if (cameToWork) {
      const c = cameToWork as { outcome: CameToWorkOutcome; lateMinutes: number };
      notifyLeaveDay(permissionId, c.outcome === "NONE" ? "Came to work on time: leave cancelled" : `Came to work: counted as ${CAME_TO_WORK_LABEL[c.outcome]}`, `Scanned in at ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}${c.lateMinutes > 0 ? ` · ${formatDelay(c.lateMinutes)} after college start` : ""}`);
    }
    revalidatePath("/security");
    revalidatePath("/security/log");
    revalidatePath("/student");
    revalidatePath("/admin");
    revalidatePath("/faculty");
    revalidatePath("/warden");
  } catch (err: any) {
    console.error("[gate] saved, but refresh / notify failed:", err?.message);
  }
  // (set inside the save above)
  const settled = overstay as OverstayCalc | null;
  if (settled) notifyOverstay(overstayPassId);
  return { success: true, overstay: settled ? { outcome: settled.outcome, session: settled.session, lateMinutes: settled.lateMinutes } : null };
}

/**
 * Get security dashboard data
 */
export async function getSecurityDashboard() {
  await requireRole("SECURITY", "ADMIN");

  const today = istStartOfDay();

  const [
    outsiderVisitsToday,
    studentExitsToday,
    studentEntriesToday,
    outsidersInside,
    recentMovements,
    gates,
  ] = await Promise.all([
    prisma.outsider.count({ where: { entryTime: { gte: today } } }),
    prisma.movement.count({
      where: { type: "EXIT", createdAt: { gte: today } },
    }),
    prisma.movement.count({
      where: { type: "ENTRY", createdAt: { gte: today } },
    }),
    prisma.outsider.count({ where: { status: "INSIDE" } }),
    prisma.movement.findMany({
      where: { createdAt: { gte: today } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        type: true,
        createdAt: true,
        notes: true,
        student: {
          select: {
            studentRoll: true,
            profile: { select: { name: true } },
          },
        },
        faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, email: true, phone: true } } } },
        gate: { select: { name: true } },
        permission: {
          select: { purpose: true, destination: true },
        },
      },
    }),
    prisma.gate.findMany({
      where: { active: true },
      select: { id: true, name: true, location: true },
    }),
  ]);

  const result = {
    stats: { outsiderVisitsToday, studentExitsToday, studentEntriesToday, outsidersInside },
    recentMovements,
    gates,
  };

  fillMovementPeople(result);
  return result;
}

/** Rows per page on the Gate Log screen */
const LOG_PAGE_SIZE = 20;

type LogTab = "ENTRIES" | "EXITS" | "OUTSIDERS";

/**
 * Gate Log (Security): one IST day, one page at a time (search runs in the database).
 *
 * - Without `opts` (the screen as it opens, and the Security warm-up): the first
 *   page of each list (entries, exits, visitor visits) and the day's counts.
 * - With `opts.tab`: that list only, the asked-for page, filtered by `opts.q`,
 *   with `total` = how many rows match (for the pager).
 *
 * `counts` are always the whole day's (the tab badges). Before, every row of
 * the day (up to 1,500 per list) was sent each time the log opened.
 */
export async function getSecurityLogData(dateStr?: string, opts?: { tab?: string; q?: string; page?: number }) {
  await requireRole("SECURITY", "ADMIN");

  const { start: targetDate, end: endOfDay, dateStr: selectedDate } = istDayRangeFromParam(dateStr);
  const tab: LogTab | null = opts?.tab === "ENTRIES" || opts?.tab === "EXITS" || opts?.tab === "OUTSIDERS" ? opts.tab : null;
  const q = tab && typeof opts?.q === "string" ? opts.q.trim().slice(0, 100) : "";
  const page = tab ? Math.max(1, Math.floor(Number(opts?.page) || 1)) : 1;
  const skip = (page - 1) * LOG_PAGE_SIZE;

  const movementWhere = (type: "ENTRY" | "EXIT", search: boolean): Prisma.MovementWhereInput => ({
    type,
    createdAt: { gte: targetDate, lt: endOfDay },
    ...(search
      ? everyWord(q, (w) => {
          const contains = { contains: w, mode: "insensitive" as const };
          return [
            { student: { profile: { name: contains } } },
            { student: { studentRoll: contains } },
            { faculty: { profile: { name: contains } } },
            { faculty: { employeeId: contains } },
          ];
        })
      : {}),
  });
  const outsiderWhere = (search: boolean): Prisma.OutsiderWhereInput => ({
    entryTime: { gte: targetDate, lt: endOfDay },
    ...(search
      ? everyWord(q, (w) => {
          const contains = { contains: w, mode: "insensitive" as const };
          return [{ name: contains }, ...phoneWords(w).map((v) => ({ phone: { contains: v } })), { vehicleNumber: contains }];
        })
      : {}),
  });
  const movementSelect = {
    id: true, type: true, createdAt: true, notes: true,
    student: { select: { studentRoll: true, profile: { select: { name: true, phone: true } } } },
    faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, email: true, phone: true } } } },
    gate: { select: { name: true } },
    permission: { select: { purpose: true, destination: true } },
  } satisfies Prisma.MovementSelect;
  const want = (t: LogTab) => !tab || tab === t;
  const listMovements = (type: "ENTRY" | "EXIT") =>
    prisma.movement.findMany({ where: movementWhere(type, true), orderBy: { createdAt: "desc" }, skip, take: LOG_PAGE_SIZE, select: movementSelect });

  const [studentEntries, studentExits, outsiderVisits, entries, exits, visits, matching] = await Promise.all([
    want("ENTRIES") ? listMovements("ENTRY") : null,
    want("EXITS") ? listMovements("EXIT") : null,
    want("OUTSIDERS")
      ? prisma.outsider.findMany({ where: outsiderWhere(true), orderBy: { entryTime: "desc" }, skip, take: LOG_PAGE_SIZE })
      : null,
    prisma.movement.count({ where: movementWhere("ENTRY", false) }),
    prisma.movement.count({ where: movementWhere("EXIT", false) }),
    prisma.outsider.count({ where: outsiderWhere(false) }),
    // Rows matching the search in the chosen list (without a search: the day's count)
    tab && q
      ? tab === "OUTSIDERS"
        ? prisma.outsider.count({ where: outsiderWhere(true) })
        : prisma.movement.count({ where: movementWhere(tab === "ENTRIES" ? "ENTRY" : "EXIT", true) })
      : null,
  ]);

  const dayTotal = tab === "ENTRIES" ? entries : tab === "EXITS" ? exits : visits;
  const result = {
    studentEntries: studentEntries ?? [],
    studentExits: studentExits ?? [],
    outsiderVisits: outsiderVisits ?? [],
    counts: { entries, exits, visits },
    total: tab ? matching ?? dayTotal : null,
    page,
    pageSize: LOG_PAGE_SIZE,
    selectedDate,
  };

  fillMovementPeople(result);
  return result;
}
