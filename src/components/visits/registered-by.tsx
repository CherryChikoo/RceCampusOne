"use client";

import { ShieldCheck } from "lucide-react";
import { useT } from "@/components/providers/language-provider";

/** "Registered by <guard>" at the end of a visitor's details: a clear tile, not small grey text */
export function RegisteredBy({ name, at }: { name: string | null | undefined; at?: string | null }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 rounded-2xl border-[1.5px] border-sky-500/25 bg-sky-50 px-3.5 py-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky-500 to-sky-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
        <ShieldCheck className="h-[18px] w-[18px]" aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-bold text-sky-700">{t("Registered by")}</span>
        <span className="block break-words text-base font-bold leading-snug text-zinc-100">{name || "—"}</span>
        {at && <span className="block text-xs font-medium text-zinc-500 tabular-nums">{at}</span>}
      </span>
    </div>
  );
}
