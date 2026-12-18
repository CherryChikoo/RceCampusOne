import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { ExecutiveFacultyClient } from "@/components/dashboard/executive-faculty-client";

export default async function SupervisorFacultyPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  // Security Supervisor: only the guards' side (registers, guards) — never passes, students or faculty
  if (user.role === "GUARD_SUPERVISOR") redirect("/supervisor/registers");
  return <ExecutiveFacultyClient role="SECURITY_SUPERVISOR" />;
}
