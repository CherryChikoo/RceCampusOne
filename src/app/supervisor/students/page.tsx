import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/helpers";
import { ExecutiveStudentsClient } from "@/components/dashboard/executive-students-client";

export default async function SupervisorStudentsPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  // Security Supervisor: only the guards' side (registers, guards) — never passes, students or faculty
  if (user.role === "GUARD_SUPERVISOR") redirect("/supervisor/registers");
  return <ExecutiveStudentsClient role="SECURITY_SUPERVISOR" roleTitle="Campus Supervisor" />;
}
