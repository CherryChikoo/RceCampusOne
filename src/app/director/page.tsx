import { requireRole } from "@/lib/auth/helpers";
import { getLeadershipTitle } from "@/lib/auth/titles";
import { DirectorDashboardClient } from "./client";
import { FreshOnReturn, renderedAt } from "@/components/providers/fresh-on-return";

export default async function DirectorPage() {
  const user = await requireRole("DIRECTOR");
  const title = await getLeadershipTitle(user.profileId, "DIRECTOR");
  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <DirectorDashboardClient user={user} title={title} />
    </>
  );
}
