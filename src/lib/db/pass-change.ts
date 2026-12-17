/**
 * The portal's own changes to a pass's workflow fields (the hour counted from the exit scan, over
 * time, a leave ended by "Came to work", "I came to college", a reroute) — server only.
 *
 * The database keeps what the person submitted permanent (prisma/migrations/registers_immutability.sql);
 * workflow fields (type, expected exit / return, request type, end date, number of days, approval
 * mode, pass kind) may change only inside a save that states why, and every change is kept in
 * pass_changes (prisma/migrations/pass_system_changes.sql). Call this inside the SAME transaction,
 * before the update. The reason lasts only for that transaction.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

/** Inside an interactive transaction */
export async function allowPassChange(tx: Prisma.TransactionClient, reason: string): Promise<void> {
  await tx.$queryRaw`SELECT set_config('gp.pass_change', ${reason.slice(0, 300)}, true)`;
}

/** As the first step of a batch transaction: prisma.$transaction([passChangeStep(why), …updates]) */
export function passChangeStep(reason: string) {
  return prisma.$queryRaw`SELECT set_config('gp.pass_change', ${reason.slice(0, 300)}, true)`;
}
