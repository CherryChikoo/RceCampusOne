import { prisma } from "@/lib/db/prisma";
import { PRINCIPAL_APPROVES_WHERE } from "@/server/approvable-scope";
import { getDepartmentFullName, getDepartmentVariants } from "@/lib/constants";

export type ResolvedApprover = {
  approverType: "FACULTY_ADMIN" | "WARDEN";
  /** HOD: the HOD's Profile id. Warden: the Warden record id. */
  approverId: string;
  name: string;
  /** Human label, e.g. "HOD (CSE)" or "Hostel Warden (Block A)". */
  label: string;
};

export type ApproverResolution =
  | { ok: true; approver: ResolvedApprover }
  | { ok: false; error: string };

// ─── Faculty / HOD passes ────────────────────────────────────────────────────

export type FacultyApproverChoice = "HOD" | "DEAN" | "BOTH" | "PRINCIPAL";

export type FacultyApproverOptions = {
  /** Only regular faculty choose; an HOD's own pass always goes to the Dean. */
  canChoose: boolean;
  hod: { id: string; name: string } | null;
  dean: { id: string; name: string } | null;
  /** The ONE Director the Admin chose to approve faculty passes sent to "Principal" */
  principal: { id: string; name: string } | null;
};

/**
 * Who can approve a faculty member's own pass:
 * - FACULTY: the HOD of their department and/or the Dean, or the Principal (they choose HOD, Dean, Both or Principal)
 * - FACULTY_ADMIN (HOD): the Dean only
 * Never the requester themself; of the Directors only the one chosen Principal approves.
 */
export async function getFacultyApproverOptions(
  user: {
    role: string;
    profileId: string;
  },
  /** The faculty member's department, when the caller is already reading it (saves a second lookup) */
  knownDepartment?: Promise<string | null | undefined>
): Promise<FacultyApproverOptions> {
  // The department lookup starts together with the Dean / Principal lookups (not after them)
  const departmentPromise: Promise<string | null | undefined> =
    user.role !== "FACULTY"
      ? Promise.resolve(null)
      : knownDepartment ??
        prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } }).then((f) => f?.department);
  const [deanRow, principalRow, department] = await Promise.all([
    prisma.profile.findFirst({
      where: { role: "DEAN", active: true, id: { not: user.profileId }, faculty: { maxApprovals: { gt: 0 } } },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, faculty: { select: { designation: true } } },
    }),
    // Faculty only (an HOD's pass goes to the Dean)
    user.role === "FACULTY"
      ? prisma.profile.findFirst({
          where: { role: "DIRECTOR", active: true, id: { not: user.profileId }, faculty: PRINCIPAL_APPROVES_WHERE },
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true, faculty: { select: { designation: true } } },
        })
      : Promise.resolve(null),
    departmentPromise,
  ]);
  // Show the Dean with their title, e.g. "Dr. Rao (Dean of Academics)"
  const deanDesignation = deanRow?.faculty?.designation?.trim();
  const dean = deanRow
    ? { id: deanRow.id, name: deanDesignation && deanDesignation !== "Dean" ? `${deanRow.name} (${deanDesignation})` : deanRow.name }
    : null;

  // Shown with their title, e.g. "Dr. Rao (Principal)"
  const principalTitle = principalRow?.faculty?.designation?.trim();
  const principal = principalRow
    ? { id: principalRow.id, name: principalTitle ? `${principalRow.name} (${principalTitle})` : principalRow.name }
    : null;

  if (user.role !== "FACULTY") {
    return { canChoose: false, hod: null, dean, principal: null };
  }

  const variants = getDepartmentVariants(department);
  const hod =
    variants.length > 0
      ? await prisma.profile.findFirst({
          where: {
            role: "FACULTY_ADMIN",
            active: true,
            id: { not: user.profileId },
            faculty: { department: { in: variants } },
          },
          orderBy: { createdAt: "asc" },
          select: { id: true, name: true },
        })
      : null;

  return { canChoose: true, hod, dean, principal };
}

/**
 * College rule: students never choose their approver.
 * - Day scholars → the HOD of their own department.
 * - Hostellers → their assigned warden.
 */
export async function resolveStudentApprover(student: {
  department: string | null;
  studentType: "DAY_SCHOLAR" | "HOSTELLER";
  wardenId: string | null;
}): Promise<ApproverResolution> {
  if (student.studentType === "HOSTELLER") {
    if (!student.wardenId) {
      return { ok: false, error: "No hostel warden is assigned to you. Please contact the administrator." };
    }
    const warden = await prisma.warden.findUnique({
      where: { id: student.wardenId },
      select: { id: true, hostelBlock: true, profile: { select: { name: true, active: true } } },
    });
    if (!warden || !warden.profile.active) {
      return { ok: false, error: "Your assigned hostel warden is unavailable. Please contact the administrator." };
    }
    return {
      ok: true,
      approver: {
        approverType: "WARDEN",
        approverId: warden.id,
        name: warden.profile.name,
        label: warden.hostelBlock ? `Hostel Warden (Block ${warden.hostelBlock})` : "Hostel Warden",
      },
    };
  }

  const variants = getDepartmentVariants(student.department);
  if (variants.length === 0) {
    return { ok: false, error: "Your department is not set. Please contact the administrator." };
  }

  const hod = await prisma.profile.findFirst({
    where: {
      role: "FACULTY_ADMIN",
      active: true,
      faculty: { department: { in: variants } },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, faculty: { select: { department: true, designation: true } } },
  });

  if (!hod) {
    return {
      ok: false,
      error: "No HOD is assigned to your department yet. Please contact the administrator.",
    };
  }

  return {
    ok: true,
    approver: {
      approverType: "FACULTY_ADMIN",
      approverId: hod.id,
      name: hod.name,
      // Full designation and department (not "HOD (CSE)")
      label: `${hod.faculty?.designation?.trim() || "Head of the Department"} · ${getDepartmentFullName(hod.faculty?.department ?? student.department)}`,
    },
  };
}
