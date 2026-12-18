/**
 * Who may see and add to each register (server-side only).
 *
 * - Security: every register except Staff Attendance; can add entries.
 * - Head Security (security account with isHead): everything Security can,
 *   plus viewing and taking Staff Attendance.
 * - Security Supervisor: view every register, including attendance.
 * - Main Admin: view every register and take attendance.
 */
import { prisma } from "@/lib/db/prisma";
import type { AuthUser } from "@/lib/auth/helpers";
import { REGISTER_KEYS, checkerBooks, isChecker, type RegisterKey } from "./definitions";
import { getSecurityHiddenRegisters } from "./security-hidden";

const ATTENDANCE: RegisterKey = "SECURITY_ATTENDANCE";
/** Duty plan for the coming days: Head Security only (like attendance) */
const DUTY_PLAN: RegisterKey = "SECURITY_DAILY";
/** Guard PIN Book: Head Security and Admin only (rows are made by PIN changes, never by a form) */
const PIN_BOOK: RegisterKey = "GUARD_PINS";
/** Replaced registers: Security no longer sees them; Admin / Supervisor can still read the old records */
/** Drivers / cars / autos saved from the Car Book and Auto Book screens: no register page for anyone */
const FLEET: RegisterKey = "VEHICLE_FLEET";
/** The college's key list (Keys Book board): no register page for anyone */
const KEY_LIST: RegisterKey = "KEY_LIST";
const RETIRED: RegisterKey[] = ["AUTO_BOOK", "SIROS_LABOUR_CONTRACT", "COOLI_BOOK"];

export type RegisterAccess = {
  isHeadSecurity: boolean;
  /** Registers this user may not see at all */
  hidden: RegisterKey[];
  canView: (key: string) => boolean;
  canCreate: (key: string) => boolean;
};

// Head Security is set in the database, not from the portal, so it changes
// rarely: remembering it for a minute saves one query on every register request.
const HEAD_TTL_MS = 8_000;
const headCache = new Map<string, { isHead: boolean; expiresAt: number }>();

async function isHeadSecurityStaff(profileId: string): Promise<boolean> {
  const hit = headCache.get(profileId);
  if (hit && hit.expiresAt > Date.now()) return hit.isHead;
  const staff = await prisma.securityStaff.findUnique({ where: { profileId }, select: { isHead: true } });
  const isHead = !!staff?.isHead;
  if (headCache.size > 500) headCache.clear();
  headCache.set(profileId, { isHead, expiresAt: Date.now() + HEAD_TTL_MS });
  return isHead;
}

export async function getRegisterAccess(user: AuthUser): Promise<RegisterAccess> {
  // Security: also the registers the Admin / Supervisor switched off for Security (read together)
  const [isHeadSecurity, offForSecurity] =
    user.role === "SECURITY" ? await Promise.all([isHeadSecurityStaff(user.profileId), getSecurityHiddenRegisters()]) : [false, [] as string[]];
  // Estate Manager / Civil Engineer / Civil Supervisor: only the books they check
  const estate = isChecker(user.role);
  const books = checkerBooks(user.role);
  const viewer = user.role === "SECURITY" || user.role === "ADMIN" || user.role === "SECURITY_SUPERVISOR" || user.role === "GUARD_SUPERVISOR" || estate;
  const hidden: RegisterKey[] = estate
    ? REGISTER_KEYS.filter((k) => !books.includes(k))
    : user.role === "SECURITY"
    ? [...(isHeadSecurity ? [] : [ATTENDANCE, DUTY_PLAN, PIN_BOOK]), ...RETIRED, FLEET, KEY_LIST, ...(offForSecurity as RegisterKey[])]
    : user.role === "SECURITY_SUPERVISOR"
    ? [FLEET, KEY_LIST, PIN_BOOK]
    : user.role === "GUARD_SUPERVISOR"
    ? [FLEET, KEY_LIST]
    : [FLEET, KEY_LIST];

  return {
    isHeadSecurity,
    hidden,
    // Checkers: only their books (no portal-made registers)
    canView: (key) => viewer && !hidden.includes(key as RegisterKey) && (!estate || books.includes(key)),
    canCreate: (key) =>
      // Switched off for Security by the Admin / Supervisor: no new entries from Security either
      estate || (user.role === "SECURITY" && offForSecurity.includes(key))
        ? false
        :
      key === KEY_LIST
        ? user.role === "SECURITY" || user.role === "ADMIN"
        : key === FLEET
        ? user.role === "SECURITY"
        : RETIRED.includes(key as RegisterKey) || key === PIN_BOOK
        ? false
        : key === ATTENDANCE || key === DUTY_PLAN
        ? user.role === "ADMIN" || user.role === "GUARD_SUPERVISOR" || isHeadSecurity
        : user.role === "SECURITY",
  };
}
