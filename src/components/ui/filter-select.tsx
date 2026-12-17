"use client";

import { ThemedSelect } from "@/components/ui/themed-select";
import { cn } from "@/lib/utils";

/**
 * A filter dropdown that looks like one: a coral icon at the left, and when a
 * filter is in use (not its "All" value) it lights up — coral edge, soft coral
 * fill, solid coral icon — so it is clear which filters are on.
 */
export function FilterSelect({
  icon,
  label,
  value,
  allValue = "ALL",
  onChange,
  children,
  className,
}: {
  icon: React.ReactNode;
  /** Accessible name (e.g. "Type") */
  label: string;
  value: string;
  /** The "no filter" value */
  allValue?: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const active = value !== allValue;
  return (
    <div className={cn("relative min-w-0", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute left-1.5 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition-colors [&>svg]:h-4 [&>svg]:w-4",
          active ? "icon-tile" : "bg-orange-500/10 text-orange-600"
        )}
      >
        {icon}
      </span>
      <ThemedSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className={cn(
          "h-12 w-full rounded-full! pl-12! text-[15px]! font-semibold transition-[border-color,background-color] sm:h-12",
          active
            ? "border-orange-500/60! bg-orange-50! text-[#b4412c]! shadow-[0_0_0_3px_rgba(255,99,74,0.12)]!"
            : "border-orange-500/25! bg-white! shadow-[0_1px_2px_rgba(16,24,40,0.05)]!"
        )}
      >
        {children}
      </ThemedSelect>
    </div>
  );
}
