"use server";

import { Role } from "@prisma/client";
import { passChangeStep } from "@/lib/db/pass-change";
import { getAdminMonitorCounts } from "@/lib/dashboard/admin-monitor";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";
import { checkRateLimit } from "@/lib/auth/rate-limiter";
import { clearRoleLine } from "@/lib/auth/titles";
import { signOutEverywhere } from "@/lib/auth/sign-out-all";
import { clearDisabledInfo, readDisabledInfo, writeDisabledInfo } from "@/lib/auth/disabled-info";
import { notifyTopic } from "@/lib/realtime/notify";
import { personalTopic, SIGN_OUT_TOPIC } from "@/lib/realtime/topics";
import { requireRole, getAuthUser, invalidateProfileCache } from "@/lib/auth/helpers";
import {
  createUserSchema,
  createGateSchema,
  updateGateSchema,
  staffStudentUpdateSchema,
  adminStudentUpdateSchema,
  adminUserUpdateSchema,
  MAX_MENTORS,
} from "@/lib/validation/schemas";
import { getStaffScope, canAccessStudent, canViewProfile } from "@/lib/auth/scope";
import { istDayRangeFromParam, istStartOfDay } from "@/lib/time/ist";
import { studentsOutWhere } from "@/lib/dashboard/admin-monitor";
import {
  NEWEST_FIRST,
  containsText,
  pageMerged,
  pageOf as activityPageOf,
  pageSizeOf as activityPageSizeOf,
  textOf as activityTextOf,
} from "@/lib/activity/paged";
import { getSyncReport, reconcilePortalWithLogins, deleteLoginWithoutPortal } from "@/lib/accounts/sync";
import { deanTitle } from "@/lib/auth/titles";
import { getDepartmentVariants, listedDepartmentCode } from "@/lib/constants";
import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { MAX_CODE_TRIES } from "@/lib/visits/passes";
import { notifyApprovers } from "@/lib/realtime/notify";
import { DEAN_APPROVES_WHERE, PRINCIPAL_APPROVES, PRINCIPAL_APPROVES_WHERE, deanCanApprove, principalCanApprove } from "@/server/approvable-scope";
import { studyProblem } from "@/server/actions/promotion";
import { fillMovementPeople } from "@/lib/people";
import { everyWord, phoneWords } from "@/lib/search/words";
import { PARENT_FIELDS, PARENT_SELECT, cleanParentDetails, parentDetailsProblem } from "@/lib/students/parents";
import { notifyStudentEditedByHod, notifyStudentPasswordChanged, notifyRoleChanged, notifyDepartmentHods, notifyAccountStatusChanged } from "@/lib/notifications/account-events";
import { isMentorRole } from "@/lib/permissions/mentor";

// In-memory caches to make frequent admin dashboard, gates, and user navigation blazing fast
// No in-memory copies of lists here: the portal runs on several server
// instances at once, and a copy kept by one is not cleared by a change made
// on another — a deleted user would come back on the next reload. These
// queries take milliseconds; the browser screens avoid repeat requests.

/**
 * Mentors (1 to 5 faculty) for a student. Reads the new list (`mentorIds`) or the
 * older single field; undefined = nothing sent (keep the mentors as they are).
 */
function mentorIdsSent(list: unknown, single: unknown): string[] | undefined {
  if (Array.isArray(list)) return Array.from(new Set(list.filter((x): x is string => typeof x === "string" && !!x)));
  if (typeof single === "string") return single ? [single] : [];
  return undefined;
}

/** Every mentor must exist and be an active faculty / HOD login; an HOD may add only faculty of their own department (ones already assigned may stay). */
async function mentorsProblem(ids: string[], scope: Awaited<ReturnType<typeof getStaffScope>>, currentIds: string[]): Promise<string | null> {
  if (ids.length > MAX_MENTORS) return `A student can have at most ${MAX_MENTORS} mentors`;
  if (ids.length === 0) return null;
  const found = await prisma.faculty.findMany({ where: { id: { in: ids } }, select: { id: true, department: true, profile: { select: { role: true, active: true } } } });
  if (found.length !== ids.length) return "Selected faculty does not exist";
  for (const f of found) {
    if (!isMentorRole(f.profile.role)) return "A mentor must be a faculty member, HOD, Dean or Director";
    if (!f.profile.active && !currentIds.includes(f.id)) return "A mentor must be an active account";
  }
  if (scope.kind === "FACULTY_ADMIN") {
    for (const f of found) {
      if (currentIds.includes(f.id)) continue;
      if (!getDepartmentVariants(f.department).some((d) => scope.deptVariants.includes(d))) return "You can assign faculty from your own department only.";
    }
  }
  return null;
}

/** Makes the student's mentor rows match `ids` (removed ones deleted, new ones created); facultyId keeps the first. */
function mentorWrites(studentId: string, ids: string[], currentIds: string[]) {
  const removed = currentIds.filter((c) => !ids.includes(c));
  const added = ids.filter((i) => !currentIds.includes(i));
  return [
    ...(removed.length ? [prisma.studentMentor.deleteMany({ where: { studentId, facultyId: { in: removed } } })] : []),
    ...(added.length ? [prisma.studentMentor.createMany({ data: added.map((facultyId) => ({ studentId, facultyId })), skipDuplicates: true })] : []),
    prisma.student.update({ where: { id: studentId }, data: { facultyId: ids[0] ?? null } }),
  ];
}

/** After an admin change: signed-in details (role, active) are read fresh on this instance. */
function clearAdminCaches() {
  invalidateProfileCache();
}

const CACHE_CLEARING_ROLES: string[] = ["ADMIN", "SECURITY", "FACULTY_ADMIN", "WARDEN", "DEAN", "DIRECTOR", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR"];

export async function invalidateAdminCaches() {
  // Exported from a "use server" module, so it is callable from the browser:
  // only staff may trigger it (students and faculty cannot force cache-wide reloads).
  const caller = await getAuthUser();
  if (!caller || !CACHE_CLEARING_ROLES.includes(caller.role)) return;
  clearAdminCaches();
}


// Use service role client for admin user creation
function getAdminSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/**
 * Admin creates a new user account
 */
/** Employee ID as typed, trimmed and in capitals (like roll numbers), or "" */
const empIdOf = (formData: FormData) => String(formData.get("employeeId") ?? "").trim().toUpperCase().slice(0, 50);

export async function createUser(formData: FormData) {
  await requireRole("ADMIN");

  const raw = {
    name: (formData.get("name") as string) || "",
    email: (formData.get("email") as string) || "",
    password: (formData.get("password") as string) || "",
    role: (formData.get("role") as string) || "",
    phone: (formData.get("phone") as string) || "",
    studentRoll: (formData.get("studentRoll") as string) || "",
    department: (formData.get("department") as string) || "",
    course: (formData.get("course") as string) || "",
    year: formData.get("year") ? Number(formData.get("year")) : undefined,
    section: (formData.get("section") as string) || "",
    studentType: (formData.get("studentType") as string) || undefined,
    hostelType: (formData.get("hostelType") as string) || undefined,
    roomNumber: (formData.get("roomNumber") as string) || "",
    hostelBlock: (formData.get("hostelBlock") as string) || "",
    designation: (formData.get("designation") as string) || "",
    wardenHostelBlock: (formData.get("wardenHostelBlock") as string) || "",
    ...Object.fromEntries(PARENT_FIELDS.map((k) => [k, (formData.get(k) as string) || ""])),
    // Mentors: repeated "mentorIds" entries (the older single "assignedFacultyId" still works)
    mentorIds: mentorIdsSent(
      formData.getAll("mentorIds").map(String).filter(Boolean),
      formData.get("assignedFacultyId") ?? undefined
    ) ?? [],
  };

  const parsed = createUserSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  // Deans are "Dean of <area>"; Directors carry a title such as "Managing Director"
  const deanOf = ((formData.get("deanOf") as string) || "").trim();
  if (parsed.data.role === "DEAN" && !deanOf) return { error: "Enter what the Dean is in charge of (Dean of …)" };
  if (parsed.data.role === "DEAN" && deanOf.length > 80) return { error: "Dean of … is too long" };
  if (parsed.data.role === "DIRECTOR" && !parsed.data.designation?.trim()) return { error: "Enter the Director’s title, e.g. Managing Director" };

  // "Head Security" is a Security account that can also take staff attendance
  const isHeadSecurity = parsed.data.role === "HEAD_SECURITY";
  const data = { ...parsed.data, role: isHeadSecurity ? ("SECURITY" as const) : parsed.data.role };
  // Students: the department must be one from the list (stored as its code, e.g. "CSE")
  if (data.role === "STUDENT") {
    const code = listedDepartmentCode(data.department);
    if (!code) return { error: "Choose the student's department from the list." };
    data.department = code;
    // Course and year must fit together
    const study = await studyProblem(data.course || null, data.year ?? null);
    if (study) return { error: study };
    // A new student needs a parent (name + mobile) and the home address
    const parentProblem = parentDetailsProblem(data, true);
    if (parentProblem) return { error: parentProblem };
  }

  // Explicitly validate uniqueness before hitting Auth
  const existingEmail = await prisma.profile.findUnique({
    where: { email: data.email },
  });
  if (existingEmail) {
    return { error: `Email ${data.email} is already registered.` };
  }

  if (data.role === "STUDENT" && data.studentRoll) {
    const existingRoll = await prisma.student.findUnique({
      where: { studentRoll: data.studentRoll },
    });
    if (existingRoll) {
      return { error: `Roll number ${data.studentRoll} is already registered.` };
    }
  }

  // Create Supabase Auth user
  const adminSupabase = getAdminSupabase();
  const { data: authData, error: authError } =
    await adminSupabase.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      // Same name on the login as on the portal account
      user_metadata: { name: data.name, full_name: data.name, display_name: data.name, phone: data.phone || null },
    });

  if (authError) {
    return { error: `Auth error: ${authError.message}` };
  }

  const mentorIds = data.role === "STUDENT" ? ((parsed.data as { mentorIds?: string[] }).mentorIds ?? []) : [];
  const assignedWardenId = ((formData.get("assignedWardenId") as string) || "").trim();
  const assignedGateId = ((formData.get("assignedGateId") as string) || "").trim();

  try {
    {
      const problem = await mentorsProblem(mentorIds, { kind: "ADMIN" }, []);
      if (problem) throw new Error(problem);
    }
    if (assignedWardenId && !(await prisma.warden.findUnique({ where: { id: assignedWardenId }, select: { id: true } }))) {
      throw new Error("Selected warden does not exist");
    }
    if (assignedGateId && !(await prisma.gate.findUnique({ where: { id: assignedGateId }, select: { id: true } }))) {
      throw new Error("Selected gate does not exist");
    }

    // Profile + role-specific record are created atomically
    await prisma.$transaction(async (prisma) => {
    const profile = await prisma.profile.create({
      data: {
        userId: authData.user.id,
        role: data.role as any,
        name: data.name,
        email: data.email,
        phone: data.phone || null,
        // Faculty-type accounts keep their designation on the faculty record; the rest here
        ...(["WARDEN", "SECURITY", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR", "ADMIN"].includes(data.role)
          ? { designation: data.designation?.trim() || null }
          : {}),
      },
    });

    // Create role-specific record
    switch (data.role) {
      case "STUDENT": {
        const wardenId = assignedWardenId;
        await prisma.student.create({
          data: {
            profileId: profile.id,
            studentRoll: data.studentRoll || `STU-${Date.now()}`,
            department: data.department || null,
            course: data.course || null,
            year: data.year || null,
            semester: null,
            section: data.section || null,
            studentType: (data.studentType as any) || "DAY_SCHOLAR",
            hostelType: data.studentType === "HOSTELLER" ? data.hostelType || null : null,
            facultyId: mentorIds[0] || null,
            mentors: { create: mentorIds.map((facultyId) => ({ facultyId })) },
            // Hostel details only for hostellers
            wardenId: data.studentType === "HOSTELLER" ? wardenId || null : null,
            roomNumber: data.studentType === "HOSTELLER" ? data.roomNumber || null : null,
            hostelBlock: data.studentType === "HOSTELLER" ? data.hostelBlock || null : null,
            ...cleanParentDetails(data),
          },
        });
        break;
      }
      case "FACULTY":
        await prisma.faculty.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || null,
            department: data.department || null,
            designation: data.designation || null,
          },
        });
        break;
      case "FACULTY_ADMIN":
        await prisma.faculty.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || `HOD-${Date.now().toString().slice(-4)}`,
            department: data.department || null,
            designation: data.designation || "Head of Department",
            maxApprovals: 50,
          },
        });
        break;
      case "DIRECTOR":
        await prisma.faculty.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || `DIR-${Date.now().toString().slice(-4)}`,
            department: data.department || "All Departments",
            designation: data.designation?.trim() || "Director",
            maxApprovals: 999,
          },
        });
        break;
      case "DEAN":
        await prisma.faculty.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || `DEAN-${Date.now().toString().slice(-4)}`,
            department: data.department || "All Departments",
            designation: deanOf ? deanTitle(deanOf) : "Dean",
            // Exactly one Dean approves faculty passes (the Admin picks): a new Dean only when nobody does yet
            maxApprovals: (await prisma.faculty.count({ where: { ...DEAN_APPROVES_WHERE, profile: { role: "DEAN", active: true } } })) > 0 ? 0 : 999,
          },
        });
        break;
      case "WARDEN":
        await prisma.warden.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || null,
            hostelBlock: data.wardenHostelBlock || null,
          },
        });
        break;
      case "SECURITY":
        await prisma.securityStaff.create({
          data: {
            profileId: profile.id,
            employeeId: empIdOf(formData) || null,
            gateId: assignedGateId || null,
            isHead: isHeadSecurity,
          },
        });
        break;
    }
    });

    clearAdminCaches();
    revalidatePath("/admin/users");
    return { success: true };
  } catch (error: any) {
    // Roll back the auth user if the database records could not be created
    await adminSupabase.auth.admin.deleteUser(authData.user.id).catch(() => {});
    console.error("[createUser] failed:", error?.code, error?.message);
    if (error?.code === "P2002") return { error: "Email, roll number or employee ID is already in use." };
    if (/invalid input value for enum/i.test(String(error?.message))) {
      return { error: "This role is not set up in the database yet. Run `npx prisma db push`, then try again." };
    }
    return { error: error?.message?.startsWith("Selected") ? error.message : "Failed to create user record" };
  }
}

/**
 * Who may switch this account on / off (null = allowed, otherwise the reason).
 * - Admin: any account except their own.
 * - HOD: students of their department (as before) and FACULTY of their own department.
 * - Dean / Director: faculty, HODs and students (never another Dean, Director or Admin).
 */
async function accountSwitchProblem(
  user: { role: string; userId: string; profileId: string },
  profile: { role: string; userId: string; id?: string; faculty: { department: string | null } | null },
  profileId: string
): Promise<string | null> {
  if (profile.userId === user.userId) return "You can't disable your own account";
  if (user.role === "ADMIN") return null;
  if (user.role === "FACULTY_ADMIN") {
    const scope = await getStaffScope(user as any);
    if (profile.role === "STUDENT") {
      return (await canViewProfile(scope, profileId)) ? null : "This student is not in your department";
    }
    if (profile.role !== "FACULTY") return "You can enable or disable students and faculty only";
    if (scope.kind !== "FACULTY_ADMIN" || !getDepartmentVariants(profile.faculty?.department).some((d) => scope.deptVariants.includes(d))) {
      return "This faculty member is not in your department";
    }
    return null;
  }
  if (user.role === "DEAN" || user.role === "DIRECTOR") {
    return ["FACULTY", "FACULTY_ADMIN", "STUDENT"].includes(profile.role) ? null : "You can enable or disable faculty, HODs and students only";
  }
  return "Not allowed";
}

/**
 * Enables / disables a login (see accountSwitchProblem for who may).
 * Disabling needs a reason (2-300 characters): it is kept with who and when (login metadata), the
 * person's sessions end, and the Admins (and a faculty member's HODs) are told. Enabling takes an
 * optional short reason (told to the same people, not kept).
 */
export async function toggleUserActive(profileId: string, reason?: string) {
  const user = await requireRole("ADMIN", "FACULTY_ADMIN", "DEAN", "DIRECTOR");
  if (typeof profileId !== "string" || !profileId) return { error: "User not found" };

  const profile = await prisma.profile.findUnique({
    where: { id: profileId },
    select: { id: true, name: true, active: true, role: true, userId: true, faculty: { select: { id: true, department: true } } },
  });

  if (!profile) return { error: "User not found" };

  const problem = await accountSwitchProblem(user, profile, profileId);
  if (problem) return { error: problem };

  const nextActive = !profile.active;
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length > 300) return { error: "The reason is too long (300 characters at most)." };
  if (!nextActive && why.length < 2) return { error: "Enter the reason for disabling this account." };

  // Ban/unban in Supabase Auth too, so a deactivated user cannot sign in or refresh a session.
  const { error: authError } = await getAdminSupabase().auth.admin.updateUserById(profile.userId, {
    ban_duration: nextActive ? "none" : "876000h",
  });
  if (authError) return { error: "Failed to update sign-in access: " + authError.message };

  await prisma.profile.update({
    where: { id: profileId },
    data: { active: nextActive },
  });

  try {
    if (nextActive) {
      await clearDisabledInfo(profile.userId);
    } else {
      await writeDisabledInfo(profile.userId, { name: user.name, role: user.role }, why);
      // Their open sessions end at once (not after up to an hour)
      await signOutEverywhere(profile.userId, { name: user.name, role: "Account disabled" });
      notifyTopic(personalTopic(profile.userId), SIGN_OUT_TOPIC);
    }
  } catch (err: any) {
    console.warn("[toggleUserActive] reason / sign-out not saved:", err?.message);
  }
  notifyAccountStatusChanged({
    target: { id: profile.id, name: profile.name, role: profile.role, department: profile.faculty?.department ?? null },
    disabled: !nextActive,
    reason: why,
    by: { profileId: user.profileId, name: user.name },
  });

  // A mentor switched off: their waiting passes can now be decided by the HOD (tell the HOD)
  if (!nextActive && profile.faculty) {
    const waiting = await prisma.permission.findMany({
      where: { mentorId: profile.faculty.id, mentorStatus: "WAITING", status: "PENDING" },
      select: { id: true },
      take: 200,
    });
    notifyApprovers(...waiting.map((w) => w.id));
  }

  invalidateProfileCache(profile.userId);
  clearAdminCaches();
  revalidatePath("/admin/users");
  revalidatePath("/faculty-admin/students");
  revalidatePath("/faculty-admin/faculty");
  return { success: true, disabledInfo: nextActive ? null : { reason: why, by: user.name, at: new Date().toISOString() } };
}

/** Why / by whom / when an account was disabled (for the person's page and list rows); same scope as switching it */
export async function getAccountDisabledInfo(profileId: string) {
  const user = await requireRole("ADMIN", "FACULTY_ADMIN", "DEAN", "DIRECTOR");
  if (typeof profileId !== "string" || !profileId) return null;
  const profile = await prisma.profile.findUnique({
    where: { id: profileId },
    select: { id: true, active: true, role: true, userId: true, faculty: { select: { department: true } } },
  });
  if (!profile || profile.active) return null;
  if (user.role !== "ADMIN" && (await accountSwitchProblem({ ...user, userId: "" }, profile, profileId))) return null;
  return readDisabledInfo(profile.userId);
}

/**
 * Admin deletes a user permanently.
 * Users with any gate-pass or movement history cannot be deleted (that would
 * erase the campus audit trail); deactivate them instead.
 */
export async function deleteUser(profileId: string) {
  await requireRole("ADMIN");

  const profile = await prisma.profile.findUnique({
    where: { id: profileId },
    select: {
      userId: true,
      role: true,
      student: { select: { id: true, _count: { select: { permissions: true, movements: true } } } },
      faculty: { select: { id: true, _count: { select: { permissions: true, permissionApprovals: true, movements: true } } } },
      warden: { select: { id: true, _count: { select: { permissionApprovals: true } } } },
      securityStaff: { select: { id: true, _count: { select: { movements: true } } } },
      _count: { select: { registerEntries: true, recordedOutsiders: true } },
    },
  });

  if (!profile) return { error: "User not found" };
  if (profile.role === "ADMIN") return { error: "Cannot delete admin accounts" };

  const counts = [
    profile._count.registerEntries,
    profile._count.recordedOutsiders,
    profile.student?._count.permissions,
    profile.student?._count.movements,
    profile.faculty?._count.permissions,
    profile.faculty?._count.permissionApprovals,
    profile.faculty?._count.movements,
    profile.warden?._count.permissionApprovals,
    profile.securityStaff?._count.movements,
  ];
  if (counts.some((c) => (c ?? 0) > 0)) {
    return {
      error: "This user has gate-pass history and cannot be deleted. Deactivate the account instead to keep the audit trail.",
    };
  }

  // Passes still waiting for this mentor go straight to the HOD
  let orphaned: string[] = [];
  try {
    // Database first, so a failure never leaves a profile without an auth account.
    await prisma.$transaction(async (tx) => {
      if (profile.faculty) {
        await tx.student.updateMany({ where: { facultyId: profile.faculty.id }, data: { facultyId: null } });
        orphaned = (
          await tx.permission.findMany({
            where: { mentorId: profile.faculty.id, mentorStatus: "WAITING", status: "PENDING" },
            select: { id: true },
            take: 500,
          })
        ).map((p) => p.id);
        await tx.permission.updateMany({
          where: { mentorId: profile.faculty.id, mentorStatus: "WAITING", status: "PENDING" },
          data: { mentorStatus: "NO_MENTOR", mentorId: null },
        });
      }
      if (profile.warden) {
        await tx.student.updateMany({ where: { wardenId: profile.warden.id }, data: { wardenId: null } });
      }
      await tx.profile.delete({ where: { id: profileId } });
    });
  } catch (err: any) {
    console.error("[deleteUser] database error:", err?.message);
    return { error: "Failed to delete user record" };
  }

  notifyApprovers(...orphaned);
  const { error: authError } = await getAdminSupabase().auth.admin.deleteUser(profile.userId);
  invalidateProfileCache(profile.userId);
  clearAdminCaches();
  revalidatePath("/admin/users");

  if (authError && !/not.*found/i.test(authError.message)) {
    console.error("[deleteUser] auth delete failed:", authError.message);
    return {
      error: "The portal account was deleted, but its Supabase login could not be removed. Use 'Delete login' in the account-sync panel above.",
    };
  }
  return { success: true };
}

/**
 * Update an existing gate
 */
export async function updateGate(gateId: string, formData: FormData) {
  await requireRole("ADMIN");

  const parsed = updateGateSchema.safeParse({
    name: formData.get("name") as string,
    location: (formData.get("location") as string) || "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, location } = parsed.data;

  try {
    await prisma.gate.update({
      where: { id: gateId },
      data: { name, location: location || null },
    });
    revalidatePath("/admin/gates");
    return { success: true };
  } catch (error: any) {
    if (error.code === 'P2002') return { error: "Gate name already exists" };
    return { error: "Failed to update gate" };
  }
}

/**
 * Toggle gate active status
 */
export async function toggleGateActive(gateId: string) {
  await requireRole("ADMIN");
  
  const gate = await prisma.gate.findUnique({ where: { id: gateId } });
  if (!gate) return { error: "Gate not found" };

  await prisma.gate.update({
    where: { id: gateId },
    data: { active: !gate.active },
  });

  revalidatePath("/admin/gates");
  return { success: true };
}

/**
 * Create a new gate
 */
export async function createGate(formData: FormData) {
  await requireRole("ADMIN");

  const raw = {
    name: formData.get("name") as string,
    location: formData.get("location") as string,
  };

  const parsed = createGateSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  const existingGate = await prisma.gate.findUnique({
    where: { name: parsed.data.name },
  });

  if (existingGate) {
    return { error: "A gate with this name already exists." };
  }

  await prisma.gate.create({
    data: {
      name: parsed.data.name,
      location: parsed.data.location || null,
    },
  });

  revalidatePath("/admin/gates");
  return { success: true };
}

/**
 * Get admin dashboard stats
 */
export async function getAdminDashboard(dateString?: string) {
  await requireRole("ADMIN");
  const { start: today, end: endOfDay } = istDayRangeFromParam(dateString);

  const [
    totalStudents,
    totalFaculty,
    totalWardens,
    totalSecurity,
    outsidersCount,
    approvedToday,
    rejectedToday,
    entryToday,
    exitToday,
    recentMovements,
    gates,
  ] = await Promise.all([
    prisma.student.count(),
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
    prisma.movement.count({
      where: { type: "ENTRY", createdAt: { gte: today, lt: endOfDay } },
    }),
    prisma.movement.count({
      where: { type: "EXIT", createdAt: { gte: today, lt: endOfDay } },
    }),
    prisma.movement.findMany({
      where: { createdAt: { gte: today, lt: endOfDay } },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: {
        permission: {
          select: { purpose: true, destination: true },
        },
        student: {
          include: {
            profile: { select: { name: true, email: true, phone: true } },
          },
        },
        faculty: { select: { employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, email: true, phone: true } } } },
        gate: { select: { name: true } },
        securityUser: {
          include: { profile: { select: { name: true } } },
        },
      },
    }),
    prisma.gate.findMany({ select: { id: true, name: true, active: true } }),
  ]);

  // Right now / today / people counts (same helper as the preload)
  const monitor = await getAdminMonitorCounts(today, endOfDay);

  const dashboardData = {
    stats: {
      totalStudents,
      totalFaculty,
      totalWardens,
      totalSecurity,
      outsidersCount,
      approvedToday,
      rejectedToday,
      entryToday,
      exitToday,
      ...monitor,
    },
    recentMovements,
    gates,
  };

  fillMovementPeople(dashboardData);
  return dashboardData;
}

/**
 * Get all users with pagination
 */
/** Filters for the Admin users list (all optional; "" or missing = any) */
export type UserListFilters = {
  q?: string;
  department?: string;
  course?: string;
  year?: string;
  section?: string;
  /** DAY_SCHOLAR | HOSTELLER */
  type?: string;
  /** WITH | WITHOUT */
  mentor?: string;
  /** ACTIVE | DISABLED | GRADUATED | OUT (out of campus right now) */
  status?: string;
};

export async function getUsers(
  page: number = 1,
  pageSize: number = 20,
  roleFilter?: string,
  filters: UserListFilters = {}
) {
  await requireRole("ADMIN");

  // Validate inputs: an unknown role (e.g. a client generated before a new role
  // was added) or a bad page number must not crash the page.
  const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
  const safePageSize = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const knownRoles = Object.values(Role) as string[];
  if (roleFilter && !knownRoles.includes(roleFilter)) {
    return { users: [], total: 0 };
  }
  page = safePage;
  pageSize = safePageSize;

  const where = usersWhere(roleFilter, filters);

  const [users, total] = await Promise.all([
    prisma.profile.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        student: {
          select: {
            id: true,
            studentRoll: true,
            department: true,
            course: true,
            year: true,
            semester: true,
            section: true,
            studentType: true,
            hostelType: true,
            status: true,
            roomNumber: true,
            hostelBlock: true,
            facultyId: true,
            wardenId: true,
            ...PARENT_SELECT,
            faculty: {
              select: {
                id: true,
                profile: { select: { name: true } },
              },
            },
            mentors: { select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } },

            warden: {
              select: {
                id: true,
                profile: { select: { name: true } },
              },
            },
          },
        },
        faculty: {
          select: {
            id: true,
            employeeId: true,
            department: true,
            designation: true,
            maxApprovals: true,
            _count: { select: { assignedStudents: true } },
          },
        },
        warden: {
          select: {
            id: true,
            employeeId: true,
            hostelBlock: true,
            _count: { select: { assignedHostellers: true } },
          },
        },
        securityStaff: {
          select: {
            id: true,
            employeeId: true,
            isHead: true,
            gate: {
              select: { id: true, name: true },
            },
          },
        },
      },
    }),
    prisma.profile.count({ where }),
  ]);

  // The Dean tab warns when no active Dean approves faculty passes
  const noDeanApproves =
    roleFilter === "DEAN"
      ? (await prisma.faculty.count({ where: { ...DEAN_APPROVES_WHERE, profile: { role: "DEAN", active: true } } })) === 0
      : false;
  // The Director tab warns when no active Director is the approving Principal
  const noPrincipalApproves =
    roleFilter === "DIRECTOR"
      ? (await prisma.faculty.count({ where: { ...PRINCIPAL_APPROVES_WHERE, profile: { role: "DIRECTOR", active: true } } })) === 0
      : false;
  const result = { users, total, noDeanApproves, noPrincipalApproves };
  return result;
}

const ADMIN_ONLY_STUDENT_FIELDS = ["email", "studentRoll", "department", "course", "studentType", "hostelType", "facultyId", "wardenId"] as const;

/**
 * Update student details.
 * - ADMIN: all fields, including login email, roll number and assignments.
 * - FACULTY / HOD / WARDEN: only students in their scope, and only contact /
 *   academic-placement fields (no email, roll, department or assignments).
 */
export async function updateStudentDetails(studentId: string, data: Record<string, unknown>) {
  const user = await requireRole("ADMIN", "FACULTY", "FACULTY_ADMIN", "WARDEN");
  const isAdmin = user.role === "ADMIN";
  // Admin, HOD and Warden may change a student's email, roll number, department,
  // type and assignments (only for students they can access — checked below).
  // Faculty members edit contact and cohort details only.
  // An HOD edits every detail of the students of their OWN department (a student they only mentor from
  // another department stays contact / cohort details only); see the HOD limits below.
  let canEditRecord = isAdmin || user.role === "FACULTY_ADMIN" || user.role === "WARDEN";

  const scope = await getStaffScope(user);
  if (!(await canAccessStudent(scope, studentId))) {
    return { error: "You are not allowed to edit this student." };
  }

  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { profile: true, mentors: { select: { facultyId: true }, orderBy: { createdAt: "asc" } } },
  });
  if (!student) return { error: "Student not found" };
  const currentMentorIds = student.mentors.map((m) => m.facultyId);
  const isHod = user.role === "FACULTY_ADMIN";
  if (isHod && scope.kind === "FACULTY_ADMIN" && !getDepartmentVariants(student.department).some((d) => scope.deptVariants.includes(d))) {
    canEditRecord = false;
  }

  const parsed = (canEditRecord ? adminStudentUpdateSchema : staffStudentUpdateSchema).safeParse(data ?? {});
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const input = parsed.data as Record<string, any>;

  // HOD and Warden limits: the login email and a move to another department are Admin only
  if ((isHod || user.role === "WARDEN") && canEditRecord) {
    if (input.email !== undefined && input.email.toLowerCase() !== student.profile.email.toLowerCase()) {
      return { error: "Only an administrator can change a student's login email." };
    }
    const dept = (v: string | null | undefined) => listedDepartmentCode(v) ?? (v ?? "").trim().toLowerCase();
    if (input.department !== undefined && dept(input.department) !== dept(student.department)) {
      return { error: "Only an administrator can move a student to another department." };
    }
  }

  // Course and year must fit together
  const study = await studyProblem(
    input.course !== undefined ? input.course || null : student.course,
    input.year !== undefined ? input.year : student.year
  );
  if (study) return { error: study };

  // Parent details sent with this edit (older edit windows send none: kept as they are)
  const parentsSent = PARENT_FIELDS.some((k) => input[k] !== undefined);
  if (parentsSent) {
    const parentProblem = parentDetailsProblem(input, false);
    if (parentProblem) return { error: parentProblem };
  }

  if (!canEditRecord) {
    const current: Record<string, unknown> = {
      email: student.profile.email,
      studentRoll: student.studentRoll,
      department: student.department,
      course: student.course,
      studentType: student.studentType,
      hostelType: student.hostelType,
      facultyId: student.facultyId,
      wardenId: student.wardenId,
    };
    // Mentors are assignments too (a mentor / faculty login cannot change them)
    if (data?.mentorIds !== undefined) {
      const sent = new Set(mentorIdsSent(data.mentorIds, undefined) ?? []);
      const nowIds = new Set(currentMentorIds);
      if (sent.size !== nowIds.size || [...sent].some((i) => !nowIds.has(i))) {
        return { error: "Only an administrator, HOD or warden can change email, roll number, department, student type or assignments." };
      }
    }
    const attempted = ADMIN_ONLY_STUDENT_FIELDS.filter(
      (k) => data?.[k] !== undefined && (data[k] || null) !== (current[k] || null)
    );
    if (attempted.length > 0) {
      return { error: "Only an administrator, HOD or warden can change email, roll number, department, student type or assignments." };
    }
  }

  // A changed department must be one from the list (an older custom one may stay as it is)
  if (input.department !== undefined && (input.department || null) !== (student.department || null)) {
    const code = listedDepartmentCode(input.department);
    if (!code) return { error: "Choose the student's department from the list." };
    input.department = code;
  }

  if (input.email && input.email !== student.profile.email) {
    const existingEmail = await prisma.profile.findUnique({ where: { email: input.email } });
    if (existingEmail && existingEmail.id !== student.profileId) {
      return { error: `Email ${input.email} is already registered to another user.` };
    }
  }

  if (input.studentRoll && input.studentRoll !== student.studentRoll) {
    const existing = await prisma.student.findUnique({ where: { studentRoll: input.studentRoll } });
    if (existing && existing.id !== studentId) {
      return { error: `Roll number ${input.studentRoll} is already registered to another student.` };
    }
  }

  // Mentors: the new list, or the older single field (nothing sent = unchanged)
  let newMentorIds = canEditRecord ? mentorIdsSent(input.mentorIds, input.facultyId === null ? "" : input.facultyId) : undefined;
  // An older screen sending one unchanged mentor must not drop the others
  if (newMentorIds && !Array.isArray(input.mentorIds) && newMentorIds.length === 1 && currentMentorIds.includes(newMentorIds[0])) newMentorIds = undefined;
  if (newMentorIds) {
    const problem = await mentorsProblem(newMentorIds, scope, currentMentorIds);
    if (problem) return { error: problem };
  }
  if (input.wardenId && !(await prisma.warden.findUnique({ where: { id: input.wardenId }, select: { id: true } }))) {
    return { error: "Selected warden does not exist" };
  }

  const emailChanged = canEditRecord && input.email && input.email !== student.profile.email;
  const nameChanged = !!input.name && input.name !== student.profile.name;
  const phoneChanged = input.phone !== undefined && (input.phone || null) !== student.profile.phone;
  // Keep the Supabase login identical to the portal account (email, name, phone)
  if (emailChanged || nameChanged || phoneChanged) {
    const { error: authError } = await getAdminSupabase().auth.admin.updateUserById(student.profile.userId, {
      ...(emailChanged ? { email: input.email, email_confirm: true } : {}),
      ...(nameChanged || phoneChanged
        ? {
            user_metadata: {
              ...(nameChanged ? { name: input.name, full_name: input.name, display_name: input.name } : {}),
              ...(phoneChanged ? { phone: input.phone || null } : {}),
            },
          }
        : {}),
    });
    if (authError) return { error: "Failed to update the login account: " + authError.message };
  }

  try {
    await prisma.$transaction([
      ...(newMentorIds ? mentorWrites(studentId, newMentorIds, currentMentorIds) : []),
      prisma.profile.update({
        where: { id: student.profileId },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(emailChanged ? { email: input.email } : {}),
          ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
        },
      }),
      prisma.student.update({
        where: { id: studentId },
        data: {
          ...(input.studentRoll ? { studentRoll: input.studentRoll } : {}),
          ...(input.department !== undefined ? { department: input.department || null } : {}),
          ...(input.course !== undefined ? { course: input.course || null } : {}),
          ...(input.year !== undefined ? { year: input.year ?? null } : {}),
          // Semesters are not used: a saved year clears any old one
          ...(input.year !== undefined ? { semester: null } : {}),
          ...(input.section !== undefined ? { section: input.section || null } : {}),
          ...(input.studentType ? { studentType: input.studentType } : {}),
          ...(input.hostelType !== undefined ? { hostelType: input.hostelType || null } : {}),
          ...(input.wardenId !== undefined ? { wardenId: input.wardenId || null } : {}),
          ...(input.roomNumber !== undefined ? { roomNumber: input.roomNumber || null } : {}),
          ...(input.hostelBlock !== undefined ? { hostelBlock: input.hostelBlock || null } : {}),
          ...(parentsSent ? cleanParentDetails(input) : {}),
          // A day scholar has no hostel: warden, hostel, block and room are always cleared
          ...((input.studentType || student.studentType) === "DAY_SCHOLAR"
            ? { wardenId: null, hostelType: null, hostelBlock: null, roomNumber: null }
            : {}),
        },
      }),
    ]);
  } catch (err: any) {
    if (emailChanged || nameChanged || phoneChanged) {
      // Put the login back so the two never disagree
      const p = student.profile;
      await getAdminSupabase()
        .auth.admin.updateUserById(p.userId, {
          ...(emailChanged ? { email: p.email } : {}),
          user_metadata: { name: p.name, full_name: p.name, display_name: p.name, phone: p.phone },
        })
        .catch(() => {});
    }
    if (err?.code === "P2002") return { error: "Email or roll number is already in use." };
    return { error: "Failed to update student" };
  }

  // An HOD's change is reported to every Admin and the student's mentors (names of the fields only)
  if (isHod) {
    const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
    const hostelDiff =
      (input.hostelType !== undefined && !same(input.hostelType || null, student.hostelType)) ||
      (input.hostelBlock !== undefined && !same(input.hostelBlock || null, student.hostelBlock)) ||
      (input.roomNumber !== undefined && !same(input.roomNumber || null, student.roomNumber)) ||
      (input.wardenId !== undefined && !same(input.wardenId || null, student.wardenId));
    const cleaned = parentsSent ? (cleanParentDetails(input) as Record<string, string | null>) : null;
    const fields = [
      nameChanged && "name",
      phoneChanged && "phone",
      emailChanged && "email",
      input.studentRoll && input.studentRoll !== student.studentRoll && "roll number",
      input.department !== undefined && !same(listedDepartmentCode(input.department) ?? input.department, listedDepartmentCode(student.department) ?? student.department) && "department",
      input.course !== undefined && !same(input.course || null, student.course) && "course",
      input.year !== undefined && !same(input.year, student.year) && "year",
      input.section !== undefined && !same(input.section || null, student.section) && "section",
      input.studentType && input.studentType !== student.studentType && "student type",
      hostelDiff && "hostel",
      cleaned && PARENT_FIELDS.some((k) => !same(cleaned[k], (student as unknown as Record<string, unknown>)[k])) && "parent details",
      newMentorIds && (newMentorIds.length !== currentMentorIds.length || newMentorIds.some((i) => !currentMentorIds.includes(i))) && "mentors",
    ].filter((f): f is string => typeof f === "string");
    notifyStudentEditedByHod({ studentId, studentName: input.name || student.profile.name, roll: input.studentRoll || student.studentRoll, hod: { profileId: user.profileId, name: user.name }, fields });
  }

  clearAdminCaches();
  // The student's own open screens refresh at once (when they are connected)
  notifyTopic(personalTopic(student.profile.userId), "profile");
  revalidatePath("/admin/users");
  revalidatePath("/faculty/students");
  revalidatePath("/faculty-admin/students");
  revalidatePath("/warden/students");
  revalidatePath("/student");
  return { success: true };
}

/**
 * Admin updates details for Faculty, Warden, or Security
 */
export async function updateUserDetails(profileId: string, rawData: Record<string, unknown>) {
  await requireRole("ADMIN");

  const parsed = adminUserUpdateSchema.safeParse(rawData ?? {});
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = parsed.data;

  const profile = await prisma.profile.findUnique({
    where: { id: profileId },
    include: {
      faculty: true,
      warden: true,
      securityStaff: true,
    },
  });

  if (!profile) return { error: "User not found" };

  const emailChanged = !!data.email && data.email !== profile.email;
  const nameChanged = !!data.name && data.name !== profile.name;
  const phoneChanged = data.phone !== undefined && (data.phone || null) !== profile.phone;
  if (emailChanged) {
    const existing = await prisma.profile.findUnique({ where: { email: data.email! } });
    if (existing && existing.id !== profileId) {
      return { error: `Email ${data.email} is already registered to another user.` };
    }
  }

  if (data.gateId && !(await prisma.gate.findUnique({ where: { id: data.gateId }, select: { id: true } }))) {
    return { error: "Selected gate does not exist" };
  }

  // Keep the Supabase login identical to the portal account (email, name, phone)
  if (emailChanged || nameChanged || phoneChanged) {
    const { error: authError } = await getAdminSupabase().auth.admin.updateUserById(profile.userId, {
      ...(emailChanged ? { email: data.email, email_confirm: true } : {}),
      ...(nameChanged || phoneChanged
        ? {
            user_metadata: {
              ...(nameChanged ? { name: data.name, full_name: data.name, display_name: data.name } : {}),
              ...(phoneChanged ? { phone: data.phone || null } : {}),
            },
          }
        : {}),
    });
    if (authError) return { error: "Failed to update the login account: " + authError.message };
  }

  // Profile and role record change together (one transaction): never half-saved
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  // Faculty-type accounts keep their designation on the faculty record; the rest on the profile
  const profileDesignation =
    !["FACULTY", "FACULTY_ADMIN", "DIRECTOR", "DEAN", "STUDENT"].includes(profile.role) && data.designation !== undefined;
  if (data.name !== undefined || data.phone !== undefined || emailChanged || profileDesignation) {
    writes.push(
      prisma.profile.update({
        where: { id: profileId },
        data: {
          ...(data.name ? { name: data.name } : {}),
          ...(emailChanged ? { email: data.email } : {}),
          ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
          ...(profileDesignation ? { designation: data.designation || null } : {}),
        },
      })
    );
  }
  if (profile.role === "DEAN" && profile.faculty && typeof data.approvesFacultyPasses === "boolean") {
    // A switched-off login cannot be the one who approves
    if (data.approvesFacultyPasses && !profile.active) return { error: "Turn this Dean’s login on before letting them approve faculty passes." };
    // ON: this Dean 999 and every other Dean 0 (one approver); OFF: 0. Same transaction as the rest.
    if (data.approvesFacultyPasses) {
      writes.push(prisma.faculty.updateMany({ where: { id: { not: profile.faculty.id }, profile: { role: "DEAN" } }, data: { maxApprovals: 0 } }));
    }
    writes.push(prisma.faculty.update({ where: { id: profile.faculty.id }, data: { maxApprovals: data.approvesFacultyPasses ? 999 : 0 } }));
  }
  if (profile.role === "DIRECTOR" && profile.faculty && typeof data.approvesFacultyPasses === "boolean") {
    // The ONE Principal who approves faculty passes sent to "Principal" (marker 1000; every other Director keeps 999)
    if (data.approvesFacultyPasses && !profile.active) return { error: "Turn this Director’s login on before letting them approve faculty passes as Principal." };
    if (data.approvesFacultyPasses) {
      writes.push(prisma.faculty.updateMany({ where: { id: { not: profile.faculty.id }, maxApprovals: PRINCIPAL_APPROVES, profile: { role: "DIRECTOR" } }, data: { maxApprovals: 999 } }));
    }
    writes.push(prisma.faculty.update({ where: { id: profile.faculty.id }, data: { maxApprovals: data.approvesFacultyPasses ? PRINCIPAL_APPROVES : 999 } }));
  }
  if (["FACULTY", "FACULTY_ADMIN", "DIRECTOR", "DEAN"].includes(profile.role) && profile.faculty) {
    writes.push(
      prisma.faculty.update({
        where: { id: profile.faculty.id },
        data: {
          ...(data.department !== undefined ? { department: data.department || null } : {}),
          ...(data.designation !== undefined ? { designation: data.designation || null } : {}),
          ...(data.employeeId !== undefined ? { employeeId: data.employeeId || null } : {}),
        },
      })
    );
  } else if (profile.role === "WARDEN" && profile.warden) {
    writes.push(
      prisma.warden.update({
        where: { id: profile.warden.id },
        data: {
          ...(data.hostelBlock !== undefined ? { hostelBlock: data.hostelBlock || null } : {}),
          ...(data.employeeId !== undefined ? { employeeId: data.employeeId || null } : {}),
        },
      })
    );
  } else if (profile.role === "SECURITY" && profile.securityStaff) {
    writes.push(
      prisma.securityStaff.update({
        where: { id: profile.securityStaff.id },
        data: {
          ...(data.gateId !== undefined ? { gateId: data.gateId || null } : {}),
          ...(data.employeeId !== undefined ? { employeeId: data.employeeId || null } : {}),
          ...(typeof data.isHeadSecurity === "boolean" ? { isHead: data.isHeadSecurity } : {}),
        },
      })
    );
  }

  try {
    if (writes.length) await prisma.$transaction(writes);
  } catch (err: any) {
    // Put the login back so the two never disagree
    if (emailChanged || nameChanged || phoneChanged) {
      await getAdminSupabase()
        .auth.admin.updateUserById(profile.userId, {
          ...(emailChanged ? { email: profile.email } : {}),
          user_metadata: { name: profile.name, full_name: profile.name, display_name: profile.name, phone: profile.phone },
        })
        .catch(() => {});
    }
    if (err?.code === "P2002") {
      const target = String(err?.meta?.target ?? "");
      return { error: target.includes("employee") ? "That Employee ID is already used by another account." : "Email is already in use." };
    }
    console.error("[updateUserDetails] failed:", err?.message);
    return { error: "Failed to update user" };
  }

  clearAdminCaches();
  clearRoleLine(profileId);
  // The person's own open screens refresh at once
  notifyTopic(personalTopic(profile.userId), "profile");
  // Admin moved a faculty member to another department: both departments' HODs are told
  if (profile.faculty && data.department !== undefined && (data.department || "") && (data.department || "") !== (profile.faculty.department || "")) {
    notifyDepartmentHods({ person: { id: profile.id, name: data.name || profile.name }, from: profile.faculty.department || "", to: data.department || "" });
  }
  revalidatePath("/admin/users");
  return { success: true };
}

/**
 * Faculty: only their assigned students. HOD: assigned + their department.
 */
export async function getFacultyStudents() {
  const user = await requireRole("FACULTY", "FACULTY_ADMIN");

  const faculty = await prisma.faculty.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, department: true },
  });

  if (!faculty) return { students: [] };

  const deptVariants = user.role === "FACULTY_ADMIN" ? getDepartmentVariants(faculty.department) : [];
  const students = await prisma.student.findMany({
    where: {
      graduatedAt: null,
      OR: [
        { facultyId: faculty.id },
        { mentors: { some: { facultyId: faculty.id } } },
        ...(deptVariants.length > 0 ? [{ department: { in: deptVariants } }] : []),
      ],
    },
    orderBy: { studentRoll: "asc" },
    include: {
      profile: {
        select: { id: true, name: true, email: true, phone: true, active: true },
      },
      faculty: {
        select: { id: true, profile: { select: { name: true } } },
      },
      mentors: { select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } },
      warden: {
        select: { id: true, profile: { select: { name: true } } },
      },
    },
  });

  return { students };
}

/**
 * Get detailed info for a specific user for the details modal
 */
export async function getUserDetails(profileId: string, role: string) {
  await requireRole("ADMIN");

  let data = null;

  if (role === "STUDENT") {
    data = await prisma.student.findUnique({
      where: { profileId },
      include: {
        profile: true,
        faculty: { include: { profile: true } },
        mentors: { select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } },
        warden: { include: { profile: true } },
      }
    });
  } else if (role === "FACULTY" || role === "FACULTY_ADMIN") {
    data = await prisma.faculty.findUnique({
      where: { profileId },
      include: {
        profile: true,
        _count: { select: { assignedStudents: true } }
      }
    });
  } else if (role === "WARDEN") {
    data = await prisma.warden.findUnique({
      where: { profileId },
      include: {
        profile: true,
        _count: { select: { assignedHostellers: true } }
      }
    });
  } else if (role === "SECURITY") {
    data = await prisma.securityStaff.findUnique({
      where: { profileId },
      include: {
        profile: true,
        gate: true
      }
    });
  }

  return data;
}

/**
 * Get comprehensive user details, past permissions, and full activity logs for a user
 */
export async function getUserFullHistory(profileId: string): Promise<any> {
  const user = await requireRole("ADMIN", "FACULTY", "FACULTY_ADMIN", "WARDEN");
  if (typeof profileId !== "string" || !profileId) return null;

  // Who may see whom (needs only the signed-in person): started now, alongside the lookups
  const scopeP = getStaffScope(user).catch(() => null);
  // Accept a Student id as well (legacy links). Both lookups use their own index and run
  // together (one OR across the relation made Postgres read the whole profile table).
  const [byProfile, byStudent] = await Promise.all([
    prisma.profile.findUnique({ where: { id: profileId }, select: { id: true, role: true } }),
    prisma.student.findUnique({ where: { id: profileId }, select: { profile: { select: { id: true, role: true } } } }),
  ]);
  const target = byProfile ?? byStudent?.profile ?? null;
  if (!target) return null;
  profileId = target.id;
  const pid = profileId;

  // The newest page only; older rows load on demand (getStudentHistoryMore)
  const HISTORY_LIMIT = 30;
  const nameOnly = { include: { profile: { select: { name: true } } } } as const;
  const contact = { select: { id: true, name: true, email: true, phone: true } } as const;
  const gateAndGuard = {
    gate: { select: { name: true, location: true } },
    securityUser: nameOnly,
  } as const;
  const approvalsOf = (who: "faculty" | "warden") =>
    prisma.permissionApproval.findMany({
      where: { [who]: { profileId: pid } },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { permission: { include: { student: { include: { profile: { select: { name: true, email: true } } } } } } },
    });

  // Each history list is its own query so they load in parallel (instead of
  // one long chain of ~25 round trips). Only the lists this kind of account
  // has are loaded.
  const branches = {
    student: () =>
      Promise.all([
        prisma.permission.findMany({
          where: { student: { profileId: pid } },
          orderBy: { createdAt: "desc" },
          take: HISTORY_LIMIT,
          include: {
            approval: { include: { faculty: nameOnly, warden: nameOnly } },
            movements: { orderBy: { createdAt: "asc" }, include: gateAndGuard },
          },
        }),
        prisma.movement.findMany({
          where: { student: { profileId: pid } },
          orderBy: { createdAt: "desc" },
          take: HISTORY_LIMIT,
          include: { ...gateAndGuard, permission: { select: { purpose: true, destination: true, status: true } } },
        }),
        // Exact totals for the counters and "Load more" (not just the loaded page)
        prisma.permission.groupBy({ by: ["status"], where: { student: { profileId: pid } }, _count: { _all: true } }),
        prisma.movement.groupBy({ by: ["type"], where: { student: { profileId: pid } }, _count: { _all: true } }),
      ]).then(([permissions, movements, byStatus, byType]) => {
        const st = (...names: string[]) => byStatus.filter((r) => names.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
        const ty = (name: string) => byType.filter((r) => r.type === name).reduce((n, r) => n + r._count._all, 0);
        return {
          permissions,
          movements,
          historyTotals: {
            permissions: byStatus.reduce((n, r) => n + r._count._all, 0),
            approved: st("APPROVED", "EXITED", "COMPLETED"),
            pending: st("PENDING"),
            rejected: st("REJECTED"),
            movements: byType.reduce((n, r) => n + r._count._all, 0),
            exits: ty("EXIT"),
            entries: ty("ENTRY"),
          },
        };
      }),
    faculty: () =>
      Promise.all([
        // Only how many (the screen shows the number; a warden can have 2,000 hostellers)
        prisma.student.count({ where: { faculty: { profileId: pid } } }),
        approvalsOf("faculty"),
      ]).then(([assignedStudentsCount, permissionApprovals]) => ({ assignedStudentsCount, permissionApprovals })),
    warden: () =>
      Promise.all([prisma.student.count({ where: { warden: { profileId: pid } } }), approvalsOf("warden")]).then(
        ([assignedHostellersCount, permissionApprovals]) => ({ assignedHostellersCount, permissionApprovals })
      ),
    securityStaff: () =>
      prisma.movement
        .findMany({
          where: { securityUser: { profileId: pid } },
          orderBy: { createdAt: "desc" },
          take: 50,
          include: {
            gate: true,
            student: { include: { profile: { select: { name: true, email: true } } } },
            permission: { select: { purpose: true, destination: true } },
          },
        })
        .then((movements) => ({ movements })),
  };
  type Branch = keyof typeof branches;
  const expected: Branch[] =
    target.role === "STUDENT"
      ? ["student"]
      : target.role === "WARDEN"
      ? ["warden"]
      : target.role === "SECURITY"
      ? ["securityStaff"]
      : ["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR"].includes(target.role)
      ? ["faculty"]
      : [];
  const started = new Map<Branch, Promise<Record<string, unknown>>>(expected.map((b) => [b, branches[b]()]));

  // The permission check runs alongside the loading; nothing is returned unless it passes.
  const [allowed, base] = await Promise.all([
    scopeP.then((scope) => (scope ? canViewProfile(scope, pid) : false)),
    prisma.profile.findUnique({
      where: { id: pid },
      include: {
        student: { include: { faculty: { include: { profile: contact } }, mentors: { select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } }, warden: { include: { profile: contact } } } },
        faculty: true,
        warden: true,
        securityStaff: { include: { gate: true } },
      },
    }),
  ]);
  if (!allowed || !base) return null;

  // Same shape as before: the lists hang off their role records. (An account
  // holding an unexpected extra record still gets that record's lists.)
  const attach = async (b: Branch) => {
    const rec = (base as any)[b];
    if (!rec) return null;
    return { ...rec, ...(await (started.get(b) ?? branches[b]())) };
  };
  const [student, faculty, warden, securityStaff] = await Promise.all([
    attach("student"),
    attach("faculty"),
    attach("warden"),
    attach("securityStaff"),
  ]);
  const profile: any = { ...base, student, faculty, warden, securityStaff };

  if (!profile) return null;

  // Never ship the Supabase auth user id to the browser.
  const { userId: _authUserId, ...safeProfile } = profile;
  return safeProfile;
}

/**
 * The next older part of a student's history (Load more, and filters that need
 * the whole list). Same permission check as getUserFullHistory.
 */
export async function getStudentHistoryMore(
  profileId: string,
  skipPermissions: number,
  skipMovements: number,
  take = 30
): Promise<{ permissions: any[]; movements: any[] } | null> {
  const user = await requireRole("ADMIN", "FACULTY", "FACULTY_ADMIN", "WARDEN");
  if (typeof profileId !== "string" || !profileId) return null;
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const limit = Math.min(Math.max(n(take), 1), 500);
  const [target, scope] = await Promise.all([
    prisma.profile.findFirst({ where: { id: profileId, role: "STUDENT" }, select: { id: true } }),
    getStaffScope(user),
  ]);
  if (!target || !(await canViewProfile(scope, target.id))) return null;

  const nameOnly = { include: { profile: { select: { name: true } } } } as const;
  const gateAndGuard = { gate: { select: { name: true, location: true } }, securityUser: nameOnly } as const;
  // Only passes page on the screen (each carries its own gate scans); the separate movement list is not shown
  void skipMovements;
  const permissions = await prisma.permission.findMany({
    where: { student: { profileId: target.id } },
    orderBy: { createdAt: "desc" },
    skip: n(skipPermissions),
    take: limit,
    include: {
      approval: { include: { faculty: nameOnly, warden: nameOnly } },
      movements: { orderBy: { createdAt: "asc" }, include: gateAndGuard },
    },
  });
  return { permissions, movements: [] };
}

/**
 * Get all faculty list (for assigning to students or submitting requests)
 */
export async function getAllFaculty() {
  await requireRole("ADMIN", "STUDENT", "FACULTY", "FACULTY_ADMIN", "WARDEN", "DIRECTOR", "DEAN");

  const data = await prisma.faculty.findMany({
    select: {
      id: true,
      department: true,
      profile: { select: { name: true } }, // Only name, email not needed for forms
    },
    orderBy: { profile: { name: "asc" } },
  });

  return data;
}

/**
 * Get all wardens list (for assigning to students or submitting requests)
 */
export async function getAllWardens() {
  await requireRole("ADMIN", "STUDENT", "FACULTY", "FACULTY_ADMIN", "WARDEN", "DIRECTOR");
  const data = await prisma.warden.findMany({
    select: {
      id: true,
      hostelBlock: true,
      profile: { select: { name: true } }, // Only name, email not needed for forms
    },
    orderBy: { profile: { name: "asc" } },
  });

  return data;
}

/**
 * Get all gates list (for assigning to security)
 */
export async function getAllGates() {
  await requireRole("ADMIN", "FACULTY", "FACULTY_ADMIN", "WARDEN", "DIRECTOR", "DEAN");

  const data = await prisma.gate.findMany({
    select: {
      id: true,
      name: true,
      active: true,
    },
  });

  return data;
}

/**
 * Get all gates with full details for Admin Gates management page
 */
export async function getAdminGates() {
  await requireRole("ADMIN");
  const data = await prisma.gate.findMany({
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, location: true, active: true, createdAt: true },
  });

  return data;
}

/**
 * Assign faculty to student
 */
export async function assignFacultyToStudent(studentId: string, mentors: string[] | string) {
  await requireRole("ADMIN");

  const ids = mentorIdsSent(mentors, undefined) ?? (typeof mentors === "string" && mentors ? [mentors] : []);
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: { id: true, mentors: { select: { facultyId: true } } },
  });
  if (!student) return { error: "Student not found" };
  const problem = await mentorsProblem(ids, { kind: "ADMIN" }, []);
  if (problem) return { error: problem };
  await prisma.$transaction(mentorWrites(studentId, ids, student.mentors.map((m) => m.facultyId)));

  clearAdminCaches();
  revalidatePath("/admin/users");
  return { success: true };
}

/**
 * Assign warden to student
 */
export async function assignWardenToStudent(studentId: string, wardenId: string) {
  const admin = await requireRole("ADMIN");

  await prisma.student.update({
    where: { id: studentId },
    data: { wardenId: wardenId || null },
  });

  clearAdminCaches();
  revalidatePath("/admin/users");
  return { success: true };
}

/**
 * Assign gate to security
 */
export async function assignGateToSecurity(securityId: string, gateId: string) {
  const admin = await requireRole("ADMIN");

  await prisma.securityStaff.update({
    where: { id: securityId },
    data: { gateId: gateId || null },
  });

  clearAdminCaches();
  revalidatePath("/admin/users");
  return { success: true };
}

/**
 * One page of one IST day for the admin Activity tab: gate entries / exits
 * (scans and pass requests, merged newest first) or visitors, with the day's
 * counts. Only the page on screen is sent; search and filters run in the database.
 */
export async function getActivityData(
  dateString?: string,
  params?: { tab?: string; page?: number; pageSize?: number; q?: string; category?: string }
) {
  await requireRole("ADMIN");
  const { start: today, end: endOfDay } = istDayRangeFromParam(dateString);
  const tab = params?.tab === "exits" || params?.tab === "outsiders" ? params.tab : "entries";
  const page = activityPageOf(params?.page);
  const pageSize = activityPageSizeOf(params?.pageSize);
  const q = activityTextOf(params?.q);
  const category = activityTextOf(params?.category).toUpperCase();
  const day = { gte: today, lt: endOfDay };

  // The day's counts (cards and tab chips)
  const [entriesToday, exitsToday, entryRequestsToday, exitRequestsToday, outsidersTotal, outsidersOnCampus] = await Promise.all([
    prisma.movement.count({ where: { type: "ENTRY", createdAt: day } }),
    prisma.movement.count({ where: { type: "EXIT", createdAt: day } }),
    prisma.permission.count({ where: { type: "ENTRY", createdAt: day, status: "APPROVED", movements: { none: { type: "ENTRY" } } } }),
    prisma.permission.count({ where: { type: "EXIT", createdAt: day, status: "APPROVED", movements: { none: { type: "EXIT" } } } }),
    prisma.outsider.count({ where: { entryTime: day } }),
    prisma.outsider.count({ where: { status: "INSIDE", entryTime: day } }),
  ]);
  const stats = { entriesToday, exitsToday, entryRequestsToday, exitRequestsToday, outsidersOnCampus, outsidersTotal };
  const counts = {
    entries: entriesToday,
    exits: exitsToday,
    outsiders: outsidersTotal,
    /** Approved passes not scanned at the gate yet (shown apart, in amber) */
    entriesWaiting: entryRequestsToday,
    exitsWaiting: exitRequestsToday,
  };

  if (tab === "outsiders") {
    const where: Prisma.OutsiderWhereInput = {
      AND: [
        { entryTime: day },
        category && category !== "ALL" ? { category } : {},
        everyWord(q, (w) => {
          const has = containsText(w);
          return [{ name: has }, { visitingStudent: has }, { purpose: has }, ...phoneWords(w).map((v) => ({ phone: { contains: v } }))];
        }),
      ],
    };
    const total = q || (category && category !== "ALL") ? await prisma.outsider.count({ where }) : outsidersTotal;
    const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
    const found = total
      ? await prisma.outsider.findMany({
          where,
          orderBy: [{ entryTime: "desc" }, { id: "desc" }],
          skip: (current - 1) * pageSize,
          take: pageSize,
          // Meeting a faculty / staff member (host, exit code state, how they left, Reception)
          include: {
            visitPass: {
              select: {
                hostName: true, status: true, metAt: true, code: true, attempts: true, exitMethod: true, overrideReason: true, exitedByName: true,
                receptionOutcome: true, receptionNote: true, receptionByName: true, receptionAt: true,
              },
            },
          },
        })
      : [];
    // The code itself is not sent: only whether one is needed / locked
    const rows = found.map(({ visitPass: p, ...o }) => ({
      ...o,
      visitPass: p
        ? {
            hostName: p.hostName, status: p.status, metAt: p.metAt, exitMethod: p.exitMethod, overrideReason: p.overrideReason, exitedByName: p.exitedByName,
            needsCode: p.status !== "EXITED" && !!p.code, locked: p.attempts >= MAX_CODE_TRIES,
            receptionOutcome: p.receptionOutcome, receptionNote: p.receptionNote, receptionByName: p.receptionByName, receptionAt: p.receptionAt,
          }
        : null,
    }));
    return { stats, counts, tab, rows, total, page: current, pageSize };
  }

  // A record belongs to a student or a faculty member. Faculty records are sent in
  // the same shape (name, ID, email, phone) so the page shows the right person.
  const personOf = (r: any) =>
    r.student ??
    (r.faculty
      ? {
          isFaculty: true,
          studentRoll: r.faculty.employeeId || "Faculty",
          department: r.faculty.department,
          designation: r.faculty.designation,
          profile: r.faculty.profile,
        }
      : null);
  const personSelect = {
    student: { include: { profile: { select: { id: true, name: true, email: true, phone: true } } } },
    faculty: {
      select: { employeeId: true, department: true, designation: true, profile: { select: { id: true, name: true, email: true, phone: true } } },
    },
  } as const;

  const type = tab === "exits" ? ("EXIT" as const) : ("ENTRY" as const);
  const personFields = (has: ReturnType<typeof containsText>) => [
    { student: { profile: { name: has } } },
    { student: { studentRoll: has } },
    { faculty: { profile: { name: has } } },
    { faculty: { employeeId: has } },
  ];
  const movementWhere: Prisma.MovementWhereInput = {
    type,
    createdAt: day,
    ...everyWord(q, (w) => {
      const has = containsText(w);
      return [
        ...personFields(has),
        { gate: { name: has } },
        { permission: { purpose: has } },
        ...(type === "EXIT" ? [{ permission: { destination: has } }] : []),
      ];
    }),
  };
  // Approved passes not scanned yet are listed after the gate scans, flagged (never counted as movements)
  const requestWhere: Prisma.PermissionWhereInput = {
    type,
    createdAt: day,
    status: "APPROVED",
    movements: { none: { type } },
    ...everyWord(q, (w) => {
      const has = containsText(w);
      return [...personFields(has), { purpose: has }, ...(type === "EXIT" ? [{ destination: has }] : [])];
    }),
  };
  const [movementTotal, requestTotal] = q
    ? await Promise.all([prisma.movement.count({ where: movementWhere }), prisma.permission.count({ where: requestWhere })])
    : type === "EXIT"
    ? [exitsToday, exitRequestsToday]
    : [entriesToday, entryRequestsToday];

  const merged = await pageMerged<"movement" | "request">(
    [
      {
        kind: "movement",
        total: movementTotal,
        heads: (take) => prisma.movement.findMany({ where: movementWhere, orderBy: NEWEST_FIRST, take, select: { id: true, createdAt: true } }),
        rows: (ids) =>
          prisma.movement.findMany({
            where: { id: { in: ids } },
            include: {
              permission: { select: { purpose: true, destination: true } },
              ...personSelect,
              gate: { select: { name: true, location: true } },
              securityUser: { include: { profile: { select: { name: true } } } },
            },
          }),
      },
      {
        kind: "request",
        total: requestTotal,
        heads: (take) => prisma.permission.findMany({ where: requestWhere, orderBy: NEWEST_FIRST, take, select: { id: true, createdAt: true } }),
        rows: (ids) => prisma.permission.findMany({ where: { id: { in: ids } }, include: personSelect }),
      },
    ],
    page,
    pageSize
  );

  const rows = merged.items.map(({ kind, data: r }) =>
    kind === "movement"
      ? { ...r, student: personOf(r) }
      : {
          id: r.id,
          isRequest: true,
          type: r.type,
          createdAt: r.createdAt,
          student: personOf(r),
          gate: { name: "Not scanned yet", location: "Pass request" },
          permission: { purpose: r.purpose, destination: r.destination },
          securityUser: null,
        }
  );

  return { stats, counts, tab, rows, total: merged.total, page: merged.page, pageSize };
}


// ──────────────────────────────────────────────────────────────
// PORTAL ⇄ SUPABASE AUTH SYNC (Admin only)
// ──────────────────────────────────────────────────────────────

// The check lists every Supabase login (~5,000: several calls, ~1 MB), so it is not repeated on
// every visit to User Management: one answer is reused for 15 minutes (database triggers keep the
// two in step live; this is only the safety check). A fix clears it.
const SYNC_REPORT_TTL_MS = 15 * 60_000;
let syncReportCache: { at: number; report: Awaited<ReturnType<typeof getSyncReport>> } | null = null;

/** Compares portal accounts with Supabase Auth logins. */
export async function getAccountSyncStatus() {
  await requireRole("ADMIN");
  try {
    if (syncReportCache && Date.now() - syncReportCache.at < SYNC_REPORT_TTL_MS) return { report: syncReportCache.report };
    const report = await getSyncReport();
    syncReportCache = { at: Date.now(), report };
    return { report };
  } catch (err: any) {
    console.error("[getAccountSyncStatus]", err?.message);
    return { error: "Could not read Supabase Auth logins. Try again shortly." };
  }
}

/** Removes/disables portal accounts without a login and fixes email differences. */
export async function fixAccountSync() {
  await requireRole("ADMIN");
  try {
    syncReportCache = null;
    const result = await reconcilePortalWithLogins();
    clearAdminCaches();
    revalidatePath("/admin/users");
    return { success: true, ...result };
  } catch (err: any) {
    console.error("[fixAccountSync]", err?.message);
    return { error: "Sync failed. No changes were made where the login list could not be read." };
  }
}

/** Deletes a Supabase login that has no portal account. */
export async function removeLoginWithoutPortal(authUserId: string) {
  await requireRole("ADMIN");
  if (typeof authUserId !== "string" || !authUserId) return { error: "Invalid login" };
  syncReportCache = null;
  const res = await deleteLoginWithoutPortal(authUserId);
  if (res.error) return { error: res.error };
  return { success: true };
}

// Outsider / visitor actions live in ./outsiders.ts (single implementation).

export async function getWardenStudents() {
  const user = await requireRole("WARDEN");

  const warden = await prisma.warden.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, hostelBlock: true },
  });

  if (!warden) return { students: [] };

  const students = await prisma.student.findMany({
    where: { wardenId: warden.id, graduatedAt: null },
    include: {
      profile: true,
      mentors: { select: { faculty: { select: { id: true, profile: { select: { name: true } } } } } },

      permissions: {
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
    orderBy: { studentRoll: "asc" },
  });

  return {
    students: students.map(s => ({
      id: s.id,
      name: s.profile.name,
      email: s.profile.email,
      phone: s.profile.phone,
      rollNo: s.studentRoll,
      department: s.department,
      year: s.year,
      section: s.section,
      roomNumber: s.roomNumber,
      active: s.profile.active,
      studentType: s.studentType,
      mentors: s.mentors,
      lastPermission: s.permissions[0] || null,
    })),
    warden,
  };
}




/**
 * Sets a new password for someone else's login.
 * - Main Admin: any account except other Admins.
 * - HOD: students and faculty of their own department only.
 */
export async function resetUserPassword(profileId: string, newPassword: string) {
  const user = await requireRole("ADMIN", "FACULTY_ADMIN", "WARDEN");
  if (typeof profileId !== "string" || !profileId) return { error: "User not found" };
  if (typeof newPassword !== "string" || newPassword.length < 8) return { error: "Password must be at least 8 characters" };
  // Generous for real use, but stops a misused staff session from mass-changing passwords
  if (!checkRateLimit(`password-reset:${user.id}`, { maxAttempts: 30, windowMs: 15 * 60_000 }).allowed) {
    return { error: "Too many password changes in a short time. Please wait a few minutes." };
  }
  if (newPassword.length > 72) return { error: "Password must be at most 72 characters" };

  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { userId: true, role: true, name: true } });
  if (!target) return { error: "User not found" };
  if (target.userId === user.userId) return { error: "Change your own password in Settings" };

  if (user.role === "ADMIN") {
    if (target.role === "ADMIN") return { error: "Admin passwords cannot be reset here" };
  } else if (user.role === "WARDEN") {
    // Warden: only their own hostel students
    if (target.role !== "STUDENT") return { error: "You can change passwords only for your hostel students" };
    const scope = await getStaffScope(user);
    if (!(await canViewProfile(scope, profileId))) return { error: "This student is not assigned to you" };
  } else {
    // HOD: only their department's students and faculty
    if (target.role !== "STUDENT" && target.role !== "FACULTY") {
      return { error: "You can reset passwords only for students and faculty" };
    }
    const scope = await getStaffScope(user);
    if (!(await canViewProfile(scope, profileId))) return { error: "This person is not in your department" };
  }

  // Recorded on the login itself (same request, no extra table): the student is
  // told who changed it the next time they sign in.
  const changedByRole = user.role === "ADMIN" ? "Administrator" : user.role === "WARDEN" ? "Warden" : "HOD";
  const { error } = await getAdminSupabase().auth.admin.updateUserById(target.userId, {
    password: newPassword,
    // The person chooses their own password at the next sign-in (merged into their other details)
    user_metadata: { must_change_password: true },
    app_metadata: {
      password_changed_by: user.name,
      password_changed_by_role: changedByRole,
      password_changed_at: new Date().toISOString(),
      password_notice_pending: true,
    },
  });
  if (error) {
    console.error("[resetUserPassword] failed:", error.message);
    return { error: "Could not change the password. Please try again." };
  }
  // The student is told only that it changed; their mentors and HOD hear who reset it
  if (target.role === "STUDENT") notifyStudentPasswordChanged({ profileId, by: { profileId: user.profileId, name: user.name, role: user.role } });
  return { success: true };
}

/**
 * Admin: signs one person out of every device. Their sessions are removed and a marker makes any
 * still-valid access token stop working at once (src/lib/auth/sign-out-all.ts); they sign in again
 * with their password. Gate-tablet devices are not touched.
 */
export async function signOutUserEverywhere(profileId: string) {
  const user = await requireRole("ADMIN", "GUARD_SUPERVISOR");
  if (typeof profileId !== "string" || !profileId) return { error: "User not found" };
  if (!checkRateLimit(`sign-out-all:${user.id}`, { maxAttempts: 30, windowMs: 15 * 60_000 }).allowed) {
    return { error: "Too many sign-outs in a short time. Please wait a few minutes." };
  }
  const target = await prisma.profile.findUnique({ where: { id: profileId }, select: { userId: true, name: true, role: true } });
  if (!target) return { error: "User not found" };
  // The Security Supervisor may only sign a guard out (never another role)
  if (user.role === "GUARD_SUPERVISOR" && target.role !== "SECURITY") return { error: "You can only sign a security guard out." };
  if (target.userId === user.userId) return { error: "You cannot sign yourself out of all devices here. Use Log out." };
  try {
    if (!(await signOutEverywhere(target.userId, { name: user.name, role: "Administrator" }))) {
      return { error: "This person has no login to sign out." };
    }
  } catch (err: any) {
    console.error("[signOutUserEverywhere] failed:", err?.message);
    return { error: "Could not sign them out. Please try again." };
  }
  invalidateProfileCache(target.userId);
  // Every open screen of theirs signs itself out at once (after the answer)
  notifyTopic(personalTopic(target.userId), SIGN_OUT_TOPIC);
  return { success: true, at: new Date().toISOString(), by: user.name };
}

const SWAP_ROLES = ["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR"] as const;
type SwapRole = (typeof SWAP_ROLES)[number];
const SWAP_LABEL: Record<SwapRole, string> = { FACULTY: "Faculty", FACULTY_ADMIN: "HOD", DEAN: "Dean", DIRECTOR: "Director" };

/**
 * Admin: moves a staff member between the faculty-type roles (Faculty, HOD, Dean, Director), in either
 * direction. Without `confirmed` it only reads and returns a preview (nothing is written); with it, the
 * change is made. What happens:
 * - The Faculty record (department, designation, employee id, mentors) is kept as it is.
 * - A Dean who approved faculty passes (maxApprovals) is switched off when leaving Dean, and a new Dean
 *   starts switched off (the Admin turns "Approves faculty passes" on in Edit): there is never a stale approver.
 * - Pending passes they were to decide are NOT silently moved to someone else: the preview counts the ones
 *   nobody else could decide (an HOD with no other HOD in the department; the approving Dean), and the Admin must
 *   confirm knowing it. Their own pending passes are re-routed to the approving Dean when they become HOD / Dean /
 *   Director (the rule: those passes go to the Dean).
 * - Their sessions are ended and the person is told: the new role's screens need a fresh sign-in.
 * - Not allowed: your own role, an Admin, or a role outside the faculty types.
 */
export async function changeStaffRole(profileId: string, newRole: string, confirmed = false) {
  const admin = await requireRole("ADMIN");
  if (typeof profileId !== "string" || !profileId) return { error: "User not found" };
  if (!(SWAP_ROLES as readonly string[]).includes(newRole)) return { error: "Choose Faculty, HOD, Dean or Director." };
  const to = newRole as SwapRole;
  if (!checkRateLimit(`role-change:${admin.id}`, { maxAttempts: 20, windowMs: 15 * 60_000 }).allowed) {
    return { error: "Too many role changes in a short time. Please wait a few minutes." };
  }
  const target = await prisma.profile.findUnique({
    where: { id: profileId },
    select: { id: true, userId: true, name: true, role: true, active: true, faculty: { select: { id: true, department: true, designation: true, maxApprovals: true } } },
  });
  if (!target) return { error: "User not found" };
  if (target.id === admin.profileId || target.userId === admin.userId) return { error: "You cannot change your own role." };
  if (target.role === "ADMIN") return { error: "An Admin's role cannot be changed here, so there is always an Admin." };
  if (!(SWAP_ROLES as readonly string[]).includes(target.role) || !target.faculty) return { error: "Only Faculty, HOD, Dean and Director accounts can be changed here." };
  const from = target.role as SwapRole;
  if (from === to) return { error: `They are already ${SWAP_LABEL[to]}.` };
  const fac = target.faculty;
  if (to === "FACULTY_ADMIN" && getDepartmentVariants(fac.department).length === 0) {
    return { error: "Set their department first (Edit): an HOD needs one." };
  }
  if (to === "DIRECTOR" && !fac.designation?.trim()) return { error: "Set their title first (Edit): a Director needs one, e.g. Managing Director." };

  // Pending passes this person was to decide, and whether someone else still could
  let stranded = 0;
  let strandedWho = "";
  if (from === "FACULTY_ADMIN") {
    const variants = getDepartmentVariants(fac.department);
    const otherHod = variants.length
      ? await prisma.faculty.count({ where: { id: { not: fac.id }, department: { in: variants }, profile: { role: "FACULTY_ADMIN", active: true } } })
      : 0;
    if (otherHod === 0) {
      stranded = await prisma.permission.count({
        where: {
          status: "PENDING",
          approverType: "FACULTY_ADMIN",
          AND: [{ OR: [{ facultyId: null }, { facultyId: { not: fac.id } }] }],
          OR: [
            { approverId: { in: [target.id, fac.id] } },
            ...(variants.length ? [{ student: { department: { in: variants } } }, { faculty: { department: { in: variants } } }] : []),
          ],
        },
      });
      strandedWho = "No other active HOD is in their department";
    }
  } else if (from === "DEAN" && deanCanApprove(fac)) {
    stranded = await prisma.permission.count({
      where: {
        status: "PENDING",
        facultyId: { not: null },
        AND: [{ facultyId: { not: fac.id } }, { OR: [{ approverType: "DEAN" }, { approvalMode: "BOTH" }] }],
      },
    });
    strandedWho = "This Dean is the one who approves faculty passes";
  } else if (from === "DIRECTOR" && principalCanApprove(fac)) {
    stranded = await prisma.permission.count({
      where: { status: "PENDING", approverType: "DIRECTOR", facultyId: { not: null }, AND: [{ facultyId: { not: fac.id } }] },
    });
    strandedWho = "This Director is the Principal who approves faculty passes";
  }
  const approvedFacultyPasses = (from === "DEAN" && deanCanApprove(fac)) || (from === "DIRECTOR" && principalCanApprove(fac));
  const ownPending = to === "FACULTY" ? 0 : await prisma.permission.count({ where: { facultyId: fac.id, status: "PENDING", approverType: { not: "DEAN" } } });

  if (!confirmed) {
    return {
      preview: {
        name: target.name,
        from: SWAP_LABEL[from],
        to: SWAP_LABEL[to],
        stranded,
        strandedWho,
        approvedFacultyPasses,
        approverRole: from === "DIRECTOR" ? "Principal" : "Dean",
        ownPending,
      },
    };
  }

  // Their own pending passes go to the approving Dean (the rule for HOD / Dean / Director passes)
  let reroute: { id: string } | null = null;
  if (ownPending > 0) {
    reroute = await prisma.profile.findFirst({
      where: { role: "DEAN", active: true, id: { not: target.id }, faculty: { maxApprovals: { gt: 0 } } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
  }
  try {
    await prisma.$transaction([
      prisma.profile.update({ where: { id: target.id }, data: { role: to as Role } }),
      // Leaving Dean, or becoming one: never an approver until the Admin switches it on
      // (Leaving Director: no longer the Principal who approves, same reset)
      ...(from === "DEAN" || to === "DEAN" || (from === "DIRECTOR" && principalCanApprove(fac)) ? [prisma.faculty.update({ where: { id: fac.id }, data: { maxApprovals: 0 } })] : []),
      ...(reroute
        ? [
            passChangeStep("Approver changed role: pending passes sent to the Dean"),
            prisma.permission.updateMany({
              where: { facultyId: fac.id, status: "PENDING", approverType: { not: "DEAN" } },
              data: { approverType: "DEAN", approverId: reroute.id, approvalMode: "SINGLE" },
            }),
          ]
        : []),
    ]);
  } catch (err: any) {
    console.error("[changeStaffRole] failed:", err?.message);
    return { error: "Could not change the role. Please try again." };
  }
  clearAdminCaches();
  invalidateProfileCache(target.userId);
  clearRoleLine(target.id);
  // The new role's screens and rights need a fresh sign-in on every device
  try {
    await signOutEverywhere(target.userId, { name: admin.name, role: "Administrator" });
    notifyTopic(personalTopic(target.userId), SIGN_OUT_TOPIC);
  } catch (err: any) {
    console.warn("[changeStaffRole] sign-out failed:", err?.message);
  }
  notifyRoleChanged({ target: { id: target.id, userId: target.userId, name: target.name }, from: SWAP_LABEL[from], to: SWAP_LABEL[to], by: { profileId: admin.profileId, name: admin.name } });
  revalidatePath("/admin/users");
  const noApprovingDean = (to === "FACULTY_ADMIN" || to === "DEAN" || to === "DIRECTOR") && ownPending > 0 && !reroute;
  return { success: true, role: to, stranded, approvedFacultyPasses, approverRole: from === "DIRECTOR" ? "Principal" : "Dean", noApprovingDean };
}

/** Everyone matching the Admin users list's search + filters (not Admins, not yourself), for a group disable / enable */
export async function getUserGroup(roleFilter: string | undefined, filters: UserListFilters | undefined) {
  const admin = await requireRole("ADMIN");
  const where: Prisma.ProfileWhereInput = { AND: [usersWhere(roleFilter, filters), { role: { not: "ADMIN" } }, { id: { not: admin.profileId } }] };
  const [rows, total] = await Promise.all([
    prisma.profile.findMany({ where, select: { id: true }, orderBy: { name: "asc" }, take: 3000 }),
    prisma.profile.count({ where }),
  ]);
  return { success: true as const, ids: rows.map((r) => r.id), total, capped: total > 3000 };
}

/** The Admin users list's search + filters as one database condition */
function usersWhere(roleFilter: string | undefined, filters: UserListFilters | undefined): Prisma.ProfileWhereInput {
  const f = filters && typeof filters === "object" ? filters : {};
  const str = (v: unknown, max = 60) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const and: Prisma.ProfileWhereInput[] = [];
  if (roleFilter) and.push({ role: roleFilter as Role });
  const q = str(f.q, 80);
  const byWords = everyWord(q, (w) => {
    const ci = { contains: w, mode: "insensitive" as const };
    return [
      { name: ci },
      { email: ci },
      ...phoneWords(w).map((v) => ({ phone: { contains: v } })),
      { student: { studentRoll: ci } },
      { faculty: { employeeId: ci } },
      { warden: { employeeId: ci } },
      { securityStaff: { employeeId: ci } },
    ];
  });
  if (q) and.push(byWords);
  const dept = str(f.department);
  if (dept) {
    const v = getDepartmentVariants(dept);
    and.push({ OR: [{ student: { department: { in: v } } }, { faculty: { department: { in: v } } }] });
  }
  const course = str(f.course, 20);
  if (course) and.push({ student: { course } });
  const year = Number(str(f.year, 2));
  if (Number.isInteger(year) && year > 0 && year < 10) and.push({ student: { year } });
  const section = str(f.section, 10);
  if (section) and.push({ student: { section: section === "NONE" ? null : section } });
  const type = str(f.type, 20);
  if (type === "DAY_SCHOLAR" || type === "HOSTELLER") and.push({ student: { studentType: type } });
  const mentor = str(f.mentor, 10);
  if (mentor === "WITH") and.push({ student: { facultyId: { not: null } } });
  else if (mentor === "WITHOUT") and.push({ student: { facultyId: null } });
  const status = str(f.status, 10);
  if (status === "GRADUATED") {
    and.push({ student: { is: { graduatedAt: { not: null } } } });
  } else {
    // Graduates live under "Graduated"; every other list shows the current people only
    and.push({ OR: [{ student: { is: null } }, { student: { is: { graduatedAt: null } } }] });
    if (status === "ACTIVE") and.push({ active: true });
    else if (status === "DISABLED") and.push({ active: false });
    else if (status === "OUT") {
      // Out right now: the same rule as the Admin dashboard's "Students out" / "Faculty out"
      and.push({
        OR: [
          { student: { is: studentsOutWhere(istStartOfDay()) } },
          { faculty: { is: { permissions: { some: { status: "EXITED" } } } } },
        ],
      });
    }
  }
  return and.length ? { AND: and } : {};
}

/**
 * Head Security (or the Main Admin) disables / enables a guard of their gate, e.g. one who resigned.
 * Disabling needs a reason; the guard cannot sign in any more (email or gate tablet PIN) and every open
 * session ends at once. Admins are told. Head Security cannot switch off their own account or another Head.
 */
export async function setGuardActiveByHead(staffId: string, active: boolean, reason?: string) {
  const { gateManager } = await import("@/lib/auth/gate-device");
  const mgr = await gateManager();
  if (!mgr) return { error: "Only Head Security or the Main Admin can do this" };
  if (typeof staffId !== "string" || !/^[0-9a-f-]{36}$/i.test(staffId)) return { error: "Staff member not found" };
  const staff = await prisma.securityStaff.findFirst({
    where: { id: staffId, profile: { role: "SECURITY" }, ...(mgr.allGates ? {} : { gateId: mgr.gateId ?? "none" }) },
    select: { isHead: true, profile: { select: { id: true, name: true, active: true, role: true, userId: true } } },
  });
  if (!staff) return { error: "Staff member not found" };
  const profile = staff.profile;
  if (profile.id === mgr.user.profileId) return { error: "You cannot disable your own account" };
  if (staff.isHead && !mgr.isAdmin) return { error: "Only the Main Admin can disable a Head Security account" };
  if (profile.active === active) return { success: true };
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length > 300) return { error: "The reason is too long (300 characters at most)." };
  if (!active && why.length < 2) return { error: "Enter the reason for disabling this account." };

  // Side by side (each is a separate trip): sign-in access, and the reason kept with the login
  const [{ error: authError }] = await Promise.all([
    getAdminSupabase().auth.admin.updateUserById(profile.userId, { ban_duration: active ? "none" : "876000h" }),
    (active ? clearDisabledInfo(profile.userId) : writeDisabledInfo(profile.userId, { name: mgr.user.name, role: mgr.user.role }, why)).catch((err: any) =>
      console.warn("[setGuardActiveByHead] reason not saved:", err?.message)
    ),
  ]);
  if (authError) return { error: "Could not change sign-in access. Please try again." };
  // The account, and (disabling) every device signed out, together
  await Promise.all([
    prisma.profile.update({ where: { id: profile.id }, data: { active } }),
    active
      ? Promise.resolve()
      : signOutEverywhere(profile.userId, { name: mgr.user.name, role: "Account disabled" })
          .then(() => notifyTopic(personalTopic(profile.userId), SIGN_OUT_TOPIC))
          .catch((err: any) => console.warn("[setGuardActiveByHead] sign-out not saved:", err?.message)),
  ]);
  invalidateProfileCache(profile.userId);
  clearAdminCaches();
  // The Admins are told after the answer has gone back. (No page refresh here: the Admin's Users
  // page loads fresh each visit, and a refresh would make this screen wait for its own re-render.)
  notifyAccountStatusChanged({
    target: { id: profile.id, name: profile.name, role: profile.role, department: null },
    disabled: !active,
    reason: why,
    by: { profileId: mgr.user.profileId, name: mgr.user.name },
  });
  return { success: true };
}
