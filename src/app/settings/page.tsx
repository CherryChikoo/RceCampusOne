import { avatarUrlFor, requireAuth } from "@/lib/auth/helpers";
import { prisma } from "@/lib/db/prisma";
import { SettingsClient } from "./client";
import { FreshOnReturn } from "@/components/providers/fresh-on-return";
import { renderedAt } from "@/lib/rendered-at";

export default async function SettingsPage() {
  const user = await requireAuth();

  const extraData: Record<string, any> = {};
  const isFacultyRole = user.role === "FACULTY" || user.role === "FACULTY_ADMIN" || user.role === "DIRECTOR" || user.role === "DEAN";

  // All reads at once (faculty details, a student's parents / guardian, the profile phone)
  const [fac, st, profile] = await Promise.all([
    isFacultyRole
      ? prisma.faculty.findUnique({
          where: { profileId: user.id },
          select: { department: true, designation: true, employeeId: true },
        })
      : null,
    user.role === "STUDENT"
      ? prisma.student.findUnique({
          where: { profileId: user.id },
          select: {
            fatherName: true, fatherPhone: true, motherName: true, motherPhone: true,
            guardianName: true, guardianRelation: true, guardianPhone: true, homeAddress: true,
          },
        })
      : null,
    prisma.profile.findUnique({
      where: { id: user.id },
      select: { phone: true, designation: true },
    }),
  ]);
  if (fac) {
    extraData.department = fac.department || "";
    extraData.designation = fac.designation || "";
    extraData.employeeId = fac.employeeId || "";
  }
  if (st) extraData.parents = st;
  if (profile?.phone) {
    extraData.phone = profile.phone;
  }
  // Admin, Warden, Security, Supervisor: designation lives on the profile
  if (!extraData.designation && profile?.designation) {
    extraData.designation = profile.designation;
  }

  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <SettingsClient user={{ ...user, ...extraData }} avatarUrl={avatarUrlFor(user)} />
    </>
  );
}
