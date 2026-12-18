"use server";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { requireRole, type AuthUser } from "@/lib/auth/helpers";
import { revalidatePath } from "next/cache";
import { createSignedPhotoUrl } from "@/lib/storage/storage-admin";
import { getRegisterAccess } from "@/lib/registers/access";
import {
  REGISTER_BY_KEY,
  REGISTERS,
  pendingActions,
  SECURITY_EDITABLE_REGISTERS,
  facultyRequestTypeLabel,
  isEntryRegister,
  updatableFields,
  yesNoWords,
  type EntryRegister,
  type RegisterKey,
  ESTATE_BOOKS,
  ADD_LATER_ROLES,
  checkerBooks,
  canEstateAct,
  estateActBooks,
  isChecker,
  detailEditFields,
  estateEditFields,
  ESTATE_CHANGE_HOURS,
  BILL_BOOKS,
  COOLIE_BOOKS,
  MERGED_VIEWS,
  bookForMergedValue,
  bookKeysOf,
  cleanMergedValue,
  isMergedKey,
  mergedDef,
  mergedKeyOfBook,
  mergedValueOf,
  coolieListOfRow,
  BILL_PAY_MODES,
  billStateOf,
  type BillState,
} from "@/lib/registers/definitions";
import { PAYMENT_EDIT_KIND, PAYMENT_KIND, coolieSupplementPayments } from "@/lib/registers/coolie-pay";
import { notifyVehicleAction, type VehicleAction } from "@/lib/notifications/vehicle";
import { GRACE_MIN, START_BUTTON_FROM, VEHICLE_BOOK, VEHICLE_KIND, vehicleEventsOf, vehicleState, type VehicleEvent, type VehicleSource, type VehicleState } from "@/lib/registers/work-vehicle";
import {
  buildSearchText,
  effectiveData,
  validateCompletion,
  istTimeNow,
  validateAdminEdit,
  validateAddedRows,
  validateNewRecord,
  validateFieldUpdate,
  type CompletionPayload,
  type RawPayload,
  type RegisterData,
  type StaffResolver,
} from "@/lib/registers/validate";
import { istDateString, istDateToInstant, istDayRangeFromParam, parseDateParam, parsePageParam } from "@/lib/time/ist";
import { delayMinutes, formatDelay, returnDueAt } from "@/lib/passes/return-scan";
import { closeSupersededTrips } from "@/lib/passes/close-trips";
import { applyOverstay, ensureOverstayTable, overstaysFor } from "@/lib/passes/overstay";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { TRIP_SELECT, facultyTrip, lockFacultyTrip, passLabel } from "@/lib/passes/faculty-trips-db";
import { lastOfTrip } from "@/lib/passes/faculty-trips";
import { overstayTag, overstayTitle, type OverstayCalc } from "@/lib/passes/overstay-rule";
import { yearLabel } from "@/lib/students/study";

/**
 * Delayed return for a pass's row: minutes late of the recorded return, or of
 * someone still out past their planned return. Null when on time.
 */
function delayOf(p: { status: string; expectedReturn?: Date | null; endDate?: Date | null; exitDate?: Date | null }, back?: { createdAt: Date } | null) {
  if (!back && p.status !== "EXITED") return null;
  const minutes = delayMinutes(returnDueAt(p), back ? back.createdAt : null);
  return minutes > 0 ? { minutes, returned: !!back } : null;
}
import { invalidateSecurityCache } from "./security";
import { sirosAlreadyInside, sirosInside } from "@/lib/registers/siros-inside";
import { coolieKey } from "@/lib/registers/inside-key";
import { getEntryRegister } from "@/lib/registers/catalog";
import { checkRateLimit } from "@/lib/auth/rate-limiter";
import { notifyDepartmentVisits, notifyLive, notifyOverstay, notifyPassHolder, notifyVisitorForDepartment, notifyVisitorForHost } from "@/lib/realtime/notify";
import { departmentHostName, ensureVisitDepartment, resolveDepartment } from "@/lib/visits/department";
import { everyWord, matchesEveryWord, phoneWords } from "@/lib/search/words";
import { MAX_CODE_TRIES, PASS_EXIT_SELECT, canOverrideVisitExit, checkVisitExit, closeVisitPass, newVisitCode, notifyHost, resolveHost } from "@/lib/visits/passes";
import {
  REGISTER_PAGE_SIZE,
  REGISTER_VIEW_ROLES,
  countStillInside,
  hasInsideChoice,
  queryInsideRegisterEntries,
  queryRegisterEntries,
  registerDayFilter,
  type RegisterListParams,
} from "@/lib/registers/list-entries";

const PAGE_SIZE = REGISTER_PAGE_SIZE;
// Pass books, counts and options: gate staff only (the Estate Manager reads its 7 books through the
// book lists, which check each book: list-entries.ts)
const VIEW_ROLES = ["SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR"] as const;
const TOKEN_RE = /^[A-Za-z0-9-]{8,100}$/;

// ──────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────


// A guard's employee ID and gate: the kept copy is used at once (a save never waits) and re-read in the
// background when over 8 s old, so a gate change by the admin shows on the next save
const staffSnapshotCache = new Map<string, { at: number; staff: { employeeId: string | null; gate: { name: string } | null } | null }>();

/** Who is recording, taken from the signed-in session — never from the form. */
async function recorderSnapshot(user: AuthUser) {
  const hit = staffSnapshotCache.get(user.profileId);
  const read = () =>
    prisma.securityStaff
      .findUnique({ where: { profileId: user.profileId }, select: { employeeId: true, gate: { select: { name: true } } } })
      .then((staff) => {
        if (staffSnapshotCache.size > 500) staffSnapshotCache.clear();
        staffSnapshotCache.set(user.profileId, { at: Date.now(), staff });
        return staff;
      });
  let staff = hit?.staff;
  if (!hit) staff = await read();
  else if (Date.now() - hit.at > 8_000) {
    hit.at = Date.now(); // one background re-read at a time
    read().catch(() => {});
  }
  return {
    recordedById: user.profileId,
    recordedByName: user.name,
    recordedByRole: user.role,
    recordedByEmployeeId: staff?.employeeId ?? null,
    recordedAtGate: staff?.gate?.name ?? null,
  };
}

const resolveStaff: StaffResolver = async (id) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const s = await prisma.securityStaff.findUnique({
    where: { id },
    select: { id: true, employeeId: true, profile: { select: { name: true } } },
  });
  return s ? { id: s.id, name: s.profile.name, employeeId: s.employeeId } : null;
};

/** Optional "YYYY-MM-DD" filter; "" or "all" = every date. */
const dayFilter = registerDayFilter;

/**
 * After a register change: tell open screens of that register (live). No page
 * revalidation: register pages load their records in the browser (and reload
 * after a save), so re-rendering the page inside every save response only
 * made saving slower.
 */
function revalidateRegisters(register?: string) {
  if (register) notifyLive(`reg:${register}`);
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ──────────────────────────────────────────────────────────────
// Entry registers (Forms 3–11, 14, 15, 17–19)
// ──────────────────────────────────────────────────────────────

export async function getRegisterStaffOptions() {
  await requireRole(...VIEW_ROLES);
  const staff = await prisma.securityStaff.findMany({
    where: { profile: { active: true } },
    select: { id: true, employeeId: true, profile: { select: { name: true } } },
    orderBy: { profile: { name: "asc" } },
    take: 500,
  });
  return staff.map((s) => ({ id: s.id, name: s.profile.name, employeeId: s.employeeId }));
}

const ROLE_DESIGNATION: Record<string, string> = {
  FACULTY: "Faculty",
  FACULTY_ADMIN: "Head of Department",
  DEAN: "Dean",
  DIRECTOR: "Director",
};

/** Job titles of the other logins (Estate Manager, Supervisor…) when none is saved */
const OTHER_ROLE_DESIGNATION: Record<string, string> = {
  ADMIN: "Admin",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
};

/**
 * Faculty, HODs, Deans, Directors, Wardens and the other staff logins (Estate
 * Manager, Supervisors… and any added later; not students or guards) for the
 * "Faculty / Staff" pickers in register forms: name, employee ID, designation,
 * department.
 */
export async function getRegisterPeopleOptions() {
  await requireRole(...VIEW_ROLES);
  const [faculty, wardens, others] = await Promise.all([
    prisma.faculty.findMany({
      where: { profile: { active: true } },
      select: { employeeId: true, designation: true, department: true, profile: { select: { name: true, role: true } } },
      orderBy: { profile: { name: "asc" } },
      take: 2000,
    }),
    prisma.warden.findMany({
      where: { profile: { active: true } },
      select: { employeeId: true, profile: { select: { name: true } } },
      orderBy: { profile: { name: "asc" } },
      take: 300,
    }),
    prisma.profile.findMany({
      where: { active: true, role: { notIn: ["STUDENT", "SECURITY"] }, faculty: { is: null }, warden: { is: null } },
      select: { name: true, designation: true, role: true },
      orderBy: { name: "asc" },
      take: 300,
    }),
  ]);
  return [
    ...faculty.map((p) => ({
      name: p.profile.name,
      employeeId: p.employeeId,
      // No designation saved (common for faculty accounts): use their role
      designation: p.designation?.trim() || ROLE_DESIGNATION[p.profile.role] || "Faculty",
      department: p.department,
    })),
    ...wardens.map((w) => ({ name: w.profile.name, employeeId: w.employeeId, designation: "Warden", department: null })),
    ...others.map((p) => ({
      name: p.name,
      employeeId: null,
      designation: p.designation?.trim() || OTHER_ROLE_DESIGNATION[p.role] || "Staff",
      department: null,
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/** A student for the Keys Book "Key taken by" box (no phone: the server adds it on save) */
export type KeyStudent = { roll: string; name: string; department: string | null; year: number | null; section: string | null };

/**
 * Keys Book: students by roll number ("starts with", from 2 characters) or
 * name ("contains", from 3 letters); at most 8.
 */
export async function searchKeyStudents(query: string): Promise<KeyStudent[]> {
  const user = await requireRole("SECURITY", "ADMIN");
  const q = typeof query === "string" ? query.trim().replace(/\s+/g, " ").slice(0, 40) : "";
  const byRoll = /\d/.test(q);
  if (q.length < (byRoll ? 2 : 3)) return [];
  const limit = checkRateLimit(`key-student:${user.profileId}`, { maxAttempts: 300, windowMs: 10 * 60_000, blockDurationMs: 10 * 60_000 });
  if (!limit.allowed) return [];
  const rows = await prisma.student.findMany({
    where: byRoll
      ? { studentRoll: { startsWith: q.replace(/\s+/g, "").toUpperCase() }, profile: { active: true } }
      : { profile: { active: true, ...everyWord(q, (w) => [{ name: { contains: w, mode: "insensitive" as const } }]) } },
    select: { studentRoll: true, department: true, year: true, section: true, profile: { select: { name: true } } },
    orderBy: { studentRoll: "asc" },
    take: 8,
  });
  return rows.map((s) => ({ roll: s.studentRoll, name: s.profile.name, department: s.department, year: s.year, section: s.section }));
}

/**
 * Keys Book: fills the phone number and details of the person picked in "Key
 * taken by" (holderId: employee ID or roll number) from their account. A name
 * typed that is not in the list is kept as typed, without them.
 */
async function fillKeyHolder(data: RegisterData) {
  // "Other" (neither faculty nor student): the typed name and the optional phone stay as typed
  if (data.holderType === "Other") {
    data.holderId = null;
    data.holderDetails = "Other";
    return;
  }
  const id = typeof data.holderId === "string" ? data.holderId.trim() : "";
  data.phone = null;
  data.holderDetails = null;
  data.holderId = null;
  if (!id) return;
  const join = (parts: (string | null | undefined)[]) => parts.map((p) => p?.trim()).filter(Boolean).join(" · ") || null;
  if (data.holderType === "Student") {
    const s = await prisma.student.findFirst({
      where: { studentRoll: id.toUpperCase(), profile: { active: true } },
      select: { studentRoll: true, department: true, year: true, section: true, profile: { select: { name: true, phone: true } } },
    });
    if (!s) return;
    data.personName = s.profile.name;
    data.holderId = s.studentRoll;
    data.phone = s.profile.phone?.trim() || null;
    data.holderDetails = join([s.department, s.year ? yearLabel(s.year) : null, s.section ? `Section ${s.section}` : null]);
    return;
  }
  const [f, w] = await Promise.all([
    prisma.faculty.findFirst({
      where: { employeeId: id, profile: { active: true } },
      select: { employeeId: true, designation: true, department: true, profile: { select: { name: true, phone: true, role: true } } },
    }),
    prisma.warden.findFirst({
      where: { employeeId: id, profile: { active: true } },
      select: { employeeId: true, profile: { select: { name: true, phone: true } } },
    }),
  ]);
  if (f) {
    data.personName = `${f.profile.name} (${f.employeeId})`;
    data.holderId = f.employeeId;
    data.phone = f.profile.phone?.trim() || null;
    data.holderDetails = join([f.designation?.trim() || ROLE_DESIGNATION[f.profile.role] || "Faculty", f.department]);
  } else if (w) {
    data.personName = `${w.profile.name} (${w.employeeId})`;
    data.holderId = w.employeeId;
    data.phone = w.profile.phone?.trim() || null;
    data.holderDetails = "Warden";
  }
}

/**
 * Already saved with this form's one-time token (the answer was lost — slow
 * network — and the same save came again): it is the same save, so it counts
 * as done instead of failing a second check (e.g. "already inside").
 */
async function savedByToken(clientToken: string) {
  return prisma.registerEntry.findUnique({ where: { clientToken }, select: { id: true, register: true } }).catch(() => null);
}

/** Security records a new register entry. Saved records can never be edited or deleted. */
export async function createRegisterEntry(registerKey: string, payload: RawPayload, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  // Coolie Book / Gate Stock Register / Daily Labour & Labour Contract Book (two books each): the chooser
  // value ("Work for", "Labour type") decides the book here, on the server, never the client
  const view = isMergedKey(registerKey) ? registerKey : mergedKeyOfBook(String(registerKey));
  let bookKey = registerKey;
  let chosen: { field: string; value: string } | null = null;
  if (view) {
    const field = MERGED_VIEWS[view].field;
    // The form sends its boxes under "fields" (a direct call may put it at the top)
    const p = (payload ?? {}) as RawPayload & Record<string, unknown>;
    const raw = (p.fields as Record<string, unknown> | undefined)?.[field] ?? p[field];
    // A book posted to directly (no merged form): the book's own value
    const given = cleanMergedValue(view, raw === undefined && !isMergedKey(registerKey) ? mergedValueOf(registerKey, null) : raw);
    if ("error" in given) return { error: given.error };
    chosen = { field, value: given.value };
    bookKey = bookForMergedValue(view, given.value);
  }
  const def = await getEntryRegister(bookKey);
  if (!def) return { error: "Unknown register" };
  if (!(await getRegisterAccess(user)).canCreate(def.key)) return { error: "You are not allowed to add to this register" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  const already = await savedByToken(clientToken);
  if (already) return { success: true, duplicate: true, id: already.id };

  // "Meeting (faculty / staff)": kept outside the record's own fields (see VisitPass)
  const { visitHost, ...fields } = (payload ?? {}) as RawPayload & { visitHost?: unknown };
  if (chosen) {
    // The chooser value is saved on the record itself (it decides the book; the form box may be hidden in the book)
    const fieldBoxes = { ...(((fields as RawPayload).fields ?? {}) as Record<string, unknown>), [chosen.field]: chosen.value };
    (fields as RawPayload).fields = fieldBoxes;
  }
  const recorderLookup = recorderSnapshot(user);
  recorderLookup.catch(() => {});
  // Siros labour: who is inside, read while the entry is checked (not after)
  const insideLookup = COOLIE_BOOKS.includes(def.key) ? sirosInside() : undefined;
  insideLookup?.catch(() => {});
  const result = await validateNewRecord(def, fields as RawPayload, resolveStaff);
  if ("error" in result) return { error: result.error };
  if (chosen) (result.data as Record<string, unknown>)[chosen.field] = chosen.value;
  // Siros labour: a coolie / contractor still inside on another entry can't be added again until it is marked Out
  if (COOLIE_BOOKS.includes(def.key)) {
    const busy = await sirosAlreadyInside(result.data as Record<string, unknown>, def.key, insideLookup);
    if (busy) return { error: busy };
  }
  // Keys Book: the picked faculty / student's phone number and details, from their account
  if (def.key === "KEYS") await fillKeyHolder(result.data);
  // "dept:CSE": did not know whom to meet, so the whole department (like the Visitors Book)
  const wantDept = typeof visitHost === "string" && visitHost.startsWith("dept:") ? visitHost.slice(5) : "";
  const hostId = wantDept ? "" : visitHost;
  const [host, dept] = def.visitHost
    ? await Promise.all([hostId ? resolveHost(hostId) : null, wantDept ? resolveDepartment(wantDept) : null])
    : [null, null];
  if (def.visitHost && hostId && !host) return { error: "Choose the faculty / staff member from the list" };
  if (def.visitHost && wantDept && !dept) return { error: "Choose the department from the list" };
  // A meeting only for someone coming in (not a record that starts with Out)
  const meeting = host && result.data.direction !== "OUT" ? host : null;
  const deptMeeting = !meeting && dept && result.data.direction !== "OUT" ? dept : null;
  if (deptMeeting) await ensureVisitDepartment();

  try {
    const recorder = await recorderLookup;
    const record = {
      register: def.key,
      kind: "ORIGINAL",
      entryDate: istDateToInstant(result.entryDateStr),
      data: result.data as Prisma.InputJsonValue,
      searchText: buildSearchText(def, result.data),
      clientToken,
      ...recorder,
    };
    // Most records: one insert (a transaction costs extra round trips to the
    // database on every save). With a meeting, both are saved together.
    const entry = !((meeting || deptMeeting) && def.visitHost)
      ? await prisma.registerEntry.create({ data: record, select: { id: true } })
      : await prisma.$transaction(async (tx) => {
      const created = await tx.registerEntry.create({ data: record, select: { id: true } });
      if ((meeting || deptMeeting) && def.visitHost) {
        const v = def.visitHost;
        const text = (k?: string) => (k && typeof result.data[k] === "string" ? String(result.data[k]).trim() : "") || null;
        await tx.visitPass.create({
          select: { id: true },
          data: {
            registerEntryId: created.id,
            register: def.key,
            hostProfileId: meeting ? meeting.id : null,
            hostName: meeting ? meeting.name : departmentHostName(deptMeeting!),
            ...(meeting ? {} : { department: deptMeeting }),
            visitorName: text(v.visitorField) ?? "Visitor",
            visitorPhone: text(v.phoneField),
            purpose: text(v.purposeField),
            code: newVisitCode(),
          },
        });
      }
      return created;
    });
    revalidateRegisters(def.key);
    const vf = def.visitHost?.visitorField;
    const visitorName = vf && typeof result.data[vf] === "string" ? String(result.data[vf]) : "";
    if (meeting) {
      void notifyHost(meeting.id);
      notifyVisitorForHost(meeting.id, visitorName, entry.id);
    } else if (deptMeeting) {
      notifyVisitorForDepartment(deptMeeting, visitorName, entry.id);
      notifyLive("reception");
    }
    return { success: true, id: entry.id };
  } catch (err: any) {
    if (err?.code === "P2002") {
      // Double submit: already saved (the id lets the screen open it)
      const saved = await savedByToken(clientToken);
      return { success: true, duplicate: true, id: saved?.id };
    }
    console.error("[createRegisterEntry] failed:", err?.message);
    return { error: "Could not save the record. Please try again." };
  }
}

/**
 * Records the other side of an In / Out record (live time, plus its reading)
 * or marks workers out, as a separate COMPLETION record. Nothing is overwritten.
 */
export async function completeRegisterEntry(entryId: string, payload: CompletionPayload, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const [access, canOverride] = await Promise.all([getRegisterAccess(user), canOverrideVisitExit(user)]);
  let metHost: string | null = null;
  // A department visit nobody met yet: that department's "My visitors" lists reload after the exit
  let deptPass: string | null = null;

  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: {
          id: true, register: true, data: true, entryDate: true,
          supplements: { select: { kind: true, data: true, createdAt: true } },
        },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      // Admin may close any open record (with an optional remark), on every register
      const adminClose = user.role === "ADMIN" && !!payload?.close;
      if (!access.canCreate(def.key) && !adminClose) return { error: "You are not allowed to update this register" };

      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const checked = await validateCompletion(def, current, payload, new Date(), user.name);
      if ("error" in checked) return { error: checked.error };

      // Leaving (Out, or closing the record) after meeting a faculty / staff member: only with the
      // exit code (host or Reception), or Head Security / Admin's reason
      const next = pendingActions(def, current).next;
      const leaving = (!!payload?.markMovement && next?.direction === "OUT") || !!payload?.close;
      let visitCheck: Awaited<ReturnType<typeof checkVisitExit>> | null = null;
      if (leaving) {
        const pass = await tx.visitPass.findUnique({ where: { registerEntryId: original.id }, select: PASS_EXIT_SELECT });
        // Admin closing: no exit code needed; the meeting ends with "Closed by Admin" (and the remark)
        const remark = typeof payload?.note === "string" ? payload.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
        visitCheck = adminClose
          ? await checkVisitExit(pass, { overrideReason: `Closed by Admin${remark ? `: ${remark}` : ""}` }, true, tx)
          : await checkVisitExit(pass, { code: payload?.visitCode, overrideReason: payload?.visitOverride }, canOverride, tx);
        if (!visitCheck.ok) {
          // (a wrong code is counted on tx: returning — not throwing — keeps that count)
          return { error: visitCheck.error, needsCode: true as const, locked: visitCheck.locked, triesLeft: visitCheck.triesLeft, canOverride, hostName: visitCheck.hostName };
        }
        if (visitCheck.passId) metHost = pass?.hostProfileId ?? null;
        if (visitCheck.passId && pass && !pass.hostProfileId) deptPass = pass.id;
      }

      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "COMPLETION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: checked.data as Prisma.InputJsonValue,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      if (visitCheck?.ok) await closeVisitPass(tx, visitCheck, user);
      return { success: true as const, register: def.key };
    });
    if ("success" in res) {
      revalidateRegisters(res.register);
      void notifyHost(metHost);
      if (deptPass) {
        const passId = deptPass;
        void ensureVisitDepartment()
          .then(() => prisma.visitPass.findUnique({ where: { id: passId }, select: { department: true } }))
          .then((p) => notifyDepartmentVisits(p?.department))
          .catch(() => {});
      }
    }
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[completeRegisterEntry] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

export async function listRegisterEntries(params: RegisterListParams) {
  const user = await requireRole(...REGISTER_VIEW_ROLES);
  return queryRegisterEntries(user, params);
}

/** "Inside now" (Admission Book): one page of today's and yesterday's records still waiting for Out */
export async function listInsideRegisterEntries(params: { register: string; page?: number }) {
  const user = await requireRole(...REGISTER_VIEW_ROLES);
  return queryInsideRegisterEntries(user, params);
}

// ──────────────────────────────────────────────────────────────
// Form 1 — Faculty Book (from faculty passes + gate movements)
// ──────────────────────────────────────────────────────────────

/** Passes whose date range covers the day, or that had a gate movement that day. */
function passOnDay(range: { start: Date; end: Date }): Prisma.PermissionWhereInput {
  return {
    OR: [
      { exitDate: { gte: range.start, lt: range.end } },
      // A pass whose dates cover the day shows only while it is not finished (approved, or out and not back yet);
      // a finished one (came back, expired…) shows on the days it went out / came back (its gate scans), not every later day
      { exitDate: { lt: range.end }, endDate: { gte: range.start }, status: { in: ["APPROVED", "EXITED"] } },
      { movements: { some: { createdAt: { gte: range.start, lt: range.end } } } },
    ],
  };
}

const movementSelect = {
  orderBy: { createdAt: "asc" as const },
  select: {
    type: true,
    createdAt: true,
    gate: { select: { name: true } },
    securityUser: { select: { employeeId: true, profile: { select: { name: true } } } },
  },
};

type MovementRow = {
  type: string;
  createdAt: Date;
  gate: { name: string } | null;
  securityUser: { employeeId: string | null; profile: { name: string } } | null;
};

function movementInfo(m?: MovementRow | null) {
  if (!m) return null;
  return {
    at: m.createdAt.toISOString(),
    gate: m.gate?.name ?? null,
    guard: m.securityUser?.profile?.name ?? null,
    guardEmployeeId: m.securityUser?.employeeId ?? null,
  };
}

export async function getFacultyBook(params: { date?: string; q?: string; page?: number }) {
  await requireRole(...VIEW_ROLES);
  const page = parsePageParam(String(params?.page ?? 1));
  const range = dayFilter(params?.date);
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";

  const where: Prisma.PermissionWhereInput = {
    AND: [
      { facultyId: { not: null }, approvedAt: { not: null } },
      ...(range ? [passOnDay(range)] : []),
      ...(q
        ? [{
            faculty: everyWord(q, (w) => [
              { profile: { name: { contains: w, mode: "insensitive" as const } } },
              { department: { contains: w, mode: "insensitive" as const } },
              { employeeId: { contains: w, mode: "insensitive" as const } },
            ]),
          }]
        : []),
    ],
  };

  const [rows, total] = await Promise.all([
    prisma.permission.findMany({
      where,
      orderBy: [{ exitDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, createdAt: true, approvedAt: true, status: true, type: true,
        requestType: true, exitDate: true, endDate: true, numberOfDays: true, purpose: true, remarks: true,
        approvalMode: true, approverType: true, hodApprovedAt: true, deanApprovedAt: true,
        approval: { select: { approverType: true, faculty: { select: { profile: { select: { name: true } } } } } },
        faculty: { select: { designation: true, department: true, employeeId: true, profile: { select: { name: true } } } },
        movements: movementSelect,
      },
    }),
    prisma.permission.count({ where }),
  ]);
  // 1-Hour Permissions that ran over: a second hour (counts as 2) or became a Half-Day CL
  const overstays = await overstaysFor(rows.map((p) => p.id));

  return {
    success: true,
    page,
    pageSize: PAGE_SIZE,
    total,
    rows: rows.map((p) => {
      const out = p.movements.find((m) => m.type === "EXIT");
      const back = p.movements.find((m) => m.type === "ENTRY");
      const ov = overstays.get(p.id);
      const ran = ov && !ov.undone ? overstayTag(ov) : null;
      return {
        id: p.id,
        requestDate: iso(p.createdAt),
        facultyName: p.faculty?.profile.name ?? "",
        employeeId: p.faculty?.employeeId ?? null,
        designation: p.faculty?.designation ?? null,
        department: p.faculty?.department ?? null,
        requestType: facultyRequestTypeLabel(p.requestType) || (p.type === "ENTRY" ? "Entry pass" : "Gate pass"),
        /** Ran over its time: "2 hours · counts as 2" / "Was 1 hour" / "Was half day" (English tag) */
        overstay: ran,
        startDate: iso(p.exitDate),
        endDate: iso(p.endDate ?? p.exitDate),
        numberOfDays: p.numberOfDays,
        reason: p.purpose,
        note: p.remarks,
        status: p.status,
        approvedAt: iso(p.approvedAt),
        approvedBy:
          p.approvalMode === "BOTH"
            ? "HOD & Dean"
            : p.approval?.faculty?.profile?.name ?? (p.approverType === "DEAN" ? "Dean" : p.approverType === "DIRECTOR" ? "Principal" : "HOD"),
        actualOut: movementInfo(out),
        actualIn: movementInfo(back),
        canMarkIn: p.status === "EXITED" && !back,
        /** Out past the planned return, or came back late: { minutes, returned } */
        delay: delayOf(p, back),
      };
    }),
  };
}

/**
 * Students Book & Pass: approved day-scholar gate passes (exit and entry) with
 * the actual out / in scanned at the gate. Hostellers' outings have their own
 * hostel books, and hostel passes (college → hostel) never go through the gate.
 */
export async function getStudentBook(params: { date?: string; q?: string; page?: number }) {
  await requireRole(...VIEW_ROLES);
  const page = parsePageParam(String(params?.page ?? 1));
  const range = dayFilter(params?.date);
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";

  const where: Prisma.PermissionWhereInput = {
    AND: [
      { studentId: { not: null }, approvedAt: { not: null } },
      // Day-scholar passes: outings are warden-approved, hostel passes are one-way to the hostel
      { NOT: { approverType: "WARDEN" } },
      { OR: [{ passKind: null }, { passKind: { not: "HOSTEL" } }] },
      ...(range ? [passOnDay(range)] : []),
      ...(q
        ? [{
            student: everyWord(q, (w) => [
              { studentRoll: { contains: w, mode: "insensitive" as const } },
              { department: { contains: w, mode: "insensitive" as const } },
              { profile: { name: { contains: w, mode: "insensitive" as const } } },
            ]),
          }]
        : []),
    ],
  };

  const [rows, total] = await Promise.all([
    prisma.permission.findMany({
      where,
      orderBy: [{ exitDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, createdAt: true, approvedAt: true, status: true, type: true,
        exitDate: true, expectedExit: true, purpose: true, destination: true,
        approval: { select: { faculty: { select: { profile: { select: { name: true } } } } } },
        student: { select: { studentRoll: true, department: true, year: true, section: true, profile: { select: { name: true, phone: true } } } },
        movements: movementSelect,
      },
    }),
    prisma.permission.count({ where }),
  ]);

  return {
    success: true,
    page,
    pageSize: PAGE_SIZE,
    total,
    rows: rows.map((p) => ({
      id: p.id,
      requestDate: iso(p.createdAt),
      studentName: p.student?.profile.name ?? "",
      roll: p.student?.studentRoll ?? "",
      department: p.student?.department ?? null,
      year: p.student?.year ?? null,
      section: p.student?.section ?? null,
      phone: p.student?.profile.phone ?? null,
      passType: p.type === "ENTRY" ? "Entry pass" : "Exit pass",
      date: iso(p.exitDate),
      plannedTime: iso(p.expectedExit),
      purpose: p.purpose,
      destination: p.destination,
      status: p.status,
      approvedAt: iso(p.approvedAt),
      approvedBy: p.approval?.faculty?.profile?.name ?? "HOD",
      actualOut: movementInfo(p.movements.find((m) => m.type === "EXIT")),
      actualIn: movementInfo(p.movements.find((m) => m.type === "ENTRY")),
    })),
  };
}

/** Security marks a faculty member back on campus on the same pass (no photo needed). */
export async function markFacultyReturn(permissionId: string, gateId?: string) {
  const user = await requireRole("SECURITY");
  if (typeof permissionId !== "string" || !permissionId) return { error: "Pass not found" };

  const staff = await prisma.securityStaff.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, gateId: true },
  });
  if (!staff) return { error: "Your security staff record was not found. Contact the administrator." };

  const gate =
    (typeof gateId === "string" && gateId
      ? await prisma.gate.findFirst({ where: { id: gateId, active: true }, select: { id: true } })
      : null) ??
    (staff.gateId ? await prisma.gate.findFirst({ where: { id: staff.gateId, active: true }, select: { id: true } }) : null) ??
    (await prisma.gate.findFirst({ where: { active: true }, orderBy: { createdAt: "asc" }, select: { id: true } }));
  if (!gate) return { error: "No active gate is set up" };

  // A 1-Hour Permission that ran over is settled in this save (its table is made outside the save)
  // Its table and the college timings are got before the save (never inside it)
  let overstay: OverstayCalc | null = null;
  const [overstayOk, hourTimings] = await Promise.all([ensureOverstayTable(), getHalfDayTimings()]);
  // Passes joined with this one by time come back together (see faculty-trips.ts)
  let tripIds: string[] = [];
  let overstayPassId = permissionId;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"faculty-return:" + permissionId}))`;
      const p = await tx.permission.findUnique({
        where: { id: permissionId },
        select: { ...TRIP_SELECT, movements: { select: { type: true } } },
      });
      if (!p || !p.facultyId) throw new Error("Faculty pass not found");
      if (p.status !== "EXITED") throw new Error("This pass has no recorded exit to return from");
      if (p.movements.some((m) => m.type === "ENTRY")) throw new Error("Return already recorded");
      await lockFacultyTrip(tx, p.facultyId);
      const trip = p.studentId ? [p] : await facultyTrip(tx, p, "RETURN");
      const siblings = trip.slice(1);
      tripIds = siblings.map((x) => x.id);
      // The last pass of the trip carries the return time (and any over time)
      const target = siblings.length ? lastOfTrip(trip) ?? p : p;
      overstayPassId = target.id;
      if (overstayOk && (target.requestType === "ONE_HOUR" || target.requestType === "HALF_DAY_CL") && !p.studentId) overstay = await applyOverstay(tx, target, new Date(), hourTimings);
      const tripNote = siblings.length ? `One return for ${trip.length} passes: ${trip.map(passLabel).join(" + ")}` : null;

      await tx.movement.create({
        data: {
          permissionId: p.id,
          facultyId: p.facultyId,
          gateId: gate.id,
          securityUserId: staff.id,
          type: "ENTRY",
          notes: [
            "Faculty return marked in Faculty Book",
            tripNote,
            delayMinutes(returnDueAt(target)) > 0 ? `Delayed return: ${formatDelay(delayMinutes(returnDueAt(target)))} late` : null,
            overstay ? overstayTitle(overstay) : null,
          ].filter(Boolean).join(" · "),
        },
      });
      // Only from EXITED: a gate scan of the same trip at the same moment wins, never two returns
      const back = await tx.permission.updateMany({ where: { id: p.id, status: "EXITED" }, data: { status: "COMPLETED" } });
      if (back.count !== 1) throw new Error("Return already recorded");
      if (p.qr) await tx.qrCredential.update({ where: { id: p.qr.id }, data: { usedForEntry: true, active: false } });
      for (const sib of siblings) {
        await tx.movement.create({
          data: { permissionId: sib.id, facultyId: sib.facultyId, gateId: gate.id, securityUserId: staff.id, type: "ENTRY", notes: ["Faculty return marked in Faculty Book", tripNote].filter(Boolean).join(" · ") },
        });
        await tx.permission.updateMany({ where: { id: sib.id, status: "EXITED" }, data: { status: "COMPLETED" } });
        if (sib.qr) await tx.qrCredential.update({ where: { id: sib.qr.id }, data: { usedForEntry: true, active: false } });
      }
      // Back on campus: any other trip they never returned on is over
      await closeSupersededTrips(tx, { facultyId: p.facultyId }, [p.id, ...tripIds]);
    });
  } catch (err: any) {
    if (err?.code === "P2002") return { error: "Return already recorded" };
    return { error: err?.message || "Could not record the return" };
  }

  // The gate log shows this return straight away (not after its 15 s cache)
  await invalidateSecurityCache();
  revalidateRegisters();
  notifyLive("gate");
  notifyPassHolder(permissionId, ...tripIds);
  if (overstay) notifyOverstay(overstayPassId);
  revalidatePath("/security");
  revalidatePath("/security/log");
  return { success: true };
}

// ──────────────────────────────────────────────────────────────
// Form 2 — Visitors Book (the Outsiders records)
// ──────────────────────────────────────────────────────────────

export async function getVisitorsBook(params: { date?: string; q?: string; page?: number }) {
  await requireRole(...VIEW_ROLES);
  const page = parsePageParam(String(params?.page ?? 1));
  const range = dayFilter(params?.date);
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";

  const where: Prisma.OutsiderWhereInput = {
    ...(range ? { entryTime: { gte: range.start, lt: range.end } } : {}),
    ...everyWord(q, (w) => [
      { name: { contains: w, mode: "insensitive" } },
      ...phoneWords(w).map((v) => ({ phone: { contains: v } })),
      { visitingStudent: { contains: w, mode: "insensitive" } },
      { purpose: { contains: w, mode: "insensitive" } },
    ]),
  };

  const [rows, total] = await Promise.all([
    prisma.outsider.findMany({
      where,
      orderBy: { entryTime: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      // The meeting (never its code): shown in the visitor's details
      include: {
        visitPass: {
          select: {
            hostName: true, status: true, code: true, attempts: true, exitMethod: true, overrideReason: true, exitedByName: true,
            receptionOutcome: true, receptionNote: true, receptionByName: true, receptionAt: true,
          },
        },
      },
    }),
    prisma.outsider.count({ where }),
  ]);

  return {
    success: true,
    page,
    pageSize: PAGE_SIZE,
    total,
    rows: rows.map((o) => ({
      id: o.id,
      name: o.name,
      address: o.address,
      phone: o.phone,
      personToVisit: o.visitingStudent,
      purpose: o.purpose,
      department: o.department,
      category: o.category,
      vehicleNumber: o.vehicleNumber,
      gate: o.gate,
      inTime: iso(o.entryTime),
      outTime: iso(o.exitTime),
      status: o.status,
      remarks: o.remarks,
      recordedByName: o.recordedByName,
      photoUrl: o.photoUrl,
      visitPass: o.visitPass
        ? {
            hostName: o.visitPass.hostName,
            status: o.visitPass.status,
            exitMethod: o.visitPass.exitMethod,
            overrideReason: o.visitPass.overrideReason,
            exitedByName: o.visitPass.exitedByName,
            needsCode: o.visitPass.status !== "EXITED" && !!o.visitPass.code,
            locked: o.visitPass.attempts >= MAX_CODE_TRIES,
            receptionOutcome: o.visitPass.receptionOutcome,
            receptionNote: o.visitPass.receptionNote,
            receptionByName: o.visitPass.receptionByName,
            receptionAt: o.visitPass.receptionAt,
          }
        : null,
    })),
  };
}

// ──────────────────────────────────────────────────────────────
// Forms 12 & 13 — Boys / Ladies hostel outing books
// ──────────────────────────────────────────────────────────────

export async function getHostelOutingBook(params: { hostel: "BOYS" | "LADIES"; date?: string; q?: string; page?: number }) {
  await requireRole(...VIEW_ROLES);
  const hostel = params?.hostel === "LADIES" ? "LADIES" : "BOYS";
  const page = parsePageParam(String(params?.page ?? 1));
  const range = dayFilter(params?.date);
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";

  const where: Prisma.PermissionWhereInput = {
    AND: [
      { type: "EXIT", approvedAt: { not: null }, student: { studentType: "HOSTELLER", hostelType: hostel } },
      ...(range ? [passOnDay(range)] : []),
      ...(q
        ? [{
            student: everyWord(q, (w) => [
              { studentRoll: { contains: w, mode: "insensitive" as const } },
              { roomNumber: { contains: w, mode: "insensitive" as const } },
              { profile: { name: { contains: w, mode: "insensitive" as const } } },
            ]),
          }]
        : []),
    ],
  };

  const [rows, total, unassignedHostellers] = await Promise.all([
    prisma.permission.findMany({
      where,
      orderBy: [{ exitDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, status: true, purpose: true, destination: true, remarks: true, contactNumber: true,
        exitDate: true, endDate: true, expectedExit: true, expectedReturn: true, createdAt: true, approvedAt: true,
        parentInformed: true, videoCallNumber: true, guardianName: true, guardianRelation: true,
        hostelInchargeDetails: true, wardenDetails: true, studentId: true,
        student: {
          select: {
            studentRoll: true, roomNumber: true, hostelBlock: true, department: true, year: true, semester: true,
            profile: { select: { name: true, phone: true } },
          },
        },
        movements: movementSelect,
      },
    }),
    prisma.permission.count({ where }),
    prisma.student.count({ where: { studentType: "HOSTELLER", hostelType: null } }),
  ]);

  // The return is the student's first gate ENTRY after the exit (their Entry pass)
  const exits = rows
    .map((p) => ({ studentId: p.studentId!, at: p.movements.find((m) => m.type === "EXIT")?.createdAt }))
    .filter((e): e is { studentId: string; at: Date } => !!e.at);
  const returns = exits.length
    ? await prisma.movement.findMany({
        where: {
          type: "ENTRY",
          studentId: { in: [...new Set(exits.map((e) => e.studentId))] },
          createdAt: { gte: new Date(Math.min(...exits.map((e) => e.at.getTime()))) },
        },
        orderBy: { createdAt: "asc" },
        select: { studentId: true, ...movementSelect.select },
      })
    : [];

  return {
    success: true,
    page,
    pageSize: PAGE_SIZE,
    total,
    unassignedHostellers,
    rows: rows.map((p) => {
      const out = p.movements.find((m) => m.type === "EXIT");
      const back =
        p.movements.find((m) => m.type === "ENTRY") ??
        (out ? returns.find((r) => r.studentId === p.studentId && r.createdAt > out.createdAt) : undefined);
      return {
        id: p.id,
        studentName: p.student?.profile.name ?? "",
        roll: p.student?.studentRoll ?? "",
        room: p.student?.roomNumber ?? null,
        hostelBlock: p.student?.hostelBlock ?? null,
        mobile: p.contactNumber || p.student?.profile.phone || null,
        branch: p.student?.department ?? null,
        year: p.student?.year ?? null,
        semester: p.student?.semester ?? null,
        guardianName: p.guardianName,
        guardianRelation: p.guardianRelation,
        parentInformed: p.parentInformed,
        videoCallNumber: p.videoCallNumber,
        hostelInchargeDetails: p.hostelInchargeDetails,
        wardenDetails: p.wardenDetails,
        purpose: p.purpose,
        destination: p.destination,
        remarks: p.remarks,
        status: p.status,
        requestedFrom: iso(p.exitDate),
        requestedTo: iso(p.endDate ?? p.exitDate),
        plannedOut: iso(p.expectedExit),
        plannedIn: iso(p.expectedReturn),
        actualOut: movementInfo(out),
        actualReturn: movementInfo(back),
        /** Out past the planned return, or came back late: { minutes, returned } */
        delay: delayOf(p, back),
      };
    }),
  };
}

// ──────────────────────────────────────────────────────────────
// Form 16 — Home outing passbook (date-wise totals)
// ──────────────────────────────────────────────────────────────

export async function getHomeOutingSummary(params: { from?: string; to?: string }) {
  await requireRole(...VIEW_ROLES);
  const today = istDateString();
  const to = parseDateParam(params?.to) ?? today;
  const defaultFrom = istDateString(new Date(istDateToInstant(to).getTime() - 13 * 86_400_000));
  let from = parseDateParam(params?.from) ?? defaultFrom;
  if (from > to) from = to;
  const start = istDateToInstant(from);
  const end = new Date(istDateToInstant(to).getTime() + 86_400_000);
  if (end.getTime() - start.getTime() > 62 * 86_400_000) return { error: "Choose a range of at most 62 days" };

  const [hostelPasses, facultyPasses, exits] = await Promise.all([
    prisma.permission.findMany({
      where: {
        type: "EXIT",
        approvedAt: { not: null },
        exitDate: { gte: start, lt: end },
        student: { studentType: "HOSTELLER", hostelType: { not: null } },
      },
      select: { exitDate: true, student: { select: { hostelType: true } } },
    }),
    prisma.permission.findMany({
      where: { facultyId: { not: null }, approvedAt: { not: null }, exitDate: { gte: start, lt: end } },
      select: { exitDate: true },
    }),
    prisma.movement.findMany({
      where: {
        type: "EXIT",
        createdAt: { gte: start, lt: end },
        OR: [{ facultyId: { not: null } }, { student: { studentType: "HOSTELLER", hostelType: { not: null } } }],
      },
      select: { createdAt: true, facultyId: true, student: { select: { hostelType: true } } },
    }),
  ]);

  type Day = { date: string; boysPasses: number; boysOut: number; ladiesPasses: number; ladiesOut: number; facultyPasses: number; facultyOut: number };
  const days = new Map<string, Day>();
  for (let t = start.getTime(); t < end.getTime(); t += 86_400_000) {
    const d = istDateString(new Date(t));
    days.set(d, { date: d, boysPasses: 0, boysOut: 0, ladiesPasses: 0, ladiesOut: 0, facultyPasses: 0, facultyOut: 0 });
  }
  for (const p of hostelPasses) {
    const day = days.get(istDateString(p.exitDate));
    if (!day) continue;
    if (p.student?.hostelType === "BOYS") day.boysPasses++;
    else if (p.student?.hostelType === "LADIES") day.ladiesPasses++;
  }
  for (const p of facultyPasses) {
    const day = days.get(istDateString(p.exitDate));
    if (day) day.facultyPasses++;
  }
  for (const m of exits) {
    const day = days.get(istDateString(m.createdAt));
    if (!day) continue;
    if (m.facultyId) day.facultyOut++;
    else if (m.student?.hostelType === "BOYS") day.boysOut++;
    else if (m.student?.hostelType === "LADIES") day.ladiesOut++;
  }

  const list = [...days.values()].reverse();
  const totals = list.reduce(
    (acc, d) => {
      for (const k of ["boysPasses", "boysOut", "ladiesPasses", "ladiesOut", "facultyPasses", "facultyOut"] as const) acc[k] += d[k];
      return acc;
    },
    { boysPasses: 0, boysOut: 0, ladiesPasses: 0, ladiesOut: 0, facultyPasses: 0, facultyOut: 0 }
  );
  return { success: true, from, to, days: list, totals };
}

// Information notes on the home outing passbook ("Dasara holidays — hostel
// closed", "Parents' meeting"): for one date or a set of dates. Stored as
// register entries under their own key, with who wrote them and when.
const OUTING_NOTE_KEY = "OUTING_NOTE";
const MAX_NOTE_DAYS = 62;

export async function addOutingNote(input: { from: string; to?: string; note: string }, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  const from = parseDateParam(input?.from);
  const to = parseDateParam(input?.to || input?.from);
  if (!from || !to) return { error: "Choose the date" };
  if (to < from) return { error: "The end date can't be before the start date" };
  const days = Math.round((istDateToInstant(to).getTime() - istDateToInstant(from).getTime()) / 86_400_000) + 1;
  if (days > MAX_NOTE_DAYS) return { error: "A note can cover at most 62 days" };
  const note = typeof input?.note === "string" ? input.note.trim() : "";
  if (!note) return { error: "Write the information" };
  if (note.length > 500) return { error: "Keep the information under 500 characters" };

  try {
    await prisma.registerEntry.create({
      data: {
        register: OUTING_NOTE_KEY,
        kind: "ORIGINAL",
        entryDate: istDateToInstant(from),
        data: { from, to, note },
        searchText: note.toLowerCase().slice(0, 500),
        clientToken,
        ...(await recorderSnapshot(user)),
      },
    });
    return { success: true };
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[addOutingNote] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/** Notes touching the chosen dates (newest first). */
export async function listOutingNotes(params: { from?: string; to?: string }) {
  const user = await requireRole(...VIEW_ROLES);
  const to = parseDateParam(params?.to) ?? istDateString();
  const from = parseDateParam(params?.from) ?? to;
  // A note starts at most MAX_NOTE_DAYS before the range and still covers it
  const earliest = new Date(istDateToInstant(from).getTime() - MAX_NOTE_DAYS * 86_400_000);
  const end = new Date(istDateToInstant(to).getTime() + 86_400_000);
  const rows = await prisma.registerEntry.findMany({
    where: { register: OUTING_NOTE_KEY, kind: "ORIGINAL", entryDate: { gte: earliest, lt: end } },
    orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
    take: 300,
    select: { id: true, data: true, recordedById: true, recordedByName: true, recordedByEmployeeId: true, recordedAtGate: true, createdAt: true },
  });
  return {
    success: true,
    notes: rows
      .map((r) => {
        const d = (r.data ?? {}) as { from?: string; to?: string; note?: string };
        return {
          id: r.id,
          from: d.from ?? "",
          to: d.to ?? d.from ?? "",
          note: d.note ?? "",
          by: [r.recordedByName, r.recordedByEmployeeId, r.recordedAtGate].filter(Boolean).join(" • "),
          createdAt: r.createdAt.toISOString(),
          canDelete: user.role === "ADMIN" || r.recordedById === user.profileId,
        };
      })
      .filter((n) => n.from && n.to >= from && n.from <= to),
  };
}

const NOTES_PAGE_SIZE = 20;

/**
 * Information notes, newest first, one page (20) at a time: all of them, or
 * only those touching the chosen dates (from / to). Small reads on the free plan.
 */
export async function listOutingNotesPage(params: { from?: string; to?: string; page?: number }) {
  await requireRole(...VIEW_ROLES);
  const from = parseDateParam(params?.from);
  const to = parseDateParam(params?.to);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(params?.page) || 1)));
  const where: Prisma.RegisterEntryWhereInput = { register: OUTING_NOTE_KEY, kind: "ORIGINAL" };
  if (from && to) {
    // Starts on or before "to", ends on or after "from" (dates are YYYY-MM-DD, so text order is date order)
    where.entryDate = { lt: new Date(istDateToInstant(to).getTime() + 86_400_000) };
    where.data = { path: ["to"], gte: from };
  }
  const [rows, total] = await Promise.all([
    prisma.registerEntry.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * NOTES_PAGE_SIZE,
      take: NOTES_PAGE_SIZE,
      select: { id: true, data: true, recordedByName: true, recordedByEmployeeId: true, recordedAtGate: true, createdAt: true },
    }),
    prisma.registerEntry.count({ where }),
  ]);
  return {
    success: true,
    total,
    pageSize: NOTES_PAGE_SIZE,
    notes: rows.map((r) => {
      const d = (r.data ?? {}) as { from?: string; to?: string; note?: string };
      return {
        id: r.id,
        from: d.from ?? "",
        to: d.to ?? d.from ?? "",
        note: d.note ?? "",
        by: [r.recordedByName, r.recordedByEmployeeId, r.recordedAtGate].filter(Boolean).join(" • "),
        createdAt: r.createdAt.toISOString(),
        canDelete: false,
      };
    }),
  };
}

/** The writer, or the Main Admin, can remove a note. */
export async function deleteOutingNote(id: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (typeof id !== "string" || !id) return { error: "Note not found" };
  const row = await prisma.registerEntry.findFirst({ where: { id, register: OUTING_NOTE_KEY }, select: { recordedById: true } });
  if (!row) return { error: "Note not found" };
  if (user.role !== "ADMIN" && row.recordedById !== user.profileId) return { error: "Only the person who wrote this note, or the Main Admin, can remove it" };
  await prisma.registerEntry.delete({ where: { id } });
  return { success: true };
}

// ──────────────────────────────────────────────────────────────
// Overview counts for the registers hub
// ──────────────────────────────────────────────────────────────

export async function getRegisterCountsToday() {
  const user = await requireRole(...VIEW_ROLES);
  const { hidden } = await getRegisterAccess(user);
  const { start, end } = istDayRangeFromParam(istDateString());
  // In / Out books with someone still inside (not marked Out yet, any day lately):
  // the Registers list then asks "Still inside" or "All records" when one is opened.
  // The Admission Book has its own Inside now; the Car / Auto books their boards.
  const openBooks = REGISTERS.filter(isEntryRegister).filter((d) => hasInsideChoice(d) && !hidden.includes(d.key));
  const [grouped, open] = await Promise.all([
    prisma.registerEntry.groupBy({
      by: ["register"],
      where: { kind: "ORIGINAL", entryDate: { gte: start, lt: end }, register: { notIn: hidden } },
      _count: { _all: true },
    }),
    countStillInside(openBooks, end),
  ]);
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.register] = g._count._all;
  // "open:<register>": how many are still inside
  for (const [k, n] of Object.entries(open)) if (n > 0) counts[`open:${k}`] = n;
  return counts;
}

// ──────────────────────────────────────────────────────────────
// Row details (all viewer roles)
// ──────────────────────────────────────────────────────────────

async function signedPhoto(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith("data:image/")) return path;
  return createSignedPhotoUrl(path);
}

/** Full Visitors Book record, with the visitor photo if one was taken. */
export async function getVisitorDetails(id: string) {
  await requireRole(...VIEW_ROLES);
  if (typeof id !== "string" || !id) return { error: "Visitor not found" };
  const o = await prisma.outsider.findUnique({ where: { id } });
  if (!o) return { error: "Visitor not found" };
  return {
    success: true,
    visitor: {
      id: o.id,
      name: o.name,
      address: o.address,
      phone: o.phone,
      personToVisit: o.visitingStudent,
      purpose: o.purpose,
      department: o.department,
      category: o.category,
      vehicleNumber: o.vehicleNumber,
      gate: o.gate,
      status: o.status,
      inTime: iso(o.entryTime),
      outTime: iso(o.exitTime),
      remarks: o.remarks,
      recordedByName: o.recordedByName,
      createdAt: iso(o.createdAt),
      photoUrl: await signedPhoto(o.photoUrl),
    },
  };
}

/** Gate photos (exit / entry) for one pass. Student gate photos are permanent. */
export async function getPassGatePhotos(permissionId: string) {
  await requireRole(...VIEW_ROLES);
  if (typeof permissionId !== "string" || !permissionId) return { photos: [] };
  const movements = await prisma.movement.findMany({
    where: { permissionId, imagePath: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { type: true, createdAt: true, imagePath: true },
  });
  const photos = await Promise.all(
    movements.map(async (m) => ({ type: m.type, at: m.createdAt.toISOString(), url: await signedPhoto(m.imagePath) }))
  );
  return { photos: photos.filter((p) => p.url) };
}

/** Form 16: the passes behind one day's totals. */
export async function getHomeOutingDay(date: string) {
  await requireRole(...VIEW_ROLES);
  const d = parseDateParam(date);
  if (!d) return { error: "Invalid date" };
  const { start, end } = istDayRangeFromParam(d);

  const [hostel, faculty] = await Promise.all([
    prisma.permission.findMany({
      where: {
        type: "EXIT",
        approvedAt: { not: null },
        student: { studentType: "HOSTELLER", hostelType: { not: null } },
        OR: [{ exitDate: { gte: start, lt: end } }, { movements: { some: { type: "EXIT", createdAt: { gte: start, lt: end } } } }],
      },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: {
        id: true, purpose: true, status: true, exitDate: true, endDate: true,
        student: { select: { studentRoll: true, roomNumber: true, hostelType: true, profile: { select: { name: true } } } },
        movements: { where: { type: "EXIT" }, take: 1, select: { createdAt: true } },
      },
    }),
    prisma.permission.findMany({
      where: {
        facultyId: { not: null },
        approvedAt: { not: null },
        OR: [{ exitDate: { gte: start, lt: end } }, { movements: { some: { type: "EXIT", createdAt: { gte: start, lt: end } } } }],
      },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: {
        id: true, purpose: true, status: true, requestType: true, exitDate: true, endDate: true,
        faculty: { select: { department: true, designation: true, profile: { select: { name: true } } } },
        movements: { where: { type: "EXIT" }, take: 1, select: { createdAt: true } },
      },
    }),
  ]);

  const student = (p: (typeof hostel)[number]) => ({
    id: p.id,
    name: p.student?.profile.name ?? "",
    roll: p.student?.studentRoll ?? "",
    room: p.student?.roomNumber ?? null,
    purpose: p.purpose,
    status: p.status,
    from: iso(p.exitDate),
    to: iso(p.endDate ?? p.exitDate),
    exitedAt: iso(p.movements[0]?.createdAt),
  });
  return {
    success: true,
    date: d,
    boys: hostel.filter((p) => p.student?.hostelType === "BOYS").map(student),
    ladies: hostel.filter((p) => p.student?.hostelType === "LADIES").map(student),
    faculty: faculty.map((p) => ({
      id: p.id,
      name: p.faculty?.profile.name ?? "",
      department: p.faculty?.department ?? null,
      designation: p.faculty?.designation ?? null,
      requestType: facultyRequestTypeLabel(p.requestType) || "Gate pass",
      purpose: p.purpose,
      status: p.status,
      from: iso(p.exitDate),
      to: iso(p.endDate ?? p.exitDate),
      exitedAt: iso(p.movements[0]?.createdAt),
    })),
  };
}

// ──────────────────────────────────────────────────────────────
// Main Admin: edit / delete register records
// ──────────────────────────────────────────────────────────────

/**
 * Main Admin overwrites a register record with corrected values. Any later
 * recordings (In / Out, workers marked out) are folded into the record.
 * The previous values are not kept.
 */
export async function adminUpdateRegisterEntry(entryId: string, payload: RawPayload) {
  await requireRole("ADMIN");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };

  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };

      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const checked = await validateAdminEdit(def, current, payload, resolveStaff);
      if ("error" in checked) return { error: checked.error };
      // "Work for" decides the book a record is in: it cannot be changed from here
      const pair = mergedKeyOfBook(def.key);
      if (pair) {
        const field = MERGED_VIEWS[pair].field;
        const was = (original.data as Record<string, unknown> | null)?.[field];
        if (typeof was === "string") checked.data[field] = was;
        else delete checked.data[field];
      }

      // Payments, vehicle timers and verifications stay; only completions and corrections are folded in
      await tx.registerEntry.deleteMany({ where: { parentId: original.id, kind: { in: ["COMPLETION", "CORRECTION"] } } });
      await tx.registerEntry.update({
        where: { id: original.id },
        data: {
          data: checked.data as Prisma.InputJsonValue,
          searchText: buildSearchText(def, checked.data),
          ...(checked.entryDateStr ? { entryDate: istDateToInstant(checked.entryDateStr) } : {}),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    console.error("[adminUpdateRegisterEntry] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

/**
 * Supervisor, Estate Manager or Admin adds / changes a saved record's optional
 * (or empty) details, with a reason. Saved as a correction on top of the
 * original, so what was first written, who changed it and why all stay.
 */
export async function addRegisterDetails(entryId: string, changes: Record<string, unknown>, reason: string, clientToken: string) {
  const user = await requireRole("ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  // Checkers fill the details Security does not (bill number, given to…) as needed: no reason asked
  const typed = typeof reason === "string" ? reason.trim() : "";
  const why = typed || (isChecker(user.role) ? "Details filled while checking" : "");
  if (why.length < 3) return { error: "Write the reason for the change" };
  if (why.length > 300) return { error: "Reason: at most 300 characters" };
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) return { error: "Nothing changed" };

  try {
    const access = await getRegisterAccess(user);
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      if (!access.canView(def.key)) return { error: "You do not have access to this register" };
      if (user.role === "ESTATE_MANAGER" && !canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };

      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const allowed = detailEditFields(def, current);
      const next: RegisterData = { ...current };
      const labels: string[] = [];
      for (const [key, raw] of Object.entries(changes)) {
        const f = allowed.find((x) => x.key === key);
        if (!f) return { error: "This detail cannot be changed" };
        const checked = await validateFieldUpdate(f, raw);
        if ("error" in checked) return { error: checked.error };
        const before = current[key] ?? null;
        if (before === checked.value) continue;
        next[key] = checked.value;
        labels.push(f.label);
      }
      if (!labels.length) return { error: "Nothing changed" };

      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: next as Prisma.InputJsonValue,
          searchText: buildSearchText(def, next),
          reason: `${labels.join(", ")} — ${why}`,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true };
    console.error("[addRegisterDetails] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

const emptyValue = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" && v ? [v] : []);
const sameValue = (a: unknown, b: unknown) => {
  if (emptyValue(a) && emptyValue(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(asList(a)) === JSON.stringify(asList(b));
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
};

/**
 * Civil Engineer / Estate Manager fill in or change the details of a saved
 * record of an estate book (photos too). Filling an empty detail needs no
 * remark; CHANGING something already filled (or a photo) needs a remark and is
 * allowed only for 48 hours after the record was made, after that the Admin
 * alone. Saved as a correction, so who / when / why and old to new stay.
 */
export async function saveEstateDetails(entryId: string, changes: Record<string, unknown>, remark: string, clientToken: string) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const why = typeof remark === "string" ? remark.trim() : "";
  if (why.length > 300) return { error: "Remark: at most 300 characters" };
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) return { error: "Nothing changed" };

  try {
    const access = await getRegisterAccess(user);
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, createdAt: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !checkerBooks(user.role).includes(original.register)) return { error: "Record not found" };
      if (!canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      if (!access.canView(def.key)) return { error: "You do not have access to this register" };

      const within = Date.now() - original.createdAt.getTime() <= ESTATE_CHANGE_HOURS * 3_600_000;
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const allowed = estateEditFields(def);
      const next: RegisterData = { ...current };
      const labels: string[] = [];
      let changed = false;
      for (const [key, raw] of Object.entries(changes)) {
        const f = allowed.find((x) => x.key === key);
        if (!f) return { error: "This detail cannot be changed" };
        // Not on this record's form (e.g. the bill photos of a "No bill" record: those are attached with the bill action)
        if (f.showWhen && current[f.showWhen] !== true) return { error: "This detail cannot be changed" };
        if (f.addLaterWhen && current[f.addLaterWhen] === true) return { error: "This detail cannot be changed" };
        if (f.hideWhen && current[f.hideWhen] === true) return { error: "This detail cannot be changed" };
        const checked = await validateFieldUpdate(f, raw);
        if ("error" in checked) return { error: checked.error };
        const before = current[key] ?? null;
        if (sameValue(before, checked.value)) continue;
        const had = !emptyValue(before);
        if (emptyValue(checked.value)) {
          const mustHave = f.type === "photo" || def.required.includes(key) || (!!f.requiredWhenShown && !!f.showWhen && current[f.showWhen] === true);
          if (mustHave) return { error: `${f.label}: cannot be left empty` };
        }
        // Something already filled, or a photo: only within the first 48 hours
        if ((had || f.type === "photo") && !within) return { error: "Filled details can be changed only for 2 days after the record. Ask the Admin." };
        if (had) changed = true;
        next[key] = checked.value;
        labels.push(f.label);
      }
      if (!labels.length) return { error: "Nothing changed" };
      if (changed && why.length < 3) return { error: "Write a remark for the change" };

      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: next as Prisma.InputJsonValue,
          searchText: buildSearchText(def, next),
          reason: why ? `${labels.join(", ")} — ${why}` : `${labels.join(", ")} filled`,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[saveEstateDetails] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

/**
 * Civil Engineer / Estate Manager attach the bill later to a stock record saved
 * with "No bill": photos (camera or device), no time limit, a remark is
 * required. Saved as a correction with who attached it and when.
 */
export async function attachBill(entryId: string, photos: unknown, remark: string, clientToken: string) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const why = typeof remark === "string" ? remark.trim() : "";
  if (why.length < 3) return { error: "Write a remark for the change" };
  if (why.length > 300) return { error: "Remark: at most 300 characters" };

  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !BILL_BOOKS.includes(original.register) || !checkerBooks(user.role).includes(original.register)) return { error: "Record not found" };
      if (!canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      const field = def?.fields.find((f) => f.key === "billPhoto");
      if (!def || !field) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      if (current.noBill !== true) return { error: "This record already has its bill" };
      if (billStateOf(current) !== "NONE") return { error: "The bill is already attached" };
      const checked = await validateFieldUpdate(field, photos);
      if ("error" in checked) return { error: checked.error };
      if (emptyValue(checked.value)) return { error: "Add the bill photo" };

      const next: RegisterData = { ...current, billPhoto: checked.value, billAttachedBy: user.name, billAttachedByRole: user.role, billAttachedAt: new Date().toISOString() };
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: next as Prisma.InputJsonValue,
          searchText: buildSearchText(def, next),
          reason: `Bill attached — ${why}`,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[attachBill] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

/**
 * Civil Engineer / Estate Manager mark an attached bill as paid: amount, date,
 * mode and a remark, once. Saved as a correction with who and when.
 */
export async function markBillPaid(entryId: string, input: { amount: unknown; date: unknown; mode: unknown; remark?: unknown }, clientToken: string) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const amount = Number(typeof input?.amount === "string" ? input.amount.replace(/[,\s₹]/g, "") : input?.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) return { error: "Amount: enter a valid amount" };
  const date = typeof input?.date === "string" ? input.date.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return { error: "Date: enter a valid date" };
  if (date > istDateString()) return { error: "Date cannot be in the future" };
  const mode = typeof input?.mode === "string" ? input.mode : "";
  if (!(BILL_PAY_MODES as readonly string[]).includes(mode)) return { error: "Mode: choose how it was paid" };
  const note = typeof input?.remark === "string" ? input.remark.trim() : "";
  if (note.length > 300) return { error: "Remark: at most 300 characters" };

  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !BILL_BOOKS.includes(original.register) || !checkerBooks(user.role).includes(original.register)) return { error: "Record not found" };
      if (!canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const state = billStateOf(current);
      if (state === "NONE") return { error: "Attach the bill first" };
      if (state === "PAID") return { error: "This bill is already marked paid" };

      const next: RegisterData = {
        ...current,
        billPaidAmount: amount,
        billPaidDate: date,
        billPaidMode: mode,
        billPaidRemark: note || null,
        billPaidBy: user.name,
        billPaidByRole: user.role,
        billPaidAt: new Date().toISOString(),
      };
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: next as Prisma.InputJsonValue,
          searchText: buildSearchText(def, next),
          reason: note ? `Bill paid — ${note}` : "Bill paid",
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[markBillPaid] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

// ──────────────────────────────────────────────────────────────
// Work Vehicles Book: the hourly work timer (Civil Engineer / Estate Manager)
// ──────────────────────────────────────────────────────────────

const CE_ONLY_ERROR = "Only the Civil Engineer or Civil Supervisor handles this book";
const VEHICLE_ROLES = ["ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN"] as const;
const PHOTO_PATH_RE = /^registers\/[A-Za-z0-9_\-./]+$/;
const VEHICLE_LOOKBACK_DAYS = 60;
const VEHICLE_SCAN_CAP = 500;

/** What the timer reads from a record (In / Out times, the day Out was recorded) */
function vehicleSourceOf(
  entryDate: Date,
  current: RegisterData,
  supplements: { kind: string; data: unknown; createdAt: Date | string }[],
  /** When the ORIGINAL record was saved: before the Start button existed, the clock starts at In */
  createdAt: Date,
): VehicleSource {
  const time = (k: string) => (typeof current[k] === "string" && current[k] ? (current[k] as string) : null);
  const out = supplements
    .filter((s) => s.kind === "COMPLETION" && s.data && typeof s.data === "object" && (s.data as Record<string, unknown>).timeOut)
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))[0];
  return {
    entryDay: istDateString(entryDate),
    timeIn: time("timeIn"),
    timeOut: time("timeOut"),
    outDay: out ? istDateString(new Date(out.createdAt)) : null,
    legacyStart: createdAt.getTime() < START_BUTTON_FROM,
  };
}

const vehicleLabelOf = (current: RegisterData) => {
  const n = typeof current.vehicleNumber === "string" && current.vehicleNumber ? current.vehicleNumber : null;
  const d = typeof current.vehicleDetails === "string" && current.vehicleDetails ? current.vehicleDetails : null;
  return d ?? n ?? "Vehicle";
};

type VehicleStep = { event: Omit<VehicleEvent, "at" | "by">; reason: string };

/** One timer event on a work-vehicle record: checked against the record's state, saved once (token), under the record's lock. */
async function saveVehicleEvent(
  user: AuthUser,
  entryId: string,
  clientToken: string,
  build: (state: VehicleState) => { error: string } | { skip: true } | VehicleStep,
) {
  if (!canEstateAct(user.role, VEHICLE_BOOK)) return { error: CE_ONLY_ERROR };
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  try {
    const access = await getRegisterAccess(user);
    let label = "Vehicle";
    let action: VehicleAction | null = null;
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL", register: VEHICLE_BOOK },
        select: { id: true, entryDate: true, createdAt: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(VEHICLE_BOOK, tx);
      if (!def) return { error: "Unknown register" };
      if (!access.canView(def.key)) return { error: "You do not have access to this register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const state = vehicleState(vehicleSourceOf(original.entryDate, current, original.supplements, original.createdAt), vehicleEventsOf(original.supplements), Date.now());
      if (!state) return { error: "This record has no In time" };
      const step = build(state);
      if ("error" in step) return { error: step.error };
      if ("skip" in step) return { success: true as const, duplicate: true as const };
      label = vehicleLabelOf(current);
      action = step.event.event as VehicleAction;
      const data = { ...step.event, at: new Date().toISOString(), by: user.name };
      await tx.registerEntry.create({
        data: {
          register: VEHICLE_BOOK,
          kind: VEHICLE_KIND,
          parentId: original.id,
          entryDate: original.entryDate,
          data: data as unknown as Prisma.InputJsonValue,
          reason: step.reason,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const };
    });
    if ("success" in res) {
      revalidateRegisters(VEHICLE_BOOK);
      if (action && !("duplicate" in res))
        notifyVehicleAction({ id: user.profileId, name: user.name, role: user.role }, action, label, clientToken, action === "START" || action === "FINISH" ? [`vehicle:${entryId}:start`] : []);
    }
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true as const, duplicate: true };
    console.error("[vehicleEvent] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

const cleanRemark = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const cleanPhoto = (v: unknown) => (typeof v === "string" && PHOTO_PATH_RE.test(v) && !v.includes("..") ? v : null);
const missingText = (n: number) => (n === 1 ? "1 hour photo is missing. Take it first." : `${n} hour photos are missing. Take them first.`);

const START_FIRST = "Press Start first";

/** The work clock starts: Civil Engineer, Civil Supervisor (and Admin) press Start once the vehicle is inside. */
export async function startVehicle(entryId: string, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (s.started) return { error: "The work has already started" };
    if (s.endAt !== null) return { error: "The work is already finished" };
    return { event: { event: "START" }, reason: "Work started" };
  });
}

/**
 * The gate Out time of a work vehicle, recorded by the Civil Engineer / Civil
 * Supervisor (and Admin). Same record and same checks as Security's Out
 * (a COMPLETION supplement made by validateCompletion); the gate-movement
 * table and its protection are not touched. Out ends the clock.
 */
export async function markVehicleOut(entryId: string, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  if (!canEstateAct(user.role, VEHICLE_BOOK)) return { error: CE_ONLY_ERROR };
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  try {
    const access = await getRegisterAccess(user);
    let label = "Vehicle";
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL", register: VEHICLE_BOOK },
        select: { id: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(VEHICLE_BOOK, tx);
      if (!def) return { error: "Unknown register" };
      if (!access.canView(def.key)) return { error: "You do not have access to this register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      if (!current.timeIn) return { error: "This record has no In time" };
      if (current.timeOut) return { error: "This vehicle is already marked Out" };
      const checked = await validateCompletion(def, current, { markMovement: true }, new Date(), user.name);
      if ("error" in checked) return { error: checked.error };
      label = vehicleLabelOf(current);
      await tx.registerEntry.create({
        data: {
          register: VEHICLE_BOOK,
          kind: "COMPLETION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: checked.data as Prisma.InputJsonValue,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const };
    });
    if ("success" in res) {
      revalidateRegisters(VEHICLE_BOOK);
      notifyVehicleAction({ id: user.profileId, name: user.name, role: user.role }, "OUT", label, clientToken, [`vehicle:${entryId}:start`]);
    }
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true as const, duplicate: true };
    console.error("[markVehicleOut] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/** Stop the work clock (rain, break, waiting for material); no working time counts until Resume. */
export async function pauseVehicle(entryId: string, remark: unknown, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  const note = cleanRemark(remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (!s.started) return { error: START_FIRST };
    if (s.endAt !== null) return { error: "The work is already finished" };
    if (s.paused) return { error: "The work is already paused" };
    return { event: { event: "PAUSE", remark: note || null }, reason: "Work paused" };
  });
}

export async function resumeVehicle(entryId: string, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (!s.started) return { error: START_FIRST };
    if (s.endAt !== null) return { error: "The work is already finished" };
    if (!s.paused) return { error: "The work is not paused" };
    return { event: { event: "RESUME" }, reason: "Work resumed" };
  });
}

/** The vehicle photo of a completed hour (also after the work ended, for hours that were missed) */
export async function addVehicleHourPhoto(entryId: string, block: unknown, photo: unknown, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  const photoPath = cleanPhoto(photo);
  if (!photoPath) return { error: "Take the photo again" };
  const n = Number(block);
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (!s.started) return { error: START_FIRST };
    if (!Number.isInteger(n) || n < 1 || n > s.blocksDone) return { error: "This hour is not complete yet" };
    if (s.photos[n]) return { error: "This hour already has its photo" };
    // Minutes after the grace window (10 min after the hour ended), worked out here, not by the browser
    const endedAt = s.missingInfo.find((m) => m.block === n)?.endedAt ?? Date.now();
    const late = Math.max(0, Math.floor((Date.now() - endedAt) / 60_000) - GRACE_MIN);
    return { event: { event: "HOUR_PHOTO", block: n, photo: photoPath, late }, reason: `Hour ${n} photo` };
  });
}

/** "Can't take photo": the hour is closed without a photo; a reason is required and shown with the record. */
export async function markHourPhotoMissed(entryId: string, block: unknown, remark: unknown, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  const note = cleanRemark(remark);
  if (note.length < 3) return { error: "Remark: write why the photo could not be taken" };
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  const n = Number(block);
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (!s.started) return { error: START_FIRST };
    if (!Number.isInteger(n) || n < 1 || n > s.blocksDone) return { error: "This hour is not complete yet" };
    if (s.photos[n] || s.missed.some((m) => m.block === n)) return { skip: true };
    return { event: { event: "MISSED", block: n, remark: note }, reason: `Hour ${n} photo missed — ${note}` };
  });
}

/** The work is done: a final photo (required) and an optional remark. Blocked while an hour photo is missing. */
export async function finishVehicleWork(entryId: string, photo: unknown, remark: unknown, clientToken: string) {
  const user = await requireRole(...VEHICLE_ROLES);
  const photoPath = cleanPhoto(photo);
  if (!photoPath) return { error: "Take the final photo" };
  const note = cleanRemark(remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (!s.started) return { error: START_FIRST };
    if (s.finish) return { error: "The work is already finished" };
    if (s.missing.length) return { error: missingText(s.missing.length) };
    return { event: { event: "FINISH", photo: photoPath, remark: note || null }, reason: "Work finished" };
  });
}

/** Civil Engineer (and Admin): the vehicle's work is paid, once, after the work ended and every hour photo is in. */
export async function markVehiclePaid(entryId: string, input: { amount: unknown; mode: unknown; date: unknown; remark?: unknown }, clientToken: string) {
  const user = await requireRole("CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const amount = Number(typeof input?.amount === "string" ? input.amount.replace(/[,\s₹]/g, "") : input?.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) return { error: "Amount: enter a valid amount" };
  const date = typeof input?.date === "string" ? input.date.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return { error: "Date: enter a valid date" };
  if (date > istDateString()) return { error: "Date cannot be in the future" };
  const mode = typeof input?.mode === "string" ? input.mode : "";
  if (!(BILL_PAY_MODES as readonly string[]).includes(mode)) return { error: "Mode: choose how it was paid" };
  const note = cleanRemark(input?.remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  return saveVehicleEvent(user, entryId, clientToken, (s) => {
    if (s.paid) return { error: "This vehicle is already marked paid" };
    if (!s.started) return { error: "Work never started" };
    if (s.endAt === null) return { error: "Finish the work first" };
    if (s.missing.length) return { error: missingText(s.missing.length) };
    return { event: { event: "PAID", amount, mode, date, remark: note || null }, reason: note ? `Paid — ${note}` : "Paid" };
  });
}

export type VehicleRow = {
  id: string;
  number: string | null;
  details: string | null;
  workArea: string | null;
  photo: string | null;
  src: VehicleSource;
  events: VehicleEvent[];
};
export type VehicleBoard =
  | {
      success: true;
      working: VehicleRow[];
      finished: VehicleRow[];
      total: number;
      page: number;
      pageSize: number;
      counts: { working: number; waiting: number; photoDue: number; unpaid: number };
    }
  | { error: string };

/**
 * The Work vehicles screen: every vehicle still working (not finished, not out),
 * and the finished ones (last 60 days) one page at a time. The browser works out
 * the live timers from the times and events (no polling).
 */
export async function getVehicleBoard(pageParam?: number, q?: string, dateParam?: string, unpaidOnly?: boolean): Promise<VehicleBoard> {
  // Optional day (YYYY-MM-DD) for the Finished list; the working board is never filtered
  const day = typeof dateParam === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : "";
  const needle = (typeof q === "string" ? q.trim().slice(0, 100) : "").toLowerCase();
  const user = await requireRole(...VEHICLE_ROLES);
  const [def, access, rows] = await Promise.all([
    getEntryRegister(VEHICLE_BOOK),
    getRegisterAccess(user),
    prisma.registerEntry.findMany({
      where: { register: VEHICLE_BOOK, kind: "ORIGINAL", createdAt: { gte: new Date(Date.now() - VEHICLE_LOOKBACK_DAYS * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: VEHICLE_SCAN_CAP,
      select: { id: true, entryDate: true, createdAt: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
    }),
  ]);
  if (!def || !access.canView(def.key)) return { error: "You do not have access to this register" };
  const now = Date.now();
  const working: VehicleRow[] = [];
  const done: VehicleRow[] = [];
  const counts = { working: 0, waiting: 0, photoDue: 0, unpaid: 0 };
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  for (const r of rows) {
    const current = effectiveData(def, r.data as RegisterData, r.supplements);
    const src = vehicleSourceOf(r.entryDate, current, r.supplements, r.createdAt);
    const events = vehicleEventsOf(r.supplements);
    const state = vehicleState(src, events, now);
    if (!state) continue;
    const photo = Array.isArray(current.vehiclePhoto) ? str(current.vehiclePhoto[0]) : str(current.vehiclePhoto);
    const row: VehicleRow = { id: r.id, number: str(current.vehicleNumber), details: str(current.vehicleDetails), workArea: str(current.workArea), photo, src, events };
    const hit = matchesEveryWord(needle, row.number, row.details, row.workArea);
    if (state.endAt === null) {
      if (hit) working.push(row);
      counts.working++;
      if (state.waiting) counts.waiting++;
      if (state.missing.length) counts.photoDue++;
    } else {
      const owed = !state.paid && state.started;
      if (hit && (!day || src.entryDay === day) && (unpaidOnly !== true || owed)) done.push(row);
      if (owed) counts.unpaid++;
    }
  }
  // Longest working first
  working.sort((a, b) => a.src.entryDay.localeCompare(b.src.entryDay) || String(a.src.timeIn).localeCompare(String(b.src.timeIn)));
  const page = Math.max(1, Math.floor(Number(pageParam) || 1));
  return { success: true, working, finished: done.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: done.length, page, pageSize: PAGE_SIZE, counts };
}

export type BillRow = {
  id: string;
  register: string;
  state: BillState;
  createdAt: string;
  /** The record's day (YYYY-MM-DD), to open it straight from the list */
  day: string;
  itemName: string | null;
  supplierName: string | null;
  billAmount: number | null;
  attachedBy: string | null;
  attachedAt: string | null;
  paidBy: string | null;
  paidAt: string | null;
  paidAmount: number | null;
};
export type BillsPage = { success: true; counts: Record<BillState, number>; rows: BillRow[]; total: number; page: number; pageSize: number } | { error: string };

const BILL_LOOKBACK_DAYS = 120;
const BILL_SCAN_CAP = 800;

/**
 * Bills view (Civil Engineer / Estate Manager): the stock records of the last
 * 120 days by where their bill stands, newest first, one page at a time. One
 * read of the latest correction per record; the three counts come from the same pass.
 */
export async function listEstateBills(state: string, pageParam?: number, q?: string, dateParam?: string): Promise<BillsPage> {
  // Optional entry day (YYYY-MM-DD, India); the counts follow it
  const day = typeof dateParam === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : "";
  const needle = (typeof q === "string" ? q.trim().slice(0, 100) : "").toLowerCase();
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const want: BillState = state === "PAID" ? "PAID" : state === "UNPAID" ? "UNPAID" : "NONE";
  const books = BILL_BOOKS.filter((k) => checkerBooks(user.role).includes(k));
  const since = new Date(Date.now() - BILL_LOOKBACK_DAYS * 86_400_000);
  const rows = await prisma.registerEntry.findMany({
    where: { register: { in: books }, kind: "ORIGINAL", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: BILL_SCAN_CAP,
    select: {
      id: true,
      register: true,
      createdAt: true,
      entryDate: true,
      data: true,
      supplements: { where: { kind: "CORRECTION" }, orderBy: { createdAt: "desc" }, take: 1, select: { data: true } },
    },
  });
  const counts: Record<BillState, number> = { NONE: 0, UNPAID: 0, PAID: 0 };
  const mine: BillRow[] = [];
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  for (const r of rows) {
    // Bills are only on records that have the bill fields
    const cur = ((r.supplements[0]?.data ?? r.data) ?? {}) as Record<string, unknown>;
    const s = billStateOf(cur);
    // "No bill": only records saved with No bill (older records without the bill fields are left out)
    if (s === "NONE" && cur.noBill !== true) continue;
    if (day && r.entryDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) !== day) continue;
    // Searching: the counts show the matches too (the cards add up to what is found)
    if (needle) {
      const book = REGISTER_BY_KEY[r.register as RegisterKey]?.title ?? "";
      const txt = (v: unknown) => (typeof v === "string" ? v : "");
      if (!matchesEveryWord(needle, txt(cur.itemName), txt(cur.supplierName), txt(cur.billNumber), book)) continue;
    }
    counts[s]++;
    if (s !== want) continue;
    mine.push({
      id: r.id,
      register: r.register,
      state: s,
      createdAt: r.createdAt.toISOString(),
      day: r.entryDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      itemName: str(cur.itemName),
      supplierName: str(cur.supplierName),
      billAmount: num(cur.billAmount),
      attachedBy: str(cur.billAttachedBy),
      attachedAt: str(cur.billAttachedAt),
      paidBy: str(cur.billPaidBy),
      paidAt: str(cur.billPaidAt),
      paidAmount: num(cur.billPaidAmount),
    });
  }
  const page = Math.max(1, Math.floor(Number(pageParam) || 1));
  return { success: true, counts, rows: mine.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: mine.length, page, pageSize: PAGE_SIZE };
}

/**
 * Security edits a record of a register they may edit (the Cooli Book). The
 * change is saved as a correction on top of the original, so the history of
 * what was first written, and who changed it, stays.
 */
export async function securityEditRegisterEntry(entryId: string, payload: RawPayload, clientToken: string) {
  const user = await requireRole("SECURITY");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };

  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      if (!SECURITY_EDITABLE_REGISTERS.includes(original.register)) return { error: "You are not allowed to update this register" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };

      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const checked = await validateAdminEdit(def, current, payload, resolveStaff);
      if ("error" in checked) return { error: checked.error };

      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: checked.entryDateStr ? istDateToInstant(checked.entryDateStr) : original.entryDate,
          data: checked.data as Prisma.InputJsonValue,
          searchText: buildSearchText(def, checked.data),
          reason: "Edited by Security",
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[securityEditRegisterEntry] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

/**
 * Changes one updatable field of a saved record — a Yes / No status such as
 * "Payment completed", or Remarks — from the record's own section. Saved as a
 * correction, so the history shows who changed it and when.
 * Security (on registers they record in) and Main Admin.
 */
export async function updateRegisterField(entryId: string, fieldKey: string, value: unknown, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof fieldKey !== "string" || !fieldKey) return { error: "Unknown field" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };

  try {
    const access = await getRegisterAccess(user);
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, entryDate: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      if (user.role === "SECURITY" && !access.canCreate(def.key)) return { error: "You are not allowed to update this register" };
      const field = updatableFields(def).find((f) => f.key === fieldKey);
      if (!field) return { error: "This field cannot be changed" };
      // Estate Manager (and later a Civil Engineer): only a photo added later on their books (e.g. the bill photos)
      if (user.role !== "SECURITY" && user.role !== "ADMIN") {
        // The Civil Engineer / Estate Manager attach bills with attachBill (a remark is required there)
        const allowed = ADD_LATER_ROLES.includes(user.role) && user.role !== "ESTATE_MANAGER" && user.role !== "CIVIL_ENGINEER" && user.role !== "CIVIL_SUPERVISOR" && checkerBooks(user.role).includes(def.key) && field.type === "photo" && !!field.addLaterWhen;
        if (!allowed) return { error: "You are not allowed to update this register" };
      }

      const checked = await validateFieldUpdate(field, value);
      if ("error" in checked) return { error: checked.error };
      const next = field.type === "yesno" ? checked.value === true : checked.value;

      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      // Added later (e.g. the bill after "No bill"): only on those records, and a photo only once
      if (field.addLaterWhen && current[field.addLaterWhen] !== true) return { error: "This field cannot be changed" };
      const had = current[field.key];
      if (field.type === "photo" && ((typeof had === "string" && had) || (Array.isArray(had) && had.length > 0))) return { error: "The photo is already added" };
      // Locked: e.g. "Bill taken by" once the bill is marked taken
      if (field.lockedBy && current[field.lockedBy] === true) {
        const flag = def.fields.find((x) => x.key === field.lockedBy);
        return { error: `${field.label} can't be changed after "${flag ? yesNoWords(flag)[0] : field.lockedBy}"` };
      }
      // Marking it (e.g. "Bill taken") needs the fields it locks to be filled first
      if (field.type === "yesno" && next === true) {
        const needs = def.fields.find((x) => x.lockedBy === field.key && (current[x.key] === null || current[x.key] === undefined || current[x.key] === ""));
        if (needs) return { error: `Fill "${needs.label}" first` };
      }
      const before = field.type === "yesno" ? current[field.key] === true : current[field.key] ?? null;
      if (before === next) return { success: true as const, register: "" };

      const data: RegisterData = { ...current, [field.key]: next };
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: data as Prisma.InputJsonValue,
          searchText: buildSearchText(def, data),
          reason: field.type === "yesno" ? `${field.label}: ${yesNoWords(field)[next ? 0 : 1]}` : `${field.label} updated`,
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true };
    console.error("[updateRegisterField] failed:", err?.message);
    return { error: "Could not save the changes. Please try again." };
  }
}

/** Main Admin permanently deletes a register record (and its later recordings). */
export async function adminDeleteRegisterEntry(entryId: string) {
  await requireRole("ADMIN");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  try {
    const deleted = await prisma.$transaction(async (tx) => {
      const original = await tx.registerEntry.findFirst({ where: { id: entryId, kind: "ORIGINAL" }, select: { id: true, register: true } });
      if (!original) return null;
      await tx.registerEntry.deleteMany({ where: { parentId: original.id } });
      await tx.registerEntry.delete({ where: { id: original.id } });
      return original.register;
    });
    if (!deleted) return { error: "Record not found or already deleted" };
    revalidateRegisters(deleted);
    return { success: true };
  } catch (err: any) {
    console.error("[adminDeleteRegisterEntry] failed:", err?.message);
    return { error: "Could not delete the record. Please try again." };
  }
}

/** Full details of one gate movement (exit / entry) for the details popup. */
export async function getMovementDetails(movementId: string) {
  await requireRole(...VIEW_ROLES);
  if (typeof movementId !== "string" || !movementId) return { error: "Record not found" };
  const m = await prisma.movement.findUnique({
    where: { id: movementId },
    select: {
      id: true, type: true, createdAt: true, notes: true, imagePath: true,
      gate: { select: { name: true, location: true } },
      securityUser: { select: { employeeId: true, profile: { select: { name: true } } } },
      student: {
        select: {
          studentRoll: true, department: true, year: true, semester: true, section: true, studentType: true, hostelType: true,
          roomNumber: true, hostelBlock: true, profile: { select: { name: true, phone: true } },
        },
      },
      faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { name: true, phone: true } } } },
      permission: {
        select: {
          id: true, type: true, purpose: true, destination: true, requestType: true, passKind: true,
          exitDate: true, endDate: true, expectedExit: true, expectedReturn: true, contactNumber: true, remarks: true,
          createdAt: true, approvedAt: true, approverType: true, approvalMode: true,
          approval: { select: { faculty: { select: { profile: { select: { name: true } } } }, warden: { select: { profile: { select: { name: true } } } } } },
        },
      },
    },
  });
  if (!m) return { error: "Record not found" };
  const person = m.student
    ? {
        kind: "Student",
        name: m.student.profile.name,
        phone: m.student.profile.phone,
        id: m.student.studentRoll,
        department: m.student.department,
        detail: [
          m.student.year && yearLabel(m.student.year),
          m.student.section && `Section ${m.student.section}`,
        ].filter(Boolean).join(" • "),
        type:
          m.student.studentType === "HOSTELLER"
            ? `Hosteller${m.student.hostelType ? ` (${m.student.hostelType === "BOYS" ? "Boys" : "Ladies"})` : ""}${m.student.roomNumber ? ` • Room ${m.student.roomNumber}` : ""}`
            : "Day Scholar",
      }
    : m.faculty
    ? {
        kind: "Faculty",
        name: m.faculty.profile.name,
        phone: m.faculty.profile.phone,
        id: m.faculty.employeeId,
        department: m.faculty.department,
        detail: m.faculty.designation,
        type: "Faculty",
      }
    : null;
  const p = m.permission;
  return {
    success: true,
    movement: {
      id: m.id,
      type: m.type,
      at: m.createdAt.toISOString(),
      gate: [m.gate?.name, m.gate?.location].filter(Boolean).join(" • "),
      guard: [m.securityUser?.profile?.name, m.securityUser?.employeeId].filter(Boolean).join(" • "),
      notes: m.notes,
      photoUrl: await signedPhoto(m.imagePath),
      person,
      pass: p
        ? {
            type: p.type,
            requestType: facultyRequestTypeLabel(p.requestType) || null,
            hostelPass: p.passKind === "HOSTEL",
            purpose: p.purpose,
            destination: p.destination,
            dates: { from: iso(p.exitDate), to: iso(p.endDate ?? p.exitDate) },
            expectedExit: iso(p.expectedExit),
            expectedReturn: iso(p.expectedReturn),
            contactNumber: p.contactNumber,
            remarks: p.remarks,
            requestedAt: iso(p.createdAt),
            approvedAt: iso(p.approvedAt),
            approvedBy:
              p.approvalMode === "BOTH"
                ? "HOD & Dean"
                : p.approval?.faculty?.profile?.name ?? p.approval?.warden?.profile?.name ?? (p.approverType === "WARDEN" ? "Warden" : p.approverType === "DEAN" ? "Dean" : p.approverType === "DIRECTOR" ? "Principal" : "HOD"),
          }
        : null,
    },
  };
}

// ──────────────────────────────────────────────────────────────
// Car Book / Auto Book: suggestions learned from the book own entries
// ──────────────────────────────────────────────────────────────

export type VehicleOptions = {
  drivers: { name: string; phone: string | null }[];
  vehicles: { name: string; number: string }[];
  /** Purposes typed before (Auto Book) */
  purposes: string[];
  /** Not used any more (kept so older callers still type-check) */
  people: string[];
};

const VEHICLE_BOOKS: Record<string, { numberKey: string }> = {
  CAR_BOOK: { numberKey: "vehicleNumber" },
  AUTO_IN_OUT: { numberKey: "autoNumber" },
};
const VEHICLE_OPTION_CAP = 100;
const VEHICLE_LEARN_DAYS = 90;

/**
 * One request when a Car Book / Auto Book form opens: the distinct car names +
 * numbers, driver names and purposes typed in the book's own entries of the
 * last ~90 days (newest first, about 100 each). Read only; nothing to register.
 */
/**
 * Values typed before in one box of a register (e.g. Work Area), newest first,
 * for a type-or-select box: the last 6 months, at most 40 different values.
 */
export async function getFieldSuggestions(
  registerKey: string,
  fieldKeys: string[]
): Promise<
  | { values: Record<string, string[]>; fills?: Record<string, Record<string, Record<string, string>>>; staff?: Record<string, { name: string; title: string }[]> }
  | { error: string }
> {
  // Estate logins too: the Work for filter of a merged book (Coolie Book, Gate Stock Register) lists its typed values
  const user = await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  // A merged view: what was typed in both of its books. Any book: only those this login may see.
  const view = isMergedKey(registerKey) ? registerKey : null;
  const def = view ? mergedDef(view) : await getEntryRegister(registerKey);
  const books = view ? bookKeysOf(view) : def ? [def.key] : [];
  {
    const access = await getRegisterAccess(user);
    const allowed = books.filter((k) => access.canView(k));
    if (!allowed.length) return { error: "Unknown register" };
    books.splice(0, books.length, ...allowed);
  }
  const keys = Array.isArray(fieldKeys) ? fieldKeys.filter((k) => typeof k === "string").slice(0, 5) : [];
  const suggestable = (k: string) => {
    const combo = def?.fields.find((x) => x.key === k)?.combo;
    return combo === "suggest" || combo === "sirosContractor";
  };
  if (!def || !keys.length || keys.some((k) => !suggestable(k))) return { error: "Unknown register" };
  // Work Related Officer: the estate staff's accounts first (read together with the past entries)
  const wantsStaff = keys.some((k) => def.fields.find((x) => x.key === k)?.suggestEstateStaff);
  const [rows, staffRows] = await Promise.all([
    prisma.registerEntry.findMany({
      where: { register: books.length === 1 ? books[0] : { in: books }, kind: "ORIGINAL", createdAt: { gte: new Date(Date.now() - 180 * 86_400_000) } },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { data: true },
    }),
    wantsStaff
      ? prisma.profile.findMany({
          where: { active: true, role: { in: ["ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR"] } },
          select: { name: true, role: true },
          orderBy: { name: "asc" },
          take: 30,
        })
      : Promise.resolve([]),
  ]);
  const ESTATE_TITLE: Record<string, string> = { ESTATE_MANAGER: "Estate Manager", CIVIL_ENGINEER: "Civil Engineer", CIVIL_SUPERVISOR: "Civil Supervisor" };
  const ESTATE_ORDER = ["ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR"];
  const estateStaff = [...staffRows]
    .sort((a, b) => ESTATE_ORDER.indexOf(a.role) - ESTATE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name))
    .map((p) => ({ name: p.name, title: ESTATE_TITLE[p.role] ?? p.role }));
  const staff: Record<string, { name: string; title: string }[]> = {};
  // Every suggested box from the same read
  const values: Record<string, string[]> = {};
  const fills: Record<string, Record<string, Record<string, string>>> = {};
  for (const fieldKey of keys) {
    const also = def.fields.find((x) => x.key === fieldKey)?.suggestFills ?? [];
    const seen = new Map<string, string>();
    for (const r of rows) {
      const d = (r.data as Record<string, unknown> | null) ?? {};
      const v = d[fieldKey];
      if (typeof v !== "string") continue;
      const text = v.trim().replace(/\s+/g, " ");
      const key = text.toLowerCase();
      if (!text || seen.has(key)) continue;
      seen.set(key, text);
      // The newest entry with this value: its other boxes (e.g. designation, department)
      if (also.length) {
        const pick: Record<string, string> = {};
        for (const k of also) if (typeof d[k] === "string" && (d[k] as string).trim()) pick[k] = (d[k] as string).trim();
        if (Object.keys(pick).length) (fills[fieldKey] ??= {})[key] = pick;
      }
      if (seen.size >= 40) break;
    }
    values[fieldKey] = [...seen.values()];
    if (def.fields.find((x) => x.key === fieldKey)?.suggestEstateStaff) staff[fieldKey] = estateStaff;
  }
  return { values, fills, staff };
}

export type CarOnBoard = {
  /** Number (or name) the car is known by */
  key: string;
  name: string;
  number: string;
  /** "out": left and not back yet; "in": on campus */
  state: "in" | "out";
  /** When it went out / came in (last move), ISO */
  since: string | null;
  /** The record waiting for its other side (Mark In after Out, or Mark Out after an In-first record) */
  openId: string | null;
  openNext: "IN" | "OUT" | null;
  /** Boxes copied into a new record when it moves again (e.g. car name + number, or auto driver + purpose) */
  fill: Record<string, string>;
  /** Tapping the card: the latest record's filled boxes (label, value) */
  details: { label: string; value: string }[];
  /** Hidden by the Head Security / an authority: why, by whom, when (only they see hidden ones) */
  hidden?: { remark: string; by: string; at: string } | null;
};

/** Hide / show-again marks for the Car and Auto boards (one record each time; the newest per vehicle decides) */
const VEHICLE_HIDE = "VEHICLE_HIDE";

/** Who may hide a vehicle from the board and show it again: Head Security, Security Supervisor, Admin */
async function canManageBoard(user: Awaited<ReturnType<typeof requireRole>>) {
  if (user.role === "ADMIN" || user.role === "SECURITY_SUPERVISOR" || user.role === "GUARD_SUPERVISOR") return true;
  return user.role === "SECURITY" && (await getRegisterAccess(user)).isHeadSecurity;
}

/** Which boxes name a vehicle on the board: title, the smaller line, and what a new record copies */
const BOARDS: Record<string, { title: string; sub: string[]; fill: string[] }> = {
  CAR_BOOK: { title: "vehicleName", sub: ["vehicleNumber"], fill: ["vehicleName", "vehicleNumber"] },
  // The reason is asked every time it goes out: never carried over from the last trip
  // The card shows the driver and the auto number only — no reason (it is new every trip)
  AUTO_IN_OUT: { title: "driverName", sub: ["autoNumber"], fill: ["driverName", "autoNumber"] },
};

/**
 * Car Book board: every car seen in the book (name + number), with where it is now —
 * out (since when) or on campus — and the record waiting for its other side.
 * One small read (the latest 400 records with their later In / Out).
 */
export async function getCarBoard(
  registerKey: string = "CAR_BOOK"
): Promise<{ success: true; cars: CarOnBoard[]; hidden: CarOnBoard[]; canManage: boolean } | { error: string }> {
  const user = await requireRole(...VIEW_ROLES);
  const board = BOARDS[registerKey];
  const def = board ? await getEntryRegister(registerKey) : null;
  if (!board || !def || !def.movement) return { error: "Unknown register" };
  const [rows, marks, canManage] = await Promise.all([
    prisma.registerEntry.findMany({
      where: { register: registerKey, kind: "ORIGINAL" },
      orderBy: { createdAt: "desc" },
      take: 400,
      select: { id: true, data: true, createdAt: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
    }),
    prisma.registerEntry.findMany({
      where: { register: VEHICLE_HIDE, kind: "ORIGINAL", data: { path: ["board"], equals: registerKey } },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { data: true, createdAt: true, recordedByName: true },
    }),
    canManageBoard(user),
  ]);
  // The newest mark of each vehicle: hidden (with the remark) or shown again
  const hideOf = new Map<string, { hidden: boolean; remark: string; by: string; at: Date }>();
  for (const m of marks) {
    const d = (m.data ?? {}) as Record<string, unknown>;
    const k = typeof d.key === "string" ? d.key : "";
    if (k && !hideOf.has(k)) hideOf.set(k, { hidden: d.hidden === true, remark: typeof d.remark === "string" ? d.remark : "", by: m.recordedByName, at: m.createdAt });
  }
  const seen = new Map<string, CarOnBoard>();
  for (const r of rows) {
    const d = effectiveData(def, r.data as RegisterData, r.supplements);
    const text = (k: string) => (typeof d[k] === "string" ? (d[k] as string).trim() : "");
    const name = text(board.title);
    const number = board.sub.map(text).find(Boolean) ?? "";
    // Cars: by number (or name); autos: by driver
    const key = (registerKey === "CAR_BOOK" ? number || name : name || number).toUpperCase().replace(/[\s-]/g, "");
    if (!key || seen.has(key)) continue; // the newest record of each vehicle decides where it is
    const next = pendingActions(def, d).next;
    const lastMove = r.supplements.filter((x) => x.kind === "COMPLETION").map((x) => x.createdAt).sort((x, y) => y.getTime() - x.getTime())[0] ?? r.createdAt;
    // Waiting for In = out now; waiting for Out = inside. Both sides done: where the last side left it
    // (went out then came back = inside; came in then went out = out)
    const out = next ? next.direction === "IN" : d.direction === "IN";
    const fill: Record<string, string> = {};
    for (const k of board.fill) if (text(k)) fill[k] = text(k);
    const details: { label: string; value: string }[] = [];
    for (const f of def.fields) {
      const v = d[f.key];
      if (f.type === "photo" || v === null || v === undefined || v === "" || typeof v === "object") continue;
      details.push({ label: f.label, value: typeof v === "boolean" ? (v ? "Yes" : "No") : String(v) });
    }
    // Hidden, unless it moved again after it was hidden (used again: back on the board by itself)
    const mark = hideOf.get(key);
    const hidden = mark?.hidden && lastMove.getTime() <= mark.at.getTime() ? { remark: mark.remark, by: mark.by, at: mark.at.toISOString() } : null;
    seen.set(key, {
      key,
      name,
      number,
      state: out ? "out" : "in",
      since: lastMove.toISOString(),
      openId: next ? r.id : null,
      openNext: next?.direction ?? null,
      fill,
      details,
      hidden,
    });
  }
  // Cars that are out first, then by name
  const all = [...seen.values()].sort((x, y) => (x.state === y.state ? (x.name || x.number).localeCompare(y.name || y.number) : x.state === "out" ? -1 : 1));
  // Other Security see only the vehicles that are not hidden
  return { success: true, cars: all.filter((c) => !c.hidden), hidden: canManage ? all.filter((c) => c.hidden) : [], canManage };
}

/** Head Security / Security Supervisor / Admin: hides a car or auto from the board (a remark is required) or shows it again */
export async function setBoardVehicleHidden(registerKey: string, key: string, hidden: boolean, remark: string, clientToken: string) {
  const user = await requireRole(...VIEW_ROLES);
  if (!BOARDS[registerKey]) return { error: "Unknown register" };
  if (!(await canManageBoard(user))) return { error: "You are not allowed to do this" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  const vehicle = typeof key === "string" ? key.trim().toUpperCase().slice(0, 80) : "";
  const why = typeof remark === "string" ? remark.trim().replace(/\s+/g, " ") : "";
  if (!vehicle) return { error: "Unknown vehicle" };
  if (hidden && !why) return { error: "Remark is required" };
  if (why.length > 200) return { error: "At most 200 characters" };
  if (await savedByToken(clientToken)) return { success: true, duplicate: true };
  try {
    await prisma.registerEntry.create({
      data: {
        register: VEHICLE_HIDE,
        kind: "ORIGINAL",
        entryDate: istDateToInstant(istDateString()),
        data: { board: registerKey, key: vehicle, hidden: hidden === true, remark: why || null },
        searchText: `${vehicle} ${why}`.toLowerCase(),
        clientToken,
        ...(await recorderSnapshot(user)),
      },
    });
    revalidateRegisters(registerKey);
    return { success: true };
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[setBoardVehicleHidden] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

export type KeyOnBoard = {
  /** Lower-case, single-spaced name: what the key is matched by */
  key: string;
  name: string;
  place: string;
  /** "out": has an open record (not returned); "in": at the office */
  state: "in" | "out";
  /** When it went out (ISO) */
  since: string | null;
  /** Who has it, and their details (department, designation) */
  holder: string;
  holderDetails: string;
  /** Faculty / Staff, Student or Other; their ID or roll number; phone; who recorded it at the gate */
  holderType: string;
  holderId: string;
  phone: string;
  recordedBy: string;
  /** The open record the In button completes */
  openId: string | null;
  /** In the key list (false: only seen in older hand-typed records) */
  listed: boolean;
};

const keyId = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");

/**
 * Keys Book board: the college's key list with where each key is now. Two small
 * reads at once (the list; the Keys Book records still waiting for In).
 */
export async function getKeyBoard(): Promise<{ success: true; keys: KeyOnBoard[]; canAdd: boolean } | { error: string }> {
  const user = await requireRole(...VIEW_ROLES);
  const access = await getRegisterAccess(user);
  const def = await getEntryRegister("KEYS");
  if (!def || !access.canView("KEYS")) return { error: "Unknown register" };
  const [list, open] = await Promise.all([
    prisma.registerEntry.findMany({
      where: { register: "KEY_LIST", kind: "ORIGINAL" },
      orderBy: { createdAt: "asc" },
      take: 1000,
      select: { data: true },
    }),
    prisma.registerEntry.findMany({
      where: { register: "KEYS", kind: "ORIGINAL", supplements: { none: { kind: "COMPLETION" } } },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, data: true, createdAt: true, recordedByName: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
    }),
  ]);
  // The newest open record of each key name decides where it is
  const outBy = new Map<string, KeyOnBoard>();
  for (const r of open) {
    const d = effectiveData(def, r.data as RegisterData, r.supplements);
    const name = typeof d.keyName === "string" ? d.keyName.trim() : "";
    const k = keyId(name);
    if (!k || outBy.has(k)) continue;
    // Waiting for In = the key is out
    if (pendingActions(def, d).next?.direction !== "IN") continue;
    const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    outBy.set(k, {
      key: k,
      name,
      place: "",
      state: "out",
      since: r.createdAt.toISOString(),
      holder: text(d.personName) || text(d.keyTakenBy) || "",
      holderDetails: text(d.holderDetails),
      holderType: text(d.holderType),
      holderId: text(d.holderId),
      phone: text(d.phone),
      recordedBy: r.recordedByName ?? "",
      openId: r.id,
      listed: false,
    });
  }
  const keys: KeyOnBoard[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    const d = (row.data ?? {}) as Record<string, unknown>;
    const name = typeof d.keyName === "string" ? d.keyName.trim() : "";
    const k = keyId(name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const place = typeof d.place === "string" ? d.place.trim() : "";
    const o = outBy.get(k);
    keys.push(o ? { ...o, name, place, listed: true } : { key: k, name, place, state: "in", since: null, holder: "", holderDetails: "", holderType: "", holderId: "", phone: "", recordedBy: "", openId: null, listed: true });
  }
  // Open records of keys that are not in the list (typed by hand before): shown under their typed name
  for (const [k, o] of outBy) if (!seen.has(k)) keys.push(o);
  keys.sort((x, y) => (x.state === y.state ? x.name.localeCompare(y.name) : x.state === "out" ? -1 : 1));
  return { success: true, keys, canAdd: access.canCreate("KEY_LIST") };
}

/** Keys Book board: registers a new key (name, optional place). A name already in the list (any case) is refused. */
export async function addBoardKey(name: string, place: string, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (!(await getRegisterAccess(user)).canCreate("KEY_LIST")) return { error: "You are not allowed to add to this register" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  const keyName = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  const where = typeof place === "string" ? place.trim().replace(/\s+/g, " ") : "";
  if (!keyName) return { error: "Key name is required" };
  if (keyName.length > 100 || where.length > 100) return { error: "At most 100 characters" };
  if (await savedByToken(clientToken)) return { success: true, duplicate: true };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"key-list"}))`;
      const rows = await tx.registerEntry.findMany({ where: { register: "KEY_LIST", kind: "ORIGINAL" }, take: 1000, select: { data: true } });
      const wanted = keyId(keyName);
      if (rows.some((r) => keyId((r.data as Record<string, unknown> | null)?.keyName) === wanted)) return { error: "This key is already in the list" };
      await tx.registerEntry.create({
        data: {
          register: "KEY_LIST",
          kind: "ORIGINAL",
          entryDate: istDateToInstant(istDateString()),
          data: { keyName, place: where || null },
          searchText: `${keyName} ${where}`.toLowerCase(),
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const };
    });
    if ("success" in res) revalidateRegisters("KEYS");
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, duplicate: true };
    console.error("[addBoardKey] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

// ─── Estate Manager: verifying the stock, labour and work-vehicle books ───

const VERIFY_DAYS = 60;

/** "Verified" on a saved entry (Estate Manager): a permanent record linked to it, with who and when. Once only. */
export async function verifyRegisterEntry(entryId: string) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  if (typeof entryId !== "string" || !/^[0-9a-f-]{36}$/i.test(entryId)) return { error: "Record not found" };
  const entry = await prisma.registerEntry.findFirst({
    where: { id: entryId, kind: "ORIGINAL" },
    select: { id: true, register: true, entryDate: true },
  });
  // Siros stock: Civil Engineer / Supervisor; the other books: Estate Manager
  if (!entry || !checkerBooks(user.role).includes(entry.register)) return { error: "Record not found" };
  if (!canEstateAct(user.role, entry.register)) return { error: CE_ONLY_ERROR };
  try {
    await prisma.registerEntry.create({
      data: {
        register: entry.register,
        kind: "VERIFICATION",
        parentId: entry.id,
        entryDate: entry.entryDate,
        data: { verified: true },
        reason: `Verified by ${OTHER_ROLE_DESIGNATION[user.role] ?? "Admin"}`,
        // One verification per entry: a second tap is refused by the database
        clientToken: `verify-${entry.id}`,
        recordedById: user.profileId,
        recordedByName: user.name,
        recordedByRole: user.role,
      },
    });
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true, already: true };
    console.error("[verifyRegisterEntry] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
  notifyLive(`reg:${entry.register}`, "estate");
  return { success: true };
}

/**
 * Estate home "Verify all": every record not verified yet (last 60 days, like the counts) in the
 * books this login verifies. One verification row each (a record verified meanwhile is skipped).
 */
export async function verifyAllEstate(): Promise<{ success: true; count: number } | { error: string }> {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const books = estateActBooks(user.role);
  if (!books.length) return { success: true, count: 0 };
  const since = new Date(Date.now() - VERIFY_DAYS * 86_400_000);
  const entries = await prisma.registerEntry.findMany({
    where: { register: { in: books }, kind: "ORIGINAL", entryDate: { gte: since }, supplements: { none: { kind: "VERIFICATION" } } },
    select: { id: true, register: true, entryDate: true },
    take: 2000,
  });
  if (!entries.length) return { success: true, count: 0 };
  const reason = `Verified by ${OTHER_ROLE_DESIGNATION[user.role] ?? "Admin"} (Verify all)`;
  try {
    const res = await prisma.registerEntry.createMany({
      data: entries.map((e) => ({
        register: e.register,
        kind: "VERIFICATION",
        parentId: e.id,
        entryDate: e.entryDate,
        data: { verified: true, all: true },
        reason,
        // The same one-per-record token as a single Verify: never twice
        clientToken: `verify-${e.id}`,
        recordedById: user.profileId,
        recordedByName: user.name,
        recordedByRole: user.role,
      })),
      skipDuplicates: true,
    });
    notifyLive(...new Set(entries.map((e) => `reg:${e.register}`)), "estate");
    return { success: true, count: res.count };
  } catch (err: any) {
    console.error("[verifyAllEstate] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/** Estate Manager home: entries not verified yet in each of the 7 books (last 60 days). */
export async function getEstateCounts(): Promise<{ success: true; counts: Record<string, number>; books: string[]; /** Books this login only views (no "to verify") */ viewOnly: string[] } | { error: string }> {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const books = [...checkerBooks(user.role)];
  const verifyBooks = estateActBooks(user.role);
  const since = new Date(Date.now() - VERIFY_DAYS * 86_400_000);
  const grouped = await prisma.registerEntry.groupBy({
    by: ["register"],
    where: {
      register: { in: verifyBooks },
      kind: "ORIGINAL",
      // By the record's own date, like the books' lists
      entryDate: { gte: since },
      supplements: { none: { kind: "VERIFICATION" } },
    },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.register] = g._count._all;
  return { success: true, counts, books, viewOnly: books.filter((k) => !verifyBooks.includes(k)) };
}

export async function getVehicleOptions(registerKey: string): Promise<VehicleOptions | { error: string }> {
  await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const book = VEHICLE_BOOKS[registerKey];
  if (!book) return { error: "Unknown register" };
  const since = new Date(Date.now() - VEHICLE_LEARN_DAYS * 86_400_000);
  const learned = await prisma.registerEntry.findMany({
    where: { register: registerKey, kind: "ORIGINAL", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { data: true },
    take: 600,
  });

  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  const drivers = new Map<string, { name: string; phone: string | null }>();
  const vehicles = new Map<string, { name: string; number: string }>();
  const purposes = new Map<string, string>();
  const squash = (v: string) => v.toLowerCase().replace(/\s+/g, " ");
  for (const row of learned) {
    const d = (row.data ?? {}) as Record<string, unknown>;
    const driver = text(d.driverName);
    if (driver && !drivers.has(squash(driver))) drivers.set(squash(driver), { name: driver, phone: null });
    const purpose = text(d.purpose);
    if (registerKey === "AUTO_IN_OUT" && purpose && !purposes.has(squash(purpose))) purposes.set(squash(purpose), purpose);
    if (registerKey === "CAR_BOOK") {
      const name = text(d.vehicleName);
      const number = text(d[book.numberKey]);
      const k = (number || name).toUpperCase().replace(/\s+/g, "");
      if (!k) continue;
      const have = vehicles.get(k);
      if (!have) vehicles.set(k, { name, number });
      else if (!have.name && name) have.name = name;
    }
  }
  return {
    drivers: registerKey === "AUTO_IN_OUT" ? [...drivers.values()].slice(0, VEHICLE_OPTION_CAP) : [],
    vehicles: [...vehicles.values()].slice(0, VEHICLE_OPTION_CAP),
    purposes: [...purposes.values()].slice(0, VEHICLE_OPTION_CAP),
    people: [],
  };
}

// ──────────────────────────────────────────────────────────────
// Coolie books: a coolie goes out alone (CE / EM), coolie payments (CE), the day screen
// ──────────────────────────────────────────────────────────────

const COOLIE_OUT_ROLES = ["SECURITY", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN"] as const;
const COOLIE_PAY_ROLES = ["CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN"] as const;

/** Whole numbers only, each once, within the coolies of the record */
function cleanIndexes(v: unknown, count: number): number[] | null {
  if (!Array.isArray(v)) return null;
  const list = [...new Set(v.map(Number))];
  if (list.length === 0 || list.length > 500 || list.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) return null;
  return list;
}

/** Security (the book's gate access) or the estate logins (their books) */
async function coolieAccess(user: AuthUser, register: string): Promise<boolean> {
  if (!COOLIE_BOOKS.includes(register)) return false;
  if (user.role === "SECURITY") return (await getRegisterAccess(user)).canCreate(register);
  return checkerBooks(user.role).includes(register);
}

type CoolieRow = Record<string, unknown>;
const blankText = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim());

/**
 * Security / Civil Engineer / Estate Manager: mark one or more coolies Out now.
 * Out (a break: they can be marked In again) or, with final, Final Out (done for
 * the day: Left for the day, no more In). Who and when are kept on the coolie's
 * row and in the record history. A remark is required for a break by the estate logins.
 */
export async function markCoolieOut(entryId: string, indexes: unknown, remark: unknown, clientToken: string, final?: unknown) {
  const user = await requireRole(...COOLIE_OUT_ROLES);
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const isFinal = final === true;
  const note = cleanRemark(remark);
  if (!note && !isFinal && user.role !== "SECURITY") return { error: "Remark: enter why they go out now" };
  if (note.length > 200) return { error: "Remark: at most 200 characters" };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !(await coolieAccess(user, original.register))) return { error: "Record not found" };
      if (user.role !== "SECURITY" && !canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const list = Array.isArray(current.workers) ? (current.workers as CoolieRow[]) : [];
      const picked = cleanIndexes(indexes, list.length);
      if (!picked) return { error: "Choose the coolies first" };
      let data: RegisterData;
      if (!isFinal) {
        const checked = await validateCompletion(def, current, { groupMarks: { workers: picked }, workerRemark: note }, new Date(), user.name);
        if ("error" in checked) return { error: checked.error === "Nothing selected to record" ? "These coolies are already out" : checked.error };
        data = checked.data;
      } else {
        // Final Out: the Out time where there is none yet, and the row is marked final
        const time = istTimeNow(new Date());
        const rows = picked
          .filter((i) => list[i]?.final !== true)
          .map((i) => ({
            index: i,
            final: true,
            ...(blankText(list[i]?.outTime) ? { outTime: time, ...(note ? { outRemark: note } : {}), outBy: user.name } : {}),
          }));
        if (rows.length === 0) return { error: "These coolies have already left for the day" };
        data = { workers: rows } as unknown as RegisterData;
      }
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "COMPLETION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: data as Prisma.InputJsonValue,
          reason: note || (isFinal ? "Coolie final out" : "Coolie out"),
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true as const, duplicate: true };
    console.error("[markCoolieOut] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * A coolie marked Out comes back the same day (Mark In): the finished trip moves
 * into the row's trips list, the row's In is now and its Out is cleared (so the
 * inside check, counts and Out work as for any coolie inside). Saved as a correction.
 */
export async function markCoolieIn(entryId: string, indexes: unknown, remark: unknown, clientToken: string) {
  const user = await requireRole(...COOLIE_OUT_ROLES);
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const note = cleanRemark(remark);
  if (note.length > 200) return { error: "Remark: at most 200 characters" };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !(await coolieAccess(user, original.register))) return { error: "Record not found" };
      if (user.role !== "SECURITY" && !canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      if (!pendingActions(def, current).next) return { error: "This entry is already closed" };
      const list = Array.isArray(current.workers) ? (current.workers as CoolieRow[]) : [];
      const picked = cleanIndexes(indexes, list.length);
      if (!picked) return { error: "Choose the coolies first" };
      if (picked.some((i) => blankText(list[i]?.outTime))) return { error: "Some of these coolies are already inside" };
      if (picked.some((i) => list[i]?.final === true)) return { error: "Some of these coolies have left for the day" };
      // Not inside on another entry meanwhile
      const inside = await sirosInside();
      for (const i of picked) {
        const no = list[i]?.no !== undefined && list[i]?.no !== null ? String(list[i].no).trim() : "";
        if (no && inside.coolies.includes(coolieKey(coolieListOfRow(def.key, list[i]), no))) {
          return { error: `Coolie ${no} (${String(list[i].name ?? "")}) is already inside on another entry. Mark that entry Out first.` };
        }
      }
      const time = istTimeNow(new Date());
      const next = structuredClone(current) as RegisterData;
      const rows = next.workers as unknown as CoolieRow[];
      for (const i of picked) {
        const row = rows[i];
        const trip: CoolieRow = { in: row.inTime ?? null, out: row.outTime ?? null };
        if (!blankText(row.outRemark)) trip.outRemark = row.outRemark;
        if (!blankText(row.outBy)) trip.outBy = row.outBy;
        if (!blankText(row.inBy)) trip.inBy = row.inBy;
        row.trips = [...(Array.isArray(row.trips) ? (row.trips as unknown[]) : []), trip];
        row.inTime = time;
        row.inBy = user.name;
        row.outTime = null;
        delete row.outRemark;
        delete row.outBy;
      }
      // The correction holds the full state: older Out marks must not refill the cleared Out time
      next.reentry = true;
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "CORRECTION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: next as Prisma.InputJsonValue,
          searchText: buildSearchText(def, next),
          reason: note ? `Coolie back in - ${note}` : "Coolie back in",
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true as const, duplicate: true };
    console.error("[markCoolieIn] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * Security (and any login that may add to the book): more coolies / workers come for a
 * record that is already saved and still open. Stored as a COMPLETION supplement
 * { addRows: { <list>: [rows] } }, which effectiveData appends to the list (the saved
 * rows never change). A coolie already inside (here or on another entry) is refused.
 */
export async function addGroupRows(entryId: string, groupKey: unknown, rows: unknown, clientToken: string) {
  const user = await requireRole("SECURITY", "ADMIN");
  if (typeof entryId !== "string" || !entryId || typeof groupKey !== "string") return { error: "Record not found" };
  if (typeof clientToken !== "string" || !TOKEN_RE.test(clientToken)) return { error: "Invalid form. Reload the page." };
  if (await savedByToken(clientToken)) return { success: true as const, duplicate: true };
  const access = await getRegisterAccess(user);
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original) return { error: "Record not found" };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      if (!access.canCreate(def.key)) return { error: "You are not allowed to update this register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      if (!pendingActions(def, current).next) return { error: "This entry is already closed" };
      const checked = await validateAddedRows(def, groupKey, rows, new Date());
      if ("error" in checked) return { error: checked.error };
      const have = Array.isArray(current[groupKey]) ? (current[groupKey] as CoolieRow[]) : [];
      if (have.length + checked.rows.length > 500) return { error: "At most 500 on one record" };
      if (COOLIE_BOOKS.includes(def.key)) {
        const seen = new Set(have.filter((r) => !blankText(r.no)).map((r) => coolieKey(coolieListOfRow(def.key, r), String(r.no).trim())));
        for (const r of checked.rows) {
          const no = blankText(r.no) ? "" : String(r.no).trim();
          if (!no) continue;
          const key = coolieKey(coolieListOfRow(def.key, r), no);
          if (seen.has(key)) return { error: "A coolie you chose is already on this record" };
          seen.add(key);
        }
        const busy = await sirosAlreadyInside({ workers: checked.rows }, def.key, sirosInside());
        if (busy) return { error: busy };
      }
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "COMPLETION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: { addRows: { [groupKey]: checked.rows } } as unknown as Prisma.InputJsonValue,
          reason: groupKey === "workers" && COOLIE_BOOKS.includes(def.key) ? "Coolies added" : "Workers added",
          clientToken,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { success: true as const, duplicate: true };
    console.error("[addGroupRows] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * Final Out for the whole entry (Civil Engineer / Estate Manager / Admin): the
 * contractor's Out and every coolie still inside, as Security's entry Out records.
 * Safe to repeat: an entry already closed answers success without a second row.
 */
export async function closeCoolieEntry(entryId: string, remark?: unknown) {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  const note = cleanRemark(remark);
  if (note.length > 200) return { error: "Remark: at most 200 characters" };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !(await coolieAccess(user, original.register))) return { error: "Record not found" };
      if (user.role !== "SECURITY" && !canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      if (!pendingActions(def, current).next) return { success: true as const, register: def.key, already: true };
      const checked = await validateCompletion(def, current, { markMovement: true }, new Date(), user.name);
      if ("error" in checked) return { error: checked.error };
      await tx.registerEntry.create({
        data: {
          register: def.key,
          kind: "COMPLETION",
          parentId: original.id,
          entryDate: original.entryDate,
          data: checked.data as Prisma.InputJsonValue,
          reason: note || "Final out (all)",
          clientToken: `final-${original.id}-${Date.now().toString(36)}`,
          ...(await recorderSnapshot(user)),
        },
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res && !("already" in res)) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    console.error("[closeCoolieEntry] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * Civil Engineer: mark coolies paid for this entry's day (amount optional, how
 * it was paid, remark optional). One row per coolie, once per entry: a coolie
 * already paid is refused (the row's own token is unique too).
 */
export async function markCooliesPaid(entryId: string, indexes: unknown, input: { amount?: unknown; mode: unknown; remark?: unknown }) {
  const user = await requireRole(...COOLIE_PAY_ROLES);
  if (typeof entryId !== "string" || !entryId) return { error: "Record not found" };
  const rawAmount = typeof input?.amount === "string" ? input.amount.replace(/[,\s₹]/g, "") : input?.amount;
  let amount: number | null = null;
  if (rawAmount !== undefined && rawAmount !== null && rawAmount !== "") {
    amount = Number(rawAmount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 10_000_000) return { error: "Amount: enter a valid amount" };
  }
  const mode = typeof input?.mode === "string" ? input.mode : "";
  if (!(BILL_PAY_MODES as readonly string[]).includes(mode)) return { error: "Mode: choose how it was paid" };
  const note = cleanRemark(input?.remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !COOLIE_BOOKS.includes(original.register) || !checkerBooks(user.role).includes(original.register)) return { error: "Record not found" };
      if (!canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const workers = Array.isArray(current.workers) ? (current.workers as Record<string, unknown>[]) : [];
      const picked = cleanIndexes(indexes, workers.length);
      if (!picked) return { error: "Choose the coolies first" };
      const paid = coolieSupplementPayments(original.supplements);
      if (picked.some((i) => paid.has(i))) return { error: "Some of these coolies are already marked paid" };
      const who = await recorderSnapshot(user);
      const day = istDateString(original.entryDate);
      await tx.registerEntry.createMany({
        data: picked.map((i) => ({
          register: def.key,
          kind: PAYMENT_KIND,
          parentId: original.id,
          entryDate: original.entryDate,
          data: {
            group: "workers",
            index: i,
            no: workers[i]?.no ?? null,
            list: coolieListOfRow(def.key, workers[i]),
            amount,
            mode,
            remark: note || null,
            date: day,
          } as Prisma.InputJsonValue,
          reason: note ? `Coolie paid - ${note}` : "Coolie paid",
          // Once per coolie per entry (the database refuses a second one)
          clientToken: `pay-${original.id}-${i}`,
          ...who,
        })),
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    if (err?.code === "P2002") return { error: "Some of these coolies are already marked paid" };
    console.error("[markCooliesPaid] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * Estate home "Mark all coolies paid": every coolie not paid yet (last 60 days) in the coolie books
 * this login pays, with one mode and remark and no amount (amounts are added later in each record).
 * preview: only how many (for the confirm). Already-paid coolies are skipped (one row per coolie).
 */
export async function payAllCoolies(input: { mode?: unknown; remark?: unknown; preview?: boolean }): Promise<{ success: true; count: number; records: number } | { error: string }> {
  const user = await requireRole(...COOLIE_PAY_ROLES);
  const books = COOLIE_BOOKS.filter((k) => estateActBooks(user.role).includes(k));
  if (!books.length) return { success: true, count: 0, records: 0 };
  const since = istDateToInstant(istDateString(new Date(Date.now() - (COOLIE_ALL_DAYS - 1) * 86_400_000)));
  const entries = await prisma.registerEntry.findMany({
    where: { register: { in: books }, kind: "ORIGINAL", entryDate: { gte: since } },
    orderBy: { entryDate: "desc" },
    take: COOLIE_DAY_ENTRIES,
    select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
  });
  const defs = new Map<string, EntryRegister | null>();
  const todo: { entry: (typeof entries)[number]; def: EntryRegister; workers: Record<string, unknown>[]; indexes: number[] }[] = [];
  for (const e of entries) {
    if (!defs.has(e.register)) defs.set(e.register, (await getEntryRegister(e.register)) ?? null);
    const def = defs.get(e.register);
    if (!def) continue;
    const current = effectiveData(def, (e.data ?? {}) as RegisterData, e.supplements);
    const workers = Array.isArray(current.workers) ? (current.workers as Record<string, unknown>[]) : [];
    const paid = coolieSupplementPayments(e.supplements);
    // Not paid yet, and gone (Out or Left for the day): coolies still inside are skipped
    const stillInside = (w: Record<string, unknown> | undefined) => w?.final !== true && (w?.outTime === null || w?.outTime === undefined || w?.outTime === "");
    const indexes = workers.map((_, i) => i).filter((i) => !paid.has(i) && !stillInside(workers[i]));
    if (indexes.length) todo.push({ entry: e, def, workers, indexes });
  }
  const count = todo.reduce((n, x) => n + x.indexes.length, 0);
  if (input?.preview || count === 0) return { success: true, count, records: todo.length };
  const mode = typeof input?.mode === "string" ? input.mode : "";
  if (!(BILL_PAY_MODES as readonly string[]).includes(mode)) return { error: "Mode: choose how it was paid" };
  const note = cleanRemark(input?.remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  const who = await recorderSnapshot(user);
  try {
    const res = await prisma.registerEntry.createMany({
      data: todo.flatMap(({ entry, def, workers, indexes }) =>
        indexes.map((i) => ({
          register: def.key,
          kind: PAYMENT_KIND,
          parentId: entry.id,
          entryDate: entry.entryDate,
          data: {
            group: "workers",
            index: i,
            no: workers[i]?.no ?? null,
            list: coolieListOfRow(def.key, workers[i]),
            amount: null,
            mode,
            remark: note || null,
            date: istDateString(entry.entryDate),
            all: true,
          } as Prisma.InputJsonValue,
          reason: note ? `Coolie paid (Mark all paid) - ${note}` : "Coolie paid (Mark all paid)",
          // The same once-per-coolie token as a single payment: never paid twice
          clientToken: `pay-${entry.id}-${i}`,
          ...who,
        }))
      ),
      skipDuplicates: true,
    });
    notifyLive(...new Set(todo.map((x) => `reg:${x.def.key}`)), "estate");
    return { success: true, count: res.count, records: todo.length };
  } catch (err: any) {
    console.error("[payAllCoolies] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

/**
 * Civil Engineer: add or change the amount of coolies already marked paid (e.g. after "Mark all
 * paid"). The payment stays as it was; each change is its own row (who / when), the newest counts.
 */
export async function setCoolieAmount(entryId: string, indexes: unknown, input: { amount?: unknown; remark?: unknown }) {
  const user = await requireRole(...COOLIE_PAY_ROLES);
  if (typeof entryId !== "string" || !/^[0-9a-f-]{36}$/i.test(entryId)) return { error: "Record not found" };
  const raw = typeof input?.amount === "string" ? input.amount.replace(/[,\s₹]/g, "") : input?.amount;
  const amount = Number(raw);
  if (raw === undefined || raw === null || raw === "" || !Number.isInteger(amount) || amount <= 0 || amount > 10_000_000) return { error: "Amount: enter a valid amount" };
  const note = cleanRemark(input?.remark);
  if (note.length > 300) return { error: "Remark: at most 300 characters" };
  try {
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"register-entry:" + entryId}))`;
      const original = await tx.registerEntry.findFirst({
        where: { id: entryId, kind: "ORIGINAL" },
        select: { id: true, register: true, data: true, entryDate: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
      });
      if (!original || !COOLIE_BOOKS.includes(original.register) || !checkerBooks(user.role).includes(original.register)) return { error: "Record not found" };
      if (!canEstateAct(user.role, original.register)) return { error: CE_ONLY_ERROR };
      const def = await getEntryRegister(original.register, tx);
      if (!def) return { error: "Unknown register" };
      const current = effectiveData(def, original.data as RegisterData, original.supplements);
      const workers = Array.isArray(current.workers) ? (current.workers as Record<string, unknown>[]) : [];
      const picked = cleanIndexes(indexes, workers.length);
      if (!picked) return { error: "Choose the coolies first" };
      const paid = coolieSupplementPayments(original.supplements);
      if (picked.some((i) => !paid.has(i))) return { error: "Mark these coolies paid first" };
      const who = await recorderSnapshot(user);
      const stamp = Date.now();
      await tx.registerEntry.createMany({
        data: picked.map((i) => ({
          register: def.key,
          kind: PAYMENT_EDIT_KIND,
          parentId: original.id,
          entryDate: original.entryDate,
          data: { group: "workers", index: i, amount, remark: note || null } as Prisma.InputJsonValue,
          reason: note ? `Coolie amount ₹${amount} - ${note}` : `Coolie amount ₹${amount}`,
          clientToken: `payedit-${original.id}-${i}-${stamp}`,
          ...who,
        })),
      });
      return { success: true as const, register: def.key };
    });
    if ("success" in res) revalidateRegisters(res.register);
    return res;
  } catch (err: any) {
    console.error("[setCoolieAmount] failed:", err?.message);
    return { error: "Could not save. Please try again." };
  }
}

export type CoolieDayRow = {
  entryId: string;
  /** The entry's day (YYYY-MM-DD, IST) */
  date: string;
  book: string;
  index: number;
  no: string | null;
  list: "SIROS" | "COLLEGE";
  name: string;
  contractor: string | null;
  inTime: string | null;
  outTime: string | null;
  /** The entry is not closed (Out / In / Final Out still possible) */
  open: boolean;
  /** Left for the day (Final Out): cannot be marked In again */
  final: boolean;
  /** Earlier trips of the day (came back in): in / out times */
  trips: { in: string | null; out: string | null }[];
  paid: { amount: number | null; mode: string; by: string; at: string } | null;
  /** The record has been verified */
  verified: boolean;
};
export type CoolieGroup = {
  entryId: string;
  date: string;
  book: string;
  contractor: string | null;
  workFor: string | null;
  work: string | null;
  phone: string | null;
  inTime: string | null;
  outTime: string | null;
  open: boolean;
  verified: boolean;
};
export type CoolieDay =
  | {
      success: true;
      /** The day, or "" for all dates (the last 60 days) */
      date: string;
      /** Per book: coolies that day and how many are paid */
      books: Record<string, { total: number; paid: number }>;
      rows: CoolieDayRow[];
      /** One per record (a contractor's group): what the group came for (the list shows groups) */
      groups: CoolieGroup[];
      /** True when the day had more entries than were read */
      cut: boolean;
    }
  | { error: string };

const COOLIE_DAY_ENTRIES = 300;
/** "All dates": how far back the Coolie payments list reaches */
const COOLIE_ALL_DAYS = 60;

/**
 * "Coolie payments" screen: every coolie of one day (both books) with paid or
 * not. One read of that day's coolie entries; the browser filters and pages.
 */
export async function getCoolieDay(dateParam?: string): Promise<CoolieDay> {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const books = COOLIE_BOOKS.filter((k) => checkerBooks(user.role).includes(k));
  // "" = all dates: the last 60 days, newest first
  const all = dateParam === "";
  const day = istDayRangeFromParam(all ? undefined : dateParam);
  const start = all ? new Date(day.start.getTime() - (COOLIE_ALL_DAYS - 1) * 86_400_000) : day.start;
  const end = day.end;
  const dateStr = all ? "" : day.dateStr;
  const rows = await prisma.registerEntry.findMany({
    where: { register: { in: books }, kind: "ORIGINAL", entryDate: { gte: start, lt: end } },
    orderBy: all ? [{ entryDate: "desc" }, { createdAt: "desc" }] : { createdAt: "asc" },
    take: COOLIE_DAY_ENTRIES + 1,
    select: {
      id: true,
      register: true,
      data: true,
      entryDate: true,
      supplements: { select: { kind: true, data: true, createdAt: true, recordedByName: true } },
    },
  });
  const cut = rows.length > COOLIE_DAY_ENTRIES;
  const summary: Record<string, { total: number; paid: number }> = Object.fromEntries(books.map((k) => [k, { total: 0, paid: 0 }]));
  const out: CoolieDayRow[] = [];
  const groups: CoolieGroup[] = [];
  for (const r of rows.slice(0, COOLIE_DAY_ENTRIES)) {
    const def = REGISTER_BY_KEY[r.register as RegisterKey];
    if (!def || !isEntryRegister(def)) continue;
    const current = effectiveData(def, (r.data ?? {}) as RegisterData, r.supplements);
    const payments = coolieSupplementPayments(r.supplements);
    const workers = Array.isArray(current.workers) ? (current.workers as Record<string, unknown>[]) : [];
    const open = !!pendingActions(def, current).next;
    const verified = r.supplements.some((s) => s.kind === "VERIFICATION");
    const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    groups.push({
      entryId: r.id,
      date: istDateString(r.entryDate),
      book: r.register,
      contractor: text(current.contractorName),
      workFor: mergedValueOf(r.register, current) || null,
      work: text(current.workDetails),
      phone: text(current.phone),
      inTime: text(current.contractorIn),
      outTime: text(current.contractorOut),
      open,
      verified,
    });
    workers.forEach((w, i) => {
      const p = payments.get(i);
      summary[r.register].total++;
      if (p) summary[r.register].paid++;
      out.push({
        entryId: r.id,
        date: istDateString(r.entryDate),
        book: r.register,
        index: i,
        no: w.no === undefined || w.no === null || w.no === "" ? null : String(w.no),
        list: coolieListOfRow(r.register, w),
        name: text(w.name) ?? `${i + 1}`,
        contractor: text(current.contractorName),
        inTime: text(w.inTime),
        outTime: text(w.outTime),
        open,
        final: w.final === true,
        trips: (Array.isArray(w.trips) ? (w.trips as Record<string, unknown>[]) : []).map((x) => ({ in: text(x?.in), out: text(x?.out) })),
        paid: p ? { amount: p.amount, mode: p.mode, by: p.by, at: p.at } : null,
        verified,
      });
    });
  }
  return { success: true, date: dateStr, books: summary, rows: out, groups, cut };
}

export type CoolieReminders = { success: true; unpaid: number; unverified: number; /** The book with most unverified entries */ unverifiedBook: string | null } | { error: string };

/**
 * Reminders for earlier days (before today, within the last 60 days): coolies not
 * paid yet (Civil Engineer / Admin) and coolie entries not verified. Two cheap reads.
 */
export async function getCoolieReminders(): Promise<CoolieReminders> {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const books = COOLIE_BOOKS.filter((k) => estateActBooks(user.role).includes(k));
  const today = istDateToInstant(istDateString());
  const since = new Date(today.getTime() - (COOLIE_ALL_DAYS - 1) * 86_400_000);
  const earlier = { register: { in: books }, kind: "ORIGINAL", entryDate: { gte: since, lt: today } };
  const canPay = user.role === "CIVIL_ENGINEER" || user.role === "CIVIL_SUPERVISOR" || user.role === "ADMIN";
  const [unverified, entries] = await Promise.all([
    prisma.registerEntry.groupBy({ by: ["register"], where: { ...earlier, supplements: { none: { kind: "VERIFICATION" } } }, _count: { _all: true } }),
    canPay
      ? prisma.registerEntry.findMany({
          where: earlier,
          take: COOLIE_DAY_ENTRIES,
          orderBy: { entryDate: "desc" },
          select: { data: true, _count: { select: { supplements: { where: { kind: PAYMENT_KIND } } } } },
        })
      : Promise.resolve([]),
  ]);
  let unpaid = 0;
  for (const e of entries) {
    const w = (e.data as Record<string, unknown> | null)?.workers;
    unpaid += Math.max(0, (Array.isArray(w) ? w.length : 0) - e._count.supplements);
  }
  const top = [...unverified].sort((a, b) => b._count._all - a._count._all)[0];
  return { success: true, unpaid, unverified: unverified.reduce((n, g) => n + g._count._all, 0), unverifiedBook: top?.register ?? null };
}

export type EstateReminders =
  | {
      success: true;
      bills: { none: number; unpaid: number; noneEarlier: number; unpaidEarlier: number };
      vehicles: { photoDue: number; overdueNow: number; unpaid: number; unpaidEarlier: number; notStarted: number };
      coolies: { unpaidEarlier: number; unpaidToday: number };
    }
  | { error: string };

/**
 * Reminder counts for the estate tiles and the sidebar badges, in one call (three
 * cheap reads at once). Role-aware: only the books this login acts on are counted
 * (the Estate Manager gets nothing from the Civil Engineer's books).
 */
export async function getEstateReminders(): Promise<EstateReminders> {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN");
  const acts = estateActBooks(user.role);
  const todayStr = istDateString();
  const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const bills = { none: 0, unpaid: 0, noneEarlier: 0, unpaidEarlier: 0 };
  const vehicles = { photoDue: 0, overdueNow: 0, unpaid: 0, unpaidEarlier: 0, notStarted: 0 };
  const coolies = { unpaidEarlier: 0, unpaidToday: 0 };

  const billBooks = BILL_BOOKS.filter((k) => acts.includes(k));
  const canVehicles = acts.includes(VEHICLE_BOOK);
  const coolieBooks = user.role === "ESTATE_MANAGER" ? [] : COOLIE_BOOKS.filter((k) => acts.includes(k));
  const today = istDateToInstant(todayStr);
  const [billRows, vehicleDef, vehicleRows, coolieRows] = await Promise.all([
    billBooks.length
      ? prisma.registerEntry.findMany({
          where: { register: { in: billBooks }, kind: "ORIGINAL", createdAt: { gte: new Date(Date.now() - BILL_LOOKBACK_DAYS * 86_400_000) } },
          orderBy: { createdAt: "desc" },
          take: BILL_SCAN_CAP,
          select: { entryDate: true, data: true, supplements: { where: { kind: "CORRECTION" }, orderBy: { createdAt: "desc" }, take: 1, select: { data: true } } },
        })
      : [],
    canVehicles ? getEntryRegister(VEHICLE_BOOK) : null,
    canVehicles
      ? prisma.registerEntry.findMany({
          where: { register: VEHICLE_BOOK, kind: "ORIGINAL", createdAt: { gte: new Date(Date.now() - VEHICLE_LOOKBACK_DAYS * 86_400_000) } },
          orderBy: { createdAt: "desc" },
          take: VEHICLE_SCAN_CAP,
          select: { entryDate: true, createdAt: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
        })
      : [],
    coolieBooks.length
      ? prisma.registerEntry.findMany({
          where: { register: { in: coolieBooks }, kind: "ORIGINAL", entryDate: { gte: new Date(today.getTime() - (COOLIE_ALL_DAYS - 1) * 86_400_000) } },
          take: COOLIE_DAY_ENTRIES,
          orderBy: { entryDate: "desc" },
          select: { entryDate: true, data: true, _count: { select: { supplements: { where: { kind: PAYMENT_KIND } } } } },
        })
      : [],
  ]);

  for (const r of billRows) {
    const cur = ((r.supplements[0]?.data ?? r.data) ?? {}) as Record<string, unknown>;
    const st = billStateOf(cur);
    if (st === "PAID" || (st === "NONE" && cur.noBill !== true)) continue;
    const earlier = dayOf(r.entryDate) < todayStr;
    if (st === "NONE") {
      bills.none++;
      if (earlier) bills.noneEarlier++;
    } else {
      bills.unpaid++;
      if (earlier) bills.unpaidEarlier++;
    }
  }
  if (vehicleDef) {
    const now = Date.now();
    for (const r of vehicleRows) {
      const current = effectiveData(vehicleDef, r.data as RegisterData, r.supplements);
      const src = vehicleSourceOf(r.entryDate, current, r.supplements, r.createdAt);
      const state = vehicleState(src, vehicleEventsOf(r.supplements), now);
      if (!state) continue;
      if (state.endAt === null) {
        if (state.waiting) vehicles.notStarted++;
        if (state.missing.length) vehicles.photoDue++;
        if (state.missingInfo.some((m) => m.overdue)) vehicles.overdueNow++;
      } else if (!state.paid && state.started) {
        vehicles.unpaid++;
        if (src.entryDay < todayStr) vehicles.unpaidEarlier++;
      }
    }
  }
  for (const e of coolieRows) {
    const w = (e.data as Record<string, unknown> | null)?.workers;
    const n = Math.max(0, (Array.isArray(w) ? w.length : 0) - e._count.supplements);
    if (dayOf(e.entryDate) < todayStr) coolies.unpaidEarlier += n;
    else coolies.unpaidToday += n;
  }
  return { success: true, bills, vehicles, coolies };
}
