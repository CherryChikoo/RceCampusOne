import { generateLiveQrToken } from "@/server/actions/permissions";
import { NextResponse, after } from "next/server";
import { Prisma } from "@prisma/client";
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
import { isMentorUnavailable, MENTOR_ROLES, MENTOR_UNAVAILABLE_WHERE, mentorStepFor } from "@/lib/permissions/mentor";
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
      // Security Supervisor: only registers and guards (those screens load their own data)
      GUARD_SUPERVISOR: async () => ({}),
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
    // The same person's same load (a refresh, a ping and a tab return often arrive together)
    // joins the one already running on this server copy instead of starting another set of
    // queries. Never shared between people; removed the moment it finishes.
    const key = `${user.profileId}:${user.role}:${light ? "light" : "full"}`;
    // Only a load that started a moment ago (≤250 ms) is joined: one that began earlier may have
    // read the data before a change the person just made, so a new load starts instead
    const joined = inFlight.get(key);
    let running = joined && Date.now() - joined.at <= 250 ? joined.p : undefined;
    if (!running) {
      const startedNow = Date.now();
      const p: Promise<Record<string, unknown>> = (async () => {
        const loaded = (await loader()) as Record<string, unknown>;
        // Faculty gate movements: show the faculty member, not "Unknown"
        fillMovementPeople(loaded);
        return loaded;
      })().finally(() => {
        if (inFlight.get(key)?.p === p) inFlight.delete(key);
      });
      inFlight.set(key, { p, at: startedNow });
      running = p;
    }
    // __profileId lets each tab detect that the browser's session now belongs to someone else
    const data = await running;
    const ms = Date.now() - startedAt;
    if (ms > 1500) console.warn(`[preload] slow: ${user.role} ${light ? "light" : "full"} ${ms}ms`);
    return NextResponse.json({ ...data, __profileId: user.profileId, __light: light }, { headers: NO_STORE });
  } catch (err: any) {
    console.error("[Preload] Error:", err?.message);
    return NextResponse.json({ error: "Failed to load data" }, { status: 500, headers: NO_STORE });
  }
}

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Loads running right now on this server copy, by person + role + full/light */
const inFlight = new Map<string, { p: Promise<Record<string, unknown>>; at: number }>();

// ──────────────────────────────────────────────────────────────
// ONE-TRIP COUNTS
// The dashboard figures used to be 5 to 12 separate count queries per load. Each
// loader now asks for all of them in a single SELECT (same filters, same numbers).
// Values always go in as parameters; only fixed words are written in the SQL.
// ──────────────────────────────────────────────────────────────

/** A JS instant as the database's timestamp (the columns hold UTC without a zone) */
const ts = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;

/** count(*) comes back as a bigint: plain numbers for the screens */
function numbers<K extends string>(row: Record<string, unknown> | undefined, keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const k of keys) out[k] = Number(row?.[k] ?? 0);
  return out;
}

/** Passes that went through: the same three statuses everywhere */
const DONE_STATUSES = Prisma.sql`('APPROVED', 'EXITED', 'COMPLETED')`;

/** The mentor cannot act (none, inactive, or no longer a mentor role): same rule as MENTOR_UNAVAILABLE_WHERE, for a permissions row aliased p */
const MENTOR_GONE = Prisma.sql`(p.mentor_id IS NULL OR EXISTS (SELECT 1 FROM faculty mf JOIN profiles mp ON mp.id = mf.profile_id WHERE mf.id = p.mentor_id AND (mp.active = false OR NOT (mp.role::text = ANY(${[...MENTOR_ROLES]})))))`;
/** Not with a mentor who can still act: the HOD / warden may decide it */
const MENTOR_DONE_OR_GONE = Prisma.sql`(p.mentor_status IS NULL OR p.mentor_status <> 'WAITING' OR (p.mentor_status = 'WAITING' AND ${MENTOR_GONE}))`;

/** Student counts and faculty counts per department, as the two small groupBy lists used to give them */
const DEPT_COUNTS = Prisma.sql`
  (SELECT COALESCE(json_agg(json_build_object('department', d, 'n', n)), '[]'::json)
     FROM (SELECT department AS d, count(*) AS n FROM students WHERE graduated_at IS NULL GROUP BY department) x) AS student_dept,
  (SELECT COALESCE(json_agg(json_build_object('department', d, 'n', n)), '[]'::json)
     FROM (SELECT f.department AS d, count(*) AS n FROM faculty f JOIN profiles fp ON fp.id = f.profile_id
            WHERE fp.role IN ('FACULTY', 'FACULTY_ADMIN') GROUP BY f.department) y) AS faculty_dept`;

type DeptRows = { department: string | null; n: number | bigint }[];
function deptCountsOf(rows: unknown): Record<string, number> {
  return toDeptCounts((rows as DeptRows).map((r) => ({ department: r.department, _count: { _all: Number(r.n) } })));
}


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

  // Every dashboard number in ONE query (same filters as before, see the scope above):
  // a student / faculty row in this department, an HOD-routed pass, the mentor step
  const inDeptS = (col: string) => deptVariants.length > 0 ? Prisma.sql`EXISTS (SELECT 1 FROM students sd WHERE sd.id = ${Prisma.raw(col)} AND sd.department = ANY(${deptVariants}))` : Prisma.sql`FALSE`;
  const inDeptF = (col: string) => deptVariants.length > 0 ? Prisma.sql`EXISTS (SELECT 1 FROM faculty fd WHERE fd.id = ${Prisma.raw(col)} AND fd.department = ANY(${deptVariants}))` : Prisma.sql`FALSE`;
  const hodScopeSql = Prisma.sql`p.approver_type = 'FACULTY_ADMIN' AND (p.faculty_id IS NULL OR p.faculty_id <> ${faculty.id})
    AND (p.approver_id = ANY(${[profileId, faculty.id]}) OR ${inDeptS("p.student_id")} OR ${inDeptF("p.faculty_id")})`;
  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM students s WHERE s.graduated_at IS NULL AND (
         s.faculty_id = ${faculty.id}
         OR EXISTS (SELECT 1 FROM student_mentors sm WHERE sm.student_id = s.id AND sm.faculty_id = ${faculty.id})
         ${deptVariants.length > 0 ? Prisma.sql`OR s.department = ANY(${deptVariants})` : Prisma.empty})) AS total_students,
      (SELECT count(*) FROM permissions p WHERE ${hodScopeSql} AND p.status IN ${DONE_STATUSES} AND p.approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions p WHERE ${hodScopeSql} AND p.status = 'REJECTED' AND p.rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements m WHERE m.type = 'EXIT' AND m.created_at >= ${todayTs} AND (${inDeptS("m.student_id")} OR ${inDeptF("m.faculty_id")})) AS exits_today,
      (SELECT count(*) FROM movements m WHERE m.type = 'ENTRY' AND m.created_at >= ${todayTs} AND (${inDeptS("m.student_id")} OR ${inDeptF("m.faculty_id")})) AS entries_today,
      (SELECT count(*) FROM permissions p WHERE ${hodScopeSql} AND NOT (p.approval_mode = 'BOTH' AND p.hod_approved_at IS NOT NULL) AND p.status = 'PENDING' AND p.faculty_id IS NOT NULL) AS faculty_pending,
      (SELECT count(*) FROM permissions p WHERE ${hodScopeSql} AND ${MENTOR_DONE_OR_GONE} AND p.status = 'PENDING' AND p.student_id IS NOT NULL) AS student_pending,
      (SELECT count(*) FROM permissions p WHERE ${hodScopeSql} AND p.status = 'PENDING' AND p.mentor_status = 'WAITING' AND NOT ${MENTOR_GONE}) AS waiting_mentor,
      (SELECT count(*) FROM permissions p WHERE p.mentor_id = ${faculty.id} AND p.mentor_status = 'WAITING' AND p.status = 'PENDING') AS mentor_pending`);

  const [
    statsRows,
    allRequestRows,
    departmentFaculty,
    wardens,
  ] = await Promise.all([
    statsQuery,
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

  const st = numbers(statsRows[0], ["total_students", "approved_today", "rejected_today", "exits_today", "entries_today", "faculty_pending", "student_pending", "waiting_mentor", "mentor_pending"] as const);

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
        totalStudents: st.total_students,
        approvedToday: st.approved_today,
        rejectedToday: st.rejected_today,
        exitsToday: st.exits_today,
        entriesToday: st.entries_today,
        facultyPending: st.faculty_pending,
        studentPending: st.student_pending,
        waitingMentor: st.waiting_mentor,
      },
      recentActivity,
    },
    mentorPendingCount: st.mentor_pending,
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

  // The dashboard numbers in ONE query (assigned students' passes and gate scans, the mentor badge)
  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM students s WHERE s.graduated_at IS NULL AND (s.faculty_id = ${faculty.id} OR EXISTS (SELECT 1 FROM student_mentors sm WHERE sm.student_id = s.id AND sm.faculty_id = ${faculty.id}))) AS total_students,
      (SELECT count(*) FROM permissions p JOIN students s ON s.id = p.student_id WHERE s.faculty_id = ${faculty.id} AND p.status IN ${DONE_STATUSES} AND p.approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions p JOIN students s ON s.id = p.student_id WHERE s.faculty_id = ${faculty.id} AND p.status = 'REJECTED' AND p.rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements m JOIN students s ON s.id = m.student_id WHERE s.faculty_id = ${faculty.id} AND m.type = 'EXIT' AND m.created_at >= ${todayTs}) AS exits_today,
      (SELECT count(*) FROM movements m JOIN students s ON s.id = m.student_id WHERE s.faculty_id = ${faculty.id} AND m.type = 'ENTRY' AND m.created_at >= ${todayTs}) AS entries_today,
      (SELECT count(*) FROM permissions p WHERE p.mentor_id = ${faculty.id} AND p.mentor_status = 'WAITING' AND p.status = 'PENDING') AS mentor_pending`);

  const [
    statsRows,
    recentApprovals,
    wardens,
    myPasses,
  ] = await Promise.all([
    statsQuery,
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
  ]);
  const st = numbers(statsRows[0], ["total_students", "approved_today", "rejected_today", "exits_today", "entries_today", "mentor_pending"] as const);

  return {
    dashboard: {
      faculty,
      stats: { totalStudents: st.total_students, approvedToday: st.approved_today, rejectedToday: st.rejected_today, exitsToday: st.exits_today, entriesToday: st.entries_today },
      recentActivity: recentApprovals,
    },
    mentorPendingCount: st.mentor_pending,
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

  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM students s WHERE s.warden_id = ${warden.id} AND s.graduated_at IS NULL) AS total_hostellers,
      (SELECT count(*) FROM permissions p WHERE p.approver_id = ${warden.id} AND p.status = 'PENDING' AND p.approver_type = 'WARDEN' AND ${MENTOR_DONE_OR_GONE}) AS pending_count,
      (SELECT count(*) FROM permissions p WHERE p.approver_id = ${warden.id} AND p.status IN ${DONE_STATUSES} AND p.approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions p WHERE p.approver_id = ${warden.id} AND p.status = 'REJECTED' AND p.rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements m JOIN students s ON s.id = m.student_id WHERE s.warden_id = ${warden.id} AND m.type = 'EXIT' AND m.created_at >= ${todayTs}) AS exits_today,
      (SELECT count(*) FROM movements m JOIN students s ON s.id = m.student_id WHERE s.warden_id = ${warden.id} AND m.type = 'ENTRY' AND m.created_at >= ${todayTs}) AS entries_today`);

  const [
    statsRows,
    recentApprovals,
    wardens,
  ] = await Promise.all([
    statsQuery,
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

  const st = numbers(statsRows[0], ["total_hostellers", "pending_count", "approved_today", "rejected_today", "exits_today", "entries_today"] as const);

  return {
    dashboard: {
      warden,
      stats: { totalHostellers: st.total_hostellers, pendingCount: st.pending_count, approvedToday: st.approved_today, rejectedToday: st.rejected_today, exitsToday: st.exits_today, entriesToday: st.entries_today },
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

  const fromTs = ts(today);
  const toTs = ts(endOfDay);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM students WHERE graduated_at IS NULL) AS total_students,
      (SELECT count(*) FROM faculty) AS total_faculty,
      (SELECT count(*) FROM wardens) AS total_wardens,
      (SELECT count(*) FROM security_staff) AS total_security,
      (SELECT count(*) FROM outsiders WHERE entry_time >= ${fromTs} AND entry_time < ${toTs}) AS outsiders_count,
      (SELECT count(*) FROM permissions WHERE status IN ${DONE_STATUSES} AND approved_at >= ${fromTs} AND approved_at < ${toTs}) AS approved_today,
      (SELECT count(*) FROM permissions WHERE status = 'REJECTED' AND rejected_at >= ${fromTs} AND rejected_at < ${toTs}) AS rejected_today,
      (SELECT count(*) FROM movements WHERE type = 'ENTRY' AND created_at >= ${fromTs} AND created_at < ${toTs}) AS entry_today,
      (SELECT count(*) FROM movements WHERE type = 'EXIT' AND created_at >= ${fromTs} AND created_at < ${toTs}) AS exit_today`);

  const [
    statsRows,
    recentMovements, gatesList,
  ] = await Promise.all([
    statsQuery,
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

  const st = numbers(statsRows[0], ["total_students", "total_faculty", "total_wardens", "total_security", "outsiders_count", "approved_today", "rejected_today", "entry_today", "exit_today"] as const);

  return {
    dashboard: {
      stats: {
        totalStudents: st.total_students, totalFaculty: st.total_faculty, totalWardens: st.total_wardens, totalSecurity: st.total_security,
        outsidersCount: st.outsiders_count, approvedToday: st.approved_today, rejectedToday: st.rejected_today, entryToday: st.entry_today, exitToday: st.exit_today,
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

async function preloadSupervisor() {
  const today = istStartOfDay();

  // Requests view = today's work + anything still pending (history is in Activity)
  const requestsWhere = supervisorRequestsScope(today);

  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM students WHERE graduated_at IS NULL) AS total_students,
      (SELECT count(*) FROM profiles WHERE role IN ('FACULTY', 'FACULTY_ADMIN')) AS total_faculty,
      (SELECT count(*) FROM permissions WHERE created_at >= ${todayTs}) AS requests_today,
      (SELECT count(*) FROM permissions WHERE status = 'PENDING' AND student_id IS NOT NULL) AS pending_student,
      (SELECT count(*) FROM permissions WHERE status = 'PENDING' AND faculty_id IS NOT NULL) AS pending_faculty,
      (SELECT count(*) FROM permissions WHERE status IN ${DONE_STATUSES} AND approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions WHERE status = 'REJECTED' AND rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements WHERE type = 'EXIT' AND created_at >= ${todayTs}) AS exits_today,
      (SELECT count(*) FROM movements WHERE type = 'ENTRY' AND created_at >= ${todayTs}) AS entries_today,
      (SELECT count(*) FROM outsiders WHERE status = 'INSIDE') AS visitors_inside,
      ${DEPT_COUNTS}`);

  const [
    statsRows,
    recentRequests,
  ] = await Promise.all([
    statsQuery,
    // Dashboard: the 8 most recent. The Requests screen loads its own pages
    // (getSupervisorRequests) instead of up to 500 requests on every refresh.
    prisma.permission.findMany({
      where: requestsWhere,
      orderBy: { createdAt: "desc" },
      take: 8,
      select: SUPERVISOR_REQUEST_SELECT,
    }),
  ]);
  const st = numbers(statsRows[0], ["total_students", "total_faculty", "requests_today", "pending_student", "pending_faculty", "approved_today", "rejected_today", "exits_today", "entries_today", "visitors_inside"] as const);

  return {
    dashboard: {
      stats: {
        totalStudents: st.total_students,
        totalFaculty: st.total_faculty,
        requestsToday: st.requests_today,
        pendingStudent: st.pending_student,
        pendingFaculty: st.pending_faculty,
        approvedToday: st.approved_today,
        rejectedToday: st.rejected_today,
        exitsToday: st.exits_today,
        entriesToday: st.entries_today,
        visitorsInside: st.visitors_inside,
      },
      recentRequests,
    },
    studentDeptCounts: deptCountsOf(statsRows[0]?.student_dept),
    facultyDeptCounts: deptCountsOf(statsRows[0]?.faculty_dept),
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

  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM profiles WHERE role = 'FACULTY') AS total_faculty,
      (SELECT count(*) FROM profiles WHERE role = 'FACULTY_ADMIN') AS total_hods,
      (SELECT count(*) FROM students WHERE graduated_at IS NULL) AS total_students,
      (SELECT count(*) FROM wardens) AS total_wardens,
      (SELECT count(*) FROM security_staff) AS total_security,
      (SELECT count(*) FROM permissions WHERE status IN ${DONE_STATUSES} AND approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions WHERE status = 'REJECTED' AND rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements WHERE type = 'EXIT' AND created_at >= ${todayTs}) AS exits_today,
      (SELECT count(*) FROM movements WHERE type = 'ENTRY' AND created_at >= ${todayTs}) AS entries_today,
      (SELECT count(*) FROM permissions WHERE status = 'PENDING' AND faculty_id IS NOT NULL) AS pending_faculty_passes,
      ${DEPT_COUNTS}`);

  const [
    statsRows,
    allFacultyPasses,
    allHODs,
    recentMovements,
    recentStudentPasses,
  ] = await Promise.all([
    statsQuery,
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
  const st = numbers(statsRows[0], ["total_faculty", "total_hods", "total_students", "total_wardens", "total_security", "approved_today", "rejected_today", "exits_today", "entries_today", "pending_faculty_passes"] as const);

  return {
    dashboard: {
      faculty,
      stats: {
        totalFaculty: st.total_faculty,
        totalHODs: st.total_hods,
        totalStudents: st.total_students,
        totalWardens: st.total_wardens,
        totalSecurity: st.total_security,
        approvedToday: st.approved_today,
        rejectedToday: st.rejected_today,
        exitsToday: st.exits_today,
        entriesToday: st.entries_today,
        pendingFacultyPasses: st.pending_faculty_passes,
      },
      recentActivity,
      recentStudentPasses,
    },
    requests: allFacultyPasses,
    facultyDeptCounts: deptCountsOf(statsRows[0]?.faculty_dept),
    allHODs,
    allMovements: recentMovements,
    studentDeptCounts: deptCountsOf(statsRows[0]?.student_dept),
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

  // The Dean's scope as SQL (same rule as deanScope above): faculty passes sent to the Dean or to Both, never the Dean's own
  const deanScopeSql = (a: string) => Prisma.sql`${Prisma.raw(a)}.faculty_id IS NOT NULL AND ${Prisma.raw(a)}.faculty_id <> ${faculty.id} AND (${Prisma.raw(a)}.approver_type = 'DEAN' OR ${Prisma.raw(a)}.approval_mode = 'BOTH')`;
  const todayTs = ts(today);
  const statsQuery = prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
    SELECT
      (SELECT count(*) FROM profiles WHERE role = 'FACULTY') AS total_faculty,
      (SELECT count(*) FROM profiles WHERE role = 'FACULTY_ADMIN') AS total_hods,
      (SELECT count(*) FROM students WHERE graduated_at IS NULL) AS total_students,
      (SELECT count(*) FROM permissions p WHERE ${deanScopeSql("p")} AND p.status IN ${DONE_STATUSES} AND p.approved_at >= ${todayTs}) AS approved_today,
      (SELECT count(*) FROM permissions p WHERE ${deanScopeSql("p")} AND p.status = 'REJECTED' AND p.rejected_at >= ${todayTs}) AS rejected_today,
      (SELECT count(*) FROM movements m WHERE m.type = 'EXIT' AND m.created_at >= ${todayTs} AND EXISTS (SELECT 1 FROM permissions p WHERE p.id = m.permission_id AND ${deanScopeSql("p")})) AS exits_today,
      (SELECT count(*) FROM movements m WHERE m.type = 'ENTRY' AND m.created_at >= ${todayTs} AND EXISTS (SELECT 1 FROM permissions p WHERE p.id = m.permission_id AND ${deanScopeSql("p")})) AS entries_today,
      ${faculty.maxApprovals > 0
        ? Prisma.sql`(SELECT count(*) FROM permissions p WHERE ${deanScopeSql("p")} AND NOT (p.approval_mode = 'BOTH' AND p.dean_approved_at IS NOT NULL) AND p.status = 'PENDING')`
        : Prisma.sql`0`} AS pending_faculty_passes,
      ${DEPT_COUNTS}`);

  const [
    statsRows,
    allFacultyPasses,
    allHODs,
    recentMovements,
    recentStudentPasses,
  ] = await Promise.all([
    statsQuery,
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
  const st = numbers(statsRows[0], ["total_faculty", "total_hods", "total_students", "approved_today", "rejected_today", "exits_today", "entries_today", "pending_faculty_passes"] as const);

  return {
    dashboard: {
      faculty,
      stats: {
        totalFaculty: st.total_faculty,
        totalHODs: st.total_hods,
        totalStudents: st.total_students,
        approvedToday: st.approved_today,
        rejectedToday: st.rejected_today,
        exitsToday: st.exits_today,
        entriesToday: st.entries_today,
        pendingFacultyPasses: st.pending_faculty_passes,
      },
      recentActivity,
      recentStudentPasses,
    },
    requests: allFacultyPasses,
    facultyDeptCounts: deptCountsOf(statsRows[0]?.faculty_dept),
    allHODs,
    allMovements: recentMovements,
    studentDeptCounts: deptCountsOf(statsRows[0]?.student_dept),
    recentStudentPasses,
  };
}
