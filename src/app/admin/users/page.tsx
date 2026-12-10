import { requireRole } from "@/lib/auth/helpers";
import { getUsers, getAllFaculty, getAllWardens, getAllGates } from "@/server/actions/admin";
import { UserManagementClient } from "./client";

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; role?: string; status?: string }>;
}) {
  const resolvedParams = await searchParams;
  const page = parseInt(resolvedParams.page || "1");
  // ?role=ALL only together with a status (e.g. every disabled account); otherwise Students first
  const status = ["ACTIVE", "DISABLED", "OUT", "GRADUATED"].includes(resolvedParams.status ?? "") ? resolvedParams.status! : "";
  const roleFilter = resolvedParams.role === "ALL" && status ? "ALL" : resolvedParams.role && resolvedParams.role !== "ALL" ? resolvedParams.role : "STUDENT";
  const initialFilters: Record<string, string> = status ? { status } : {};

  const user = await requireRole("ADMIN");
  const [usersData, faculty, wardens, gates] = await Promise.all([
    getUsers(page, 15, roleFilter === "ALL" ? undefined : roleFilter, initialFilters),
    getAllFaculty(),
    getAllWardens(),
    getAllGates(),
  ]);

  return (
    <UserManagementClient
      user={user}
      initialUsers={usersData}
      faculty={faculty}
      wardens={wardens}
      gates={gates}
      currentPage={page}
      currentRole={roleFilter}
      initialFilters={initialFilters}
      loadedAt={Date.now()}
    />
  );
}
