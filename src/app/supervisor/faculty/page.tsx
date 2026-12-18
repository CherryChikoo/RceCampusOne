import { requireRole } from "@/lib/auth/helpers";
import { ExecutiveFacultyClient } from "@/components/dashboard/executive-faculty-client";

export default async function SupervisorFacultyPage() {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  return <ExecutiveFacultyClient role={user.role === "GUARD_SUPERVISOR" ? "GUARD_SUPERVISOR" : "SECURITY_SUPERVISOR"} />;
}
