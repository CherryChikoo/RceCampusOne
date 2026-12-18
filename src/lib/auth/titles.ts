import { cache } from "react";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/prisma";
import { USER_ID_HEADER } from "@/lib/supabase/middleware";

/**
 * The title shown for a Dean or Director, e.g. "Dean of Placements" or
 * "Managing Director" (their designation set by the admin). Falls back to
 * "Dean" / "Director".
 */
const leadershipTitleCache = new Map<string, { title: string; expiresAt: number }>();

export const getLeadershipTitle = cache(async (profileId: string, role: "DEAN" | "DIRECTOR"): Promise<string> => {
  // Changes only when the admin edits the designation: a minute per instance, not a query per page
  const hit = leadershipTitleCache.get(profileId);
  if (hit && hit.expiresAt > Date.now()) return hit.title;
  const faculty = await prisma.faculty.findUnique({ where: { profileId }, select: { designation: true } });
  const title = faculty?.designation?.trim() || (role === "DEAN" ? "Dean" : "Director");
  if (leadershipTitleCache.size > 500) leadershipTitleCache.clear();
  leadershipTitleCache.set(profileId, { title, expiresAt: Date.now() + 8_000 });
  return title;
});

/** "Placements" → "Dean of Placements" (no double prefix if the admin typed it). */
export function deanTitle(area: string): string {
  const a = area.trim().replace(/^dean\s+of\s+/i, "");
  return `Dean of ${a}`;
}

/** Line under "Gate Pass" in the app frame, for roles without a stored title */
const ROLE_LINE: Record<string, string> = {
  ADMIN: "Administrator",
  FACULTY: "Faculty",
  FACULTY_ADMIN: "Head of Department",
  DEAN: "Dean",
  DIRECTOR: "Director",
  WARDEN: "Warden",
  SECURITY: "Security",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
  RECEPTION: "Reception",
  STUDENT: "Student",
};

// Titles rarely change: keep them a minute per instance instead of a query per page
const roleLineCache = new Map<string, { line: string; expiresAt: number }>();

/**
 * Who the signed-in person is, under "Gate Pass": their designation
 * ("Assistant Professor", "Dean of Placements", "Managing Director"),
 * "Head of Department · CSE", "Head Security"… — never "… Dashboard".
 */
export const getRoleLine = cache(async (profileId: string, role: string): Promise<string> => {
  const hit = roleLineCache.get(profileId);
  if (hit && hit.expiresAt > Date.now()) return hit.line;

  // Their designation, not the login type: an Admin without one shows only their name
  let line = role === "ADMIN" ? "" : ROLE_LINE[role] ?? role;
  if (role === "FACULTY" || role === "FACULTY_ADMIN" || role === "DEAN" || role === "DIRECTOR") {
    const f = await prisma.faculty.findUnique({ where: { profileId }, select: { designation: true, department: true } });
    const designation = f?.designation?.trim();
    if (role === "FACULTY_ADMIN") {
      const title = designation || "Head of the Department";
      line = f?.department ? `${title} · ${f.department}` : title;
    } else if (designation) line = designation;
  } else {
    // Admin, Warden, Security, Supervisor: the designation set by the admin
    const p = await prisma.profile.findUnique({
      where: { id: profileId },
      select: { designation: true, securityStaff: { select: { isHead: true } } },
    });
    const designation = p?.designation?.trim();
    if (designation) line = designation;
    else if (role === "SECURITY" && p?.securityStaff?.isHead) line = "Head Security";
  }

  if (roleLineCache.size > 2000) roleLineCache.clear();
  roleLineCache.set(profileId, { line, expiresAt: Date.now() + 8_000 });
  return line;
});

/** After a designation / department / Head Security change, show the new line at once. */
export function clearRoleLine(profileId?: string) {
  // The by-user cache is keyed by user id (the profile id is not known there): cleared whole
  myLineCache.clear();
  if (profileId) roleLineCache.delete(profileId);
  else roleLineCache.clear();
}

const myLineCache = new Map<string, { line: string; expiresAt: number }>();

/**
 * Same line as getRoleLine, but found from the signed-in user's id (set by the proxy), in ONE
 * query — so a layout runs it side by side with requireRole instead of after it. Never throws
 * (a failed lookup shows no line; requireRole decides who is let in).
 */
export const getMyRoleLine = cache(async (): Promise<string> => {
  try {
    const userId = (await headers()).get(USER_ID_HEADER);
    if (!userId) return "";
    const hit = myLineCache.get(userId);
    if (hit && hit.expiresAt > Date.now()) return hit.line;
    const p = await prisma.profile.findUnique({
      where: { userId },
      select: {
        role: true,
        designation: true,
        securityStaff: { select: { isHead: true } },
        faculty: { select: { designation: true, department: true } },
      },
    });
    if (!p) return "";
    const role = p.role as string;
    let line = role === "ADMIN" ? "" : ROLE_LINE[role] ?? role;
    if (role === "FACULTY" || role === "FACULTY_ADMIN" || role === "DEAN" || role === "DIRECTOR") {
      const designation = p.faculty?.designation?.trim();
      if (role === "FACULTY_ADMIN") {
        const title = designation || "Head of the Department";
        line = p.faculty?.department ? `${title} · ${p.faculty.department}` : title;
      } else if (designation) line = designation;
    } else {
      const designation = p.designation?.trim();
      if (designation) line = designation;
      else if (role === "SECURITY" && p.securityStaff?.isHead) line = "Head Security";
    }
    if (myLineCache.size > 2000) myLineCache.clear();
    myLineCache.set(userId, { line, expiresAt: Date.now() + 8_000 });
    return line;
  } catch {
    return "";
  }
});
