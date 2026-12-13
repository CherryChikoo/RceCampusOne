import { Crown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { getVipAccess } from "@/server/actions/vip";
import { VipHostPage } from "./host-client";

export const metadata = { title: "VIP guests" };

/** VIP guests, inside each login's own frame (admin, director, dean, faculty, HOD, warden, supervisor) */
export default async function VipGuestsPage() {
  const access = await getVipAccess();
  if (!access.allowed && !access.hasOpen) {
    return (
      <div className="mx-auto max-w-xl pt-6">
        <Card className="flex flex-col items-center px-6 py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-[#9a6b00] ring-1 ring-inset ring-[#d9b45a]/50">
            <Crown className="h-7 w-7" strokeWidth={1.8} />
          </span>
          <p className="mt-4 text-lg font-semibold text-zinc-100">VIP guests is not switched on for you</p>
          <p className="mt-1 text-sm text-zinc-400">Admin can switch it on for your login.</p>
        </Card>
      </div>
    );
  }
  return <VipHostPage manage={access.manage} canAdd={access.allowed} />;
}
