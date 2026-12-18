import { PrismaClient } from "@prisma/client";

/**
 * After the portal sits idle, the network can silently drop the pooled
 * connection; the next query would then wait on a dead socket with no limit
 * (screens stuck loading). socket_timeout makes it fail after 20 s instead —
 * reads are then retried once on a fresh connection (below).
 */
function withSocketTimeout(url: string | undefined): string | undefined {
  if (!url) return url;
  const set = (u: string, name: string, value: number) => {
    const re = new RegExp(`([?&])${name}=\\d+`);
    return re.test(u) ? u.replace(re, `$1${name}=${value}`) : `${u}${u.includes("?") ? "&" : "?"}${name}=${value}`;
  };
  const num = (name: string) => Number(url.match(new RegExp(`[?&]${name}=(\\d+)`))?.[1] ?? 0);
  let u = url;
  // A page load runs up to ~20 small queries at once. With too few connections they queue, and
  // after pool_timeout Prisma gives up ("Timed out fetching a new connection") — screens stuck
  // loading. Never fewer than 10 per server copy (the Supabase pooler multiplexes them; free plan
  // allows 200 client connections), and 20 s to get one at a busy moment.
  if (num("connection_limit") < 10) u = set(u, "connection_limit", 10);
  if (num("pool_timeout") < 20) u = set(u, "pool_timeout", 20);
  // A dead socket after idle fails after 20 s instead of hanging (a slow but live query is not cut off)
  if (!/[?&]socket_timeout=/.test(u)) u = set(u, "socket_timeout", 20);
  return u;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    // Interactive transactions (gate scans, approvals, requests) hold a pooled
    // connection. At busy moments (morning exits, evening returns) give them
    // longer to get one and to finish, instead of failing with "unable to start
    // a transaction" (defaults: 2 s wait, 5 s run).
    transactionOptions: { maxWait: 8_000, timeout: 15_000 },
    // Production optimizations for high concurrency with Supabase pooler
    datasources: {
      db: {
        url: withSocketTimeout(process.env.DATABASE_URL),
      },
    },
  });

// After a quiet spell (no queries for a few minutes: portal left open, a paused
// server instance, a sleeping laptop) the pooled connections are often dead
// without the server knowing, and the next query would hang on one. So the
// first query after such a pause reconnects first (~0.3 s, once) instead.
// 1 minute: a reload after reading a page for a while never waits on a dead connection
const IDLE_RESET_MS = 60_000;
const IDLE_FLAG = Symbol.for("gatepass.prisma.idleReset");
const withIdleFlag = prisma as unknown as Record<symbol, boolean>;
if (!withIdleFlag[IDLE_FLAG]) {
  withIdleFlag[IDLE_FLAG] = true;
  let lastActivity = Date.now();
  let inFlight = 0;
  let resetting: Promise<void> | null = null;
  prisma.$use(async (params, next) => {
    // Only between requests (nothing running), never inside a transaction
    if (!params.runInTransaction && inFlight === 0 && !resetting && Date.now() - lastActivity > IDLE_RESET_MS) {
      // Never waits on a stuck disconnect for more than 3 s
      resetting = Promise.race([prisma.$disconnect(), new Promise<void>((r) => setTimeout(r, 3_000))])
        .catch(() => {})
        .finally(() => {
          resetting = null;
        });
    }
    if (resetting) await resetting;
    inFlight++;
    try {
      return await next(params);
    } finally {
      inFlight--;
      lastActivity = Date.now();
    }
  });
}

// Busy moments (1000+ people at once): a brief connection hiccup or a full pool
// shouldn't reach the user as an error. Reads are retried once after a short
// pause. Writes and anything inside a transaction are never retried here (a
// retried write could be saved twice; they carry their own duplicate guards).
const TRANSIENT_DB_ERRORS = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);
const READ_ACTIONS = new Set([
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy",
]);
const RETRY_FLAG = Symbol.for("gatepass.prisma.readRetry");
const withFlag = prisma as unknown as Record<symbol, boolean>;
if (!withFlag[RETRY_FLAG]) {
  withFlag[RETRY_FLAG] = true;
  prisma.$use(async (params, next) => {
    try {
      return await next(params);
    } catch (err: any) {
      const passing =
        TRANSIENT_DB_ERRORS.has(err?.code) ||
        /Engine is not yet connected|Response from the Engine was empty|Can't reach database|Timed out fetching a new connection|Server has closed the connection|Connection reset|connection closed|socket/i.test(
          String(err?.message ?? "")
        );
      if (params.runInTransaction || !READ_ACTIONS.has(params.action) || !passing) throw err;
      await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
      return next(params);
    }
  });
}

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

// Graceful shutdown handling
if (process.env.NODE_ENV === "production") {
  process.on("beforeExit", async () => {
    await prisma.$disconnect();
  });
}

