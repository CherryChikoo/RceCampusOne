import { requireRole } from "@/lib/auth/helpers";
import { CoolieListPage } from "@/components/registers/coolie-list";

export const metadata = { title: "Coolie details" };

/** Coolie list: edit coolies / contractors, mark Not working (loads in the browser, live) */
export default async function SecurityCooliesPage() {
  await requireRole("SECURITY");
  return <CoolieListPage />;
}
