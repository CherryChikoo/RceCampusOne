import { requireRole } from "@/lib/auth/helpers";
import { ExecutiveStudentsClient } from "@/components/dashboard/executive-students-client";

export default async function SupervisorStudentsPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const guardSide = user.role === "GUARD_SUPERVISOR";
  return <ExecutiveStudentsClient role={guardSide ? "GUARD_SUPERVISOR" : "SECURITY_SUPERVISOR"} roleTitle={guardSide ? "Security Supervisor" : "Campus Supervisor"} />;
}
