import { requireRole } from "@/lib/auth/helpers";
import { EstateHome } from "./client";
import { getEstateCounts, getEstateReminders } from "@/server/actions/registers";

/** Estate Manager / Civil Engineer home: the 7 books, each with how many entries wait to be verified. */
export default async function EstatePage() {
  const user = await requireRole("ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR");
  // Counts and reminders come with the page (both at once), so the home is never empty on open
  const at = Date.now();
  const [counts, reminders] = await Promise.all([getEstateCounts().catch(() => null), getEstateReminders().catch(() => null)]);
  return <EstateHome name={user.name} role={user.role} initial={{ counts, reminders, at }} />;
}
