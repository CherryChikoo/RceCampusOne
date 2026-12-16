"use server";

/**
 * Undo an over-time change on a faculty 1-Hour Permission (a second hour, or a Half-Day CL).
 * For when it was not their fault — e.g. the guard scanned the return late, or they were out on
 * college work. The pass is a 1-Hour Permission again; who undid it and why stay on the pass.
 *
 * Who may undo: the faculty member's HOD (same department), the Dean / Principal who approved
 * the pass, and the Main Admin.
 */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { getDepartmentVariants } from "@/lib/constants";
import { undoOverstayRow } from "@/lib/passes/overstay";
import { notifyLive, notifyOverstay } from "@/lib/realtime/notify";

export async function undoOverstay(permissionId: string, reason: string) {
  const user = await requireRole("ADMIN", "FACULTY_ADMIN", "DEAN", "DIRECTOR");
  if (typeof permissionId !== "string" || !permissionId) return { error: "Pass not found" };
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3) return { error: "Write why (at least 3 letters)" };
  if (why.length > 300) return { error: "Keep the reason under 300 letters" };

  const [pass, me] = await Promise.all([
    prisma.permission.findUnique({
      where: { id: permissionId },
      select: { id: true, studentId: true, approverId: true, hodApproverId: true, deanApproverId: true, faculty: { select: { department: true } } },
    }),
    prisma.profile.findUnique({ where: { id: user.profileId }, select: { name: true, faculty: { select: { id: true, department: true } } } }),
  ]);
  if (!pass || pass.studentId || !pass.faculty) return { error: "Pass not found" };

  let allowed = user.role === "ADMIN";
  if (!allowed && user.role === "FACULTY_ADMIN" && me?.faculty?.department) {
    const dept = me.faculty.department;
    allowed = !!pass.faculty.department && [dept, ...getDepartmentVariants(dept)].includes(pass.faculty.department);
  }
  if (!allowed && (user.role === "DEAN" || user.role === "DIRECTOR")) {
    const mine = [user.profileId, me?.faculty?.id].filter(Boolean);
    allowed = [pass.approverId, pass.hodApproverId, pass.deanApproverId].some((x) => !!x && mine.includes(x));
  }
  if (!allowed) return { error: "Only their HOD or the approver can undo this" };

  try {
    const undone = await prisma.$transaction((tx) => undoOverstayRow(tx, permissionId, me?.name ?? "", why));
    if (!undone) return { error: "Already undone" };
  } catch (err) {
    console.warn("[overstay] undo failed:", (err as Error)?.message);
    return { error: "Could not undo. Try again." };
  }

  notifyOverstay(permissionId);
  notifyLive("gate");
  revalidatePath("/faculty");
  return { success: true };
}
