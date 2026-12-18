import { requireRole } from "@/lib/auth/helpers";
import { GuardsClient } from "./client";

/** Security Supervisor only: the guards' duty plan, attendance and accounts (the Campus Supervisor has no Guards section) */
export default async function SupervisorGuardsPage() {
  await requireRole("GUARD_SUPERVISOR");
  return <GuardsClient />;
}
