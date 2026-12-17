import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Soft placeholder rows for a list's very first load (no spinner). */
export function TableRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y divide-zinc-800" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4 sm:px-6">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-zinc-800/80 motion-reduce:animate-none" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-1/3 animate-pulse rounded-full bg-zinc-800/80 motion-reduce:animate-none" />
            <div className="h-3 w-1/2 animate-pulse rounded-full bg-zinc-800/60 motion-reduce:animate-none" />
          </div>
          <div className="hidden h-7 w-20 animate-pulse rounded-full bg-zinc-800/70 motion-reduce:animate-none sm:block" />
        </div>
      ))}
    </div>
  );
}

/**
 * Wraps a table / list. While `busy`, a soft white translucent veil fades in over the
 * rows already on screen with a coral "Loading…" spinner (no layout change). With nothing to show yet
 * (`empty`), soft skeleton rows stand in for the rows on the first load.
 */
export function TableFade({ busy, empty = false, className, children }: { busy: boolean; empty?: boolean; className?: string; children: ReactNode }) {
  const first = busy && empty;
  return (
    <div className={cn("relative", className)} aria-busy={busy} data-list-top="">
      {first ? <TableRowsSkeleton /> : children}
      <LoadingVeil show={busy && !first} />
    </div>
  );
}

/** White veil over a list with the coral "Loading…" near the top (the parent is position: relative) */
export function LoadingVeil({ show, label = "Loading…" }: { show: boolean; label?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        // Its own GPU layer: the fade never repaints the (frosted) rows under it
        "pointer-events-none absolute inset-0 z-10 transform-gpu rounded-[inherit] bg-white/60 transition-opacity duration-200 ease-out will-change-[opacity] motion-reduce:transition-none",
        show ? "pointer-events-auto opacity-100" : "opacity-0"
      )}
    >
      {/* The same coral "Loading…" as Security's lists. Centred in a short list (one or two rows: it sat
          below them, over the page bar), near the top of a long one (at most 5rem down) */}
      <div className="flex h-full flex-col items-center">
        <span className="max-h-20 min-h-0 flex-1" />
        <span className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-orange-600 shadow-[0_8px_20px_-12px_rgba(207,62,37,0.55)] ring-1 ring-orange-200">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {label}
        </span>
        <span className="min-h-0 flex-1" />
      </div>
    </div>
  );
}
