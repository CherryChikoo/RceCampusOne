import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";

/**
 * Health check endpoint for monitoring
 * Returns 200 if all systems operational
 *
 * Public, so the database check is remembered for 30 seconds: a flood of calls
 * cannot use up database connections.
 */
const CACHE_MS = 30_000;
let cached: { at: number; ok: boolean } | null = null;
let pending: Promise<boolean> | null = null;

async function databaseOk(): Promise<boolean> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.ok;
  // Calls arriving together share one query
  if (!pending) {
    pending = prisma
      .$queryRaw`SELECT 1`
      .then(() => true, () => false)
      .then((ok) => {
        cached = { at: Date.now(), ok };
        pending = null;
        return ok;
      });
  }
  return pending;
}

export async function GET() {
  const startTime = Date.now();

  const ok = await databaseOk();
  if (!ok) {
    return NextResponse.json(
      {
        status: "unhealthy",
        timestamp: new Date().toISOString(),
        error: "Database connection failed",
      },
      { status: 503 }
    );
  }

  const responseTime = Date.now() - startTime;

  return NextResponse.json({
    status: "healthy",
    timestamp: new Date().toISOString(),
    services: {
      database: "connected",
      api: "operational",
    },
    responseTime: `${responseTime}ms`,
    version: process.env.VERCEL_GIT_COMMIT_SHA || "dev",
  });
}

// Disable caching for health checks
export const dynamic = 'force-dynamic';
export const revalidate = 0;
