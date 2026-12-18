"use client";

import { useState } from "react";
import { CalendarDays, History } from "lucide-react";
import { useLiteReveal } from "@/components/ui/collapse";
import { cn } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";

/** "2026-11-27" → "27 Nov 2026" */
function dayLabel(d: string) {
  const dt = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(+dt) ? d : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * Says plainly which days the list shows — Today, another day, or all dates — and, when
 * it is not today, offers a clear "Back to today". Tablet-sized (44 px button).
 */
export function ViewingDay({ date, today, onToday }: { date: string; today: string; onToday: () => void; /** The page's spacing above it (space-y-N → pt-N): kept inside the fold, so nothing jumps */ gap?: string }) {
  const t = useT();
  // On today nothing is shown: the strip slides in only when looking at earlier records
  // (and slides out again, still showing what it said, on Back to today)
  const open = date !== today;
  const [last, setLast] = useState(date);
  if (open && date !== last) setLast(date);
  const shown = open ? date : last;
  const text = shown ? dayLabel(shown) : t("All dates");
  // Fades in / out with a small drop (only opacity and transform move: no height animation,
  // so the phone never re-lays out the whole page on every frame while the list changes)
  const reveal = useLiteReveal(open);
  if (!reveal.shown) return null;
  return (
    // The page's own spacing (space-y) sits above it: no extra padding (that doubled the gap)
    <div className={reveal.cls}>
    <div
      role="status"
      data-keep
      className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-orange-500/20 bg-gradient-to-r from-white to-[#fff5f1] px-4 py-3 shadow-[0_12px_28px_-22px_rgba(207,62,37,0.45)] sm:px-5"
    >
      <p className="flex min-w-0 items-center gap-3">
        <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl">
          <History className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block text-[11px] font-bold uppercase tracking-[0.1em] text-[#b4412c]">{t("Showing past records")}</span>
          <span className="block truncate text-base font-semibold text-zinc-100">{text}</span>
        </span>
      </p>
      {(
        <button
          type="button"
          onClick={onToday}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 max-sm:w-full text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
        >
          <CalendarDays className="h-4 w-4" aria-hidden="true" /> {t("Back to today")}
        </button>
      )}
    </div>
    </div>
  );
}
