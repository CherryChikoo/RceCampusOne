import { requireRole } from "@/lib/auth/helpers";
import { getLeadershipTitle } from "@/lib/auth/titles";
import { DeanDashboardClient } from "./client";
import { FreshOnReturn, renderedAt } from "@/components/providers/fresh-on-return";

export default async function DeanPage() {
  const user = await requireRole("DEAN");
  const title = await getLeadershipTitle(user.profileId, "DEAN");
  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <DeanDashboardClient user={user} title={title} />
    </>
  );
}
