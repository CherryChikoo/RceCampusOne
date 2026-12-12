"use client";

import { Check, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";

/**
 * One-tap answers under a field (e.g. "Self" under Referral). Not chosen: a soft
 * outlined pill (with a person icon for "Self"); chosen: a coral pill with a
 * tick. Tapping the chosen one clears it. Used by the gate forms and the
 * visitor's phone form alike.
 */
export function QuickValueChips({ values, value, onChange }: { values: string[]; value: string | null | undefined; onChange: (v: string) => void }) {
  const t = useT();
  if (!values.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {values.map((q) => {
        const on = value === q;
        const Icon = on ? Check : q === "Self" ? UserRound : null;
        return (
          <button
            key={q}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? "" : q)}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-[background-color,border-color,color,box-shadow,transform] duration-200 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50",
              on
                ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white ring-1 ring-inset ring-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_18px_-10px_rgba(207,62,37,0.75)]"
                : "border border-zinc-700 bg-zinc-900 text-zinc-200 shadow-[inset_0_1px_0_#ffffff,0_4px_10px_-8px_rgba(16,24,40,0.3)] hover:border-orange-500/40 hover:text-orange-600"
            )}
          >
            {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {t(q)}
          </button>
        );
      })}
    </div>
  );
}
