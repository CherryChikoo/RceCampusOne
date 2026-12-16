"use server";

/**
 * Bulk mentor assignment (Admin: every student; HOD: own department only).
 * A student's mentors live in StudentMentor; Student.facultyId always equals the first mentor.
 * Every check is made here on the server — the screens only send filters and ids.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { getDepartmentVariants } from "@/lib/constants";
import { MAX_MENTORS } from "@/lib/validation/schemas";
import { containsText, pageOf, textOf } from "@/lib/activity/paged";
import { isMentorRole, MENTOR_ROLES } from "@/lib/permissions/mentor";

const PAGE_SIZE = 50;
const MAX_PICKED = 1000;
// The whole college (about 5,000 students) in one go: a few database steps whatever the number
const MAX_ALL = 6000;
const MAX_NEW_MENTORS = 3;
const MENTOR_CHOICES = 30;

export type BulkFilters = {
  department?: string;
  course?: string;
  year?: string;
  section?: string;
  q?: string;
  noMentor?: boolean;
  /** Hostellers only (Admin: change warden) */
  hostellers?: boolean;
};

/** Admin sees everyone; an HOD only their department (matched like the approvers' scope) */
async function bulkScope() {
  const user = await requireRole("ADMIN", "FACULTY_ADMIN");
  if (user.role === "ADMIN") return { admin: true as const, variants: [] as string[] };
  const hod = await prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } });
  return { admin: false as const, variants: getDepartmentVariants(hod?.department) };
}
type Scope = Awaited<ReturnType<typeof bulkScope>>;

const NONE: Prisma.StudentWhereInput = { id: "__none__" };

function studentWhere(scope: Scope, f: BulkFilters): Prisma.StudentWhereInput {
  const q = textOf(f.q);
  const department = typeof f.department === "string" && f.department !== "ALL" ? f.department.slice(0, 100) : "";
  const year = typeof f.year === "string" && /^\d{1,2}$/.test(f.year) ? Number(f.year) : null;
  const course = typeof f.course === "string" && f.course !== "ALL" ? f.course.slice(0, 40) : "";
  const section = typeof f.section === "string" && f.section !== "ALL" ? f.section.slice(0, 10) : "";
  let dept: Prisma.StudentWhereInput = {};
  if (!scope.admin) {
    // The HOD's own department, whatever filter was sent
    if (scope.variants.length === 0) return NONE;
    dept = { department: { in: scope.variants } };
  } else if (department) {
    dept = { department: { in: getDepartmentVariants(department) } };
  }
  return {
    AND: [
      { graduatedAt: null },
      dept,
      course ? { course } : {},
      year !== null ? { year } : {},
      section ? { section } : {},
      f.noMentor === true ? { mentors: { none: {} } } : {},
      f.hostellers === true ? { studentType: "HOSTELLER" as const } : {},
      q ? { OR: [{ studentRoll: containsText(q) }, { profile: { name: containsText(q) } }] } : {},
    ],
  };
}

export async function listBulkStudents(params: BulkFilters & { page?: number }) {
  const scope = await bulkScope();
  const page = pageOf(params?.page);
  const where = studentWhere(scope, params ?? {});
  const [rows, total] = await Promise.all([
    prisma.student.findMany({
      where,
      orderBy: [{ studentRoll: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        studentRoll: true,
        department: true,
        year: true,
        section: true,
        studentType: true,
        hostelType: true,
        warden: { select: { profile: { select: { name: true } } } },
        profile: { select: { name: true } },
        mentors: { orderBy: { createdAt: "asc" }, select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } },
      },
    }),
    prisma.student.count({ where }),
  ]);
  return {
    page,
    pageSize: PAGE_SIZE,
    total,
    admin: scope.admin,
    rows: rows.map((s) => ({
      id: s.id,
      roll: s.studentRoll,
      name: s.profile.name,
      department: s.department,
      year: s.year,
      section: s.section,
      hosteller: s.studentType === "HOSTELLER",
      hostel: s.hostelType,
      warden: s.warden?.profile.name ?? null,
      mentors: s.mentors.map((m) => m.faculty.profile.name),
      mentorIds: s.mentors.map((m) => m.faculty.id),
    })),
  };
}

export async function listBulkCourses() {
  await requireRole("ADMIN", "FACULTY_ADMIN");
  const courses = await prisma.course.findMany({ orderBy: { code: "asc" }, select: { code: true, name: true } });
  return { courses };
}

/** Faculty / HODs who can be picked: Admin → the chosen department (or search anywhere); HOD → own department */
export async function listBulkMentorChoices(params: { department?: string; q?: string }) {
  const scope = await bulkScope();
  const q = textOf(params?.q);
  const department = typeof params?.department === "string" && params.department !== "ALL" ? params.department.slice(0, 100) : "";
  let dept: Prisma.FacultyWhereInput = {};
  if (!scope.admin) {
    if (scope.variants.length === 0) return { rows: [] as { id: string; name: string; department: string | null; designation: string | null }[] };
    dept = { department: { in: scope.variants } };
  } else if (department && !q) {
    // Admin: a search reaches other departments; without one, the chosen department's faculty
    dept = { department: { in: getDepartmentVariants(department) } };
  }
  const rows = await prisma.faculty.findMany({
    where: {
      AND: [
        dept,
        { profile: { active: true, role: { in: [...MENTOR_ROLES] } } },
        q ? { profile: { name: containsText(q) } } : {},
      ],
    },
    orderBy: { profile: { name: "asc" } },
    take: MENTOR_CHOICES,
    select: { id: true, department: true, designation: true, profile: { select: { name: true } } },
  });
  return { rows: rows.map((f) => ({ id: f.id, name: f.profile.name, department: f.department, designation: f.designation })) };
}

/** Wardens a hosteller can be given (Admin only) */
export async function listBulkWardens() {
  await requireRole("ADMIN");
  const rows = await prisma.warden.findMany({
    where: { profile: { active: true } },
    select: { id: true, hostelBlock: true, profile: { select: { name: true } }, _count: { select: { assignedHostellers: true } } },
    orderBy: { profile: { name: "asc" } },
  });
  return rows.map((w) => ({ id: w.id, name: w.profile.name, hostel: w.hostelBlock, students: w._count.assignedHostellers }));
}

/**
 * Admin: give many hostellers one warden (their outing passes then go to that warden).
 * Day scholars in the selection are skipped (they have no warden). One update for the whole batch.
 */
export async function assignWardenBulk(input: { studentIds?: string[]; allMatching?: boolean; filters?: BulkFilters; wardenId: string }): Promise<{ error: string } | { updated: number; skipped: number }> {
  await requireRole("ADMIN");
  const scope = { admin: true as const, variants: [] as string[] };
  const wardenId = typeof input?.wardenId === "string" ? input.wardenId : "";
  const warden = wardenId ? await prisma.warden.findUnique({ where: { id: wardenId }, select: { profile: { select: { active: true } } } }) : null;
  if (!warden) return { error: "Choose a warden." };
  if (!warden.profile.active) return { error: "This warden's account is disabled." };
  let ids: string[];
  if (input?.allMatching === true) {
    const rows = await prisma.student.findMany({ where: studentWhere(scope, input.filters ?? {}), select: { id: true }, take: MAX_ALL + 1 });
    if (rows.length > MAX_ALL) return { error: `At most ${MAX_ALL} students at once. Narrow the filters.` };
    ids = rows.map((r) => r.id);
  } else {
    ids = Array.from(new Set((Array.isArray(input?.studentIds) ? input.studentIds : []).filter((x): x is string => typeof x === "string" && !!x)));
    if (ids.length > MAX_PICKED) return { error: `At most ${MAX_PICKED} students can be picked at once.` };
  }
  if (ids.length === 0) return { error: "No students selected." };
  const res = await prisma.student.updateMany({ where: { id: { in: ids }, studentType: "HOSTELLER", graduatedAt: null }, data: { wardenId } });
  return { updated: res.count, skipped: ids.length - res.count };
}

export type BulkAssignInput = {
  studentIds?: string[];
  /** Everything the filters match (the server applies the filters itself) */
  allMatching?: boolean;
  filters?: BulkFilters;
  mentorIds: string[];
  mode?: "replace" | "add";
};

export async function assignMentorsBulk(input: BulkAssignInput): Promise<{ error: string } | { updated: number; skipped: number }> {
  const scope = await bulkScope();
  if (!scope.admin && scope.variants.length === 0) return { error: "Your department is not set up yet." };

  const mentorIds = Array.from(new Set((Array.isArray(input?.mentorIds) ? input.mentorIds : []).filter((x): x is string => typeof x === "string" && !!x)));
  if (mentorIds.length < 1 || mentorIds.length > MAX_NEW_MENTORS) return { error: `Choose 1 to ${MAX_NEW_MENTORS} mentors.` };
  const mode = input?.mode === "add" ? "add" : "replace";

  const found = await prisma.faculty.findMany({
    where: { id: { in: mentorIds } },
    select: { id: true, department: true, profile: { select: { role: true, active: true } } },
  });
  if (found.length !== mentorIds.length) return { error: "Selected faculty does not exist." };
  for (const f of found) {
    if (!isMentorRole(f.profile.role)) return { error: "A mentor must be a faculty member, HOD, Dean or Director." };
    if (!f.profile.active) return { error: "A mentor must be an active account." };
    if (!scope.admin && !getDepartmentVariants(f.department).some((d) => scope.variants.includes(d))) {
      return { error: "You can assign faculty from your own department only." };
    }
  }

  // Which students: the scope (and the filters, for "all matching") is always applied here
  let ids: string[];
  if (input?.allMatching === true) {
    const rows = await prisma.student.findMany({ where: studentWhere(scope, input.filters ?? {}), select: { id: true }, take: MAX_ALL + 1 });
    if (rows.length > MAX_ALL) return { error: `At most ${MAX_ALL} students can be assigned at once. Narrow the filters.` };
    ids = rows.map((r) => r.id);
  } else {
    const picked = Array.from(new Set((Array.isArray(input?.studentIds) ? input.studentIds : []).filter((x): x is string => typeof x === "string" && !!x)));
    if (picked.length > MAX_PICKED) return { error: `At most ${MAX_PICKED} students can be picked at once.` };
    const rows = await prisma.student.findMany({ where: { AND: [{ id: { in: picked } }, studentWhere(scope, {})] }, select: { id: true } });
    ids = rows.map((r) => r.id);
  }
  if (ids.length === 0) return { error: "No students to assign." };

  const base = Date.now();
  const stagger = (studentId: string, list: string[], offset = 0) =>
    list.map((facultyId, i) => ({ studentId, facultyId, createdAt: new Date(base + offset + i) }));

  if (mode === "replace") {
    const data = ids.flatMap((id) => stagger(id, mentorIds));
    await prisma.$transaction([
      prisma.studentMentor.deleteMany({ where: { studentId: { in: ids } } }),
      prisma.studentMentor.createMany({ data, skipDuplicates: true }),
      prisma.student.updateMany({ where: { id: { in: ids } }, data: { facultyId: mentorIds[0] } }),
    ]);
    return { updated: ids.length, skipped: 0 };
  }

  // Add: keep the current mentors; a student would never go over the limit
  const existing = await prisma.studentMentor.findMany({ where: { studentId: { in: ids } }, select: { studentId: true, facultyId: true } });
  const have = new Map<string, Set<string>>();
  for (const e of existing) (have.get(e.studentId) ?? have.set(e.studentId, new Set()).get(e.studentId)!).add(e.facultyId);
  const data: { studentId: string; facultyId: string; createdAt: Date }[] = [];
  const firstTimers: string[] = [];
  let skipped = 0;
  let updated = 0;
  for (const id of ids) {
    const cur = have.get(id) ?? new Set<string>();
    const fresh = mentorIds.filter((m) => !cur.has(m));
    if (cur.size + fresh.length > MAX_MENTORS) {
      skipped++;
      continue;
    }
    updated++;
    if (cur.size === 0) firstTimers.push(id);
    data.push(...stagger(id, fresh, 1000));
  }
  if (updated > 0) {
    await prisma.$transaction([
      prisma.studentMentor.createMany({ data, skipDuplicates: true }),
      // facultyId follows the first mentor: only students who had none get a new first
      ...(firstTimers.length ? [prisma.student.updateMany({ where: { id: { in: firstTimers } }, data: { facultyId: mentorIds[0] } })] : []),
    ]);
  }
  return { updated, skipped };
}
