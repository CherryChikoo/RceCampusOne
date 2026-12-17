/**
 * "Raised by" — a pass made by someone else for the pass holder (server only).
 *
 * An HOD, a mentor, a faculty member of the student's department or the Warden can raise a
 * pass for a student (Passes → Raise a pass). Who raised it, why, and whether the student has
 * no phone with them is kept here for good, one row per pass. The table is made by the server
 * itself the first time it is needed (like src/lib/vip/tables.ts): nobody runs any SQL, and no
 * Prisma model changes (so no query breaks while the table does not exist yet).
 */
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";

import { isRaiseReason, type RaiseReason } from "@/lib/passes/raise-reasons";
export { RAISE_REASONS, isRaiseReason, type RaiseReason } from "@/lib/passes/raise-reasons";

export type RaisedInfo = {
  /** Raiser's profile id */
  byId: string;
  /** "Dr. K. Rao" */
  name: string;
  /** "HOD", "Mentor", "Faculty", "Warden" */
  role: string;
  reason: RaiseReason;
  note: string | null;
  /** The holder has no phone: the guard finds the pass by roll number */
  noPhone: boolean;
  at: string;
};

const SQL = [
  `CREATE TABLE IF NOT EXISTS "pass_raised_by" (
    "permission_id" TEXT NOT NULL,
    "raised_by_profile_id" TEXT NOT NULL,
    "raised_by_name" TEXT NOT NULL,
    "raised_by_role" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "no_phone" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pass_raised_by_pkey" PRIMARY KEY ("permission_id"),
    CONSTRAINT "pass_raised_by_permission_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "pass_raised_by_raiser_idx" ON "pass_raised_by"("raised_by_profile_id", "created_at" DESC)`,
  // Only the server reads it (never the browser's database key)
  `ALTER TABLE "pass_raised_by" ENABLE ROW LEVEL SECURITY`,
];

let ready: Promise<void> | null = null;

/** Makes sure the table exists (once per server copy; tried again later if it failed) */
export function ensureRaisedTable(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      try {
        const rows = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
          `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'pass_raised_by') AS ok`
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
          console.warn("[raise] setup step failed:", (err as Error)?.message);
        }
      }
      if (!ok) ready = null;
    })();
  }
  return ready;
}

/** Saves who raised the pass, inside the transaction that made it */
export async function saveRaised(
  tx: Prisma.TransactionClient,
  permissionId: string,
  r: { byId: string; name: string; role: string; reason: RaiseReason; note: string | null; noPhone: boolean }
) {
  await tx.$executeRaw`INSERT INTO "pass_raised_by" ("permission_id", "raised_by_profile_id", "raised_by_name", "raised_by_role", "reason", "note", "no_phone")
    VALUES (${permissionId}, ${r.byId}, ${r.name}, ${r.role}, ${r.reason}, ${r.note}, ${r.noPhone})`;
}

type Row = { permission_id: string; raised_by_profile_id: string; raised_by_name: string; raised_by_role: string; reason: string; note: string | null; no_phone: boolean; created_at: Date };

/** Who raised these passes (only the raised ones are in the map). Never throws: no table yet = none raised. */
export async function raisedFor(permissionIds: string[]): Promise<Map<string, RaisedInfo>> {
  const ids = [...new Set(permissionIds.filter(Boolean))];
  const map = new Map<string, RaisedInfo>();
  if (!ids.length) return map;
  try {
    // No setup here: reads run on every gate scan and list. Before the first raise the table does
    // not exist yet — that error is caught below and means "none raised".
    const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM "pass_raised_by" WHERE "permission_id" = ANY(${ids}::text[])`;
    for (const r of rows) {
      map.set(r.permission_id, {
        byId: r.raised_by_profile_id,
        name: r.raised_by_name,
        role: r.raised_by_role,
        reason: isRaiseReason(r.reason) ? r.reason : "OTHER",
        note: r.note,
        noPhone: r.no_phone,
        at: new Date(r.created_at).toISOString(),
      });
    }
  } catch (err) {
    if (!isMissingTable(err)) console.warn("[raise] lookup failed:", (err as Error)?.message);
  }
  return map;
}

/** Postgres "relation does not exist" (the table is made on the first raise) */
function isMissingTable(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string }; message?: string } | null;
  return e?.meta?.code === "42P01" || e?.code === "42P01" || /does not exist/i.test(e?.message ?? "");
}

/** Passes this person raised in the last 60 days (newest first, at most 500): so the raiser always sees them */
export async function raisedByMe(profileId: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRaw<{ permission_id: string }[]>`SELECT "permission_id" FROM "pass_raised_by"
      WHERE "raised_by_profile_id" = ${profileId} AND "created_at" > now() - interval '60 days'
      ORDER BY "created_at" DESC LIMIT 500`;
    return rows.map((r) => r.permission_id);
  } catch (err) {
    if (!isMissingTable(err)) console.warn("[raise] raiser lookup failed:", (err as Error)?.message);
    return [];
  }
}

/** Passes raised as "No phone" in the last 14 days (the gate's No phone list narrows them to the open ones) */
export async function noPhonePassIds(): Promise<string[]> {
  try {
    const rows = await prisma.$queryRaw<{ permission_id: string }[]>`SELECT "permission_id" FROM "pass_raised_by"
      WHERE "no_phone" = true AND "created_at" > now() - interval '14 days'
      ORDER BY "created_at" DESC LIMIT 300`;
    return rows.map((r) => r.permission_id);
  } catch (err) {
    if (!isMissingTable(err)) console.warn("[raise] no-phone lookup failed:", (err as Error)?.message);
    return [];
  }
}

/** Adds `raisedBy` (or null) to each row that has an id */
export async function withRaised<T extends { id: string }>(rows: T[]): Promise<(T & { raisedBy: RaisedInfo | null })[]> {
  const map = await raisedFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, raisedBy: map.get(r.id) ?? null }));
}

/** "Raised by Dr. K. Rao (HOD)" */
export const raisedLine = (r: Pick<RaisedInfo, "name" | "role">) => `Raised by ${r.name} (${r.role})`;
