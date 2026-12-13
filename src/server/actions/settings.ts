"use server";

import { getAuthUser, invalidateProfileCache } from "@/lib/auth/helpers";
import { prisma } from "@/lib/db/prisma";
import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { z } from "zod";
import { clearRoleLine, deanTitle } from "@/lib/auth/titles";
import { checkRateLimit, resetRateLimit } from "@/lib/auth/rate-limiter";
import { notifyStudentPasswordChanged, notifyOwnDetailsChanged, notifyDepartmentHods } from "@/lib/notifications/account-events";

function getAdminSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/** Non-persisting anon client, used only to re-verify the current password. */
function getVerifierSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

const settingsSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(100),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[0-9][0-9\s-]{8,16}[0-9])?$/, "Enter a valid phone number")
    .optional()
    .or(z.literal("")),
  currentPassword: z.string().optional().or(z.literal("")),
  password: z.string().optional().or(z.literal("")),
  // Directors, Deans and HODs only
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200).optional().or(z.literal("")),
  employeeId: z.string().trim().toUpperCase().max(50).optional().or(z.literal("")),
  title: z.string().trim().max(100).optional().or(z.literal("")),
  // Admins and faculty-type logins: their own designation / title
  designation: z.string().trim().max(100).optional().or(z.literal("")),
  // Faculty-type logins: their own department
  department: z.string().trim().max(100).optional().or(z.literal("")),
});

/** Roles that manage their own profile details (department stays admin-managed). */
const SELF_MANAGED = ["DIRECTOR", "DEAN", "FACULTY_ADMIN", "FACULTY"] as const;

/**
 * Users update their own name, phone and (optionally) password.
 * Directors, Deans and HODs may also change their email and Employee ID.
 * Designation / title, department and role are set by the Main Admin only
 * (Admin → Users); department controls approval scope.
 */
export async function updateProfileSettings(formData: FormData) {
  const user = await getAuthUser();
  if (!user) return { error: "Unauthorized" };
  const selfManaged = (SELF_MANAGED as readonly string[]).includes(user.role);

  const parsed = settingsSchema.safeParse({
    name: (formData.get("name") as string) ?? "",
    phone: (formData.get("phone") as string) ?? "",
    currentPassword: (formData.get("currentPassword") as string) ?? "",
    password: (formData.get("password") as string) ?? "",
    email: selfManaged ? ((formData.get("email") as string) ?? "") : "",
    employeeId: selfManaged ? ((formData.get("employeeId") as string) ?? "") : "",
    designation: user.role === "ADMIN" || selfManaged ? ((formData.get("designation") as string) ?? "") : "",
    department: selfManaged ? ((formData.get("department") as string) ?? "") : "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { name, currentPassword } = parsed.data;
  const phone = parsed.data.phone || null;
  const password = parsed.data.password || "";
  const newEmail = selfManaged && parsed.data.email && parsed.data.email.toLowerCase() !== user.email.toLowerCase()
    ? parsed.data.email.toLowerCase()
    : null;

  // Faculty-record details (employee ID, designation, department) for faculty, HODs, Deans and the Director
  let facultyUpdate: { employeeId: string | null; designation?: string | null; department?: string } | null = null;
  let deptChange: { from: string; to: string } | null = null;
  // Work details that really changed (for the people above them)
  const workChanged: string[] = [];
  if (selfManaged) {
    const current = await prisma.faculty.findUnique({ where: { profileId: user.id }, select: { department: true, designation: true, employeeId: true } });
    facultyUpdate = { employeeId: parsed.data.employeeId?.trim() || null };
    if (current && (current.employeeId ?? null) !== facultyUpdate.employeeId) workChanged.push("employee ID");
    if (formData.has("designation")) {
      facultyUpdate.designation = parsed.data.designation?.trim() || null;
      if (current && (current.designation ?? null) !== facultyUpdate.designation) workChanged.push(user.role === "DIRECTOR" ? "title" : "designation");
    }
    const dept = parsed.data.department?.trim() || "";
    if (formData.has("department")) {
      if (!dept) return { error: "Choose your department" };
      if (current && dept !== (current.department ?? "")) {
        facultyUpdate.department = dept;
        deptChange = { from: current.department ?? "", to: dept };
      }
    }
  }

  // Security accounts change only their name and phone; login details are managed by the admin
  if (user.role === "SECURITY" && (password || newEmail)) {
    return { error: "Ask the administrator to change your email or password." };
  }
  // Students change their own password any time (current password required below); their email stays as the college set it
  if (user.role === "STUDENT" && newEmail) {
    return { error: "Your email is set by the college." };
  }
  if (password && password.length < 8) return { error: "New password must be at least 8 characters" };
  if (password || newEmail) {
    if (!currentPassword) {
      return { error: newEmail ? "Enter your current password to change your email" : "Enter your current password to set a new one" };
    }
    // Re-authenticate: a hijacked session alone must not be enough to take over the account.
    // Limited like the login (5 tries / 15 min), so it can't be used to guess the password.
    const limitKey = `password-check:${user.id}`;
    const limit = checkRateLimit(limitKey, { maxAttempts: 5, windowMs: 15 * 60_000, blockDurationMs: 30 * 60_000 });
    if (!limit.allowed) {
      return { error: `Too many attempts. Try again in ${Math.ceil((limit.resetAt - Date.now()) / 60_000)} minutes.` };
    }
    const { error: verifyError } = await getVerifierSupabase().auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    });
    if (verifyError) return { error: "Current password is incorrect" };
    resetRateLimit(limitKey);
  }

  if (newEmail) {
    const taken = await prisma.profile.findUnique({ where: { email: newEmail }, select: { id: true } });
    if (taken && taken.id !== user.id) return { error: "That email is already used by another account" };
  }
  if (facultyUpdate?.employeeId) {
    const taken = await prisma.faculty.findUnique({ where: { employeeId: facultyUpdate.employeeId }, select: { profileId: true } });
    if (taken && taken.profileId !== user.id) return { error: "That Employee ID is already used by another account" };
  }

  try {
    const before = await prisma.profile.findUnique({ where: { id: user.id }, select: { name: true, phone: true, email: true } });
    const { error: authError } = await getAdminSupabase().auth.admin.updateUserById(user.userId, {
      // A password chosen here is their own: the "starting password" reminder ends
      user_metadata: { name, full_name: name, display_name: name, phone, ...(password ? { must_change_password: false } : {}) },
      ...(password ? { password } : {}),
      ...(newEmail ? { email: newEmail, email_confirm: true } : {}),
    });
    if (authError) {
      console.error("[updateProfileSettings] Supabase auth update error:", authError.message);
      return { error: newEmail && /already|exists|registered/i.test(authError.message) ? "That email is already used by another login" : "Failed to update account" };
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.profile.update({
          where: { id: user.id },
          data: {
            name,
            phone,
            ...(newEmail ? { email: newEmail } : {}),
            ...(user.role === "ADMIN" ? { designation: parsed.data.designation || null } : {}),
          },
        });
        if (facultyUpdate) {
          await tx.faculty.update({ where: { profileId: user.id }, data: facultyUpdate });
        }
        // The title under "Gate Pass" follows the designation
        if (facultyUpdate?.designation !== undefined) {
          await tx.profile.update({ where: { id: user.id }, data: { designation: facultyUpdate.designation } });
        }
      });
    } catch (err) {
      // Put the login back so the two never disagree
      await getAdminSupabase()
        .auth.admin.updateUserById(user.userId, {
          user_metadata: { name: before?.name, full_name: before?.name, display_name: before?.name, phone: before?.phone ?? null },
          ...(newEmail && before?.email ? { email: before.email, email_confirm: true } : {}),
        })
        .catch(() => {});
      throw err;
    }

    invalidateProfileCache(user.userId);
    clearRoleLine(user.id);

    revalidatePath("/settings");
    revalidatePath("/", "layout");

    // A student is told only that it changed; their mentors and HOD hear whose
    if (password && user.role === "STUDENT") notifyStudentPasswordChanged({ profileId: user.id, by: null });

    // Work details changed: role line and profile caches refresh; a department change is told to the Admins
    if (facultyUpdate) {
      clearRoleLine(user.id);
      invalidateProfileCache(user.userId);
    }
    // The people above them hear which details changed (a student's password is told separately, above)
    {
      const fields: string[] = [];
      if (before && before.name !== name) fields.push("name");
      if (before && (before.phone ?? null) !== phone) fields.push("phone number");
      if (newEmail) fields.push("email");
      if (password && user.role !== "STUDENT") fields.push("password");
      fields.push(...workChanged);
      // A department change names both departments (it decides which passes an HOD approves)
      if (deptChange) fields.push(`department (${deptChange.from || "none"} → ${deptChange.to})`);
      notifyOwnDetailsChanged({ person: { id: user.id, name, role: user.role }, fields });
      // A department move: the HODs of both departments hear it too (normal alert)
      if (deptChange) notifyDepartmentHods({ person: { id: user.id, name }, ...deptChange });
    }

    if (password) {
      // This device gets a fresh login at once (its old one still said "starting password")
      try {
        const supabase = await createServerSupabaseClient();
        await supabase.auth.refreshSession();
      } catch {
        // the next hourly renewal clears it anyway
      }
      (await cookies()).set("gp_pw_start", "", { path: "/", maxAge: 0 });
    }

    return { success: true, passwordChanged: !!password, updatedUser: { name, phone, email: newEmail ?? user.email } };
  } catch (err: any) {
    console.error("[updateProfileSettings] Error:", err?.message);
    if (err?.code === "P2002") return { error: "That email or Employee ID is already in use" };
    return { error: "Failed to update profile settings" };
  }
}

/**
 * Set your own profile photo (any role). The browser sends a 256×256 JPEG;
 * it replaces the previous one (one file per person).
 */
export async function updateMyAvatar(base64Data: string) {
  const user = await getAuthUser();
  if (!user) return { error: "Please sign in again." };
  if (typeof base64Data !== "string" || !base64Data.startsWith("data:image/jpeg;base64,")) {
    return { error: "Invalid photo" };
  }
  const { uploadAvatarAdmin } = await import("@/lib/storage/storage-admin");
  const res = await uploadAvatarAdmin(base64Data, user.profileId);
  if (res.error) return { error: res.error };
  await prisma.profile.update({ where: { id: user.profileId }, data: { avatarUpdatedAt: new Date() } });
  invalidateProfileCache(user.userId);
  revalidatePath("/", "layout");
  return { success: true };
}

/** Remove your own profile photo. */
export async function removeMyAvatar() {
  const user = await getAuthUser();
  if (!user) return { error: "Please sign in again." };
  const { deleteAvatarAdmin } = await import("@/lib/storage/storage-admin");
  await deleteAvatarAdmin(user.profileId).catch(() => {});
  await prisma.profile.update({ where: { id: user.profileId }, data: { avatarUpdatedAt: null } });
  invalidateProfileCache(user.userId);
  revalidatePath("/", "layout");
  return { success: true };
}
