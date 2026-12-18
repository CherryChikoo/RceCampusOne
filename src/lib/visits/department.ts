/**
 * "Don't know whom to meet?" — a visit made for a whole department (server only).
 *
 * The visit pass has no host until one of that department's staff presses "I met them"
 * (visits.ts claimVisit). Until then host_name reads "CSE department". The two column changes
 * this needs (host_profile_id may be empty, a new department column) are made by the server
 * itself the first time they are needed, like src/lib/vip/tables.ts — nobody runs any SQL.
 */
import { prisma } from "@/lib/db/prisma";
import { DEPARTMENTS, getDepartmentVariants } from "@/lib/constants";

/** Staff who can be met (Admin accounts are never picked, and never told about a department request) */
// (the same list as HOST_ROLES in passes.ts without ADMIN; not imported from there, which imports the live-update code that uses this file)
export const PICK_ROLES = ["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR", "WARDEN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR"] as const;

const SQL = [
  `ALTER TABLE "visit_passes" ALTER COLUMN "host_profile_id" DROP NOT NULL`,
  `ALTER TABLE "visit_passes" ADD COLUMN IF NOT EXISTS "department" TEXT`,
  `CREATE INDEX IF NOT EXISTS "visit_passes_department_created_at_idx" ON "visit_passes"("department", "created_at" DESC)`,
];

let ready: Promise<void> | null = null;

/** Makes sure visit_passes can hold a department visit (once per server copy; tried again later if it failed) */
export function ensureVisitDepartment(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      // Usually done already: one quick check instead of the 3 setup steps
      try {
        const rows = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
          `SELECT (
             EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'visit_passes' AND column_name = 'department')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'visit_passes' AND column_name = 'host_profile_id' AND is_nullable = 'YES')
           ) AS ok`
        );
        if (rows[0]?.ok) return;
      } catch {
        // fall through to the setup steps
      }
      let ok = true;
      for (const sql of SQL) {
        try {
          await prisma.$executeRawUnsafe(sql);
        } catch (err) {
          ok = false;
          console.warn("[visit] department setup step failed:", (err as Error)?.message);
        }
      }
      if (!ok) ready = null;
    })();
  }
  return ready;
}

/** What the host name reads until someone claims the visit: "CSE department" */
export const departmentHostName = (code: string) => `${code} department`;

/** The department filter for staff profiles (their department may be saved as a code, full name or alias) */
export const departmentMemberWhere = (code: string) => ({
  active: true,
  role: { in: [...PICK_ROLES] },
  faculty: { department: { in: getDepartmentVariants(code) } },
});

/** A department code that is listed and has at least one active person to meet; else null */
export async function resolveDepartment(value: unknown): Promise<string | null> {
  if (typeof value !== "string") return null;
  const code = DEPARTMENTS.find((d) => d.code === value.trim())?.code;
  if (!code) return null;
  const one = await prisma.profile.findFirst({ where: departmentMemberWhere(code), select: { id: true } });
  return one ? code : null;
}
