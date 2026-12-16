"use client";

import { cn } from "@/lib/utils";

/**
 * The portal's sliding switch: a coral pill glides under the chosen option.
 * Options share the width equally; counts sit in a small chip.
 */
export function SlideTabs<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  /** `pill`: this option's own gradient when chosen (e.g. Faculty in blue) */
  options: { id: T; label: string; count?: number; pill?: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  const n = options.length;
  const at = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("relative isolate grid gap-1 rounded-full border border-orange-500/15 bg-white p-1 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)]", className)}
      style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute bottom-1 left-1 top-1 -z-10 rounded-full bg-gradient-to-b transition-[transform,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          options[at]?.pill ?? "from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)]"
        )}
        style={{ width: `calc((100% - 8px - ${(n - 1) * 4}px) / ${n})`, transform: `translateX(calc(${at} * (100% + 4px)))` }}
      />
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "flex h-9 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors",
            // Four or more options on a phone: tighter, so every word fits (they were cut at the edge)
            n >= 4 ? "px-1 text-[12px] tracking-tight sm:px-3 sm:text-sm sm:tracking-normal" : "px-3 text-sm",
            value === o.id ? "text-white" : "text-zinc-400 hover:text-zinc-100"
          )}
        >
          <span className="truncate">{o.label}</span>
          {o.count !== undefined && (
            <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", value === o.id ? "bg-white/25 text-white" : "bg-orange-500/10 text-orange-700")}>{o.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}
