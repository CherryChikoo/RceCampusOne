"use server";

/**
 * Raise a pass for a student (Passes → "Raise a pass").
 *
 * Who can raise for whom (decided here from the signed-in login, never from the screen):
 * - Faculty: their mentees and every student of their own department
 * - HOD: students of their department, and their mentees
 * - Warden: their own hostellers (outings)
 * - Dean / Director: their own mentees only
 *
 * What happens:
 * - The raiser is the one who would approve it (an HOD of the student's department for an
 *   HOD pass, the student's warden for an outing) → approved at once and the QR is made.
 * - Anyone else (mentor, same-department faculty) → counts as the mentor step done (parents
 *   informed) and goes to the approver (HOD, or the warden for a hosteller's outing) as usual.
 * The raiser always ticks "Parents informed". Who raised it and why is kept for good
 * (src/lib/passes/raised-by.ts). A student with no phone is found by roll number at the gate.
 */
import type { Prisma, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/prisma";
import { requireRole, type AuthUser } from "@/lib/auth/helpers";
import { getDepartmentVariants } from "@/lib/constants";
import { permissionRequestSchema, APPROVAL_EXPIRY_MINUTES } from "@/lib/validation/schemas";
import { resolveStudentApprover } from "@/lib/permissions/approver";
import { isShortNotice, mentorStepFor } from "@/lib/permissions/mentor";
import { expireStaleFacultyPasses, resolveStudentActivePass } from "@/lib/permissions/auto-expire";
import { assertNotCovered, joinOpenTrip } from "@/lib/passes/faculty-trips-db";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { deanCanApprove, principalCanApprove } from "@/server/approvable-scope";
import { parseFacultyPassInput } from "@/lib/passes/faculty-pass-input";
import { closeAllSupersededTrips } from "@/lib/passes/close-trips";
import { exitQrExpiresAt, OPEN_TRIP_WHERE } from "@/lib/passes/return-scan";
import { generateQrToken } from "@/lib/qr/token";
import { everyWord } from "@/lib/search/words";
import { containsText } from "@/lib/activity/paged";
import { istDateString, istDateTime, istDateToInstant, istDayRange, istStartOfDay } from "@/lib/time/ist";
import { ensureRaisedTable, isRaiseReason, saveRaised, type RaiseReason } from "@/lib/passes/raised-by";
import { notifyApprovers, notifyLive, notifyRaisedFor, notifyTripJoin } from "@/lib/realtime/notify";

const RAISE_ROLES = ["FACULTY", "FACULTY_ADMIN", "WARDEN", "DEAN", "DIRECTOR"] as const satisfies readonly Role[];
const MAX_DAYS_AHEAD = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The raiser: their faculty / warden record and department */
type Raiser = {
  user: AuthUser;
  name: string;
  facultyId: string | null;
  wardenId: string | null;
  deptVariants: string[];
  /** Faculty passes this login approves: HOD (department), the approving Dean or Principal (all); null = none */
  facultyApprover: "FACULTY_ADMIN" | "DEAN" | "DIRECTOR" | null;
};

async function getRaiser(user: AuthUser): Promise<Raiser | null> {
  if (user.role === "WARDEN") {
    const w = await prisma.warden.findUnique({ where: { profileId: user.profileId }, select: { id: true, profile: { select: { name: true } } } });
    return w ? { user, name: w.profile.name, facultyId: null, wardenId: w.id, deptVariants: [], facultyApprover: null } : null;
  }
  const f = await prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { id: true, department: true, maxApprovals: true, profile: { select: { name: true } } } });
  if (!f) return null;
  // Department students: faculty and HODs only (Deans / Directors: their mentees only)
  const deptVariants = user.role === "FACULTY" || user.role === "FACULTY_ADMIN" ? getDepartmentVariants(f.department) : [];
  const facultyApprover =
    user.role === "FACULTY_ADMIN" && deptVariants.length
      ? "FACULTY_ADMIN"
      : user.role === "DEAN" && deanCanApprove(f)
        ? "DEAN"
        : user.role === "DIRECTOR" && principalCanApprove(f)
          ? "DIRECTOR"
          : null;
  return { user, name: f.profile.name, facultyId: f.id, wardenId: null, deptVariants, facultyApprover };
}

/** The students this login may raise a pass for */
function raiseWhere(r: Raiser): Prisma.StudentWhereInput {
  if (r.wardenId) return { wardenId: r.wardenId, studentType: "HOSTELLER" };
  const parts: Prisma.StudentWhereInput[] = [];
  if (r.facultyId) parts.push({ facultyId: r.facultyId }, { mentors: { some: { facultyId: r.facultyId } } });
  if (r.deptVariants.length) parts.push({ department: { in: r.deptVariants } });
  return parts.length ? { OR: parts } : { id: "__none__" };
}

/** The faculty this login may raise a pass for (only faculty logins need gate passes; never themselves) */
function facultyReach(r: Raiser): Prisma.FacultyWhereInput | null {
  if (!r.facultyApprover) return null;
  const base: Prisma.FacultyWhereInput = { profile: { role: "FACULTY", active: true }, ...(r.facultyId ? { id: { not: r.facultyId } } : {}) };
  return r.facultyApprover === "FACULTY_ADMIN" ? { ...base, department: { in: r.deptVariants } } : base;
}

/** "HOD", "Dean", "Principal" as the faculty pass shows it */
const facultyRaiserLabel = (a: NonNullable<Raiser["facultyApprover"]>) => (a === "FACULTY_ADMIN" ? "HOD" : a === "DEAN" ? "Dean" : "Principal");

const isMentorOf = (r: Raiser, s: { facultyId: string | null; mentors: { facultyId: string }[] }) =>
  !!r.facultyId && (s.facultyId === r.facultyId || s.mentors.some((m) => m.facultyId === r.facultyId));

/** What a raised pass does for this student: approved at once, or sent on to the HOD / Warden */
type Outcome = "APPROVE" | "TO_HOD" | "TO_WARDEN";

function outcomeFor(r: Raiser, s: { studentType: string; department: string | null; wardenId: string | null }): Outcome {
  if (s.studentType === "HOSTELLER") {
    // A hosteller going out is the warden's outing pass
    return r.wardenId && r.wardenId === s.wardenId ? "APPROVE" : "TO_WARDEN";
  }
  const sameDept = !!s.department && getDepartmentVariants(s.department).some((d) => r.deptVariants.includes(d));
  return r.user.role === "FACULTY_ADMIN" && sameDept ? "APPROVE" : "TO_HOD";
}

/** The raiser's role as the pass shows it: "HOD", "Warden", "Mentor", "Faculty" */
function roleLabel(r: Raiser, mentor: boolean): string {
  if (r.user.role === "FACULTY_ADMIN") return "HOD";
  if (r.user.role === "WARDEN") return "Warden";
  if (mentor) return "Mentor";
  return r.user.role === "DEAN" ? "Dean" : r.user.role === "DIRECTOR" ? "Director" : "Faculty";
}

const photoOf = (p: { id: string; avatarUpdatedAt: Date | null }) => (p.avatarUpdatedAt ? `/avatar/${p.id}?v=${new Date(p.avatarUpdatedAt).getTime()}` : null);

export type RaiseTarget = {
  /** A student, or a faculty member (HOD / Dean / Principal raising for faculty) */
  kind: "STUDENT" | "FACULTY";
  id: string;
  name: string;
  roll: string;
  department: string | null;
  year: number | null;
  section: string | null;
  hosteller: boolean;
  photoUrl: string | null;
  mentors: string[];
  /** "PENDING" | "APPROVED" | "OUT": already has a pass, so none can be raised */
  active: "PENDING" | "APPROVED" | "OUT" | null;
  outcome: Outcome;
  /** HOD / Warden name the pass goes to (when not approved at once) */
  approverName: string | null;
  /** Faculty: their designation */
  designation?: string | null;
};

const TARGET_SELECT = {
  id: true, studentRoll: true, department: true, year: true, section: true, studentType: true, wardenId: true, facultyId: true,
  profile: { select: { id: true, name: true, avatarUpdatedAt: true } },
  mentors: { select: { facultyId: true, faculty: { select: { profile: { select: { name: true, active: true } } } } }, orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.StudentSelect;

/** Students matching a name or roll number, inside this login's reach (at most 8) */
export async function searchRaiseTargets(query: string): Promise<{ results: RaiseTarget[] } | { error: string }> {
  const user = await requireRole(...RAISE_ROLES);
  const q = typeof query === "string" ? query.trim().slice(0, 60) : "";
  if (q.length < 2) return { results: [] };
  const raiser = await getRaiser(user);
  if (!raiser) return { error: "Your staff record was not found. Contact the administrator." };

  const fReach = facultyReach(raiser);
  // A common word ("kumar") matches many people: take more, then put the best matches first
  // (exact roll / ID, then a roll or ID ending with it, then a name starting with it), and keep 8 / 6
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (code: string | null | undefined, name: string | null | undefined) => {
    const c = (code ?? "").toLowerCase();
    const n = (name ?? "").toLowerCase();
    const one = words.join("");
    if (c && c === one) return 0;
    if (c && (c.endsWith(one) || c.startsWith(one))) return 1;
    if (n.startsWith(words[0] ?? "")) return 2;
    if (n.split(/\s+/).some((part) => part.startsWith(words[0] ?? ""))) return 3;
    return 4;
  };
  const best = <T,>(list: T[], key: (x: T) => [string | null | undefined, string | null | undefined], keep: number) =>
    list
      .map((x, i) => ({ x, i, r: rank(...key(x)) }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .slice(0, keep)
      .map((e) => e.x);
  const [foundStudents, foundStaff] = await Promise.all([
    prisma.student.findMany({
      where: {
        AND: [
          raiseWhere(raiser),
          { profile: { active: true } },
          everyWord(q, (w) => [{ studentRoll: containsText(w) }, { profile: { name: containsText(w) } }]),
        ],
      },
      orderBy: [{ studentRoll: "asc" }],
      take: 40,
      select: TARGET_SELECT,
    }),
    fReach
      ? prisma.faculty.findMany({
          where: { AND: [fReach, everyWord(q, (w) => [{ employeeId: containsText(w) }, { profile: { name: containsText(w) } }])] },
          orderBy: [{ profile: { name: "asc" } }],
          take: 30,
          select: { id: true, employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, avatarUpdatedAt: true } } },
        })
      : Promise.resolve([]),
  ]);
  const rows = best(foundStudents, (r) => [r.studentRoll, r.profile?.name], 8);
  const staff = best(foundStaff, (r) => [r.employeeId, r.profile?.name], 6);
  const facultyResults = staff.length ? await facultyTargets(staff) : [];
  if (!rows.length) return { results: facultyResults };

  const ids = rows.map((r) => r.id);
  const [busy, approvers] = await Promise.all([
    prisma.permission.findMany({
      where: { studentId: { in: ids }, OR: [{ status: { in: ["PENDING", "APPROVED"] } }, OPEN_TRIP_WHERE] },
      select: { studentId: true, status: true },
    }),
    Promise.all(rows.map((s) => resolveStudentApprover(s))),
  ]);
  const activeOf = new Map<string, RaiseTarget["active"]>();
  for (const b of busy) {
    if (!b.studentId) continue;
    const v = b.status === "EXITED" ? "OUT" : (b.status as "PENDING" | "APPROVED");
    if (!activeOf.has(b.studentId) || v === "OUT") activeOf.set(b.studentId, v);
  }

  return {
    results: rows.map((s, i): RaiseTarget => {
      const a = approvers[i];
      return {
        kind: "STUDENT" as const,
        id: s.id,
        name: s.profile.name,
        roll: s.studentRoll,
        department: s.department,
        year: s.year,
        section: s.section,
        hosteller: s.studentType === "HOSTELLER",
        photoUrl: photoOf(s.profile),
        mentors: s.mentors.filter((m) => m.faculty.profile.active).map((m) => m.faculty.profile.name),
        active: activeOf.get(s.id) ?? null,
        outcome: outcomeFor(raiser, s),
        approverName: a.ok ? a.approver.name : null,
      };
    }).concat(facultyResults),
  };
}

/** Faculty search results with their current pass (a pending / approved pass, or out on one, blocks a new one) */
async function facultyTargets(staff: { id: string; employeeId: string | null; department: string | null; designation: string | null; profile: { id: string; name: string; avatarUpdatedAt: Date | null } }[]): Promise<RaiseTarget[]> {
  const busy = await prisma.permission.findMany({
    where: { facultyId: { in: staff.map((x) => x.id) }, OR: [{ status: { in: ["PENDING", "APPROVED"] } }, OPEN_TRIP_WHERE] },
    select: { facultyId: true, status: true },
  });
  const activeOf = new Map<string, RaiseTarget["active"]>();
  for (const b of busy) {
    if (!b.facultyId) continue;
    const v = b.status === "EXITED" ? "OUT" : (b.status as "PENDING" | "APPROVED");
    if (!activeOf.has(b.facultyId) || v === "OUT") activeOf.set(b.facultyId, v);
  }
  return staff.map((x) => ({
    kind: "FACULTY" as const,
    id: x.id,
    name: x.profile.name,
    roll: x.employeeId ?? "",
    department: x.department,
    year: null,
    section: null,
    hosteller: false,
    photoUrl: photoOf(x.profile),
    mentors: [],
    active: activeOf.get(x.id) ?? null,
    outcome: "APPROVE" as const,
    approverName: null,
    designation: x.designation,
  }));
}

/**
 * Raise a pass for a faculty member: their HOD (department faculty), the approving Dean or the
 * Principal (any faculty). The raiser approves it: the QR is made at once (valid until the end of the
 * pass's first day, like an approved faculty pass). Form: facultyId, type (EXIT | ENTRY) and the faculty
 * pass fields (requestType, startDate, endDate, startTime, endTime, session, whereNow, reason, note),
 * raiseReason, raiseNote, noPhone ("1").
 */
export async function raiseFacultyPass(formData: FormData) {
  const user = await requireRole("FACULTY_ADMIN", "DEAN", "DIRECTOR");
  const raiser = await getRaiser(user);
  const reach = raiser ? facultyReach(raiser) : null;
  if (!raiser || !reach || !raiser.facultyApprover) return { error: "You don't approve faculty passes." };
  const approverRole = raiser.facultyApprover;

  const facultyId = String(formData.get("facultyId") ?? "");
  const type = formData.get("type") === "ENTRY" ? "ENTRY" : "EXIT";
  const reason = formData.get("raiseReason");
  const note = String(formData.get("raiseNote") ?? "").trim().slice(0, 300) || null;
  const noPhone = formData.get("noPhone") === "1";
  if (!facultyId) return { error: "Choose the faculty member" };
  if (!isRaiseReason(reason) || reason === "MENTOR_AWAY") return { error: "Choose why you are raising it", field: "raiseReason" };
  if (reason === "OTHER" && !note) return { error: "Write the reason", field: "raiseNote" };

  const target = await prisma.faculty.findFirst({ where: { AND: [{ id: facultyId }, reach] }, select: { id: true } });
  if (!target) return { error: "You can't raise a pass for this faculty member." };

  const fields = await parseFacultyPassInput(formData, type, "they");
  if ("error" in fields) return { error: fields.error };

  const label = facultyRaiserLabel(approverRole);
  await ensureRaisedTable();
  // Several passes at once are fine; passes whose QR or last day is over end first
  await expireStaleFacultyPasses(target.id);
  const now = new Date();
  try {
    const id = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"faculty-request:" + target.id}))`;
      await closeAllSupersededTrips(tx, { facultyId: target.id });
      await assertNotCovered(tx, target.id, fields);
      const created = await tx.permission.create({
        data: {
          facultyId: target.id,
          approverType: approverRole,
          approverId: user.profileId,
          approvalMode: "SINGLE",
          type: fields.passType,
          requestType: fields.requestType,
          purpose: fields.reason,
          destination: fields.sessionLabel,
          remarks: fields.note,
          exitDate: fields.exitDate,
          expectedExit: fields.expectedExit,
          expectedReturn: fields.expectedReturn,
          endDate: fields.endDate,
          numberOfDays: fields.numberOfDays,
          passKind: fields.leaveWhere,
          status: "APPROVED",
          approvedAt: now,
        },
        select: { id: true },
      });
      await tx.permissionApproval.create({
        data: { permissionId: created.id, approverType: approverRole, facultyId: raiser.facultyId, approved: true, reason: `Raised by ${label}` },
      });
      // Valid like an approved faculty pass: until the end of the pass's last day
      const expiresAt = istDayRange(fields.endDate ?? fields.exitDate).end;
      const { token } = await generateQrToken(created.id, target.id, expiresAt);
      await tx.qrCredential.create({ data: { permissionId: created.id, token, expiresAt, active: true } });
      await saveRaised(tx, created.id, { byId: user.profileId, name: raiser.name, role: label, reason: reason as RaiseReason, note, noPhone });
      return created.id;
    });

    // Approved at once: if they are already out on a pass it joins by time, it is added to that trip
    await joinOpenTrip(id, await getHalfDayTimings());
    notifyTripJoin(id);
    for (const p of ["/faculty", "/faculty/apply", "/faculty-admin/requests", "/dean/requests", "/director/requests"]) revalidatePath(p);
    notifyRaisedFor(id, `${raiser.name} (${label})`, user.profileId);
    notifyApprovers(id);
    notifyLive("gate");
    return { success: true as const, permissionId: id, approved: true, sentTo: null };
  } catch (err: any) {
    const m = String(err?.message ?? "");
    if (m.startsWith("COVERED:")) return { error: `Their ${m.slice(8)} already covers part of this time. Start the new pass at or after it ends.` };
    console.error("[raiseFacultyPass] failed:", m);
    return { error: "Couldn't raise the pass. Please try again." };
  }
}

/**
 * Raise the pass. Form fields: studentId, type (EXIT | ENTRY), exitDate, expectedExit,
 * expectedReturn (day scholar going out, optional), backDate + backTime (hosteller outing),
 * purpose, destination, reason (RaiseReason), note, noPhone ("1"), parentsInformed ("1").
 */
export async function raiseStudentPass(formData: FormData) {
  const user = await requireRole(...RAISE_ROLES);
  const raiser = await getRaiser(user);
  if (!raiser) return { error: "Your staff record was not found. Contact the administrator." };

  const studentId = String(formData.get("studentId") ?? "");
  const type = formData.get("type") === "ENTRY" ? "ENTRY" : "EXIT";
  const reason = formData.get("reason");
  const note = String(formData.get("note") ?? "").trim().slice(0, 300) || null;
  const noPhone = formData.get("noPhone") === "1";
  if (!studentId) return { error: "Choose the student" };
  if (!isRaiseReason(reason)) return { error: "Choose why you are raising it", field: "reason" };
  if (reason === "OTHER" && !note) return { error: "Write the reason", field: "note" };
  if (formData.get("parentsInformed") !== "1") return { error: 'Tick "Parents informed" to raise the pass', field: "parentsInformed" };

  const parsed = permissionRequestSchema.safeParse({
    purpose: String(formData.get("purpose") ?? ""),
    destination: String(formData.get("destination") ?? ""),
    exitDate: String(formData.get("exitDate") ?? ""),
    expectedExit: String(formData.get("expectedExit") ?? ""),
    expectedReturn: type === "EXIT" ? String(formData.get("expectedReturn") ?? "") : "",
    contactNumber: "",
    remarks: "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message, field: String(parsed.error.issues[0].path[0] ?? "") };
  const input = parsed.data;

  // The student must be inside this login's reach (checked on the server, whatever the screen sent)
  const student = await prisma.student.findFirst({
    where: { AND: [{ id: studentId }, raiseWhere(raiser), { profile: { active: true } }] },
    select: { ...TARGET_SELECT, course: true, profile: { select: { id: true, name: true, avatarUpdatedAt: true, phone: true } } },
  });
  if (!student) return { error: "You can't raise a pass for this student." };
  const hosteller = student.studentType === "HOSTELLER";
  if (type === "ENTRY" && hosteller) return { error: "Hostellers come back on their outing pass. No entry pass is needed." };

  // Dates / times (IST)
  const today = istStartOfDay();
  const exitDate = istDateToInstant(input.exitDate);
  if (exitDate < today) return { error: "The date can't be in the past.", field: "exitDate" };
  if (exitDate.getTime() > today.getTime() + MAX_DAYS_AHEAD * DAY_MS) return { error: `At most ${MAX_DAYS_AHEAD} days ahead.`, field: "exitDate" };
  const expectedExit = istDateTime(input.exitDate, input.expectedExit);
  if (!expectedExit) return { error: "Invalid time", field: "expectedExit" };
  if (input.exitDate === istDateString() && expectedExit.getTime() < Date.now() - 30 * 60 * 1000) {
    return { error: "That time has already passed. Choose a later time.", field: "expectedExit" };
  }

  let expectedReturn: Date | null = null;
  let outing: { endDate?: Date; numberOfDays?: number; parentInformed?: boolean; wardenDetails?: string | null } = {};
  if (type === "EXIT" && hosteller) {
    const backDate = String(formData.get("backDate") ?? "");
    const backTime = String(formData.get("backTime") ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(backDate)) return { error: "Choose the day they come back", field: "backDate" };
    if (backDate < input.exitDate) return { error: "The return day can't be before the outing day", field: "backDate" };
    if (istDateToInstant(backDate).getTime() - exitDate.getTime() > MAX_DAYS_AHEAD * DAY_MS) return { error: `An outing can be at most ${MAX_DAYS_AHEAD} days long`, field: "backDate" };
    expectedReturn = /^\d{2}:\d{2}$/.test(backTime) ? istDateTime(backDate, backTime) : null;
    if (!expectedReturn) return { error: "Choose the time they come back", field: "backTime" };
    if (expectedReturn <= expectedExit) return { error: "The return must be after the out time", field: "backTime" };
    // Snapshot of the warden, like a student's own outing request
    const warden = student.wardenId
      ? await prisma.warden.findUnique({ where: { id: student.wardenId }, select: { employeeId: true, hostelBlock: true, profile: { select: { name: true, phone: true } } } })
      : null;
    const wardenDetails = warden ? [warden.profile.name, warden.hostelBlock ? `Block ${warden.hostelBlock}` : null, warden.profile.phone, warden.employeeId].filter(Boolean).join(" • ") : null;
    outing = {
      wardenDetails,
      endDate: istDateToInstant(backDate),
      numberOfDays: Math.round((istDateToInstant(backDate).getTime() - exitDate.getTime()) / DAY_MS) + 1,
      parentInformed: true,
    };
  } else if (type === "EXIT" && input.expectedReturn) {
    expectedReturn = istDateTime(input.exitDate, input.expectedReturn);
    if (expectedReturn && expectedReturn <= expectedExit) expectedReturn = new Date(expectedReturn.getTime() + DAY_MS);
  }

  // Who decides, and whether this raiser is that person
  const resolution = await resolveStudentApprover(student);
  if (!resolution.ok) return { error: resolution.error };
  const outcome = outcomeFor(raiser, student);
  const approveNow = outcome === "APPROVE";
  const approverType = resolution.approver.approverType;
  // Approved now by an HOD of the department: the pass names that HOD (any HOD of the department may decide)
  const approverId = approveNow && approverType === "FACULTY_ADMIN" ? user.profileId : resolution.approver.approverId;
  const mentor = isMentorOf(raiser, student);

  // HOD passes of 1st–3rd years: the raiser's "Parents informed" is the mentor step
  let mentorFields: { mentorId: string | null; mentorStatus: "APPROVED" | null; mentorApprovedAt: Date | null; parentsInformedAt: Date | null } = {
    mentorId: null, mentorStatus: null, mentorApprovedAt: null, parentsInformedAt: null,
  };
  const now = new Date();
  if (approverType === "FACULTY_ADMIN" && (await mentorStepFor(student)).needed) {
    mentorFields = { mentorId: raiser.facultyId, mentorStatus: "APPROVED", mentorApprovedAt: now, parentsInformedAt: now };
  } else {
    mentorFields.parentsInformedAt = now;
  }

  const label = roleLabel(raiser, mentor);
  await ensureRaisedTable();
  await resolveStudentActivePass(student.id);

  try {
    const id = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"permission-request:" + student.id}))`;
      await closeAllSupersededTrips(tx, { studentId: student.id });
      const active = await tx.permission.findFirst({
        where: { studentId: student.id, OR: [{ status: { in: ["PENDING", "APPROVED"] } }, OPEN_TRIP_WHERE] },
        select: { status: true },
      });
      if (active) throw new Error(`ACTIVE_${active.status}`);

      const created = await tx.permission.create({
        data: {
          studentId: student.id,
          approverType,
          approverId,
          type,
          purpose: input.purpose,
          destination: input.destination || null,
          exitDate,
          expectedExit,
          expectedReturn,
          contactNumber: student.profile.phone || null,
          ...outing,
          ...mentorFields,
          shortNotice: type === "ENTRY" && isShortNotice(expectedExit),
          status: approveNow ? "APPROVED" : "PENDING",
          approvedAt: approveNow ? now : null,
        },
        select: { id: true },
      });

      if (approveNow) {
        await tx.permissionApproval.create({
          data: {
            permissionId: created.id,
            approverType: raiser.wardenId ? "WARDEN" : "FACULTY_ADMIN",
            facultyId: raiser.wardenId ? null : raiser.facultyId,
            wardenId: raiser.wardenId,
            approved: true,
            reason: `Raised by ${label}`,
          },
        });
        // Same QR time rules as approving a request (handleApproval)
        const day = istDayRange(exitDate);
        const expiresAt =
          type === "ENTRY"
            ? day.end
            : exitQrExpiresAt({ exitDayStart: day.start, exitDayEnd: day.end, expectedExit, chosenMinutes: APPROVAL_EXPIRY_MINUTES.DEFAULT, now });
        const { token } = await generateQrToken(created.id, student.id, expiresAt);
        await tx.qrCredential.create({ data: { permissionId: created.id, token, expiresAt, active: true } });
      }

      await saveRaised(tx, created.id, { byId: user.profileId, name: raiser.name, role: label, reason: reason as RaiseReason, note, noPhone });
      return created.id;
    });

    for (const p of ["/faculty/requests", "/faculty-admin/requests", "/warden/requests", "/dean/requests", "/director/requests", "/student"]) revalidatePath(p);
    notifyRaisedFor(id, `${raiser.name} (${label})`, user.profileId);
    notifyApprovers(id);
    if (approveNow) notifyLive("gate");
    return { success: true as const, permissionId: id, approved: approveNow, sentTo: approveNow ? null : resolution.approver.label };
  } catch (err: any) {
    const m = String(err?.message ?? "");
    if (m === "ACTIVE_PENDING") return { error: "This student already has a pass waiting for approval." };
    if (m === "ACTIVE_APPROVED") return { error: "This student already has an approved pass. They can use it at the gate." };
    if (m === "ACTIVE_EXITED") return { error: "This student is out on a pass now. They come back on it — no new pass is needed." };
    console.error("[raiseStudentPass] failed:", m);
    return { error: "Couldn't raise the pass. Please try again." };
  }
}
