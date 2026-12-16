/**
 * VIP Protocol tables (vip_guests, vip_access) make themselves the first time they are used
 * on each server copy — the same SQL Prisma would make from prisma/schema.prisma — so nobody
 * has to run anything. Row Level Security is switched on (no policies): only the server, which
 * signs in as the owner, can read them; the browser never reads these tables directly.
 */
import { prisma } from "@/lib/db/prisma";

const SQL = [
  `CREATE TABLE IF NOT EXISTS "vip_guests" (
    "id" TEXT NOT NULL,
    "ref" SERIAL NOT NULL,
    "host_id" TEXT NOT NULL,
    "guest_name" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "organisation" TEXT,
    "phone" TEXT,
    "people" INTEGER NOT NULL DEFAULT 1,
    "purpose" TEXT NOT NULL,
    "vehicle_no" TEXT,
    "notes" TEXT,
    "visit_at" TIMESTAMP(3) NOT NULL,
    "duration_min" INTEGER NOT NULL,
    "left_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "vip_guests_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "vip_guests_ref_key" ON "vip_guests"("ref")`,
  `CREATE INDEX IF NOT EXISTS "vip_guests_visit_at_idx" ON "vip_guests"("visit_at")`,
  `CREATE INDEX IF NOT EXISTS "vip_guests_host_id_visit_at_idx" ON "vip_guests"("host_id", "visit_at")`,
  `CREATE TABLE IF NOT EXISTS "vip_access" (
    "profile_id" TEXT NOT NULL,
    "granted_by" TEXT,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vip_access_pkey" PRIMARY KEY ("profile_id")
  )`,
  `ALTER TABLE "vip_guests" ENABLE ROW LEVEL SECURITY`,
  `ALTER TABLE "vip_access" ENABLE ROW LEVEL SECURITY`,
];

let ready: Promise<void> | null = null;

/** Makes sure both tables exist (once per server copy; tried again later if it failed) */
export function ensureVipTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      // Usually both tables are there: one quick check instead of the 7 setup steps (the save waits on this)
      try {
        const rows = await prisma.$queryRawUnsafe<{ ok: boolean }[]>(
          `SELECT (to_regclass('public.vip_guests') IS NOT NULL AND to_regclass('public.vip_access') IS NOT NULL) AS ok`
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
          console.warn("[vip] table setup step failed:", (err as Error)?.message);
        }
      }
      if (!ok) ready = null;
    })();
  }
  return ready;
}
