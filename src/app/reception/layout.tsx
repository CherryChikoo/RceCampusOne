import { cookies } from "next/headers";
import { getMyRoleLine } from "@/lib/auth/titles";
import { DashboardLayout } from "@/components/dashboard/layout";
import { requireRole, avatarUrlFor } from "@/lib/auth/helpers";
import { logoutAction } from "@/server/actions/auth";
import { StoreHydrator } from "@/components/providers/store-hydrator";
import { ReceptionWarmup } from "@/components/reception/warmup";

/** Reception area: visitors inside (attend + exit code), attended list, faculty, students, today's visitors */
export default async function ReceptionLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const isCollapsed = cookieStore.get("gatepass_sidebar_collapsed")?.value === "true";
  const [user, roleTitle] = await Promise.all([requireRole("RECEPTION", "ADMIN"), getMyRoleLine()]);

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
      <ReceptionWarmup />
      {children}
    </DashboardLayout>
  );
}
