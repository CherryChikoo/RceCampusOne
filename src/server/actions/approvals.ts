"use server";

import { exitQrExpiresAt } from "@/lib/passes/return-scan";
import { joinOpenTrip } from "@/lib/passes/faculty-trips-db";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import type { ApproverType, Prisma } from "@prisma/client";
import { notifyApprovers, notifyLive, notifyPassHolder, notifyTripJoin } from "@/lib/realtime/notify";
import { prisma } from "@/lib/db/prisma";
import { avatarUrlFor, requireRole } from "@/lib/auth/helpers";
import { generateQrToken } from "@/lib/qr/token";
import { revalidatePath } from "next/cache";
import { getApprovableScope } from "@/server/approvable-scope";
import { APPROVAL_EXPIRY_MINUTES, batchApprovalSchema } from "@/lib/validation/schemas";
import { istDayRange, istStartOfDay } from "@/lib/time/ist";
import { hodCanDecide, isMentorUnavailable, MENTOR_ROLES, MENTOR_AVAILABILITY_SELECT, MENTOR_UNAVAILABLE_WHERE } from "@/lib/permissions/mentor";
import type { MentorRequestItem, MentorRequestsPage } from "@/lib/permissions/mentor-types";

// No in-memory copies of these lists: several server instances run at once,
// and a copy kept by one is not cleared by a change made on another (a saved
// record would vanish and come back on reload). The queries take milliseconds.
function invalidateApprovalsCache() {}

function clampExpiryMinutes(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return APPROVAL_EXPIRY_MINUTES.DEFAULT;
  return Math.min(APPROVAL_EXPIRY_MINUTES.MAX, Math.max(APPROVAL_EXPIRY_MINUTES.MIN, Math.round(n)));
}

/**
 * Faculty/Warden/HOD/Director/Dean approves or rejects a permission request
 */
export async function handleApproval(
  permissionId: string,
  action: "APPROVE" | "REJECT",
  reason?: string,
  expiryMinutes?: number
) {
  const user = await requireRole("WARDEN", "FACULTY_ADMIN", "DEAN", "DIRECTOR");

  if (typeof permissionId !== "string" || !permissionId) return { error: "Invalid request" };
  if (action !== "APPROVE" && action !== "REJECT") return { error: "Invalid action" };
  const trimmedReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";

  if (action === "REJECT" && !trimmedReason) {
    return { error: "A reason is required when rejecting a request" };
  }

  const scope = await getApprovableScope(user);
  if (!scope) return { error: user.role === "DEAN" || user.role === "DIRECTOR" ? "You do not approve faculty passes" : "Approver record not found" };

  const permission = await prisma.permission.findFirst({
    where: { AND: [{ id: permissionId, status: "PENDING" }, scope.where] },
    select: {
      id: true,
      studentId: true,
      facultyId: true,
      exitDate: true,
      endDate: true,
      expectedExit: true,
      type: true,
      passKind: true,
      approvalMode: true,
      hodApprovedAt: true,
      deanApprovedAt: true,
      mentorStatus: true,
      ...MENTOR_AVAILABILITY_SELECT,
    },
  });

  if (!permission) {
    return { error: "Permission request not found or already processed" };
  }
  if (!hodCanDecide({ mentorStatus: permission.mentorStatus, mentorUnavailable: isMentorUnavailable(permission) })) {
    return { error: MENTOR_WAITING_ERROR };
  }

  const approvalRecord = {
    approverType: user.role as ApproverType,
    facultyId: scope.facultyRecordId,
    wardenId: scope.wardenRecordId,
  };

  if (action === "REJECT") {
    try {
      await prisma.$transaction(async (tx) => {
        const updated = await tx.permission.updateMany({
          where: { id: permissionId, status: "PENDING", ...MENTOR_DONE },
          data: { status: "REJECTED", rejectedAt: new Date(), rejectionReason: trimmedReason },
        });
        if (updated.count !== 1) throw new Error(ALREADY_PROCESSED);
        await tx.permissionApproval.upsert({
          where: { permissionId },
          create: { permissionId, ...approvalRecord, approved: false, reason: trimmedReason },
          update: { ...approvalRecord, approved: false, reason: trimmedReason },
        });
      });
    } catch (err: any) {
      if (err?.message === ALREADY_PROCESSED) return { error: "This request was already processed by someone else." };
      console.error("[handleApproval] reject failed:", err?.message);
      return { error: "Failed to reject request" };
    }

    invalidateApprovalsCache();
    revalidateApprovalPaths();
    notifyPassHolder(permissionId);
  notifyApprovers(permissionId);
    return { success: true, action: "REJECTED" };
  }

  // APPROVE flow — QR validity (for leaving; the return QR has no time limit):
  // the chosen time (15 minutes unless the approver chose longer) from the planned
  // exit time, or from now if that is later (approved at 10 am for a 5 pm outing:
  // 5:00–5:15 pm). Never past the end of the exit day. (exitQrExpiresAt)
  const now = new Date();
  const exitDay = istDayRange(permission.exitDate);
  // Coming in and the hostel pass are scanned when the student arrives, at a time nobody can
  // plan to the minute (the mentor step also delays approval): valid until the end of the day.
  // Faculty passes are not cut short before use: the QR works until the end of the pass's LAST day
  // (a leave or OD over several days stays valid all through; late exits and arrivals are allowed
  // and shown as delayed at the gate).
  const expiresAt = permission.facultyId
    ? istDayRange(permission.endDate ?? permission.exitDate).end
    : permission.type === "ENTRY" || permission.passKind === "HOSTEL"
      ? exitDay.end
      : exitQrExpiresAt({
          exitDayStart: exitDay.start,
          exitDayEnd: exitDay.end,
          expectedExit: permission.expectedExit,
          chosenMinutes: clampExpiryMinutes(expiryMinutes ?? APPROVAL_EXPIRY_MINUTES.DEFAULT),
          now,
        });

  const qrTargetId = permission.studentId || permission.facultyId;
  if (!qrTargetId) return { error: "No student or faculty attached to permission" };

  const { token } = await generateQrToken(permissionId, qrTargetId, expiresAt);

  // "BOTH" faculty passes: HOD and Dean must each approve; the second approval issues the QR.
  const isDual = permission.approvalMode === "BOTH" && !!permission.facultyId;
  const myStep: "HOD" | "DEAN" | null = isDual ? (user.role === "DEAN" ? "DEAN" : "HOD") : null;
  let finalized = true;

  try {
    await prisma.$transaction(async (tx) => {
      if (isDual) {
        // Serialize HOD/Dean approvals of the same pass so the final step is never missed
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"approval:" + permissionId}))`;
        const current = await tx.permission.findUnique({
          where: { id: permissionId },
          select: { status: true, hodApprovedAt: true, deanApprovedAt: true },
        });
        if (!current || current.status !== "PENDING") throw new Error(ALREADY_PROCESSED);
        if (myStep === "HOD" && current.hodApprovedAt) throw new Error(ALREADY_APPROVED_BY_YOU);
        if (myStep === "DEAN" && current.deanApprovedAt) throw new Error(ALREADY_APPROVED_BY_YOU);

        // Only while still PENDING: a cancel / reject / expiry at the same moment wins
        const stamped = await tx.permission.updateMany({
          where: { id: permissionId, status: "PENDING", ...MENTOR_DONE },
          data:
            myStep === "HOD"
              ? { hodApprovedAt: now, hodApproverId: user.profileId }
              : { deanApprovedAt: now, deanApproverId: user.profileId },
        });
        if (stamped.count !== 1) throw new Error(ALREADY_PROCESSED);

        const otherApproved = myStep === "HOD" ? !!current.deanApprovedAt : !!current.hodApprovedAt;
        if (!otherApproved) {
          finalized = false; // waiting for the other approver
          return;
        }
      }

      const updated = await tx.permission.updateMany({
        where: { id: permissionId, status: "PENDING", ...MENTOR_DONE },
        data: { status: "APPROVED", approvedAt: now },
      });
      if (updated.count !== 1) throw new Error(ALREADY_PROCESSED);
      await tx.permissionApproval.upsert({
        where: { permissionId },
        create: { permissionId, ...approvalRecord, approved: true, reason: trimmedReason || null },
        update: { ...approvalRecord, approved: true, reason: trimmedReason || null },
      });
      await tx.qrCredential.upsert({
        where: { permissionId },
        create: { permissionId, token, expiresAt, active: true },
        update: { token, expiresAt, active: true, usedForExit: false, usedForEntry: false },
      });
    });
  } catch (err: any) {
    if (err?.message === ALREADY_PROCESSED) return { error: "This request was already processed by someone else." };
    if (err?.message === ALREADY_APPROVED_BY_YOU) {
      return { error: `You already approved this pass. It is waiting for the ${myStep === "HOD" ? "Dean" : "HOD"}.` };
    }
    console.error("[handleApproval] approve failed:", err?.message);
    return { error: "Failed to approve request" };
  }

  // A faculty pass approved while they are already out on a pass it joins by time: added to that trip
  if (finalized && permission.facultyId) {
    await joinOpenTrip(permissionId, await getHalfDayTimings());
    notifyTripJoin(permissionId);
  }
  invalidateApprovalsCache();
  revalidateApprovalPaths();
  notifyPassHolder(permissionId);
  notifyApprovers(permissionId);
  if (!finalized) {
    return {
      success: true,
      action: "PARTIAL" as const,
      message: `Approved. The pass now needs the ${myStep === "HOD" ? "Dean's" : "HOD's"} approval.`,
    };
  }
  return { success: true, action: "APPROVED" as const };
}

const ALREADY_APPROVED_BY_YOU = "ALREADY_APPROVED_BY_YOU";

const MENTOR_WAITING_ERROR = "Waiting for the mentor's approval";
/** Writes that decide a pass only match when no mentor step is open (null does not match `not`) */
const MENTOR_DONE = {
  OR: [
    { mentorStatus: null },
    { mentorStatus: { not: "WAITING" } },
    // Still with a mentor who cannot act: the HOD may decide (same rule as isMentorUnavailable)
    { AND: [{ mentorStatus: "WAITING" }, MENTOR_UNAVAILABLE_WHERE] },
  ],
} satisfies Prisma.PermissionWhereInput;

const ALREADY_PROCESSED = "ALREADY_PROCESSED";

function revalidateApprovalPaths() {
  for (const p of [
    "/faculty", "/warden", "/warden/requests",
    "/faculty-admin", "/faculty-admin/requests", "/director", "/director/activity",
    "/dean", "/dean/requests", "/student",
  ]) {
    revalidatePath(p);
  }
  // Faculty / outing books on the gate screens
  notifyLive("gate");
}

/**
 * Batch approval — approve up to 5 permissions concurrently
 */
export async function batchApproval(
  permissionIds: string[],
  action: "APPROVE" | "REJECT",
  reason?: string
) {
  await requireRole("WARDEN", "FACULTY_ADMIN", "DEAN", "DIRECTOR");

  const parsed = batchApprovalSchema.safeParse({ permissionIds, action, reason: reason ?? "" });
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  // Execute up to 5 requests concurrently; each is individually authorized and atomic
  const results = await Promise.all(
    parsed.data.permissionIds.map(async (id) => {
      try {
        const res: any = await handleApproval(id, action, reason);
        return {
          id,
          success: !res?.error,
          error: res?.error,
          /** "PARTIAL" = a Both-HOD-and-Dean pass still waiting for the other approver */
          action: res?.action as string | undefined,
        };
      } catch (err: any) {
        return {
          id,
          success: false,
          error: err?.message || "Failed to process request",
        };
      }
    })
  );

  const failures = results.filter((r) => !r.success);
  if (failures.length > 0) {
    return {
      success: false,
      error: failures.map((f) => f.error).filter(Boolean)[0] || "Some requests failed to process",
      results,
    };
  }

  return { success: true, results };
}

/**
 * Get all requests for faculty (up to 100)
 */
export async function getFacultyAllRequests() {
  const user = await requireRole("FACULTY");

  const faculty = await prisma.faculty.findUnique({
    where: { profileId: user.profileId },
    select: { id: true },
  });

  if (!faculty) return [];

  return prisma.permission.findMany({
    where: {
      approverId: faculty.id,
      approverType: "FACULTY",
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      student: {
        select: {
          studentRoll: true,
          department: true,
          year: true,
          section: true,
          profile: {
            select: { name: true, email: true },
          },
        },
      },
      qr: {
        select: {
          usedForExit: true,
          usedForEntry: true,
        },
      },
    },
  });
}

/** Warden's request queue tabs (Student Requests screen) */
const WARDEN_TAB_STATUS = {
  PENDING: ["PENDING"],
  ACCEPTED: ["APPROVED", "COMPLETED", "EXITED"],
  REJECTED: ["REJECTED"],
} as const;

/**
 * One page of the warden's request queue (Student Requests screen), with the
 * count of every tab. The queue: today's requests (resets daily), anything
 * still pending, and hostellers still out on a pass from an earlier day (shown
 * as delayed when late) — history is in Activity. Only the page on screen is
 * sent; the screen reloads it the moment a request arrives, is cancelled or is
 * decided (live "requests" ping).
 */
export async function getWardenRequests(params?: { tab?: string; page?: number; pageSize?: number }) {
  const user = await requireRole("WARDEN");
  const warden = await prisma.warden.findUnique({ where: { profileId: user.profileId }, select: { id: true } });
  if (!warden) return { error: "Warden record not found" };

  const tab = params?.tab === "ALL" || params?.tab === "ACCEPTED" || params?.tab === "REJECTED" ? params.tab : "PENDING";
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(params?.pageSize) || 20)));
  const page = Math.min(500, Math.max(1, Math.floor(Number(params?.page) || 1)));

  const base: Prisma.PermissionWhereInput = {
    approverId: warden.id,
    approverType: "WARDEN",
    OR: [
      { createdAt: { gte: istStartOfDay() } },
      { status: "PENDING" },
      { status: "EXITED", type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } },
    ],
  };
  const where: Prisma.PermissionWhereInput =
    tab === "ALL" ? base : { AND: [base, { status: { in: [...WARDEN_TAB_STATUS[tab]] } }] };

  const groups = await prisma.permission.groupBy({ by: ["status"], where: base, _count: { _all: true } });
  const n = (statuses: readonly string[]) => groups.reduce((sum, g) => sum + (statuses.includes(g.status) ? g._count._all : 0), 0);
  const counts = {
    ALL: groups.reduce((sum, g) => sum + g._count._all, 0),
    PENDING: n(WARDEN_TAB_STATUS.PENDING),
    ACCEPTED: n(WARDEN_TAB_STATUS.ACCEPTED),
    REJECTED: n(WARDEN_TAB_STATUS.REJECTED),
  };
  const total = counts[tab];
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));

  const rows = total
    ? await prisma.permission.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (current - 1) * pageSize,
        take: pageSize,
        include: {
          student: {
            select: {
              studentRoll: true, department: true, year: true, roomNumber: true, hostelBlock: true,
              profile: { select: { name: true, email: true } },
            },
          },
          qr: { select: { usedForExit: true, usedForEntry: true } },
        },
      })
    : [];

  return { rows, total, page: current, pageSize, counts };
}

/**
 * Get faculty dashboard stats
 */
export async function getFacultyDashboard() {
  const user = await requireRole("FACULTY");

  const faculty = await prisma.faculty.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, department: true, designation: true, maxApprovals: true },
  });

  if (!faculty) return null;

  const today = istStartOfDay();

  const [
    totalStudents,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    recentApprovals,
  ] = await Promise.all([
    prisma.student.count({ where: { facultyId: faculty.id } }),
    prisma.permission.count({
      where: {
        approverId: faculty.id,
        status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
        approvedAt: { gte: today },
      },
    }),
    prisma.permission.count({
      where: {
        approverId: faculty.id,
        status: "REJECTED",
        rejectedAt: { gte: today },
      },
    }),
    prisma.movement.count({
      where: {
        student: { facultyId: faculty.id },
        type: "EXIT",
        createdAt: { gte: today },
      },
    }),
    prisma.movement.count({
      where: {
        student: { facultyId: faculty.id },
        type: "ENTRY",
        createdAt: { gte: today },
      },
    }),
      prisma.permission.findMany({
      where: { approverId: faculty.id, approverType: "FACULTY" },
      orderBy: { updatedAt: "desc" },
      take: 10, // Only 10 for dashboard display (was 100 - massive waste)
      select: { // Use select instead of include for better performance
        id: true,
        status: true,
        type: true,
        purpose: true,
        destination: true,
        expectedExit: true,
        expectedReturn: true,
        createdAt: true,
        updatedAt: true,
        rejectionReason: true,
        student: {
          select: {
            studentRoll: true,
            department: true,
            year: true,
            section: true,
            profile: { select: { name: true, phone: true } },
          },
        },
        qr: {
          select: {
            usedForExit: true,
            usedForEntry: true,
            expiresAt: true,
          }
        }
      },
    }),
  ]);

  const result = {
    faculty,
    stats: {
      totalStudents,
      approvedToday,
      rejectedToday,
      exitsToday,
      entriesToday,
    },
    recentActivity: recentApprovals,
  };

  return result;
}

/**
 * Get warden dashboard stats
 */
export async function getWardenDashboard() {
  const user = await requireRole("WARDEN");

  const warden = await prisma.warden.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, hostelBlock: true },
  });

  if (!warden) return null;

  const today = istStartOfDay();

  const [
    totalHostellers,
    pendingCount,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    recentApprovals,
  ] = await Promise.all([
      prisma.student.count({ where: { wardenId: warden.id } }),
      prisma.permission.count({
        // Every request still waiting (also from earlier days), as in the request queue
        where: { approverId: warden.id, status: "PENDING", approverType: "WARDEN" },
      }),
      prisma.permission.count({
        where: {
          approverId: warden.id,
          status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
          approvedAt: { gte: today },
        },
      }),
      prisma.permission.count({
        where: {
          approverId: warden.id,
          status: "REJECTED",
          rejectedAt: { gte: today },
        },
      }),
      prisma.movement.count({
        where: {
          student: { wardenId: warden.id },
          type: "EXIT",
          createdAt: { gte: today },
        },
      }),
      prisma.movement.count({
        where: {
          student: { wardenId: warden.id },
          type: "ENTRY",
          createdAt: { gte: today },
        },
      }),
      prisma.permission.findMany({
        where: { approverId: warden.id, approverType: "WARDEN" },
        orderBy: { updatedAt: "desc" },
        take: 10, // Only 10 for dashboard display (was 100)
        select: { // Use select instead of include
          id: true,
          status: true,
          type: true,
          purpose: true,
          destination: true,
          expectedExit: true,
          expectedReturn: true,
          createdAt: true,
          updatedAt: true,
          rejectionReason: true,
          student: {
            select: {
              studentRoll: true,
              roomNumber: true,
              profile: { select: { name: true, phone: true } },
            },
          },
          qr: {
            select: {
              usedForExit: true,
              usedForEntry: true,
              expiresAt: true,
            }
          }
        },
      }),
    ]);

  const result = {
    warden,
    stats: { 
      totalHostellers, 
      approvedToday,
      rejectedToday,
      exitsToday,
      entriesToday,
    },
    recentActivity: recentApprovals,
  };

  return result;
}

/**
 * The mentor's decision on a student's pass (1st-3rd years, HOD-approved passes):
 * approve (must tick "Parents informed") or reject (with a reason). Approving
 * hands the pass to the HOD; rejecting ends it. The mentor is a Faculty or an
 * HOD, Dean or Director, and must be the one the student chose for this pass.
 */
export async function handleMentorDecision(
  permissionId: string,
  action: "APPROVE" | "REJECT",
  opts: { parentsInformed?: boolean; reason?: string } = {}
) {
  const user = await requireRole(...MENTOR_ROLES);

  if (typeof permissionId !== "string" || !permissionId) return { error: "Invalid request" };
  if (action !== "APPROVE" && action !== "REJECT") return { error: "Invalid action" };
  const reason = typeof opts?.reason === "string" ? opts.reason.trim().slice(0, 500) : "";
  if (action === "APPROVE" && opts?.parentsInformed !== true) return { error: 'Tick "Parents informed" to approve' };
  if (action === "REJECT" && !reason) return { error: "A reason is required when rejecting a request" };

  const me = await prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { id: true } });
  if (!me) return { error: "Mentor record not found" };

  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"approval:" + permissionId}))`;
      const current = await tx.permission.findUnique({
        where: { id: permissionId },
        select: { status: true, mentorId: true, mentorStatus: true },
      });
      if (!current || current.mentorId !== me.id) throw new Error(NOT_YOUR_MENTEE);
      if (current.status !== "PENDING" || current.mentorStatus !== "WAITING") throw new Error(ALREADY_PROCESSED);

      // Only while still waiting with the mentor: a cancel / expiry at the same moment wins
      const where = { id: permissionId, status: "PENDING", mentorStatus: "WAITING", mentorId: me.id } as const;
      if (action === "APPROVE") {
        const done = await tx.permission.updateMany({
          where,
          data: { mentorStatus: "APPROVED", mentorApprovedAt: now, parentsInformedAt: now },
        });
        if (done.count !== 1) throw new Error(ALREADY_PROCESSED);
      } else {
        const done = await tx.permission.updateMany({
          where,
          data: { status: "REJECTED", mentorStatus: "REJECTED", rejectedAt: now, rejectionReason: reason },
        });
        if (done.count !== 1) throw new Error(ALREADY_PROCESSED);
        const rec = { approverType: "FACULTY" as ApproverType, facultyId: me.id, approved: false, reason };
        await tx.permissionApproval.upsert({
          where: { permissionId },
          create: { permissionId, ...rec },
          update: { ...rec, wardenId: null },
        });
      }
    });
  } catch (err: any) {
    if (err?.message === NOT_YOUR_MENTEE) return { error: "This request was not sent to you" };
    if (err?.message === ALREADY_PROCESSED) return { error: "This request was already processed." };
    console.error("[handleMentorDecision] failed:", err?.message);
    return { error: action === "APPROVE" ? "Failed to approve request" : "Failed to reject request" };
  }

  revalidateApprovalPaths();
  revalidatePath("/faculty/requests");
  notifyPassHolder(permissionId);
  notifyApprovers(permissionId);
  return { success: true, action: action === "APPROVE" ? ("MENTOR_APPROVED" as const) : ("REJECTED" as const) };
}

const NOT_YOUR_MENTEE = "NOT_YOUR_MENTEE";
const MENTOR_PAGE_SIZE = 20;
const MENTOR_DONE_DAYS = 30;

/**
 * One page of the mentor's requests (Requests screen, mentor section).
 * PENDING: waiting for me, oldest first. DONE: what I decided in the last 30
 * days, newest first. `pending` is the waiting count (for the tab / nav badge).
 */
export async function getMentorRequests(tab: "PENDING" | "DONE", page: number): Promise<MentorRequestsPage> {
  const user = await requireRole(...MENTOR_ROLES);
  // "Me" through the mentor relation (no separate lookup first: the counts and the page load together)
  const mine: Prisma.PermissionWhereInput = { mentor: { profileId: user.profileId } };

  const isDone = tab === "DONE";
  const pageNo = Math.min(500, Math.max(1, Math.floor(Number(page) || 1)));
  const waitingWhere: Prisma.PermissionWhereInput = { ...mine, mentorStatus: "WAITING", status: "PENDING" };
  const doneWhere: Prisma.PermissionWhereInput = {
    ...mine,
    createdAt: { gte: new Date(Date.now() - MENTOR_DONE_DAYS * 24 * 60 * 60 * 1000) },
    // Approved by me, or rejected by me
    OR: [{ mentorStatus: "APPROVED" }, { mentorStatus: "REJECTED" }],
  };
  const where = isDone ? doneWhere : waitingWhere;

  const pageOf = (p: number) =>
    prisma.permission.findMany({
        where,
        orderBy: isDone ? [{ createdAt: "desc" }, { id: "desc" }] : [{ createdAt: "asc" }, { id: "asc" }],
        skip: (p - 1) * MENTOR_PAGE_SIZE,
        take: MENTOR_PAGE_SIZE,
        select: {
          id: true, type: true, passKind: true, status: true, mentorStatus: true, purpose: true, destination: true,
          exitDate: true, expectedExit: true, expectedReturn: true, shortNotice: true, createdAt: true,
          mentorApprovedAt: true, parentsInformedAt: true, rejectionReason: true, rejectedAt: true, approvedAt: true,
          approverId: true,
          student: {
            select: {
              studentRoll: true, department: true, year: true, semester: true, section: true, studentType: true,
              fatherName: true, fatherPhone: true, motherName: true, motherPhone: true,
              guardianName: true, guardianPhone: true, guardianRelation: true,
              profile: { select: { id: true, name: true, phone: true, avatarUpdatedAt: true } },
            },
          },
        },
      });
  const [pending, doneTotal, firstTry] = await Promise.all([
    prisma.permission.count({ where: waitingWhere }),
    isDone ? prisma.permission.count({ where: doneWhere }) : Promise.resolve(null),
    pageOf(pageNo),
  ]);
  const count = doneTotal ?? pending;
  const current = Math.min(pageNo, Math.max(1, Math.ceil(count / MENTOR_PAGE_SIZE)));
  // Asked for a page past the end (a list that just got shorter): the last page instead
  const rows = current === pageNo || !count ? firstTry : await pageOf(current);

  // The HOD who decides after the mentor: approverId is the HOD's Profile id
  const hodIds = [...new Set(rows.map((r) => r.approverId).filter((x): x is string => !!x))];
  const hods = hodIds.length
    ? await prisma.profile.findMany({
        where: { OR: [{ id: { in: hodIds } }, { faculty: { id: { in: hodIds } } }] },
        select: { id: true, name: true, faculty: { select: { id: true } } },
      })
    : [];

  const items: MentorRequestItem[] = rows.map((r) => {
    const st = r.student;
    const parents: MentorRequestItem["student"]["parents"] = [];
    if (st?.fatherPhone) parents.push({ label: "Father", name: st.fatherName, phone: st.fatherPhone });
    if (st?.motherPhone) parents.push({ label: "Mother", name: st.motherName, phone: st.motherPhone });
    if (st?.guardianPhone) parents.push({ label: st.guardianRelation?.trim() || "Guardian", name: st.guardianName, phone: st.guardianPhone });
    const hod = hods.find((h) => h.id === r.approverId || h.faculty?.id === r.approverId);
    return {
      id: r.id,
      kind: r.passKind === "HOSTEL" ? "HOSTEL" : r.type === "ENTRY" ? "ENTRY" : "EXIT",
      status: r.status,
      mentorStatus: r.mentorStatus,
      purpose: r.purpose,
      destination: r.destination,
      exitDate: r.exitDate.toISOString(),
      expectedExit: r.expectedExit ? r.expectedExit.toISOString() : null,
      expectedReturn: r.expectedReturn ? r.expectedReturn.toISOString() : null,
      shortNotice: r.shortNotice,
      createdAt: r.createdAt.toISOString(),
      mentorApprovedAt: r.mentorApprovedAt ? r.mentorApprovedAt.toISOString() : null,
      parentsInformedAt: r.parentsInformedAt ? r.parentsInformedAt.toISOString() : null,
      rejectionReason: r.rejectionReason,
      rejectedAt: r.rejectedAt ? r.rejectedAt.toISOString() : null,
      approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
      student: {
        name: st?.profile.name ?? "Student",
        roll: st?.studentRoll ?? "",
        department: st?.department ?? null,
        year: st?.year ?? null,
        semester: st?.semester ?? null,
        section: st?.section ?? null,
        studentType: st?.studentType ?? "DAY_SCHOLAR",
        phone: st?.profile.phone ?? null,
        avatarUrl: st ? avatarUrlFor({ profileId: st.profile.id, avatarVersion: st.profile.avatarUpdatedAt ? st.profile.avatarUpdatedAt.getTime() : null }) : null,
        parents,
      },
      hodName: hod?.name ?? null,
    };
  });

  return { success: true, items, total: count, page: current, pageSize: MENTOR_PAGE_SIZE, pending };
}
