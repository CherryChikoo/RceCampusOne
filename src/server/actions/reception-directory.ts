"use server";

/**
 * Reception: read-only directories (faculty & staff, students, today's visitors).
 * Each one is a handful of indexed queries per page (no per-row queries).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { getDepartmentCode, getDepartmentVariants } from "@/lib/constants";
import { istDateString, istDateTime, istDayRange } from "@/lib/time/ist";
import { OPEN_TRIP_WHERE, returnDueAt } from "@/lib/passes/return-scan";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { studyLabel } from "@/lib/students/study";
import { everyWord, matchesEveryWord, phoneWords } from "@/lib/search/words";

const PAGE_SIZE = 20;
const FAIL = { error: "Could not load. Please try again." };
const textOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 100) : "");
const pageOf = (v: unknown) => Math.max(1, Math.floor(Number(v) || 1));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const avatarOf = (profileId: string, at: Date | null) => (at ? `/avatar/${profileId}?v=${at.getTime()}` : null);
const deptKey = (d?: string | null) => (getDepartmentCode(d) || (d ?? "")).trim().toLowerCase();

export type ReceptionPass = {
  /** Pass type label, e.g. "1-Hour Permission", "Outing" */
  label: string;
  /** ISO time the person is due back, when known */
  backBy: string | null;
};

export type ReceptionFacultyStatus =
  | { kind: "NONE" }
  | ({ kind: "OUT" } & ReceptionPass)
  | { kind: "LEAVE"; label: string; until: string | null }
  | { kind: "HALF_DAY"; session: "Morning" | "Afternoon" | "" };

export type ReceptionFacultyRow = {
  id: string;
  name: string;
  department: string;
  designation: string;
  employeeId: string;
  /** Profile role, e.g. FACULTY_ADMIN */
  role: string;
  phone: string;
  email: string;
  photo: string | null;
  status: ReceptionFacultyStatus;
};

const FACULTY_GROUPS = ["ALL", "LEADERSHIP", "HOD", "PROFESSOR", "ASSOCIATE", "ASSISTANT", "OTHER"];

/** Faculty & staff directory, 20 per page, with today's pass status. */
const TODAY_FILTERS = ["ALL", "IN", "OUT", "LEAVE", "HALF_DAY"];

/**
 * Faculty & staff, 20 per page. Filters: designation group, department (any spelling of it),
 * and today: IN = in college (no pass or leave today), OUT = out on a pass now,
 * LEAVE = Full / Multiple-Day CL or OD today, HALF_DAY = Half-Day CL today.
 */
export async function getReceptionFaculty(query: string, page: number, group?: string, department?: string, today?: string) {
  await requireRole("RECEPTION", "ADMIN");
  try {
    const q = textOf(query);
    const pg = pageOf(page);
    const g = typeof group === "string" && FACULTY_GROUPS.includes(group) ? group : "ALL";
    const dept = typeof department === "string" ? department.trim().slice(0, 60) : "";
    const day = typeof today === "string" && TODAY_FILTERS.includes(today) ? today : "ALL";
    const { start: dayStart, end: dayEnd } = istDayRange();
    // A pass that covers today (planned, scanned out, or already closed by its one scan)
    const coversToday = (types: string[]): Prisma.PermissionWhereInput => ({
      requestType: { in: types },
      status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
      exitDate: { lt: dayEnd },
      OR: [{ endDate: { gte: dayStart } }, { endDate: null, exitDate: { gte: dayStart } }],
    });
    const LEAVE_TYPES = ["FULL_DAY_CL", "MULTI_DAY_CL", "OD"];
    const todayWhere: Prisma.ProfileWhereInput =
      day === "OUT" ? { faculty: { permissions: { some: OPEN_TRIP_WHERE } } }
      : day === "LEAVE" ? { faculty: { permissions: { some: coversToday(LEAVE_TYPES) } } }
      : day === "HALF_DAY" ? { faculty: { permissions: { some: coversToday(["HALF_DAY_CL"]) } } }
      : day === "IN"
        ? {
            role: "FACULTY",
            faculty: { permissions: { none: { OR: [OPEN_TRIP_WHERE, coversToday([...LEAVE_TYPES, "HALF_DAY_CL"])] } } },
          }
        : {};
    const deptWhere: Prisma.ProfileWhereInput = dept ? { faculty: { department: { in: getDepartmentVariants(dept) } } } : {};
    const has = (w: string) => ({ faculty: { designation: { contains: w, mode: "insensitive" as const } } });
    const lacks = (w: string): Prisma.ProfileWhereInput => ({ NOT: has(w) });
    const groupWhere: Prisma.ProfileWhereInput =
      g === "LEADERSHIP" ? { role: { in: ["DIRECTOR", "DEAN"] } }
      : g === "HOD" ? { role: "FACULTY_ADMIN" }
      : g === "PROFESSOR" ? { role: "FACULTY", AND: [has("professor"), lacks("assistant"), lacks("associate")] }
      : g === "ASSOCIATE" ? has("associate professor")
      : g === "ASSISTANT" ? has("assistant professor")
      : g === "OTHER" ? { role: "FACULTY", AND: [{ OR: [{ faculty: { is: null } }, { faculty: { designation: null } }, lacks("professor")] }] }
      : {};
    const where: Prisma.ProfileWhereInput = {
      role: { in: ["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR"] },
      active: true,
      // groupWhere has its own AND, so both go in one list (a spread would overwrite it)
      AND: [
        groupWhere,
        deptWhere,
        todayWhere,
        everyWord(q, (w) => [
          { name: { contains: w, mode: "insensitive" } },
          ...phoneWords(w).map((v) => ({ phone: { contains: v } })),
          { email: { contains: w, mode: "insensitive" } },
          { faculty: { department: { contains: w, mode: "insensitive" } } },
          { faculty: { designation: { contains: w, mode: "insensitive" } } },
          { faculty: { employeeId: { contains: w, mode: "insensitive" } } },
        ]),
      ],
    };
    const [profiles, total] = await Promise.all([
      prisma.profile.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (pg - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true, name: true, email: true, phone: true, role: true, avatarUpdatedAt: true,
          faculty: { select: { id: true, department: true, designation: true, employeeId: true } },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    const ids = profiles.map((p) => p.faculty?.id).filter((v): v is string => !!v);
    const { start, end } = istDayRange();
    // One query for the whole page: passes covering today, plus anyone still out from an earlier day
    const passes = ids.length
      ? await prisma.permission.findMany({
          where: {
            facultyId: { in: ids },
            OR: [
              OPEN_TRIP_WHERE,
              {
                // COMPLETED too: a CL / half day closed by its one exit scan is still leave today
                status: { in: ["APPROVED", "EXITED", "COMPLETED"] },
                type: { not: "ENTRY" },
                exitDate: { lt: end },
                OR: [{ endDate: { gte: start } }, { endDate: null, exitDate: { gte: start } }],
              },
            ],
          },
          select: {
            facultyId: true, status: true, type: true, requestType: true, purpose: true,
            exitDate: true, endDate: true, expectedExit: true, expectedReturn: true,
          },
          orderBy: { createdAt: "desc" },
          take: 200,
        })
      : [];
    const byFaculty = new Map<string, typeof passes>();
    for (const p of passes) {
      if (!p.facultyId) continue;
      const list = byFaculty.get(p.facultyId);
      if (list) list.push(p);
      else byFaculty.set(p.facultyId, [p]);
    }
    const afternoonStart = start.getTime() + 12 * 3_600_000; // 12:00 IST (start is 00:00 IST)

    const statusOf = (fid: string | undefined): ReceptionFacultyStatus => {
      const list = fid ? byFaculty.get(fid) : undefined;
      if (!list?.length) return { kind: "NONE" };
      const out = list.find((p) => p.status === "EXITED");
      if (out) return { kind: "OUT", label: facultyRequestTypeLabel(out.requestType) || out.purpose, backBy: iso(returnDueAt(out)) };
      const leave = list.find((p) => p.requestType === "FULL_DAY_CL" || p.requestType === "MULTI_DAY_CL" || p.requestType === "OD");
      if (leave) return { kind: "LEAVE", label: facultyRequestTypeLabel(leave.requestType), until: iso(leave.endDate ?? leave.exitDate) };
      const half = list.find((p) => p.requestType === "HALF_DAY_CL");
      if (half) {
        const at = half.expectedExit?.getTime();
        return { kind: "HALF_DAY", session: at ? (at >= afternoonStart ? "Afternoon" : "Morning") : "" };
      }
      return { kind: "NONE" };
    };

    const rows: ReceptionFacultyRow[] = profiles.map((p) => ({
      id: p.id,
      name: p.name,
      department: p.faculty?.department ?? "",
      designation: p.faculty?.designation ?? "",
      employeeId: p.faculty?.employeeId ?? "",
      role: p.role,
      phone: p.phone ?? "",
      email: p.email,
      photo: avatarOf(p.id, p.avatarUpdatedAt),
      status: statusOf(p.faculty?.id),
    }));
    return { success: true as const, rows, total, page: pg, pageSize: PAGE_SIZE };
  } catch (e) {
    console.error("[reception] faculty failed:", (e as Error)?.message);
    return FAIL;
  }
}

export type ReceptionPerson = { name: string; phone: string; relation?: string };

export type ReceptionStudentRow = {
  id: string;
  name: string;
  roll: string;
  department: string;
  /** "2nd Year" */
  year: string;
  section: string;
  studentType: "HOSTELLER" | "DAY_SCHOLAR";
  hostel: string;
  room: string;
  phone: string;
  photo: string | null;
  /** "INSIDE" | "OUTSIDE" */
  campus: "INSIDE" | "OUTSIDE";
  /** An open outing pass, when out on one */
  pass: ReceptionPass | null;
  mentors: ReceptionPerson[];
  hod: ReceptionPerson | null;
  parents: ReceptionPerson[];
};

/** Student search by roll number or name (20 per page). Nothing is listed without a search. */
export async function getReceptionStudents(query: string, page: number) {
  await requireRole("RECEPTION", "ADMIN");
  try {
    const q = textOf(query);
    if (q.length < 2) return { success: true as const, rows: [] as ReceptionStudentRow[], total: 0, page: 1, pageSize: PAGE_SIZE, needsQuery: true };
    const pg = pageOf(page);
    const where: Prisma.StudentWhereInput = {
      graduatedAt: null,
      ...everyWord(q, (w) => [{ studentRoll: { contains: w, mode: "insensitive" } }, { profile: { name: { contains: w, mode: "insensitive" } } }]),
    };
    const [students, total] = await Promise.all([
      prisma.student.findMany({
        where,
        orderBy: { studentRoll: "asc" },
        skip: (pg - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true, studentRoll: true, department: true, year: true, section: true, studentType: true, hostelBlock: true, roomNumber: true, status: true,
          fatherName: true, fatherPhone: true, motherName: true, motherPhone: true,
          guardianName: true, guardianRelation: true, guardianPhone: true,
          profile: { select: { id: true, name: true, phone: true, avatarUpdatedAt: true } },
          faculty: { select: { profile: { select: { name: true, phone: true } } } },
          mentors: { select: { faculty: { select: { profile: { select: { name: true, phone: true } } } } } },
          // Day scholars go home one-way and come in next morning without a scan: "out" only on the day they left
          movements: { where: { type: "EXIT", createdAt: { gte: istDayRange().start } }, select: { id: true }, take: 1 },
        },
      }),
      prisma.student.count({ where }),
    ]);

    const ids = students.map((s) => s.id);
    const deptKeys = new Set(students.map((s) => deptKey(s.department)).filter(Boolean));
    const variants = [...new Set(students.flatMap((s) => getDepartmentVariants(s.department)))];
    const [openPasses, hods] = await Promise.all([
      ids.length
        ? prisma.permission.findMany({
            where: { studentId: { in: ids }, ...OPEN_TRIP_WHERE },
            select: { studentId: true, purpose: true, exitDate: true, endDate: true, expectedReturn: true },
            orderBy: { createdAt: "desc" },
            take: 100,
          })
        : [],
      variants.length
        ? prisma.profile.findMany({
            where: { role: "FACULTY_ADMIN", active: true, faculty: { department: { in: variants } } },
            select: { name: true, phone: true, faculty: { select: { department: true } } },
          })
        : [],
    ]);
    const passOf = new Map<string, ReceptionPass>();
    for (const p of openPasses) {
      if (p.studentId && !passOf.has(p.studentId)) passOf.set(p.studentId, { label: p.purpose, backBy: iso(returnDueAt(p)) });
    }
    const hodOf = new Map<string, ReceptionPerson>();
    for (const h of hods) {
      const k = deptKey(h.faculty?.department);
      if (k && deptKeys.has(k) && !hodOf.has(k)) hodOf.set(k, { name: h.name, phone: h.phone ?? "" });
    }

    const rows: ReceptionStudentRow[] = students.map((s) => {
      const mentorList: ReceptionPerson[] = s.mentors.map((m) => ({ name: m.faculty.profile.name, phone: m.faculty.profile.phone ?? "" }));
      if (!mentorList.length && s.faculty) mentorList.push({ name: s.faculty.profile.name, phone: s.faculty.profile.phone ?? "" });
      const parents: ReceptionPerson[] = [];
      if (s.fatherName || s.fatherPhone) parents.push({ name: s.fatherName ?? "", phone: s.fatherPhone ?? "", relation: "Father" });
      if (s.motherName || s.motherPhone) parents.push({ name: s.motherName ?? "", phone: s.motherPhone ?? "", relation: "Mother" });
      if (s.guardianName || s.guardianPhone) parents.push({ name: s.guardianName ?? "", phone: s.guardianPhone ?? "", relation: s.guardianRelation || "Guardian" });
      const pass = passOf.get(s.id) ?? null;
      return {
        id: s.id,
        name: s.profile.name,
        roll: s.studentRoll,
        department: s.department ?? "",
        year: studyLabel(s.year),
        section: s.section ?? "",
        studentType: s.studentType === "HOSTELLER" ? "HOSTELLER" : "DAY_SCHOLAR",
        hostel: s.hostelBlock ?? "",
        room: s.roomNumber ?? "",
        phone: s.profile.phone ?? "",
        photo: avatarOf(s.profile.id, s.profile.avatarUpdatedAt),
        // Same rule as the Admin dashboard (studentsOutWhere): hostellers until they scan back in, day scholars only today
        campus: pass || (s.status === "OUTSIDE" && (s.studentType !== "DAY_SCHOLAR" || s.movements.length > 0)) ? "OUTSIDE" : "INSIDE",
        pass,
        mentors: mentorList,
        hod: hodOf.get(deptKey(s.department)) ?? null,
        parents,
      };
    });
    return { success: true as const, rows, total, page: pg, pageSize: PAGE_SIZE, needsQuery: false };
  } catch (e) {
    console.error("[reception] students failed:", (e as Error)?.message);
    return FAIL;
  }
}

export type ReceptionVisitorRow = {
  id: string;
  /** "VISITORS" | "ADMISSION" */
  book: string;
  name: string;
  phone: string;
  purpose: string;
  personToMeet: string;
  inAt: string | null;
  outAt: string | null;
  inside: boolean;
  hasMeetingPass: boolean;
  /** Meeting status: INSIDE | MET | EXITED (when there is a meeting pass) */
  meeting: string | null;
};

const strOf = (v: unknown) => (typeof v === "string" ? v : "");

/** Today's visitors: Visitors Book and Admission Book, newest first (up to 200). */
export async function getReceptionVisitorsToday(query?: string) {
  await requireRole("RECEPTION", "ADMIN");
  try {
    const q = textOf(query).toLowerCase();
    const { start, end } = istDayRange();
    const today = istDateString();
    const [outsiders, admissions] = await Promise.all([
      prisma.outsider.findMany({
        where: { entryTime: { gte: start, lt: end } },
        orderBy: { entryTime: "desc" },
        take: 200,
        select: {
          id: true, name: true, phone: true, purpose: true, visitingStudent: true, status: true, entryTime: true, exitTime: true,
          visitPass: { select: { hostName: true, status: true } },
        },
      }),
      prisma.registerEntry.findMany({
        where: { register: "ADMISSION", kind: "ORIGINAL", entryDate: { gte: start, lt: end } },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true, data: true, createdAt: true,
          visitPass: { select: { hostName: true, status: true, exitedAt: true } },
          supplements: { where: { kind: "COMPLETION" }, select: { data: true } },
        },
      }),
    ]);

    const rows: ReceptionVisitorRow[] = [];
    for (const o of outsiders) {
      rows.push({
        id: o.id,
        book: "VISITORS",
        name: o.name,
        phone: o.phone,
        purpose: o.purpose,
        personToMeet: o.visitPass?.hostName || o.visitingStudent || "",
        inAt: iso(o.entryTime),
        outAt: iso(o.exitTime),
        inside: o.status === "INSIDE" && !o.exitTime,
        hasMeetingPass: !!o.visitPass,
        meeting: o.visitPass?.status ?? null,
      });
    }
    for (const a of admissions) {
      const d = (a.data ?? {}) as Record<string, unknown>;
      const timeOut = a.supplements.map((s) => strOf((s.data as Record<string, unknown>)?.timeOut)).find(Boolean) || strOf(d.timeOut);
      const inAt = istDateTime(today, strOf(d.timeIn)) ?? a.createdAt;
      const outAt = a.visitPass?.exitedAt ?? (timeOut ? istDateTime(today, timeOut) : null);
      rows.push({
        id: a.id,
        book: "ADMISSION",
        name: strOf(d.parentName) || strOf(d.studentName),
        phone: strOf(d.parentMobile),
        purpose: strOf(d.purpose),
        personToMeet: a.visitPass?.hostName || strOf(d.referralName),
        inAt: iso(inAt),
        outAt: iso(outAt),
        inside: !outAt,
        hasMeetingPass: !!a.visitPass,
        meeting: a.visitPass?.status ?? null,
      });
    }
    rows.sort((x, y) => (y.inAt ?? "").localeCompare(x.inAt ?? ""));
    const filtered = q ? rows.filter((r) => matchesEveryWord(q, r.name, r.phone, r.purpose, r.personToMeet)) : rows;
    const list = filtered.slice(0, 200);
    return {
      success: true as const,
      rows: list,
      counts: { total: list.length, inside: list.filter((r) => r.inside).length, left: list.filter((r) => !r.inside).length },
    };
  } catch (e) {
    console.error("[reception] visitors failed:", (e as Error)?.message);
    return FAIL;
  }
}
