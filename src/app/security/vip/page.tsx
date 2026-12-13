import { requireRole } from "@/lib/auth/helpers";
import { VipRegister } from "@/components/vip/security-register";

export const metadata = { title: "VIP guests" };

/** VIP register: guests of the Directors, Deans and Admin (loads in the browser, live) */
export default async function SecurityVipPage() {
  await requireRole("SECURITY");
  return <VipRegister />;
}
