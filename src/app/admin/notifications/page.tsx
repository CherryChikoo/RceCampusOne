import { requireRole } from "@/lib/auth/helpers";
import { getNotificationTimers } from "@/lib/notifications/config";
import { NotificationsClient } from "./client";
import { FreshOnReturn } from "@/components/providers/fresh-on-return";
import { renderedAt } from "@/lib/rendered-at";

export default async function AdminNotificationsPage() {
  await requireRole("ADMIN");
  return (
    <>
      <FreshOnReturn at={renderedAt()} />
      <NotificationsClient initial={await getNotificationTimers()} />
    </>
  );
}
