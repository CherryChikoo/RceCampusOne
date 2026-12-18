"use server";

/**
 * Admin / Security Supervisor: switch a register off (or on) for Security. Security then does not
 * see it at all (list, page, counts, saves); every other login still sees it, marked
 * "Disabled for Security". The records are kept.
 */
import { requireRole } from "@/lib/auth/helpers";
import { listAllRegisters } from "@/lib/registers/catalog";
import { getSecurityHiddenRegisters, saveSecurityHiddenRegisters } from "@/lib/registers/security-hidden";

export async function setRegisterSecurityHidden(key: string, hidden: boolean): Promise<{ success: true; hidden: string[] } | { error: string }> {
  await requireRole("ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  if (typeof key !== "string" || !key || key.length > 60) return { error: "Unknown register" };
  const known = (await listAllRegisters()).some((r) => r.key === key);
  if (!known) return { error: "Unknown register" };
  const current = await getSecurityHiddenRegisters();
  const next = hidden ? Array.from(new Set([...current, key])) : current.filter((k) => k !== key);
  if (!(await saveSecurityHiddenRegisters(next))) {
    return { error: "Could not save. Please try again." };
  }
  return { success: true, hidden: next };
}
