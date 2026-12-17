import { requireRole } from "@/lib/auth/helpers";
import { getNotificationTimers } from "@/lib/notifications/config";
import { NotificationsClient } from "./client";
import { FreshOnReturn, renderedAt } from "@/components/providers/fresh-on-return";

export default async function AdminNotificationsPage() {
  await requireRole("ADMIN");
  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <NotificationsClient initial={await getNotificationTimers()} />
    </>
  );
}
