import { generateLiveQrToken } from "@/server/actions/permissions";
import { NextResponse, after } from "next/server";
import { getAuthUser } from "@/lib/auth/helpers";
import { prisma } from "@/lib/db/prisma";
import { getDepartmentVariants } from "@/lib/constants";
import { autoExpireOutdatedPermissions } from "@/lib/permissions/auto-expire";
import { resolveStudentApprover, getFacultyApproverOptions } from "@/lib/permissions/approver";
import { istDateString, istStartOfDay } from "@/lib/time/ist";
import { fillMovementPeople } from "@/lib/people";
import { getAdminMonitorCounts } from "@/lib/dashboard/admin-monitor";
import { canScanReturn, OPEN_TRIP_WHERE } from "@/lib/passes/return-scan";
import { closeAllSupersededTrips } from "@/lib/passes/close-trips";
import { passSig } from "@/lib/passes/pass-sig";
import { isMentorUnavailable, MENTOR_UNAVAILABLE_WHERE, mentorStepFor } from "@/lib/permissions/mentor";
import { SUPERVISOR_REQUEST_SELECT, supervisorRequestsScope } from "@/lib/passes/supervisor-requests";

/**
 * Unified preload endpoint — returns ALL data the logged-in user needs
 * in a single request, keyed by data type.
 *
 * This replaces dozens of individual server-side data-fetching calls
 * and allows the client to cache everything locally in Zustand.
 *
 * GET /api/data/preload
 */
export async function GET(req: Request) {
  // ?light=1: the regular refresh (every few minutes, after an approve / reject).
  // It skips the people directories (department students, hostellers, faculty
  // lists), which change rarely and are most of the payload; the browser keeps
  // the copy from the last full load. Requests, counts and passes always come.
  const light = new URL(req.url).searchParams.get("light") === "1";
  const startedAt = Date.now();
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
    }

    // Clean up expired passes (time limit ended or previous days) after the answer
    // is sent, so it never delays loading: every screen and the scan already
    // check expiry themselves. Not for Security (the scan re-checks every pass).
    if (user.role !== "SECURITY") {
      after(() => autoExpireOutdatedPermissions().then(() => undefined));
    }

    const loaders: Record<string, () => Promise<unknown>> = {
      FACULTY: async () => {
        // Who this faculty member can send their own pass to (HOD / Dean / Both), alongside
        // (the faculty record is read once and shared: the HOD lookup needs the department, nothing waits for it otherwise)
        const facultyRow = loadFacultyRow(user.profileId);
        const [data, approverOptions] = await Promise.all([
          preloadFaculty(user.profileId, light, facultyRow),
          getFacultyApproverOptions(user, facultyRow.then((f) => f?.department)),
        ]);
        return { ...data, approverOptions };
      },
      WARDEN: () => preloadWarden(user.profileId, light),
      STUDENT: () => preloadStudent(user.profileId),
      SECURITY: () => preloadSecurity(),
      FACULTY_ADMIN: () => preloadFacultyAdmin(user.profileId, light),
      ADMIN: () => preloadAdmin(),
      DIRECTOR: () => preloadDirector(user.profileId, light),
      DEAN: () => preloadDean(user.profileId, light),
      SECURITY_SUPERVISOR: () => preloadSupervisor(),
      // Estate Manager: its screens load their own data (books to verify)
      ESTATE_MANAGER: async () => ({}),
      CIVIL_ENGINEER: async () => ({}),
      CIVIL_SUPERVISOR: async () => ({}),
      // Reception: its screens load their own data (visitors inside, faculty, students)
      RECEPTION: async () => ({}),
    };
    const loader = loaders[user.role];
    if (!loader) {
      return NextResponse.json({ error: "Unknown role" }, { status: 400, headers: NO_STORE });
    }
    // __profileId lets each tab detect that the browser's session now belongs to someone else
    const data = (await loader()) as Record<string, unknown>;
    // Faculty gate movements: show the faculty member, not "Unknown"
    fillMovementPeople(data);
    const ms = Date.now() - startedAt;
    if (ms > 1500) console.warn(`[preload] slow: ${user.role} ${light ? "light" : "full"} ${ms}ms`);
    return NextResponse.json({ ...data, __profileId: user.profileId, __light: light }, { headers: NO_STORE });
  } catch (err: any) {
    console.error("[Preload] Error:", err?.message);
    return NextResponse.json({ error: "Failed to load data" }, { status: 500, headers: NO_STORE });
  }
}

const NO_STORE = { "Cache-Control": "private, no-store" };

/** QR credential fields safe to send to the browser (never the stored token). */
const QR_PUBLIC_SELECT = {
  id: true,
  expiresAt: true,
  active: true,
  usedForExit: true,
  usedForEntry: true,
} as const;

// ──────────────────────────────────────────────────────────────
// HOD (FACULTY ADMIN) PRELOAD
// ──────────────────────────────────────────────────────────────

async function preloadFacultyAdmin(profileId: string, light = false) {
  const faculty = await prisma.faculty.findUnique({
    where: { profileId },
    select: { id: true, department: true, designation: true, maxApprovals: true, employeeId: true },
  });

  // An HOD's department decides what they can see and approve. Never guess it:
  // without a faculty record the account is not set up (the admin assigns it).
  if (!faculty) return { dashboard: null };

  const today = istStartOfDay();

  const deptVariants = getDepartmentVariants(faculty.department);
  const deptCondition = deptVariants.length > 0 ? [{ department: { in: deptVariants } }] : [];
  const studentDeptCondition = deptVariants.length > 0 ? [{ student: { department: { in: deptVariants } } }] : [];
  const facultyDeptCondition = deptVariants.length > 0 ? [{ faculty: { department: { in: deptVariants } } }] : [];

  // Requests this HOD is responsible for: routed to an HOD and belonging to
  // this department (students or faculty), never the HOD's own pass.
  const hodScope = {
    approverType: "FACULTY_ADMIN" as const,
    AND: [{ OR: [{ facultyId: null }, { facultyId: { not: faculty.id } }] }],
    OR: [
      { approverId: { in: [profileId, faculty.id] } },
      ...studentDeptCondition,
      ...facultyDeptCondition,
    ],
  };

  const [
    totalStudents,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    facultyPending,
    studentPending,
    waitingMentor,
    mentorPendingCount,
    allRequestRows,
    departmentFaculty,
    wardens,
  ] = await Promise.all([
    // Same scope as the HOD's Students list (current students: graduates are left out there)
    prisma.student.count({
      where: {
        graduatedAt: null,
        OR: [
          { facultyId: faculty.id },
          { mentors: { some: { facultyId: faculty.id } } },
          ...deptCondition,
        ],
      },
    }),
    prisma.permission.count({
      where: { ...hodScope, status: { in: ["APPROVED", "EXITED", "COMPLETED"] }, approvedAt: { gte: today } },
    }),
    prisma.permission.count({
      where: { ...hodScope, status: "REJECTED", rejectedAt: { gte: today } },
    }),
    prisma.movement.count({
      where: {
        type: "EXIT",
        createdAt: { gte: today },
        OR: [...studentDeptCondition, ...facultyDeptCondition],
      },
    }),
    prisma.movement.count({
      where: {
        type: "ENTRY",
        createdAt: { gte: today },
        OR: [...studentDeptCondition, ...facultyDeptCondition],
      },
    }),
    prisma.permission.count({
      // Not the ones this HOD already approved that now wait for the Dean ("Both"): they are not in "To decide" either
      where: { ...hodScope, AND: [...hodScope.AND, { NOT: { approvalMode: "BOTH", hodApprovedAt: { not: null } } }], status: "PENDING", facultyId: { not: null } },
    }),
    // Student passes the HOD can decide now (not the ones still with the mentor)
    prisma.permission.count({
      where: { ...hodScope, AND: [...hodScope.AND, { OR: [{ mentorStatus: null }, { mentorStatus: { not: "WAITING" } }, { AND: [{ mentorStatus: "WAITING" }, MENTOR_UNAVAILABLE_WHERE] }] }], status: "PENDING", studentId: { not: null } },
    }),
    // Still with the mentor (the HOD sees them, cannot decide yet)
    prisma.permission.count({
      where: { ...hodScope, status: "PENDING", mentorStatus: "WAITING", NOT: MENTOR_UNAVAILABLE_WHERE },
    }),
    // Waiting for this HOD as a mentor (nav badge; uses the mentor_id + status index)
    prisma.permission.count({
      where: { mentorId: faculty.id, mentorStatus: "WAITING", status: "PENDING" },
    }),
    // Requests tab = today's work only (resets every IST day). Older requests are
    // in the Activity tab. Still-pending ones stay until decided or expired.
    prisma.permission.findMany({
      where: {
        ...hodScope,
        AND: [
          ...hodScope.AND,
          {
            OR: [
              { createdAt: { gte: today } },
              { approvedAt: { gte: today } },
              { rejectedAt: { gte: today } },
              { status: "PENDING" },
              // Faculty still out on an earlier pass (shown as delayed when late)
              { status: "EXITED", facultyId: { not: null }, type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } },
            ],
          },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: light ? 60 : 500,
      include: {
        student: {
          select: {
            studentRoll: true,
            department: true,
            year: true,
            section: true,
            profile: { select: { name: true, email: true, phone: true } },
          },
        },
        faculty: {
          select: {
            department: true,
            designation: true,
            employeeId: true,
            profile: { select: { name: true, email: true, phone: true } },
          },
        },
        qr: { select: { usedForExit: true, usedForEntry: true, expiresAt: true } },
        // Mentor step (PassMentorFields): the mentor's name; the other fields are columns
        mentor: { select: { profile: { select: { name: true, active: true, role: true } } } },
      },
    }),
    // Department students are not sent here: the Students screen loads one page
    // at a time (getExecutiveStudents) — a department can have 1,000+ students.
    // Department faculty members
    light ? undefined : prisma.profile.findMany({
      where: {
        role: { in: ["FACULTY", "FACULTY_ADMIN"] },
        ...(deptVariants.length > 0 ? { faculty: { department: { in: deptVariants } } } : {}),
      },
      take: 100,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        active: true,
        role: true,
        faculty: {
          select: { id: true, department: true, designation: true, employeeId: true },
        },
      },
    }),
    // Wardens
    light ? undefined : prisma.warden.findMany({
      select: { id: true, hostelBlock: true, profile: { select: { name: true } } },
      orderBy: { profile: { name: "asc" } },
    }),
  ]);

  // Still with a mentor who cannot act: the HOD may decide (mentorUnavailable); the mentor's login details stay on the server
  const allRequests = allRequestRows.map(({ mentor, ...r }) => ({
    ...r,
    mentor: mentor ? { profile: { name: mentor.profile.name } } : null,
    mentorUnavailable: r.mentorStatus === "WAITING" && isMentorUnavailable({ mentorId: r.mentorId, mentor }),
  }));
  const recentActivity = allRequests.slice(0, 10);

  return {
    dashboard: {
      faculty,
      stats: {
        totalStudents,
        approvedToday,
        rejectedToday,
        exitsToday,
        entriesToday,
        facultyPending,
        studentPending,
        waitingMentor,
      },
      recentActivity,
    },
    mentorPendingCount,
    // Sent once (the screens read allRequests; "requests" was the same list again)
    allRequests,
    allUsers: departmentFaculty,
    wardens,
  };
}

// ──────────────────────────────────────────────────────────────
// FACULTY PRELOAD
// ──────────────────────────────────────────────────────────────

function loadFacultyRow(profileId: string) {
  return prisma.faculty.findUnique({
    where: { profileId },
    select: { id: true, department: true, designation: true, maxApprovals: true },
  });
}

async function preloadFaculty(profileId: string, light = false, facultyRow = loadFacultyRow(profileId)) {
  const faculty = await facultyRow;

  if (!faculty) return { dashboard: null };

  const today = istStartOfDay();

  const [
    totalStudents,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    recentApprovals,
    wardens,
    myPasses,
    mentorPendingCount,
  ] = await Promise.all([
    // Same scope as the faculty Students list: assigned + mentored, current students only
    prisma.student.count({ where: { graduatedAt: null, OR: [{ facultyId: faculty.id }, { mentors: { some: { facultyId: faculty.id } } }] } }),
    // Faculty do not approve passes (HOD / warden do); these are read-only
    // figures for the faculty member's assigned students.
    prisma.permission.count({
      where: {
        student: { facultyId: faculty.id },
        status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
        approvedAt: { gte: today },
      },
    }),
    prisma.permission.count({
      where: {
        student: { facultyId: faculty.id },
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
    // Recent passes of the faculty member's assigned students (view only)
    prisma.permission.findMany({
      where: { student: { facultyId: faculty.id } },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: {
        id: true, status: true, type: true, purpose: true, destination: true,
        expectedExit: true, expectedReturn: true, createdAt: true, updatedAt: true,
        rejectionReason: true, approverType: true,
        student: {
          select: {
            studentRoll: true, department: true, year: true, section: true,
            profile: { select: { name: true, phone: true } },
          },
        },
        qr: { select: { usedForExit: true, usedForEntry: true, expiresAt: true } },
      },
    }),
    // Assigned students: the Students screen loads them one page at a time (getExecutiveStudents)
    // Wardens list (for student assignment dropdowns)
    light ? undefined : prisma.warden.findMany({
      select: { id: true, hostelBlock: true, profile: { select: { name: true } } },
      orderBy: { profile: { name: "asc" } },
    }),
    // Faculty's own passes for today (IST): requested today, scheduled today or
    // later, a multi-day pass covering today, or still pending / approved.
    // A pass from an earlier day that was used to go out is history (Activity
    // tab) once they are back; while they are still out on it (no return yet,
    // even past its last day) it stays here, with its return QR.
    prisma.permission.findMany({
      where: {
        facultyId: faculty.id,
        OR: [
          { createdAt: { gte: today } },
          { exitDate: { gte: today } },
          { exitDate: { lt: today }, endDate: { gte: today } },
          { status: { in: ["PENDING", "APPROVED"] } },
          { status: "EXITED", type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        qr: { select: QR_PUBLIC_SELECT },
        // Only what the faculty screens read (type to tell out / back, time, gate name)
        movements: { select: { id: true, type: true, createdAt: true, notes: true, gate: { select: { name: true, location: true } } } },
      }
    }),
    // Student passes waiting for this faculty member as a mentor (nav badge)
    prisma.permission.count({
      where: { mentorId: faculty.id, mentorStatus: "WAITING", status: "PENDING" },
    }),
  ]);

  return {
    dashboard: {
      faculty,
      stats: { totalStudents, approvedToday, rejectedToday, exitsToday, entriesToday },
      recentActivity: recentApprovals,
    },
    mentorPendingCount,
    wardens,
    myPasses,
  };
}

// ──────────────────────────────────────────────────────────────
// WARDEN PRELOAD
// ──────────────────────────────────────────────────────────────

async function preloadWarden(profileId: string, light = false) {
  const warden = await prisma.warden.findUnique({
    where: { profileId },
    select: { id: true, hostelBlock: true },
  });

  if (!warden) return { dashboard: null };

  const today = istStartOfDay();

  const [
    totalHostellers,
    pendingCount,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    recentApprovals,
    wardens,
  ] = await Promise.all([
    prisma.student.count({ where: { wardenId: warden.id, graduatedAt: null } }),
    prisma.permission.count({
      // Every request still waiting (also from earlier days), as in the request queue
      // (not the ones still with a mentor: they cannot be decided yet, as in "To decide")
      where: { approverId: warden.id, status: "PENDING", approverType: "WARDEN", OR: [{ mentorStatus: null }, { mentorStatus: { not: "WAITING" } }, { AND: [{ mentorStatus: "WAITING" }, MENTOR_UNAVAILABLE_WHERE] }] },
    }),
    prisma.permission.count({
      where: {
        approverId: warden.id,
        status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
        approvedAt: { gte: today },
      },
    }),
    prisma.permission.count({
      where: { approverId: warden.id, status: "REJECTED", rejectedAt: { gte: today } },
    }),
    prisma.movement.count({
      where: { student: { wardenId: warden.id }, type: "EXIT", createdAt: { gte: today } },
    }),
    prisma.movement.count({
      where: { student: { wardenId: warden.id }, type: "ENTRY", createdAt: { gte: today } },
    }),
    prisma.permission.findMany({
      where: { approverId: warden.id, approverType: "WARDEN" },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: {
        id: true, status: true, type: true, purpose: true, destination: true,
        expectedExit: true, expectedReturn: true, createdAt: true, updatedAt: true,
        rejectionReason: true,
        student: {
          select: {
            studentRoll: true, roomNumber: true,
            profile: { select: { name: true, phone: true } },
          },
        },
        qr: { select: { usedForExit: true, usedForEntry: true, expiresAt: true } },
      },
    }),
    // The request queue loads one page at a time on its own screen (getWardenRequests)
    // Hostellers: the Students screen loads them one page at a time (getExecutiveStudents)
    light ? undefined : prisma.warden.findMany({
      select: { id: true, hostelBlock: true, profile: { select: { name: true } } },
      orderBy: { profile: { name: "asc" } },
    }),
  ]);

  return {
    dashboard: {
      warden,
      stats: { totalHostellers, pendingCount, approvedToday, rejectedToday, exitsToday, entriesToday },
      recentActivity: recentApprovals,
    },
    wardens,
    warden: warden,
  };
}

// ──────────────────────────────────────────────────────────────
// STUDENT PRELOAD
// ──────────────────────────────────────────────────────────────

async function preloadStudent(profileId: string) {
  const student = await prisma.student.findUnique({
    where: { profileId },
    select: {
      id: true, studentRoll: true, department: true, year: true, semester: true,
      section: true, studentType: true, hostelType: true, status: true,
      roomNumber: true, hostelBlock: true, wardenId: true, course: true,
      fatherPhone: true, motherPhone: true, guardianPhone: true,
    },
  });

  if (!student) return { dashboard: null };

  const isHosteller = student.studentType === "HOSTELLER";

  // Students do not choose an approver: day scholars → department HOD,
  // hostellers → assigned warden.
  // Only what the pass screen shows (students have one screen; no pass history
  // is sent — it was the biggest part of every load, for 5,000+ students)
  const passSelect = {
    id: true, status: true, type: true, purpose: true, destination: true,
    exitDate: true, expectedExit: true, expectedReturn: true, endDate: true,
    contactNumber: true, remarks: true, rejectionReason: true,
    approverType: true, approverId: true, createdAt: true, rejectedAt: true,
    passKind: true,
    // Mentor step (1st-3rd years): who, and where it stands
    mentorId: true, mentorStatus: true, mentorApprovedAt: true, parentsInformedAt: true, shortNotice: true,
    mentor: { select: { profile: { select: { name: true } } } },
    // The stored QR token is never sent to the browser; the pass screen
    // fetches rotating 60-second tokens instead.
    qr: { select: QR_PUBLIC_SELECT },
    // Recorded return (hostellers scan the same pass to come back)
    movements: { where: { type: "ENTRY" as const }, select: { id: true }, take: 1 },
    // For the pass fingerprint (see passSig)
    _count: { select: { movements: true } },
  } as const;

  // Out on an outing: that pass's return QR is shown, never the form — even if a
  // newer request exists. (A trip they already came back from on another pass is
  // closed first, so it never shows.)
  // (one indexed lookup; more only when a trip is open)
  // The cleanup runs side by side with the reads; only when it really closed a trip (rare) are the
  // two pass reads repeated, so a closed trip is never shown as "out"
  const readLatest = () => prisma.permission.findFirst({ where: { studentId: student.id }, orderBy: { createdAt: "desc" }, select: passSelect });
  const readOpenTrip = () => prisma.permission.findFirst({ where: { studentId: student.id, ...OPEN_TRIP_WHERE }, orderBy: { createdAt: "desc" }, select: passSelect });
  // (hostellers going to the hostel: their department HOD approves; nothing here depends on the pass, so it starts now)
  const [closedTrips, resolution, latestFirst, openTripFirst, hostelPassApprover] = await Promise.all([
    closeAllSupersededTrips(prisma, { studentId: student.id }),
    resolveStudentApprover(student),
    readLatest(),
    readOpenTrip(),
    isHosteller
      ? resolveStudentApprover({ ...student, studentType: "DAY_SCHOLAR" }).then((hod): { name: string | null; label: string | null; available: boolean; reason?: string } =>
          hod.ok
            ? { name: hod.approver.name, label: hod.approver.label, available: true }
            : { name: null, label: null, available: false, reason: hod.error }
        )
      : Promise.resolve(null),
  ]);
  const [latest, openTrip] = closedTrips > 0 ? await Promise.all([readLatest(), readOpenTrip()]) : [latestFirst, openTripFirst];
  const latestPermission = openTrip ?? latest;

  const assignedApprover = resolution.ok
    ? { name: resolution.approver.name, label: resolution.approver.label, available: true }
    : { name: null, label: null, available: false, reason: resolution.error };

  // Determine state
  const now = new Date();
  const isQrValid =
    latestPermission &&
    latestPermission.status === "APPROVED" &&
    latestPermission.qr &&
    latestPermission.qr.active &&
    new Date(latestPermission.qr.expiresAt) > now;

  // Student flow: FORM → PENDING (locked) → QR_CODE (approved) or REJECTED (reason) → FORM
  const REJECTION_VISIBLE_MS = 24 * 60 * 60 * 1000;
  let state: "FORM" | "PENDING" | "QR_CODE" | "REJECTED" = "FORM";
  // Hosteller out on an outing pass: the same QR is shown again for the return scan
  const isOutOnPass =
    !!latestPermission &&
    canScanReturn(
      { ...latestPermission, facultyId: null, studentId: student.id },
      latestPermission.movements.length > 0
    );
  if (latestPermission && latestPermission.status === "PENDING") {
    state = "PENDING";
  } else if (isQrValid || isOutOnPass) {
    state = "QR_CODE";
  } else if (
    latestPermission?.status === "REJECTED" &&
    latestPermission.rejectedAt &&
    now.getTime() - latestPermission.rejectedAt.getTime() < REJECTION_VISIBLE_MS
  ) {
    state = "REJECTED";
  }

  // The rest is loaded side by side (this answer is what moves the student's
  // screen from waiting to the QR, so every round trip counts):
  // - the name of whoever the latest request was routed to
  // - QR on screen: its first code comes with this data, so the QR shows the
  //   moment the screen opens (no second request before it appears)
  // - the mentors to choose from (only the request form needs them)
  const [approverName, firstQr, mentorStep] = await Promise.all([
    !latestPermission
      ? Promise.resolve(null)
      : latestPermission.approverType === "WARDEN"
      ? prisma.warden
          .findUnique({ where: { id: latestPermission.approverId }, select: { profile: { select: { name: true } } } })
          .then((w) => w?.profile.name ?? null)
      : latestPermission.approverType === "FACULTY_ADMIN"
      ? prisma.profile.findUnique({ where: { id: latestPermission.approverId }, select: { name: true } }).then((p) => p?.name ?? null)
      : prisma.faculty
          .findUnique({ where: { id: latestPermission.approverId }, select: { profile: { select: { name: true } } } })
          .then((f) => f?.profile.name ?? null),
    state === "QR_CODE" && latestPermission ? generateLiveQrToken(latestPermission.id).catch(() => null) : Promise.resolve(null),
    state === "FORM" ? mentorStepFor(student) : Promise.resolve(null),
  ]);
  const liveQr =
    firstQr && "token" in firstQr && firstQr.token ? { permissionId: latestPermission!.id, token: firstQr.token, offline: "offline" in firstQr ? firstQr.offline : null } : null;

  // Serialize dates for JSON
  const { mentor: mentorRow, ...permissionFields } = latestPermission ?? ({} as NonNullable<typeof latestPermission>);
  const serializedPermission = latestPermission
    ? {
        ...permissionFields,
        mentorName: mentorRow?.profile.name ?? null,
        mentorApprovedAt: latestPermission.mentorApprovedAt?.toISOString() ?? null,
        parentsInformedAt: latestPermission.parentsInformedAt?.toISOString() ?? null,
        exitDate: latestPermission.exitDate?.toISOString?.() ?? latestPermission.exitDate,
        expectedExit: latestPermission.expectedExit?.toISOString?.() ?? latestPermission.expectedExit,
        expectedReturn: latestPermission.expectedReturn?.toISOString?.() ?? latestPermission.expectedReturn,
        endDate: latestPermission.endDate?.toISOString?.() ?? latestPermission.endDate,
        createdAt: latestPermission.createdAt?.toISOString?.() ?? latestPermission.createdAt,
        approverName,
        // What the screen shows: compared with /api/pass-status to spot a change
        sig: passSig(latestPermission, latestPermission._count.movements),
        qr: latestPermission.qr
          ? {
              ...latestPermission.qr,
              expiresAt: latestPermission.qr.expiresAt?.toISOString?.() ?? latestPermission.qr.expiresAt,
            }
          : null,
      }
    : null;

  const { wardenId: _wardenId, course: _course, ...studentPublic } = student;

  return {
    dashboard: {
      student: studentPublic,
      isHosteller,
      assignedApprover,
      hostelPassApprover,
      // 1st-3rd years: day passes and the hostel pass go to a mentor first (the form's "Your mentor")
      mentorNeeded: mentorStep?.needed ?? false,
      mentors: mentorStep?.mentors ?? [],
      state,
      latestPermission: serializedPermission,
      liveQr,
    },
  };
}

// ──────────────────────────────────────────────────────────────
// SECURITY PRELOAD
// ──────────────────────────────────────────────────────────────

// Security screens (registers, scan, visitors, log) load their own data when
// opened and do not read the store. The store still calls this endpoint every
// 5 minutes to confirm the session, so Security gets an empty payload instead of
// 11 queries (up to ~1,400 rows) that nothing uses.
async function preloadSecurity() {
  return {};
}

// ──────────────────────────────────────────────────────────────
// ADMIN PRELOAD
// ──────────────────────────────────────────────────────────────

async function preloadAdmin() {
  const today = istStartOfDay();

  const endOfDay = new Date(today);
  endOfDay.setDate(endOfDay.getDate() + 1);
  // Monitoring counts run alongside the queries below
  const monitorPromise = getAdminMonitorCounts(today, endOfDay).catch((err) => {
    console.error("[preload] admin counts failed:", err?.message);
    return {};
  });

  const [
    totalStudents, totalFaculty, totalWardens, totalSecurity,
    outsidersCount, approvedToday, rejectedToday, entryToday, exitToday,
    recentMovements, gatesList,
  ] = await Promise.all([
    // Current students (graduates are left out of every student list)
    prisma.student.count({ where: { graduatedAt: null } }),
    prisma.faculty.count(),
    prisma.warden.count(),
    prisma.securityStaff.count(),
    prisma.outsider.count({ where: { entryTime: { gte: today, lt: endOfDay } } }),
    prisma.permission.count({
      where: { status: { in: ["APPROVED", "EXITED", "COMPLETED"] }, approvedAt: { gte: today, lt: endOfDay } },
    }),
    prisma.permission.count({
      where: { status: "REJECTED", rejectedAt: { gte: today, lt: endOfDay } },
    }),
    prisma.movement.count({ where: { type: "ENTRY", createdAt: { gte: today, lt: endOfDay } } }),
    prisma.movement.count({ where: { type: "EXIT", createdAt: { gte: today, lt: endOfDay } } }),
    prisma.movement.findMany({
      where: { createdAt: { gte: today, lt: endOfDay } },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        permission: { select: { purpose: true, destination: true } },
        student: { include: { profile: { select: { name: true, email: true, phone: true } } } },
        faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, email: true, phone: true } } } },
        gate: { select: { name: true } },
        securityUser: { include: { profile: { select: { name: true } } } },
      },
    }),
    prisma.gate.findMany({ select: { id: true, name: true, active: true } }),
    // The Users and Gates screens load their own data (Users one page at a time);
    // the users page, faculty / warden lists and gate lists once sent here were never read.
  ]);

  return {
    dashboard: {
      stats: {
        totalStudents, totalFaculty, totalWardens, totalSecurity,
        outsidersCount, approvedToday, rejectedToday, entryToday, exitToday,
        ...(await monitorPromise),
      },
      recentMovements,
      gates: gatesList,
    },
  };
}

// ──────────────────────────────────────────────────────────────
// DIRECTOR PRELOAD — Full campus oversight (all departments, all data)
// ──────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────
// SECURITY SUPERVISOR PRELOAD — read-only oversight of student & faculty
// passes and people. The supervisor cannot approve or reject anything.
// ──────────────────────────────────────────────────────────────

/** { "CSE": 120, … } from a student.groupBy on department */
function toDeptCounts(rows: { department: string | null; _count: { _all: number } }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[r.department || "General"] = (out[r.department || "General"] || 0) + r._count._all;
  return out;
}

/**
 * Faculty + HODs per department, for the dashboards' department breakdown. The
 * faculty directory itself is paged on the server (getExecutiveFaculty), so the
 * whole faculty list (hundreds of rows) is no longer sent here.
 */
async function facultyDeptCounts(): Promise<Record<string, number>> {
  const rows = await prisma.faculty.groupBy({
    by: ["department"],
    where: { profile: { role: { in: ["FACULTY", "FACULTY_ADMIN"] } } },
    _count: { _all: true },
  });
  return toDeptCounts(rows);
}

async function preloadSupervisor() {
  const today = istStartOfDay();

  // Requests view = today's work + anything still pending (history is in Activity)
  const requestsWhere = supervisorRequestsScope(today);

  const [
    totalStudents,
    totalFaculty,
    requestsToday,
    pendingStudent,
    pendingFaculty,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    visitorsInside,
    recentRequests,
    students,
    facultyByDept,
  ] = await Promise.all([
    prisma.student.count({ where: { graduatedAt: null } }),
    prisma.profile.count({ where: { role: { in: ["FACULTY", "FACULTY_ADMIN"] } } }),
    prisma.permission.count({ where: { createdAt: { gte: today } } }),
    prisma.permission.count({ where: { status: "PENDING", studentId: { not: null } } }),
    prisma.permission.count({ where: { status: "PENDING", facultyId: { not: null } } }),
    prisma.permission.count({
      where: { status: { in: ["APPROVED", "EXITED", "COMPLETED"] }, approvedAt: { gte: today } },
    }),
    prisma.permission.count({ where: { status: "REJECTED", rejectedAt: { gte: today } } }),
    prisma.movement.count({ where: { type: "EXIT", createdAt: { gte: today } } }),
    prisma.movement.count({ where: { type: "ENTRY", createdAt: { gte: today } } }),
    prisma.outsider.count({ where: { status: "INSIDE" } }),
    // Dashboard: the 8 most recent. The Requests screen loads its own pages
    // (getSupervisorRequests) instead of up to 500 requests on every refresh.
    prisma.permission.findMany({
      where: requestsWhere,
      orderBy: { createdAt: "desc" },
      take: 8,
      select: SUPERVISOR_REQUEST_SELECT,
    }),
    // Student directory (same shape as the Director/Dean directory)
    // Student counts per department; the student directory itself is paged on the
    // server (getExecutiveStudents), so the 45-second poll no longer ships every student.
    prisma.student.groupBy({ by: ["department"], where: { graduatedAt: null }, _count: { _all: true } }),
    // Faculty per department (the faculty directory is paged: getExecutiveFaculty)
    facultyDeptCounts(),
  ]);

  return {
    dashboard: {
      stats: {
        totalStudents,
        totalFaculty,
        requestsToday,
        pendingStudent,
        pendingFaculty,
        approvedToday,
        rejectedToday,
        exitsToday,
        entriesToday,
        visitorsInside,
      },
      recentRequests,
    },
    studentDeptCounts: toDeptCounts(students),
    facultyDeptCounts: facultyByDept,
  };
}

async function preloadDirector(profileId: string, light = false) {
  // Director uses Faculty model for their own record (designation, department, employeeId)
  let faculty = await prisma.faculty.findUnique({
    where: { profileId },
    select: { id: true, department: true, designation: true, maxApprovals: true, employeeId: true },
  });

  if (!faculty) {
    faculty = await prisma.faculty.create({
      data: {
        profileId,
        department: "All Departments",
        designation: "Director",
        employeeId: `DIR-${Date.now().toString().slice(-4)}`,
        maxApprovals: 999,
      },
      select: { id: true, department: true, designation: true, maxApprovals: true, employeeId: true },
    });
  }

  const today = istStartOfDay();

  const [
    totalFaculty,
    totalHODs,
    totalStudents,
    totalWardens,
    totalSecurity,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    pendingFacultyPasses,
    allFacultyPasses,
    facultyByDept,
    allHODs,
    recentMovements,
    campusStudents,
    recentStudentPasses,
  ] = await Promise.all([
    prisma.profile.count({ where: { role: "FACULTY" } }),
    prisma.profile.count({ where: { role: "FACULTY_ADMIN" } }),
    prisma.student.count({ where: { graduatedAt: null } }),
    prisma.warden.count(),
    prisma.securityStaff.count(),
    prisma.permission.count({
      where: {
        status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
        approvedAt: { gte: today },
      },
    }),
    prisma.permission.count({
      where: {
        status: "REJECTED",
        rejectedAt: { gte: today },
      },
    }),
    prisma.movement.count({
      where: { type: "EXIT", createdAt: { gte: today } },
    }),
    prisma.movement.count({
      where: { type: "ENTRY", createdAt: { gte: today } },
    }),
    // Pending faculty gate passes (approverType = DIRECTOR or FACULTY_ADMIN faculty passes)
    prisma.permission.count({
      where: {
        status: "PENDING",
        facultyId: { not: null },
      },
    }),
    // All faculty passes for today only (or pending requests)
    prisma.permission.findMany({
      where: {
        facultyId: { not: null },
        OR: [
          { exitDate: { gte: today } },
          { createdAt: { gte: today } },
          { status: "PENDING" },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: light ? 60 : 500,
      include: {
        faculty: {
          select: {
            department: true,
            designation: true,
            employeeId: true,
            profile: { select: { name: true, email: true, phone: true, role: true } },
          },
        },
        qr: { select: { usedForExit: true, usedForEntry: true, expiresAt: true } },
      },
    }),
    // Faculty per department (the faculty directory is paged: getExecutiveFaculty)
    facultyDeptCounts(),
    // All HODs specifically
    light ? undefined : prisma.profile.findMany({
      where: { role: "FACULTY_ADMIN" },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        active: true,
        role: true,
        faculty: {
          select: { id: true, department: true, designation: true, employeeId: true, maxApprovals: true },
        },
      },
    }),
    // Recent movements (all campus)
    prisma.movement.findMany({
      where: { createdAt: { gte: today } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        student: {
          select: {
            studentRoll: true,
            department: true,
            profile: { select: { name: true } },
          },
        },
        faculty: {
          select: {
            department: true,
            designation: true,
            profile: { select: { name: true } },
          },
        },
        gate: { select: { name: true } },
      },
    }),
    // All students campus-wide
    // Student counts per department; the student directory itself is paged on the
    // server (getExecutiveStudents), so the 45-second poll no longer ships every student.
    prisma.student.groupBy({ by: ["department"], where: { graduatedAt: null }, _count: { _all: true } }),
    // Recent student passes campus-wide
    prisma.permission.findMany({
      where: { studentId: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        student: {
          select: {
            studentRoll: true,
            department: true,
            profile: { select: { name: true, email: true, phone: true } },
          },
        },
        movements: {
          select: {
            id: true,
            type: true,
            createdAt: true,
            notes: true,
            gate: { select: { name: true, location: true } },
          },
        },
      },
    }),
  ]);

  const recentActivity = allFacultyPasses.slice(0, 10);

  return {
    dashboard: {
      faculty,
      stats: {
        totalFaculty,
        totalHODs,
        totalStudents,
        totalWardens,
        totalSecurity,
        approvedToday,
        rejectedToday,
        exitsToday,
        entriesToday,
        pendingFacultyPasses,
      },
      recentActivity,
      recentStudentPasses,
    },
    requests: allFacultyPasses,
    facultyDeptCounts: facultyByDept,
    allHODs,
    allMovements: recentMovements,
    studentDeptCounts: toDeptCounts(campusStudents),
    recentStudentPasses,
  };
}

// ──────────────────────────────────────────────────────────────
// DEAN PRELOAD — All departments oversight, NO Security/Warden data
// ──────────────────────────────────────────────────────────────

async function preloadDean(profileId: string, light = false) {
  let faculty = await prisma.faculty.findUnique({
    where: { profileId },
    select: { id: true, department: true, designation: true, maxApprovals: true, employeeId: true },
  });

  if (!faculty) {
    faculty = await prisma.faculty.create({
      data: {
        profileId,
        department: "All Departments",
        designation: "Dean",
        employeeId: `DEAN-${Date.now().toString().slice(-4)}`,
        // Approves faculty passes only when no other active Dean does (one approver; the Admin can switch it)
        maxApprovals: (await prisma.faculty.count({ where: { maxApprovals: { gt: 0 }, profile: { role: "DEAN", active: true } } })) > 0 ? 0 : 999,
      },
      select: { id: true, department: true, designation: true, maxApprovals: true, employeeId: true },
    });
  }

  const today = istStartOfDay();

  // Faculty / HOD passes routed to the Dean, or requiring BOTH HOD and Dean
  // (matches the approval scope in server/actions/approvals.ts). Never the Dean's own.
  const deanScope = {
    facultyId: { not: null },
    AND: [
      { facultyId: { not: faculty.id } },
      { OR: [{ approverType: "DEAN" as const }, { approvalMode: "BOTH" }] },
    ],
  };

  const [
    totalFaculty,
    totalHODs,
    totalStudents,
    approvedToday,
    rejectedToday,
    exitsToday,
    entriesToday,
    pendingFacultyPasses,
    allFacultyPasses,
    facultyByDept,
    allHODs,
    recentMovements,
    campusStudents,
    recentStudentPasses,
  ] = await Promise.all([
    prisma.profile.count({ where: { role: "FACULTY" } }),
    prisma.profile.count({ where: { role: "FACULTY_ADMIN" } }),
    prisma.student.count({ where: { graduatedAt: null } }),
    // The Dean only deals with faculty passes sent to the Dean (or to Both):
    // dashboard figures are scoped the same way.
    prisma.permission.count({
      where: { ...deanScope, status: { in: ["APPROVED", "EXITED", "COMPLETED"] }, approvedAt: { gte: today } },
    }),
    prisma.permission.count({
      where: { ...deanScope, status: "REJECTED", rejectedAt: { gte: today } },
    }),
    prisma.movement.count({
      where: { type: "EXIT", createdAt: { gte: today }, permission: deanScope },
    }),
    prisma.movement.count({
      where: { type: "ENTRY", createdAt: { gte: today }, permission: deanScope },
    }),
    // Only the approving Dean (maxApprovals > 0) has anything waiting for a decision
    faculty.maxApprovals > 0
      // (not the "Both" passes the Dean already approved: they wait for the HOD, as in "To decide")
      ? prisma.permission.count({ where: { ...deanScope, AND: [...deanScope.AND, { NOT: { approvalMode: "BOTH", deanApprovedAt: { not: null } } }], status: "PENDING" } })
      : Promise.resolve(0),
    // Faculty / HOD passes the Dean is responsible for (today only or pending)
    prisma.permission.findMany({
      where: {
        ...deanScope,
        OR: [
          { exitDate: { gte: today } },
          { createdAt: { gte: today } },
          { status: "PENDING" },
          // Faculty still out on an earlier pass (shown as delayed when late)
          { status: "EXITED", facultyId: { not: null }, type: { not: "ENTRY" }, movements: { none: { type: "ENTRY" } } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: light ? 60 : 500,
      include: {
        faculty: {
          select: {
            department: true,
            designation: true,
            employeeId: true,
            profile: { select: { name: true, email: true, phone: true, role: true } },
          },
        },
        qr: { select: { usedForExit: true, usedForEntry: true, expiresAt: true } },
      },
    }),
    // Faculty per department, no wardens / security (the faculty directory is paged: getExecutiveFaculty)
    facultyDeptCounts(),
    // All HODs specifically
    light ? undefined : prisma.profile.findMany({
      where: { role: "FACULTY_ADMIN" },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        active: true,
        role: true,
        faculty: {
          select: { id: true, department: true, designation: true, employeeId: true, maxApprovals: true },
        },
      },
    }),
    // Recent faculty-related movements only (NOT student or outsider)
    prisma.movement.findMany({
      where: {
        createdAt: { gte: today },
        facultyId: { not: null },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        faculty: {
          select: {
            department: true,
            designation: true,
            profile: { select: { name: true } },
          },
        },
        gate: { select: { name: true } },
      },
    }),
    // All students campus-wide
    // Student counts per department; the student directory itself is paged on the
    // server (getExecutiveStudents), so the 45-second poll no longer ships every student.
    prisma.student.groupBy({ by: ["department"], where: { graduatedAt: null }, _count: { _all: true } }),
    // Recent student passes campus-wide
    prisma.permission.findMany({
      where: { studentId: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        student: {
          select: {
            studentRoll: true,
            department: true,
            profile: { select: { name: true, email: true, phone: true } },
          },
        },
        movements: {
          select: {
            id: true,
            type: true,
            createdAt: true,
            notes: true,
            gate: { select: { name: true, location: true } },
          },
        },
      },
    }),
  ]);

  const recentActivity = allFacultyPasses.slice(0, 10);

  return {
    dashboard: {
      faculty,
      stats: {
        totalFaculty,
        totalHODs,
        totalStudents,
        approvedToday,
        rejectedToday,
        exitsToday,
        entriesToday,
        pendingFacultyPasses,
      },
      recentActivity,
      recentStudentPasses,
    },
    requests: allFacultyPasses,
    facultyDeptCounts: facultyByDept,
    allHODs,
    allMovements: recentMovements,
    studentDeptCounts: toDeptCounts(campusStudents),
    recentStudentPasses,
  };
}
