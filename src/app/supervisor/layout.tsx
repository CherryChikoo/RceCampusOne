import { cookies } from "next/headers";
import { getMyRoleLine } from "@/lib/auth/titles";
import { DashboardLayout } from "@/components/dashboard/layout";
import { requireRole, avatarUrlFor } from "@/lib/auth/helpers";
import { logoutAction } from "@/server/actions/auth";
import { StoreHydrator } from "@/components/providers/store-hydrator";

/** Security Supervisor area — read-only oversight (no approve / reject). */
export default async function SupervisorLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const isCollapsed = cookieStore.get("gatepass_sidebar_collapsed")?.value === "true";

  const [user, roleTitle] = await Promise.all([requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR"), getMyRoleLine()]);
  // Under "Gate Pass": their designation / role (e.g. "Head of Department · CSE")

  return (
    <DashboardLayout
      defaultCollapsed={isCollapsed}
      role={user.role}
      userName={user.name}
      userEmail={user.email}
      onLogout={logoutAction}
      avatarUrl={avatarUrlFor(user)}
      roleTitle={roleTitle}
    >
      <StoreHydrator user={{ name: user.name, email: user.email, role: user.role, profileId: user.profileId }} />
      {children}
    </DashboardLayout>
  );
}
