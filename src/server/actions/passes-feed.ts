import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { requireRole, type AuthUser } from "@/lib/auth/helpers";
import { getStaffScope, studentWhereForScope } from "@/lib/auth/scope";
import { getDepartmentVariants } from "@/lib/constants";
import { getApprovableScope } from "@/server/approvable-scope";
import { isMentorRole, isMentorUnavailable, MENTOR_UNAVAILABLE_WHERE } from "@/lib/permissions/mentor";
import { everyWord } from "@/lib/search/words";
import { containsText, pageOf, pageSizeOf, textOf } from "@/lib/activity/paged";
import { raisedByMe, withRaised } from "@/lib/passes/raised-by";
import { withOverstay } from "@/lib/passes/overstay";
import { istDateString, istDayRangeFromParam, istStartOfDay, parseDateParam } from "@/lib/time/ist";

/**
 * The "Passes" screen of every login that has one (HOD, Faculty mentor, Warden,
 * Dean, Director, Security Supervisor, Admin): ONE paged list.
 *
 * - DECIDE: the passes this login can act on now (Director / Supervisor / Admin:
 *   every pending pass, view only). Soonest exit first. The HOD's list ends with
 *   the passes still with the student's mentor (shown quieter, no buttons); the
 *   HOD's own mentees' waiting passes are tagged `mine` (mentor actions).
 * - HISTORY: everything decided or done, for one IST day (or every date), newest
 *   first; with type "SCAN" the gate scans of that day instead of passes.
 *
 * The scope is decided here from the signed-in role, never from the screen.
 * Every query is indexed and paged; counts use count / groupBy. Called through
 * /api/lists (see src/app/api/lists/route.ts), reloaded by the live
 * "requests" / "gate" pings — no polling.
 */

export type PassesFeedParams = {
  view?: "DECIDE" | "HISTORY";
  /** "ALL" | "STUDENTS" | "FACULTY" (ignored for logins that only see students) */
  who?: string;
  /** "ALL" | "OUT" | "IN" | "HOSTEL" | "SCAN" */
  type?: string;
  /** History only: "ALL" | "APPROVED" | "OUT" | "BACK" | "REJECTED" | "CANCELLED" | "EXPIRED" */
  result?: string;
  /** History only: "YYYY-MM-DD" (IST); "" or "all" = every date */
  date?: string;
  q?: string;
  page?: number;
};

type Who = "ALL" | "STUDENTS" | "FACULTY";
type PassType = "ALL" | "OUT" | "IN" | "HOSTEL" | "SCAN";
const RESULTS = { APPROVED: "APPROVED", OUT: "EXITED", BACK: "COMPLETED", REJECTED: "REJECTED", CANCELLED: "CANCELLED", EXPIRED: "EXPIRED" } as const;
type Result = keyof typeof RESULTS;
const PAGE_SIZE = 20;
const ROLES = ["FACULTY", "FACULTY_ADMIN", "WARDEN", "DEAN", "DIRECTOR", "SECURITY_SUPERVISOR", "ADMIN"] as const;

/** Whose passes this login may look back on (History), and whether it can see faculty at all */
type Scope = { students: Prisma.StudentWhereInput | null; faculty: Prisma.FacultyWhereInput | null };

const isEmpty = (o: object) => Object.keys(o).length === 0;

/**
 * A person's scope (department, mentees, approver record) changes rarely but is read on every
 * page / filter / ping reload: kept in memory for 30 seconds per login, so a reload is the
 * list queries only. A new assignment shows within half a minute.
 */
const SCOPE_TTL_MS = 30_000;
const scopeCache = new Map<string, { at: number; value: Promise<unknown> }>();
function cachedScope<T>(kind: string, user: AuthUser, load: () => Promise<T>): Promise<T> {
  const key = `${kind}:${user.profileId}:${user.role}`;
  const hit = scopeCache.get(key);
  if (hit && Date.now() - hit.at < SCOPE_TTL_MS) return hit.value as Promise<T>;
  if (scopeCache.size > 500) scopeCache.clear();
  const value = load();
  scopeCache.set(key, { at: Date.now(), value });
  value.catch(() => scopeCache.delete(key));
  return value;
}

async function historyScope(user: AuthUser): Promise<Scope> {
  switch (user.role) {
    case "FACULTY": {
      // Same rule as "My Students": only the students this faculty member mentors
      const scope = await getStaffScope(user);
      return { students: studentWhereForScope(scope) ?? { id: "__none__" }, faculty: null };
    }
    case "FACULTY_ADMIN": {
      const me = await prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } });
      const variants = getDepartmentVariants(me?.department ?? "");
      // No department configured: nothing rather than every department
      const inDept = { department: { in: variants.length > 0 ? variants : ["__no_department__"] } };
      return { students: inDept, faculty: inDept };
    }
    case "WARDEN":
      return { students: { warden: { profileId: user.profileId } }, faculty: null };
    default:
      return { students: {}, faculty: {} };
  }
}

/** "n to decide" filters of one login (null: view only, every pending pass) */
async function decideScope(user: AuthUser): Promise<{ approvable: Prisma.PermissionWhereInput | null; mentorOnly: boolean; dual: Prisma.PermissionWhereInput; canApprove: boolean }> {
  const none: Prisma.PermissionWhereInput = {};
  if (user.role === "FACULTY") return { approvable: null, mentorOnly: true, dual: none, canApprove: false };
  if (user.role === "WARDEN" || user.role === "FACULTY_ADMIN" || user.role === "DEAN" || user.role === "DIRECTOR") {
    const scope = await getApprovableScope(user);
    // The Directors who are not the approving Principal only look (every pending pass, no buttons)
    if (user.role === "DIRECTOR" && !scope) return { approvable: null, mentorOnly: false, dual: none, canApprove: false };
    // No approver record: nothing to decide
    const where: Prisma.PermissionWhereInput = scope ? scope.where : { id: "__none__" };
    // "Both HOD and Dean" passes this login already approved wait for the other: not theirs to decide now
    const dual: Prisma.PermissionWhereInput =
      user.role === "DEAN"
        ? { NOT: { approvalMode: "BOTH", deanApprovedAt: { not: null } } }
        : user.role === "FACULTY_ADMIN"
          ? { NOT: { approvalMode: "BOTH", hodApprovedAt: { not: null } } }
          : none;
    return { approvable: where, mentorOnly: false, dual, canApprove: !!scope };
  }
  return { approvable: null, mentorOnly: false, dual: none, canApprove: false };
}

const PASS_SELECT = {
  id: true, studentId: true, facultyId: true, type: true, passKind: true, status: true, purpose: true, destination: true,
  exitDate: true, expectedExit: true, expectedReturn: true, endDate: true, shortNotice: true, requestType: true,
  approvalMode: true, hodApprovedAt: true, deanApprovedAt: true,
  mentorId: true, mentorStatus: true, mentorApprovedAt: true, parentsInformedAt: true,
  rejectionReason: true, approvedAt: true, rejectedAt: true, createdAt: true,
  student: {
    select: {
      studentRoll: true, department: true, year: true, section: true,
      fatherName: true, fatherPhone: true, motherName: true, motherPhone: true,
      guardianName: true, guardianPhone: true, guardianRelation: true,
      profile: { select: { name: true, phone: true } },
    },
  },
  faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { name: true, role: true } } } },
  mentor: { select: { profileId: true, profile: { select: { name: true, active: true, role: true } } } },
  qr: { select: { usedForExit: true, usedForEntry: true } },
  movements: { select: { type: true, createdAt: true }, orderBy: { createdAt: "desc" as const } },
} satisfies Prisma.PermissionSelect;

type PassRow = Prisma.PermissionGetPayload<{ select: typeof PASS_SELECT }>;

/** A row as the screen reads it: the mentor's login details and the parents' numbers stay on the server unless they are needed */
function shapePass(r: PassRow, me: AuthUser) {
  const { mentor, student, ...rest } = r;
  const isMentor = isMentorRole(me.role);
  const mine = isMentor && r.mentorStatus === "WAITING" && r.status === "PENDING" && mentor?.profileId === me.profileId;
  let shapedStudent: unknown = null;
  if (student) {
    const { fatherName, fatherPhone, motherName, motherPhone, guardianName, guardianPhone, guardianRelation, ...basic } = student;
    const parents: { label: string; name: string | null; phone: string }[] = [];
    if (mine) {
      if (fatherPhone) parents.push({ label: "Father", name: fatherName, phone: fatherPhone });
      if (motherPhone) parents.push({ label: "Mother", name: motherName, phone: motherPhone });
      if (guardianPhone) parents.push({ label: guardianRelation?.trim() || "Guardian", name: guardianName, phone: guardianPhone });
    }
    shapedStudent = { ...basic, ...(mine ? { parents } : {}) };
  }
  return {
    ...rest,
    student: shapedStudent,
    mentor: mentor ? { profile: { name: mentor.profile.name } } : null,
    mentorUnavailable: r.mentorStatus === "WAITING" && isMentorUnavailable({ mentorId: r.mentorId, mentor }),
    mine,
  };
}

const MOVEMENT_SELECT = {
  id: true, type: true, createdAt: true, notes: true,
  gate: { select: { name: true } },
  student: { select: { studentRoll: true, department: true, profile: { select: { name: true } } } },
  faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { name: true } } } },
  permission: { select: { id: true, purpose: true, destination: true } },
} satisfies Prisma.MovementSelect;

export async function getPassesFeed(params?: PassesFeedParams) {
  const user = await requireRole(...ROLES);
  const viewOnly = user.role === "DIRECTOR" || user.role === "SECURITY_SUPERVISOR" || user.role === "ADMIN";
  const view = params?.view === "HISTORY" ? "HISTORY" : "DECIDE";
  const page = pageOf(params?.page);
  const q = textOf(params?.q);

  // Both scope lookups at once (one database round trip, not two in a row)
  // (and the passes this person raised for someone, which they always see)
  const RAISERS = ["FACULTY", "FACULTY_ADMIN", "WARDEN", "DEAN", "DIRECTOR"];
  const [scope, decide, myRaised] = await Promise.all([cachedScope("history", user, () => historyScope(user)), cachedScope("decide", user, () => decideScope(user)), RAISERS.includes(user.role) ? raisedByMe(user.profileId) : Promise.resolve([] as string[])]);
  // Logins that only see students never get a faculty filter
  const sees = { students: !!scope.students, faculty: !!scope.faculty };
  const whoWanted: Who = params?.who === "STUDENTS" || params?.who === "FACULTY" ? params.who : "ALL";
  const who: Who = !sees.faculty ? "STUDENTS" : !sees.students ? "FACULTY" : whoWanted;
  const type: PassType = view === "DECIDE" && params?.type === "SCAN" ? "ALL" : ["OUT", "IN", "HOSTEL", "SCAN"].includes(params?.type ?? "") ? (params!.type as PassType) : "ALL";
  const resultKey: Result | "ALL" = params?.result && params.result in RESULTS ? (params.result as Result) : "ALL";

  const notHostel: Prisma.PermissionWhereInput = { OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }] };
  const typeWhere: Prisma.PermissionWhereInput =
    type === "OUT" ? { AND: [{ type: "EXIT" }, notHostel] } : type === "IN" ? { AND: [{ type: "ENTRY" }, notHostel] } : type === "HOSTEL" ? { passKind: "HOSTEL" } : {};
  const searchWhere: Prisma.PermissionWhereInput = everyWord(q, (w) => {
    const has = containsText(w);
    return [
      { purpose: has },
      { destination: has },
      { student: { profile: { name: has } } },
      { student: { studentRoll: has } },
      { faculty: { profile: { name: has } } },
      { faculty: { employeeId: has } },
    ];
  });

  /** Passes of one kind of person inside this login's scope (the History rule) */
  const kindWhere = (w: Who): Prisma.PermissionWhereInput => {
    const parts: Prisma.PermissionWhereInput[] = [];
    if (w !== "FACULTY" && scope.students) parts.push(isEmpty(scope.students) ? { studentId: { not: null } } : { studentId: { not: null }, student: scope.students });
    if (w !== "STUDENTS" && scope.faculty) parts.push(isEmpty(scope.faculty) ? { facultyId: { not: null } } : { facultyId: { not: null }, faculty: scope.faculty });
    // Faculty: also passes they did the mentor step for (a pass they raised for a department student who is not their mentee)
    if (w !== "FACULTY" && user.role === "FACULTY") parts.push({ studentId: { not: null }, mentor: { profileId: user.profileId } });
    // Passes this person raised (Raise a pass), even for a student outside their usual list
    if (w !== "FACULTY" && myRaised.length) parts.push({ studentId: { not: null }, id: { in: myRaised } });
    return parts.length === 0 ? { id: "__none__" } : parts.length === 1 ? parts[0] : { OR: parts };
  };
  const moveKindWhere = (w: Who): Prisma.MovementWhereInput => {
    const parts: Prisma.MovementWhereInput[] = [];
    if (w !== "FACULTY" && scope.students) parts.push(isEmpty(scope.students) ? { studentId: { not: null } } : { studentId: { not: null }, student: scope.students });
    if (w !== "STUDENTS" && scope.faculty) parts.push(isEmpty(scope.faculty) ? { facultyId: { not: null } } : { facultyId: { not: null }, faculty: scope.faculty });
    return parts.length === 0 ? { id: "__none__" } : parts.length === 1 ? parts[0] : { OR: parts };
  };

  // ───────────────────────── To decide ─────────────────────────
  const pendingNow: Prisma.PermissionWhereInput = { status: "PENDING" };
  const whoOnly = (w: Who): Prisma.PermissionWhereInput => (w === "STUDENTS" ? { studentId: { not: null } } : w === "FACULTY" ? { facultyId: { not: null } } : {});
  /** HODs, Deans and Directors are mentors too: their own mentees' waiting passes (mentor actions) */
  const mineWhere: Prisma.PermissionWhereInput | null =
    isMentorRole(user.role)
      ? { mentor: { profileId: user.profileId }, mentorStatus: "WAITING", status: "PENDING" }
      : null;
  const withMentorBlocked: Prisma.PermissionWhereInput = { mentorStatus: "WAITING", NOT: MENTOR_UNAVAILABLE_WHERE };
  /**
   * Waiting passes this login only follows (no buttons, listed last): the ones they raised for
   * someone, and — for a faculty mentor — every waiting pass of their own mentees (with the HOD
   * or the Warden). Never the ones this login can act on (those are in the list above them).
   */
  const watchParts: Prisma.PermissionWhereInput[] = [];
  if (myRaised.length) watchParts.push({ id: { in: myRaised } });
  if (user.role === "FACULTY" && scope.students) watchParts.push({ studentId: { not: null }, student: scope.students });
  const watchBase: Prisma.PermissionWhereInput | null =
    watchParts.length === 0 || (!decide.approvable && !decide.mentorOnly)
      ? null
      : {
          AND: [
            pendingNow,
            watchParts.length === 1 ? watchParts[0] : { OR: watchParts },
            ...(decide.approvable ? [{ NOT: { AND: [decide.approvable, decide.dual] } }] : []),
            ...(mineWhere ? [{ NOT: mineWhere }] : []),
          ],
        };
  const watchWhere = (w: Who, filtered: boolean): Prisma.PermissionWhereInput | null =>
    watchBase ? { AND: [watchBase, whoOnly(w), ...(filtered ? [typeWhere, searchWhere] : [])] } : null;

  /** Everything this login may see in "To decide" (the actionable ones first, then the ones still with a mentor) */
  const decideUnion = (w: Who, filtered: boolean): Prisma.PermissionWhereInput => {
    const extra: Prisma.PermissionWhereInput[] = filtered ? [typeWhere, searchWhere] : [];
    const watch = watchBase ? [watchBase] : [];
    if (decide.mentorOnly) return { AND: [watch.length ? { OR: [mineWhere!, ...watch] } : mineWhere!, whoOnly(w), ...extra] };
    if (!decide.approvable) return { AND: [pendingNow, kindWhere(w), ...extra] };
    const reach: Prisma.PermissionWhereInput = { AND: [pendingNow, decide.approvable, decide.dual] };
    const any = [reach, ...(mineWhere ? [mineWhere] : []), ...watch];
    return { AND: [any.length === 1 ? reach : { OR: any }, whoOnly(w), ...extra] };
  };
  /** The part of it the login can act on now */
  const decideActionable = (w: Who, filtered: boolean): Prisma.PermissionWhereInput => {
    if (decide.mentorOnly) return { AND: [mineWhere!, whoOnly(w), ...(filtered ? [typeWhere, searchWhere] : [])] };
    if (!decide.approvable) return decideUnion(w, filtered);
    const extra: Prisma.PermissionWhereInput[] = filtered ? [typeWhere, searchWhere] : [];
    const reach: Prisma.PermissionWhereInput = { AND: [pendingNow, decide.approvable, decide.dual, { NOT: withMentorBlocked }] };
    return { AND: [mineWhere ? { OR: [reach, mineWhere] } : reach, whoOnly(w), ...extra] };
  };
  const blockedGroup = !!decide.approvable && (user.role === "FACULTY_ADMIN" || user.role === "WARDEN");
  const decideMuted = (): Prisma.PermissionWhereInput => {
    const parts: Prisma.PermissionWhereInput[] = [];
    if (blockedGroup)
      parts.push({ AND: [pendingNow, decide.approvable ?? {}, decide.dual, withMentorBlocked, whoOnly(who), typeWhere, searchWhere, mineWhere ? { NOT: { mentor: { profileId: user.profileId } } } : {}] });
    const watch = watchWhere(who, true);
    if (watch) parts.push(watch);
    return parts.length === 1 ? parts[0] : { OR: parts };
  };
  const hasMutedGroup = blockedGroup || !!watchBase;

  const filtersOn = who !== "ALL" || type !== "ALL" || !!q;
  const decideBadge = () => (view === "DECIDE" && !filtersOn ? null : prisma.permission.count({ where: decideActionable("ALL", false) }));

  if (view === "DECIDE") {
    const unionWhere = decideUnion(who, true);
    const mutedWhere = decideMuted();
    const [total, actionableCount, students, faculty, badge] = await Promise.all([
      prisma.permission.count({ where: unionWhere }),
      hasMutedGroup ? prisma.permission.count({ where: decideActionable(who, true) }) : Promise.resolve(null),
      sees.students && sees.faculty ? prisma.permission.count({ where: decideUnion("STUDENTS", true) }) : Promise.resolve(null),
      sees.students && sees.faculty ? prisma.permission.count({ where: decideUnion("FACULTY", true) }) : Promise.resolve(null),
      decideBadge(),
    ]);
    const first = actionableCount ?? total;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(page, pages);
    const skip = (current - 1) * PAGE_SIZE;
    const orderBy: Prisma.PermissionOrderByWithRelationInput[] = [{ exitDate: "asc" }, { expectedExit: { sort: "asc", nulls: "last" } }, { id: "asc" }];

    let rows: PassRow[] = [];
    if (total > 0) {
      if (skip < first) {
        rows = await prisma.permission.findMany({
          where: hasMutedGroup ? decideActionable(who, true) : unionWhere,
          orderBy,
          skip,
          take: Math.min(PAGE_SIZE, first - skip),
          select: PASS_SELECT,
        });
      }
      const rest = PAGE_SIZE - rows.length;
      if (hasMutedGroup && rest > 0 && total > first) {
        rows = rows.concat(
          await prisma.permission.findMany({ where: mutedWhere, orderBy, skip: Math.max(0, skip - first), take: rest, select: PASS_SELECT })
        );
      }
    }
    const decideCount = badge ?? first;
    // Rows past the actionable ones that are only followed (raised by me / my mentee's): no buttons
    const actionableIds = new Set(rows.slice(0, Math.max(0, Math.min(PAGE_SIZE, first - skip))).map((r) => r.id));
    function skipWatch(r: PassRow) {
      return !actionableIds.has(r.id) && (myRaised.includes(r.id) || (user.role === "FACULTY" && r.mentor?.profileId !== user.profileId));
    }
    return {
      view,
      canApprove: decide.canApprove,
      rows: await withOverstay(await withRaised(rows.map((r) => ({ ...shapePass(r, user), watch: !!watchBase && skipWatch(r) })))),
      total,
      page: current,
      pageSize: PAGE_SIZE,
      counts: {
        decide: decideCount,
        history: 0,
        who: { ALL: (students ?? 0) + (faculty ?? 0) || total, STUDENTS: students ?? (sees.students ? total : 0), FACULTY: faculty ?? (sees.faculty ? total : 0) },
        result: {},
      },
    };
  }

  // ───────────────────────── History ─────────────────────────
  const dateParam = params?.date === "" || params?.date === "all" ? null : parseDateParam(params?.date) ?? istDateString();
  const day = dateParam ? istDayRangeFromParam(dateParam) : null;
  const dayEnd = day ? new Date(day.end.getTime() - 1) : null;
  // "All dates" means the last 60 days: never an unbounded count or scan of the whole history
  const since = new Date(istStartOfDay().getTime() - 59 * 24 * 60 * 60 * 1000);
  const dateWhere: Prisma.PermissionWhereInput = day
    ? { OR: [{ createdAt: { gte: day.start, lte: dayEnd! } }, { exitDate: { gte: day.start, lte: dayEnd! } }] }
    : { OR: [{ createdAt: { gte: since } }, { exitDate: { gte: since } }] };
  // History: decided or done. Passes this login approved that still wait for the other approver (HOD + Dean) are here too.
  // (role-specific: the HOD's own approval, or the Dean's own; a pass the other one approved first is still theirs to decide)
  const myStep = user.role === "FACULTY_ADMIN" ? { hodApprovedAt: { not: null } } : user.role === "DEAN" ? { deanApprovedAt: { not: null } } : null;
  const settled: Prisma.PermissionWhereInput =
    viewOnly || !myStep ? { status: { not: "PENDING" } } : { OR: [{ status: { not: "PENDING" } }, { status: "PENDING", approvalMode: "BOTH", ...myStep }] };
  const historyBase = (w: Who): Prisma.PermissionWhereInput => ({ AND: [kindWhere(w), settled, dateWhere, typeWhere, searchWhere] });

  if (type === "SCAN") {
    const moveSearch: Prisma.MovementWhereInput = everyWord(q, (w) => {
      const has = containsText(w);
      return [
        { student: { profile: { name: has } } },
        { student: { studentRoll: has } },
        { faculty: { profile: { name: has } } },
        { faculty: { employeeId: has } },
        { gate: { name: has } },
      ];
    });
    const moveWhere = (w: Who): Prisma.MovementWhereInput => ({
      AND: [moveKindWhere(w), day ? { createdAt: { gte: day.start, lte: dayEnd! } } : { createdAt: { gte: since } }, moveSearch],
    });
    const [total, students, faculty, badge] = await Promise.all([
      prisma.movement.count({ where: moveWhere(who) }),
      sees.students && sees.faculty ? prisma.movement.count({ where: moveWhere("STUDENTS") }) : Promise.resolve(null),
      sees.students && sees.faculty ? prisma.movement.count({ where: moveWhere("FACULTY") }) : Promise.resolve(null),
      prisma.permission.count({ where: decideActionable("ALL", false) }),
    ]);
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(page, pages);
    const rows = total
      ? await prisma.movement.findMany({
          where: moveWhere(who),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (current - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          select: MOVEMENT_SELECT,
        })
      : [];
    return {
      view,
      canApprove: decide.canApprove,
      rows: rows.map((m) => ({ ...m, scan: true as const })),
      total,
      page: current,
      pageSize: PAGE_SIZE,
      counts: {
        decide: badge,
        history: total,
        who: { ALL: (students ?? 0) + (faculty ?? 0) || total, STUDENTS: students ?? (sees.students ? total : 0), FACULTY: faculty ?? (sees.faculty ? total : 0) },
        result: {},
      },
    };
  }

  const [groups, students, faculty, badge] = await Promise.all([
    prisma.permission.groupBy({ by: ["status"], where: historyBase(who), _count: { _all: true } }),
    sees.students && sees.faculty ? prisma.permission.count({ where: historyBase("STUDENTS") }) : Promise.resolve(null),
    sees.students && sees.faculty ? prisma.permission.count({ where: historyBase("FACULTY") }) : Promise.resolve(null),
    prisma.permission.count({ where: decideActionable("ALL", false) }),
  ]);
  const byStatus = (s: string) => groups.reduce((n, g) => n + (g.status === s ? g._count._all : 0), 0);
  const all = groups.reduce((n, g) => n + g._count._all, 0);
  const result: Record<string, number> = { ALL: all };
  for (const k of Object.keys(RESULTS) as Result[]) result[k] = byStatus(RESULTS[k]);
  const total = resultKey === "ALL" ? all : result[resultKey];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pages);
  const rows = total
    ? await prisma.permission.findMany({
        where: resultKey === "ALL" ? historyBase(who) : { AND: [historyBase(who), { status: RESULTS[resultKey] }] },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (current - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: PASS_SELECT,
      })
    : [];
  return {
    view,
    canApprove: decide.canApprove,
    rows: await withOverstay(await withRaised(rows.map((r) => shapePass(r, user)))),
    total,
    page: current,
    pageSize: PAGE_SIZE,
    counts: {
      decide: badge,
      history: all,
      who: { ALL: (students ?? 0) + (faculty ?? 0) || all, STUDENTS: students ?? (sees.students ? all : 0), FACULTY: faculty ?? (sees.faculty ? all : 0) },
      result,
    },
  };
}
