/**
 * Rate limit shared by every server copy (server only).
 *
 * The in-memory limiter (rate-limiter.ts) is per serverless copy, so a limit
 * resets whenever Vercel starts another copy. This one counts in a tiny table
 * of our own, with one atomic upsert per hit (fixed windows). The table is made
 * by the server itself the first time it is needed (like pass_overstay):
 * nobody runs any SQL.
 *
 * If the database cannot answer, it falls back to the in-memory limiter: a
 * real user is never blocked because the limiter itself failed.
 */
import { prisma } from "@/lib/db/prisma";
import { checkRateLimit, type RateLimitConfig } from "./rate-limiter";

const SQL = [
  `CREATE TABLE IF NOT EXISTS "rate_limit_hits" (
    "key" TEXT NOT NULL,
    "window_start" BIGINT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "rate_limit_hits_pkey" PRIMARY KEY ("key", "window_start")
  )`,
  `CREATE INDEX IF NOT EXISTS "rate_limit_hits_window_idx" ON "rate_limit_hits"("window_start")`,
  // Only the server reads it (never the browser's database key)
  `ALTER TABLE "rate_limit_hits" ENABLE ROW LEVEL SECURITY`,
];

let ready: Promise<boolean> | null = null;

/** Makes the table once per server copy (tried again later if it failed). */
function ensureTable(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      // Already set up (the usual case): one quick look, no table changes at all
      try {
        const rows = await prisma.$queryRaw<{ rls: boolean }[]>`SELECT relrowsecurity AS rls FROM pg_class WHERE oid = to_regclass('public.rate_limit_hits')`;
        if (rows[0]?.rls) return true;
      } catch {
        // fall through to the setup
      }
      let ok = true;
      for (const sql of SQL) {
        try {
          await prisma.$executeRawUnsafe(sql);
        } catch (err) {
          ok = false;
          console.warn("[rate-limit] setup step failed:", (err as Error)?.message);
        }
      }
      if (!ok) ready = null;
      return ok;
    })();
  }
  return ready;
}

let lastPrune = 0;
const PRUNE_EVERY_MS = 30 * 60_000;
/** Rows older than a day are of no use (the longest window is far shorter) */
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Counts one hit for `key` and says whether it is still inside the limit.
 * `maxAttempts` per fixed window of `windowMs`.
 */
export async function checkSharedRateLimit(key: string, config: RateLimitConfig): Promise<{ allowed: boolean }> {
  try {
    if (!(await ensureTable())) return { allowed: checkRateLimit(key, config).allowed };
    const now = Date.now();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const rows = await prisma.$queryRawUnsafe<{ count: number }[]>(
      `INSERT INTO "rate_limit_hits" ("key", "window_start", "count") VALUES ($1, $2, 1)
       ON CONFLICT ("key", "window_start") DO UPDATE SET "count" = "rate_limit_hits"."count" + 1
       RETURNING "count"`,
      key.slice(0, 300),
      windowStart
    );
    // Now and then, remove old rows (never waits for it)
    if (now - lastPrune > PRUNE_EVERY_MS) {
      lastPrune = now;
      prisma
        .$executeRawUnsafe(`DELETE FROM "rate_limit_hits" WHERE "window_start" < $1`, now - KEEP_MS)
        .catch(() => {});
    }
    const count = Number(rows[0]?.count ?? 1);
    return { allowed: count <= config.maxAttempts };
  } catch {
    return { allowed: checkRateLimit(key, config).allowed };
  }
}

/** A successful sign-in: its counted tries are forgiven (repeated sign-in / sign-out is never blocked). Never waited for. */
export function forgiveSharedHits(key: string): void {
  prisma.$executeRawUnsafe(`DELETE FROM "rate_limit_hits" WHERE "key" = $1`, key.slice(0, 300)).catch(() => {});
}

/** True when any of these limits is used up (every one is counted, one query each, in parallel). */
export async function overSharedLimit(checks: [string, RateLimitConfig][]): Promise<boolean> {
  const results = await Promise.all(checks.map(([key, config]) => checkSharedRateLimit(key, config)));
  return results.some((r) => !r.allowed);
}
