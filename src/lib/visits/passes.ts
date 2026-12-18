/**
 * Exit codes for visitors / admission people who came to meet someone (server only).
 *
 * Security records someone coming to meet a faculty / staff member (the "host") -> a 4-digit
 * exit code is made. The host sees it on "My visitors" and tells the visitor after the meeting.
 * Host busy or not in college: the visitor goes to the central Reception, which records what
 * happened (outcome + note) and then sees the code. At the gate Security marks the exit only
 * with the right code; 5 wrong codes lock it, and Head Security or Admin can then (or any time
 * nobody can give the code) let the visitor out with a written reason (flagged).
 *
 * Passes made between Nov 30 and Dec 13 2026 have no code (empty): they leave as before.
 *
 * Used by the Visitors Book (outsiders.ts) and registers with a "Meeting" picker, e.g. the
 * Admission Book (registers.ts), and by Reception (reception.ts).
 */
import { randomInt, timingSafeEqual } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { AuthUser } from "@/lib/auth/helpers";
import { getRegisterAccess } from "@/lib/registers/access";
import { notifyTopic } from "@/lib/realtime/notify";
import { personalTopic } from "@/lib/realtime/topics";

type Db = PrismaClient | Prisma.TransactionClient;

/** Who can be picked as the person being met */
// Only real college staff (from the college data) can be met. Admin accounts are never a visitor's host:
// the server refuses them even from an old form or a stale list.
export const HOST_ROLES = ["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR", "WARDEN", "SECURITY_SUPERVISOR"] as const;
export const MAX_CODE_TRIES = 5;

/** A fresh 4-digit exit code */
export function newVisitCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

/** The picked host, if it is an active staff account that can be met. */
export async function resolveHost(profileId: unknown, db: Db = prisma) {
  if (typeof profileId !== "string" || !/^[0-9a-f-]{36}$/i.test(profileId)) return null;
  const p = await db.profile.findUnique({ where: { id: profileId }, select: { id: true, name: true, role: true, active: true } });
  if (!p || !p.active || !(HOST_ROLES as readonly string[]).includes(p.role)) return null;
  return { id: p.id, name: p.name };
}

/** Head Security and Admin may let a visitor out without the code (with a reason). */
export async function canOverrideVisitExit(user: AuthUser): Promise<boolean> {
  if (user.role === "ADMIN") return true;
  if (user.role !== "SECURITY") return false;
  // Head Security is kept for a minute (lib/registers/access.ts): no database wait on most taps
  return (await getRegisterAccess(user)).isHeadSecurity;
}

/** exit_method values saved on the pass. (Nov 30 - Dec 13 rows: HOST_CONFIRMED / NO_CONFIRMATION) */
export const EXIT_CODE = "CODE";
export const EXIT_OVERRIDE = "OVERRIDE";
export const EXIT_CONFIRMED = "HOST_CONFIRMED";
export const EXIT_UNCONFIRMED = "NO_CONFIRMATION";

/** What Reception can record before it sees the code */
/** NOT_MET: the visitor met nobody; Reception closes the visit with a remark (the exit code still lets them out) */
export const RECEPTION_OUTCOMES = ["MET_OTHER_STAFF", "FACULTY_BUSY", "FACULTY_AWAY", "NOT_MET", "OTHER"] as const;
export type ReceptionOutcome = (typeof RECEPTION_OUTCOMES)[number];

type OpenPass = { id: string; code: string; status: string; attempts: number; hostName: string };

export type VisitExitResult =
  | { ok: true; passId: string | null; method: string; reason?: string }
  | { ok: false; error: string; needsCode: true; locked: boolean; triesLeft: number; hostName: string };

function sameCode(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * May this visitor leave? No open meeting -> yes. Otherwise the right code, or a reason from
 * Head Security / Admin. A wrong code is counted (on `db`, so inside a transaction it is saved
 * with it — the transaction must not throw after a wrong code, it returns the answer).
 */
export async function checkVisitExit(
  pass: OpenPass | null,
  input: { code?: unknown; overrideReason?: unknown },
  canOverride: boolean,
  db: Db = prisma
): Promise<VisitExitResult> {
  if (!pass || pass.status === "EXITED") return { ok: true, passId: null, method: EXIT_CODE };
  // Made while codes were switched off (Nov 30 - Dec 13): leaves as it did then
  if (!pass.code) return { ok: true, passId: pass.id, method: pass.status === "MET" ? EXIT_CONFIRMED : EXIT_UNCONFIRMED };
  // Inside a transaction: lock the pass and read the latest try count, so guesses sent at the
  // same moment are counted one after another (never more than 5 tries in all)
  const locked = await db.$queryRaw<{ attempts: number }[]>`SELECT attempts FROM visit_passes WHERE id = ${pass.id} FOR UPDATE`;
  const attempts = locked?.[0]?.attempts ?? pass.attempts;
  const triesLeft = Math.max(0, MAX_CODE_TRIES - attempts);
  const fail = (error: string, left = triesLeft): VisitExitResult => ({ ok: false, error, needsCode: true, locked: left <= 0, triesLeft: left, hostName: pass.hostName });

  const reason = typeof input.overrideReason === "string" ? input.overrideReason.trim().replace(/\s+/g, " ").slice(0, 300) : "";
  if (reason) {
    if (!canOverride) return fail("Only Head Security or Admin can let a visitor out without the code.");
    if (reason.length < 5) return fail("Write a short reason (at least 5 letters).");
    return { ok: true, passId: pass.id, method: EXIT_OVERRIDE, reason };
  }
  if (triesLeft <= 0) return fail("Code locked after 5 wrong tries. Head Security can let the visitor out with a reason.", 0);

  const code = typeof input.code === "string" ? input.code.replace(/\D/g, "") : "";
  if (code.length !== 4) return fail("Enter the 4-digit exit code.");
  if (!sameCode(code, pass.code)) {
    await db.visitPass.update({ where: { id: pass.id }, data: { attempts: { increment: 1 } }, select: { id: true } });
    const left = triesLeft - 1;
    // Fixed phrases (translated on screen); the screen adds how many tries are left
    return fail(left > 0 ? "Wrong code." : "Wrong code. The code is now locked: Head Security can let the visitor out with a reason.", left);
  }
  return { ok: true, passId: pass.id, method: EXIT_CODE };
}

/** The pass fields checkVisitExit needs */
export const PASS_EXIT_SELECT = { id: true, code: true, status: true, attempts: true, hostName: true, hostProfileId: true } as const;

/** Marks the meeting as over for good (the visitor has left). */
export async function closeVisitPass(db: Db, check: Extract<VisitExitResult, { ok: true }>, user: AuthUser) {
  if (!check.passId) return;
  await db.visitPass.update({
    select: { id: true },
    where: { id: check.passId },
    data: {
      status: "EXITED",
      exitedAt: new Date(),
      exitMethod: check.method,
      overrideReason: check.method === EXIT_OVERRIDE ? check.reason ?? null : null,
      exitedByName: user.name,
    },
  });
}

/** Tells the host's open "My visitors" page that something changed (live). */
export async function notifyHost(hostProfileId: string | null | undefined) {
  if (!hostProfileId) return;
  try {
    const p = await prisma.profile.findUnique({ where: { id: hostProfileId }, select: { userId: true } });
    if (p?.userId) notifyTopic(personalTopic(p.userId), "visits");
  } catch {
    // live update only: the page still refreshes when opened
  }
}
