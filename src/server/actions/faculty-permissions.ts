"use server";

import type { Prisma } from "@prisma/client";
import { facultyMonthUsage, withOverstay } from "@/lib/passes/overstay";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { revalidatePath } from "next/cache";
import { OPEN_TRIP_WHERE } from "@/lib/passes/return-scan";
import { closeAllSupersededTrips } from "@/lib/passes/close-trips";
import { notifyApprovers, notifyEmergencyPass, notifyLive, notifyPassHolder } from "@/lib/realtime/notify";
import { generateQrToken } from "@/lib/qr/token";
import { resolveFacultyActivePass } from "@/lib/permissions/auto-expire";
import { getDepartmentVariants } from "@/lib/constants";
import { istDateToInstant, istDayRange, parseDateParam } from "@/lib/time/ist";
import { getFacultyApproverOptions, type FacultyApproverChoice } from "@/lib/permissions/approver";
import { parseFacultyPassInput } from "@/lib/passes/faculty-pass-input";
import { everyWord } from "@/lib/search/words";

/**
 * Faculty submits a new permission request (EXIT or ENTRY)
 */
export async function createFacultyPermissionRequest(formData: FormData, type: "EXIT" | "ENTRY" = "EXIT") {
  // Only regular faculty need a gate pass (not HODs, the Dean or the Director)
  const user = await requireRole("FACULTY");

  // Faculty Book (Form 1): type, dates, times, reason, note (the same rules as a pass raised for them)
  const fields = await parseFacultyPassInput(formData, type);
  if ("error" in fields) return { error: fields.error };

  // Get faculty record
  const faculty = await prisma.faculty.findUnique({
    where: { profileId: user.profileId },
    select: { id: true, department: true },
  });

  if (!faculty) {
    return { error: "Faculty record not found." };
  }

  // Check for any truly active permission (auto-expires if QR validity or day ended)
  const existingActive = await resolveFacultyActivePass(faculty.id);

  if (existingActive) {
    if (existingActive.status === "PENDING") {
      return { error: `You already have a pending pass request. Please wait for approval or cancel it.` };
    }
    if (existingActive.status === "APPROVED") {
      return { error: "You have an approved gate pass. Please use your QR code before requesting another." };
    }
  }

  // Faculty choose the approver: own-department HOD, Dean, Both (both must approve) or the Principal
  // (the one Director the Admin chose; stored as approverType DIRECTOR).
  const options = await getFacultyApproverOptions(user);
  let approverType: "FACULTY_ADMIN" | "DEAN" | "DIRECTOR";
  let approverId: string;
  let approvalMode: "SINGLE" | "BOTH" | "EMERGENCY" = "SINGLE";

  // Emergency: the same pass (type, times, reason), but no approval — the QR is made at once and the
  // HOD, the Dean and the Principal are told straight away (approvalMode "EMERGENCY")
  const emergency = String(formData.get("emergency") || "") === "1";

  const rawChoice = String(formData.get("approverChoice") || "").toUpperCase();
  // No choice sent (older client): HOD if available, otherwise Dean
  const choice: FacultyApproverChoice =
    rawChoice === "HOD" || rawChoice === "DEAN" || rawChoice === "BOTH" || rawChoice === "PRINCIPAL"
      ? rawChoice
      : options.hod
      ? "HOD"
      : "DEAN";

  if (emergency) {
    // Kept on the pass as who it concerns (HOD first, then the Dean, then the Principal); nobody has to approve
    const who = options.hod ? { t: "FACULTY_ADMIN" as const, id: options.hod.id } : options.dean ? { t: "DEAN" as const, id: options.dean.id } : options.principal ? { t: "DIRECTOR" as const, id: options.principal.id } : null;
    if (!who) return { error: "No HOD, Dean or Principal is set up to be told about an emergency pass. Please contact the admin." };
    approverType = who.t;
    approverId = who.id;
    approvalMode = "EMERGENCY";
  } else if (choice === "HOD") {
    if (!options.hod) return { error: "No HOD is assigned to your department. Choose the Dean instead." };
    approverType = "FACULTY_ADMIN";
    approverId = options.hod.id;
  } else if (choice === "PRINCIPAL") {
    if (!options.principal) return { error: "No Principal is available to approve passes. Choose your HOD or the Dean instead." };
    approverType = "DIRECTOR";
    approverId = options.principal.id;
  } else if (choice === "DEAN") {
    if (!options.dean) return { error: "No Dean is available. Choose your HOD instead." };
    approverType = "DEAN";
    approverId = options.dean.id;
  } else {
    if (!options.hod || !options.dean) {
      return { error: "Both HOD and Dean must be available to request approval from both." };
    }
    // Routed to the HOD; the Dean sees it too. Both must approve.
    approverType = "FACULTY_ADMIN";
    approverId = options.hod.id;
    approvalMode = "BOTH";
  }

  const exitDate = fields.exitDate;

  let permission: { id: string };
  try {
    permission = await prisma.$transaction(async (tx) => {
      // Serialize double submissions for the same faculty member
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"faculty-request:" + faculty.id}))`;
      const active = await tx.permission.findFirst({
        where: { facultyId: faculty.id, status: { in: ["PENDING", "APPROVED"] } },
        select: { id: true },
      });
      if (active) throw new Error("ACTIVE_EXISTS");
      // Out on a pass: they come back on its QR (or Security marks them in), not a new request
      // (a trip they already came back from on another pass is closed first)
      await closeAllSupersededTrips(tx, { facultyId: faculty.id });
      const out = await tx.permission.findFirst({ where: { facultyId: faculty.id, ...OPEN_TRIP_WHERE }, select: { id: true } });
      if (out) throw new Error("OUT_ON_PASS");
      const created = await tx.permission.create({
        data: {
          facultyId: faculty.id,
          approverType,
          approverId,
          approvalMode,
          type: fields.passType,
          requestType: fields.requestType,
          purpose: fields.reason,
          destination: fields.sessionLabel,
          remarks: fields.note,
          exitDate,
          expectedExit: fields.expectedExit,
          expectedReturn: fields.expectedReturn,
          endDate: fields.endDate,
          numberOfDays: fields.numberOfDays,
          passKind: fields.leaveWhere,
          status: emergency ? "APPROVED" : "PENDING",
          ...(emergency ? { approvedAt: new Date() } : {}),
        },
        select: { id: true },
      });
      if (emergency) {
        // The QR at once, valid like an approved faculty pass: until the end of the pass's last day
        const expiresAt = istDayRange(fields.endDate ?? exitDate).end;
        const { token } = await generateQrToken(created.id, faculty.id, expiresAt);
        await tx.qrCredential.create({ data: { permissionId: created.id, token, expiresAt, active: true } });
      }
      return created;
    });
  } catch (err: any) {
    if (err?.message === "ACTIVE_EXISTS") {
      return { error: "You already have a pending or approved pass. Use or cancel it before requesting another." };
    }
    if (err?.message === "OUT_ON_PASS") {
      return { error: "You are out on a pass. Show its QR at the gate when you come back (or ask Security to mark you in) — no new request is needed." };
    }
    console.error("[createFacultyPermissionRequest] failed:", err?.message);
    return { error: "Failed to submit request. Please try again." };
  }

  revalidatePath("/faculty");
  revalidatePath("/faculty-admin");
  revalidatePath("/faculty-admin/requests");
  revalidatePath("/director");
  revalidatePath("/dean");
  revalidatePath("/dean/requests");
  revalidatePath("/director/requests");

  if (emergency) {
    // Their screen shows the QR; the HOD, the Dean and the Principal get the full details (Important)
    notifyPassHolder(permission.id);
    notifyEmergencyPass(permission.id, [options.hod?.id, options.dean?.id, options.principal?.id]);
    notifyLive("gate");
    return { success: true, permissionId: permission.id, emergency: true };
  }
  notifyApprovers(permission.id);
  return { success: true, permissionId: permission.id };
}

export async function cancelFacultyPermissionRequest(permissionId: string) {
  // Only regular faculty need a gate pass (not HODs, the Dean or the Director)
  const user = await requireRole("FACULTY");

  const faculty = await prisma.faculty.findUnique({
    where: { profileId: user.profileId },
    select: { id: true },
  });

  if (!faculty) return { error: "Faculty not found" };

  // Pending, or approved but not yet used at the gate (no exit scan)
  const updated = await prisma.permission.updateMany({
    where: {
      id: permissionId,
      facultyId: faculty.id,
      OR: [
        { status: "PENDING" },
        { status: "APPROVED", movements: { none: {} }, OR: [{ qr: null }, { qr: { usedForExit: false, usedForEntry: false } }] },
      ],
    },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });

  if (updated.count !== 1) return { error: "Request not found or can no longer be cancelled" };

  // The pass can no longer be shown at the gate
  await prisma.qrCredential.updateMany({ where: { permissionId }, data: { active: false } });

  revalidatePath("/faculty");
  revalidatePath("/faculty-admin");
  revalidatePath("/faculty-admin/requests");
  revalidatePath("/director");
  revalidatePath("/dean");
  revalidatePath("/dean/requests");
  revalidatePath("/director/requests");
  notifyApprovers(permissionId);
  notifyPassHolder(permissionId);
  return { success: true };
}

const FACULTY_HISTORY_PAGE = 30;

/** The faculty member a viewer may open (HODs: own-department teaching faculty only), or null. */
async function facultyForViewer(user: { role: string; profileId: string }, profileIdOrFacultyId: string) {
  if (typeof profileIdOrFacultyId !== "string" || !profileIdOrFacultyId) return null;
  let departmentFilter: Prisma.FacultyWhereInput = {};
  if (user.role === "FACULTY_ADMIN") {
    const hod = await prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } });
    const variants = getDepartmentVariants(hod?.department);
    if (variants.length === 0) return null;
    // ...and only teaching faculty (not the Dean, Director or another HOD who
    // happens to share the department)
    departmentFilter = { department: { in: variants }, profile: { role: "FACULTY" } };
  }
  return prisma.faculty.findFirst({
    where: { ...departmentFilter, OR: [{ id: profileIdOrFacultyId }, { profileId: profileIdOrFacultyId }] },
    include: { profile: { select: { id: true, name: true, email: true, phone: true, active: true } } },
  });
}

function facultyPassRows(facultyId: string, skip: number, take: number) {
  return prisma.permission.findMany({
    where: { facultyId },
    orderBy: { createdAt: "desc" },
    skip,
    take,
    include: {
      approval: { include: { faculty: { include: { profile: { select: { name: true } } } } } },
      movements: {
        orderBy: { createdAt: "asc" },
        include: {
          gate: { select: { name: true, location: true } },
          securityUser: { include: { profile: { select: { name: true } } } },
        },
      },
      qr: { select: { active: true, usedForExit: true, usedForEntry: true, expiresAt: true } },
    },
  });
}

function serializeFacultyPasses(permissions: Awaited<ReturnType<typeof facultyPassRows>>) {
  return permissions.map((p) => ({
    id: p.id,
    type: p.type,
    status: p.status,
    purpose: p.purpose,
    destination: p.destination,
    exitDate: p.exitDate ? p.exitDate.toISOString() : null,
    requestType: p.requestType,
    endDate: p.endDate ? p.endDate.toISOString() : null,
    numberOfDays: p.numberOfDays,
    expectedExit: p.expectedExit ? p.expectedExit.toISOString() : null,
    expectedReturn: p.expectedReturn ? p.expectedReturn.toISOString() : null,
    remarks: p.remarks,
    contactNumber: p.contactNumber,
    rejectionReason: p.rejectionReason,
    approvedAt: p.approvedAt ? p.approvedAt.toISOString() : null,
    rejectedAt: p.rejectedAt ? p.rejectedAt.toISOString() : null,
    createdAt: p.createdAt ? p.createdAt.toISOString() : null,
    movements: (p.movements || []).map((m) => ({
      id: m.id,
      type: m.type,
      gateName: m.gate?.name || "Main Gate",
      gateLocation: m.gate?.location,
      securityName: m.securityUser?.profile?.name || "Security",
      createdAt: m.createdAt ? m.createdAt.toISOString() : null,
    })),
    approverName: p.approval?.faculty?.profile?.name || null,
  }));
}

export async function getFacultyPassHistory(profileIdOrFacultyId: string) {
  const user = await requireRole("FACULTY_ADMIN", "ADMIN", "DIRECTOR", "DEAN");
  const faculty = await facultyForViewer(user, profileIdOrFacultyId);
  if (!faculty) return { error: "Faculty member record not found" };

  // Newest page + exact totals, in parallel (older passes: getFacultyPassHistoryMore)
  const [permissions, byStatus] = await Promise.all([
    facultyPassRows(faculty.id, 0, FACULTY_HISTORY_PAGE),
    prisma.permission.groupBy({ by: ["status"], where: { facultyId: faculty.id }, _count: { _all: true } }),
  ]);
  const count = (...names: string[]) => byStatus.filter((r) => names.includes(r.status)).reduce((n, r) => n + r._count._all, 0);

  return {
    success: true,
    faculty: {
      id: faculty.id,
      profileId: faculty.profileId,
      name: faculty.profile.name,
      email: faculty.profile.email,
      phone: faculty.profile.phone,
      department: faculty.department,
      designation: faculty.designation,
      employeeId: faculty.employeeId,
      active: faculty.profile.active,
    },
    permissions: serializeFacultyPasses(permissions),
    stats: {
      total: byStatus.reduce((n, r) => n + r._count._all, 0),
      approved: count("APPROVED", "EXITED", "COMPLETED"),
      rejected: count("REJECTED"),
      pending: count("PENDING"),
    },
  };
}

/** Older passes of one faculty member (same permission check as getFacultyPassHistory). */
export async function getFacultyPassHistoryMore(profileIdOrFacultyId: string, skip: number, take = FACULTY_HISTORY_PAGE) {
  const user = await requireRole("FACULTY_ADMIN", "ADMIN", "DIRECTOR", "DEAN");
  const faculty = await facultyForViewer(user, profileIdOrFacultyId);
  if (!faculty) return null;
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  const rows = await facultyPassRows(faculty.id, n(skip), Math.min(Math.max(n(take), 1), 500));
  return serializeFacultyPasses(rows);
}

const MY_PASS_TABS = {
  APPROVED: ["APPROVED", "EXITED", "COMPLETED"],
  PENDING: ["PENDING"],
  REJECTED: ["REJECTED"],
  EXPIRED: ["EXPIRED"],
  CANCELLED: ["CANCELLED"],
} as const;

/**
 * One page of the signed-in faculty member's own passes (Pass history screen):
 * every pass, today and earlier, newest first. Filters: `tab` (outcome), `kind`
 * (EXIT = going out / ENTRY = coming in), `date` ("YYYY-MM-DD", IST: passes
 * requested, scheduled or running that day; empty = all dates) and `q` (purpose
 * or destination). The counts follow every filter except the outcome itself.
 * The screen reloads it on the live "requests" ping and when its own pass data
 * changes.
 */
export async function getMyFacultyPasses(params?: { tab?: string; kind?: string; q?: string; date?: string; page?: number; pageSize?: number; excludeId?: string }) {
  const user = await requireRole("FACULTY");

  const tab = params?.tab && params.tab in MY_PASS_TABS ? (params.tab as keyof typeof MY_PASS_TABS) : "ALL";
  const kind = params?.kind === "EXIT" || params?.kind === "ENTRY" ? params.kind : null;
  const q = typeof params?.q === "string" ? params.q.trim().slice(0, 100) : "";
  const pageSize = Math.min(50, Math.max(1, Math.floor(Number(params?.pageSize) || 10)));
  const page = Math.min(500, Math.max(1, Math.floor(Number(params?.page) || 1)));
  const day = parseDateParam(params?.date);

  const and: Prisma.PermissionWhereInput[] = [{ faculty: { profileId: user.profileId } }];
  if (kind) and.push({ type: kind });
  // The pass shown pinned above the list is left out here (counts and paging stay right)
  if (typeof params?.excludeId === "string" && /^[0-9a-f-]{36}$/i.test(params.excludeId)) and.push({ id: { not: params.excludeId } });
  if (q) and.push(everyWord(q, (w) => [{ purpose: { contains: w, mode: "insensitive" } }, { destination: { contains: w, mode: "insensitive" } }]));
  if (day) {
    const start = istDateToInstant(day);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    and.push({
      OR: [
        { createdAt: { gte: start, lt: end } },
        { exitDate: { gte: start, lt: end } },
        { exitDate: { lt: start }, endDate: { gte: start } },
      ],
    });
  }
  const base: Prisma.PermissionWhereInput = { AND: and };
  const where: Prisma.PermissionWhereInput = tab === "ALL" ? base : { AND: [base, { status: { in: [...MY_PASS_TABS[tab]] } }] };

  // This month: 1-Hour Permissions (a second hour counts as 2) and Half-Day CLs — beside the list
  const [groups, monthUsage] = await Promise.all([
    prisma.permission.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
    prisma.faculty
      .findUnique({ where: { profileId: user.profileId }, select: { id: true } })
      .then((f) => (f ? facultyMonthUsage(f.id) : null))
      .catch(() => null),
  ]);
  const n = (statuses: readonly string[]) => groups.reduce((sum, g) => sum + (statuses.includes(g.status) ? g._count._all : 0), 0);
  const counts = {
    ALL: groups.reduce((sum, g) => sum + g._count._all, 0),
    APPROVED: n(MY_PASS_TABS.APPROVED),
    PENDING: n(MY_PASS_TABS.PENDING),
    REJECTED: n(MY_PASS_TABS.REJECTED),
    EXPIRED: n(MY_PASS_TABS.EXPIRED),
    CANCELLED: n(MY_PASS_TABS.CANCELLED),
  };
  const total = counts[tab];
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));

  const rows = total
    ? await prisma.permission.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (current - 1) * pageSize,
        take: pageSize,
        select: {
          id: true, type: true, status: true, purpose: true, requestType: true, destination: true,
          exitDate: true, endDate: true, expectedExit: true, expectedReturn: true, createdAt: true, approvedAt: true, rejectedAt: true, rejectionReason: true,
          approverType: true, approvalMode: true, hodApprovedAt: true, deanApprovedAt: true,
          movements: { select: { id: true, type: true, createdAt: true, gate: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
        },
      })
    : [];

  // A 1-Hour Permission that ran over: what it became (tag on the row)
  return { rows: await withOverstay(rows), total, page: current, pageSize, counts, monthUsage };
}
