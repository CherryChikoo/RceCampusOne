"use server";

/**
 * Meetings (see src/lib/visits/passes.ts):
 * - the faculty / staff list Security picks "Meeting" from,
 * - "My visitors" for the person being met,
 * - the 4-digit exit code each of their open visits has (they tell it to the visitor),
 * - "Meeting completed" for older passes made without a code (Security sees it live).
 */
import { notifyLive } from "@/lib/realtime/notify";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { createSignedPhotoUrls } from "@/lib/storage/storage-admin";
import { HOST_ROLES, notifyHost } from "@/lib/visits/passes";
import { PICK_ROLES, ensureVisitDepartment } from "@/lib/visits/department";
import { listedDepartmentCode } from "@/lib/constants";
import { notifyDepartmentVisits } from "@/lib/realtime/notify";
import { istDateString, istDayRangeFromParam, parseDateParam } from "@/lib/time/ist";

const ROLE_TITLE: Record<string, string> = {
  FACULTY: "Faculty",
  FACULTY_ADMIN: "Head of Department",
  DEAN: "Dean",
  DIRECTOR: "Director",
  WARDEN: "Warden",
  ADMIN: "Administration",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
};

export type VisitHostOption = { id: string; name: string; title: string; department: string | null; employeeId: string | null };

/** Faculty / staff a visitor can come to meet (Security's "Meeting" picker). */
export async function getVisitHostOptions(): Promise<VisitHostOption[]> {
  await requireRole("SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const people = await prisma.profile.findMany({
    // Admin accounts are never picked to be met
    where: { active: true, role: { in: [...PICK_ROLES] } },
    select: {
      id: true,
      name: true,
      role: true,
      faculty: { select: { designation: true, department: true, employeeId: true } },
      warden: { select: { employeeId: true, hostelBlock: true } },
    },
    orderBy: { name: "asc" },
    take: 3000,
  });
  return people.map((p) => ({
    id: p.id,
    name: p.name,
    title: p.faculty?.designation?.trim() || ROLE_TITLE[p.role] || p.role,
    department: p.faculty?.department ?? (p.warden?.hostelBlock ? `Hostel ${p.warden.hostelBlock}` : null),
    employeeId: p.faculty?.employeeId ?? p.warden?.employeeId ?? null,
  }));
}

export type MyVisit = {
  id: string;
  /** "VISITORS" or the register key (e.g. "ADMISSION") */
  register: string;
  visitorName: string;
  visitorPhone: string | null;
  purpose: string | null;
  category: string | null;
  vehicleNumber: string | null;
  photoUrl: string | null;
  status: "INSIDE" | "MET" | "EXITED";
  /** Department short code when the visitor did not know whom to meet (the visit is for the whole department) */
  department: string | null;
  /** Who is met: the host's name, or "CSE department" until someone presses "I met them" */
  hostName: string;
  /** A department visit nobody has claimed yet, still inside: "I met them" is offered */
  claimable: boolean;
  /** A department visit I (or a colleague) claimed: whether it was me */
  mine: boolean;
  arrivedAt: string;
  metAt: string | null;
  exitedAt: string | null;
  exitMethod: string | null;
  /** The 4-digit exit code, only for the host's OWN open visits (null once they left, and for older passes without one) */
  code: string | null;
  /** Set when the central Reception attended the visitor (host busy / away) */
  receptionOutcome: string | null;
  receptionNote: string | null;
  receptionByName: string | null;
  receptionAt: string | null;
};

const MY_VISITS_PAGE_SIZE = 15;

export type MyVisitsPage = {
  rows: MyVisit[];
  total: number;
  page: number;
  pageSize: number;
  /** People still inside to meet me (any day): the "Here now" count */
  hereCount: number;
  /** The day shown in "By date" (YYYY-MM-DD, India time) */
  date: string;
};

/**
 * People who came to meet me, one page at a time:
 * - view "here": everyone still inside (any day), newest first
 * - view "day": everyone who arrived on `date` (default today)
 */
export async function listMyVisits(params?: { view?: "here" | "day"; date?: string; page?: number }): Promise<MyVisitsPage> {
  const user = await requireRole(...HOST_ROLES);
  const view = params?.view === "day" ? "day" : "here";
  const page = Math.max(1, Math.floor(Number(params?.page) || 1));
  const day = istDayRangeFromParam(parseDateParam(params?.date) ?? istDateString());
  // My own visits, plus (once the columns exist) the department requests of my department
  const [, fac] = await Promise.all([
    ensureVisitDepartment(),
    prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } }),
  ]);
  const myDept = listedDepartmentCode(fac?.department);
  const mine = myDept ? { OR: [{ hostProfileId: user.profileId }, { department: myDept }] } : { hostProfileId: user.profileId };
  // "All dates": the day view with an empty date
  const allDates = view === "day" && params?.date === "";
  const where =
    view === "here"
      ? { ...mine, status: { not: "EXITED" } }
      : allDates
      ? mine
      : { ...mine, createdAt: { gte: day.start, lt: day.end } };

  const [rows, total, hereCount] = await Promise.all([
    prisma.visitPass.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * MY_VISITS_PAGE_SIZE,
      take: MY_VISITS_PAGE_SIZE,
      select: {
        id: true, register: true, visitorName: true, visitorPhone: true, purpose: true, status: true,
        hostProfileId: true, hostName: true, department: true, createdAt: true, metAt: true, exitedAt: true, exitMethod: true,
        // The code goes only to the host it belongs to (the query above is limited to hostProfileId = me)
        code: true, receptionOutcome: true, receptionNote: true, receptionByName: true, receptionAt: true,
        outsider: { select: { category: true, vehicleNumber: true, photoUrl: true } },
      },
    }),
    prisma.visitPass.count({ where }),
    view === "here" ? Promise.resolve(-1) : prisma.visitPass.count({ where: { ...mine, status: { not: "EXITED" } } }),
  ]);
  const photos = await createSignedPhotoUrls(rows.map((r) => r.outsider?.photoUrl ?? "").filter(Boolean));
  return {
    rows: rows.map((r) => ({
      id: r.id,
      register: r.register,
      visitorName: r.visitorName,
      visitorPhone: r.visitorPhone,
      purpose: r.purpose,
      category: r.outsider?.category ?? null,
      vehicleNumber: r.outsider?.vehicleNumber ?? null,
      photoUrl: r.outsider?.photoUrl ? photos.get(r.outsider.photoUrl) ?? null : null,
      status: (r.status === "MET" || r.status === "EXITED" ? r.status : "INSIDE") as MyVisit["status"],
      department: r.department,
      hostName: r.hostName,
      claimable: !!r.department && !r.hostProfileId && r.status === "INSIDE",
      mine: r.hostProfileId === user.profileId,
      arrivedAt: r.createdAt.toISOString(),
      metAt: r.metAt?.toISOString() ?? null,
      exitedAt: r.exitedAt?.toISOString() ?? null,
      exitMethod: r.exitMethod,
      // Only to the one who is met: not for an unclaimed department visit, nor one a colleague claimed
      code: r.hostProfileId === user.profileId && r.status !== "EXITED" && r.code ? r.code : null,
      receptionOutcome: r.receptionOutcome,
      receptionNote: r.receptionNote,
      receptionByName: r.receptionByName,
      receptionAt: r.receptionAt?.toISOString() ?? null,
    })),
    total,
    page,
    pageSize: MY_VISITS_PAGE_SIZE,
    hereCount: hereCount < 0 ? total : hereCount,
    date: day.dateStr,
  };
}

/** "Meeting completed": who (the host, by login) and when are saved; Security's screens update live. */
export async function markVisitMet(id: string) {
  const user = await requireRole(...HOST_ROLES);
  if (typeof id !== "string" || !id) return { error: "Visit not found" };
  const pass = await prisma.visitPass.findFirst({ where: { id, hostProfileId: user.profileId }, select: { register: true, status: true } });
  if (!pass) return { error: "Visit not found" };
  if (pass.status !== "INSIDE") return { error: "This visit was already updated." };
  const done = await prisma.visitPass.updateMany({
    where: { id, hostProfileId: user.profileId, status: "INSIDE" },
    data: { status: "MET", metAt: new Date() },
  });
  if (done.count !== 1) return { error: "This visit was already updated." };
  void notifyHost(user.profileId);
  notifyLive(pass.register === "VISITORS" ? "visitors" : `reg:${pass.register}`);
  return { success: true };
}

/**
 * "I met them" on a department request (the visitor did not know whom to meet): the first person of that
 * department to press it becomes the host (status Meeting completed) and gets the exit code to give the visitor.
 * Atomic: only one person can claim it; the others are told who did.
 */
export async function claimVisit(id: string) {
  const user = await requireRole(...HOST_ROLES);
  if (typeof id !== "string" || !id) return { error: "Visit not found" };
  const [, fac] = await Promise.all([
    ensureVisitDepartment(),
    prisma.faculty.findUnique({ where: { profileId: user.profileId }, select: { department: true } }),
  ]);
  const pass = await prisma.visitPass.findUnique({
    where: { id },
    select: { register: true, status: true, department: true, hostProfileId: true, hostName: true, code: true },
  });
  if (!pass || !pass.department) return { error: "Visit not found" };
  if (listedDepartmentCode(fac?.department) !== pass.department) return { error: "This visit is for another department." };
  if (pass.hostProfileId) {
    return pass.hostProfileId === user.profileId ? { success: true as const, code: pass.code || null } : { error: "Already met by {name}", alreadyBy: pass.hostName };
  }
  if (pass.status !== "INSIDE") return { error: "This visit was already updated." };
  const done = await prisma.visitPass.updateMany({
    where: { id, hostProfileId: null, status: "INSIDE", department: pass.department },
    data: { hostProfileId: user.profileId, hostName: user.name, status: "MET", metAt: new Date() },
  });
  if (done.count !== 1) {
    const now = await prisma.visitPass.findUnique({ where: { id }, select: { hostName: true, hostProfileId: true } });
    return now?.hostProfileId && now.hostProfileId !== user.profileId
      ? { error: "Already met by {name}", alreadyBy: now.hostName }
      : { error: "This visit was already updated." };
  }
  notifyDepartmentVisits(pass.department);
  notifyLive(pass.register === "VISITORS" ? "visitors" : `reg:${pass.register}`, "reception");
  return { success: true as const, code: pass.code || null };
}
