import { requireRole } from "@/lib/auth/helpers";
import { PassesSection } from "@/components/requests/passes-section";
import { istDateString } from "@/lib/time/ist";

/** "Passes": to decide, and history, in one screen (the list loads in the browser, so this page opens at once). */
export default async function PassesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string }>;
}) {
  const user = await requireRole("SECURITY_SUPERVISOR", "GUARD_SUPERVISOR");
  const { view, date } = await searchParams;
  return <PassesSection role={user.role} today={istDateString()} initialView={view} initialDate={date} />;
}
