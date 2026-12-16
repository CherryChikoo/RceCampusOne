import { cn } from "@/lib/utils";

/**
 * A heading's count ("128 Total"): a raised coral pill — the number large and white,
 * the word lighter beside it (same gradient and gloss as the portal's coral buttons).
 */
export function CountPill({ value, label, className }: { value: number | string; label: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-baseline gap-1.5 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-3.5 py-1 tracking-normal text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.75)]",
        className
      )}
    >
      <span className="text-base font-semibold leading-none tabular-nums">{value}</span>
      <span className="text-xs font-semibold leading-none text-white/90">{label}</span>
    </span>
  );
}
