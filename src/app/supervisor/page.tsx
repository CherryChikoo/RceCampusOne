import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { SupervisorDashboardClient } from "./client";

export default async function SupervisorDashboardPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  // Security Supervisor: only the guards' side (registers, guards) — never passes, students or faculty
  if (user.role === "GUARD_SUPERVISOR") redirect("/supervisor/registers");
  return <SupervisorDashboardClient user={{ name: user.name }} guardSide={false} />;
}
