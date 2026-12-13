"use client";

import { IntentLink } from "./intent-link";
import { cn } from "@/lib/utils";
import { Tooltip } from "./tooltip";

/**
 * Premium table format used across the portal.
 *
 *   <Card className="overflow-hidden">
 *     <div className={dt.wrap}>
 *       <table className={dt.table}>
 *         <thead><tr>
 *           <th className={dt.th}>Student</th> … <th className={dt.thRight}>Actions</th>
 *         </tr></thead>
 *         <tbody>
 *           <tr className={dt.trClickable} onClick={…}>
 *             <td className={dt.td}><PersonCell … /></td> … <td className={dt.tdActions}><RowActions>…</RowActions></td>
 *           </tr>
 *         </tbody>
 *       </table>
 *     </div>
 *   </Card>
 */
export const dt = {
  /** Scroll wrapper; the inset padding lets the header band show rounded ends */
  wrap: "overflow-x-auto p-2",
  table: "w-full min-w-[640px] border-separate border-spacing-0 text-sm",
  /** Header band; the transparent bottom border leaves a small gap before the first row */
  /** Header band: a soft coral tint with coral-red labels (the portal accent) */
  th: "bg-gradient-to-b from-[#fff6f3] to-[#ffefe9] bg-clip-padding border-b-[6px] border-b-transparent px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[#b4412c] whitespace-nowrap first:rounded-l-2xl last:rounded-r-2xl text-left first:pl-5 last:pr-5",
  thRight:
    "bg-gradient-to-b from-[#fff6f3] to-[#ffefe9] bg-clip-padding border-b-[6px] border-b-transparent px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[#b4412c] whitespace-nowrap first:rounded-l-2xl last:rounded-r-2xl text-right first:pl-5 last:pr-5",
  tr: "group transition-colors",
  trClickable: "group cursor-pointer transition-colors",
  /** Cells carry the row hover (rounded ends) and the hairline between rows */
  /** White rows, a straight hairline between them (a bottom background line, so rounded ends never bend it), a faint coral wash on hover */
  td: "px-4 py-3 align-middle bg-[linear-gradient(to_top,rgba(16,24,40,0.07)_1px,transparent_1px)] group-last:bg-none transition-colors group-hover:bg-[#fff8f6] first:rounded-l-2xl last:rounded-r-2xl first:pl-5 last:pr-5 text-zinc-300",
  tdMuted:
    "px-4 py-3 align-middle bg-[linear-gradient(to_top,rgba(16,24,40,0.07)_1px,transparent_1px)] group-last:bg-none transition-colors group-hover:bg-[#fff8f6] first:rounded-l-2xl last:rounded-r-2xl first:pl-5 last:pr-5 text-zinc-300 text-[13px]",
  tdActions:
    "px-4 py-3 align-middle bg-[linear-gradient(to_top,rgba(16,24,40,0.07)_1px,transparent_1px)] group-last:bg-none transition-colors group-hover:bg-[#fff8f6] first:rounded-l-2xl last:rounded-r-2xl first:pl-5 last:pr-5 text-right whitespace-nowrap",
  /** Small neutral chip, e.g. roll number / employee ID / department code */
  /** Roll number / employee ID: coral, bold, easy to spot */
  chip: "inline-flex items-center rounded-md border border-orange-500/25 bg-orange-500/[0.07] px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-[#b4412c]",
  /** Mobile stacked rows (same data, below the table breakpoint) */
  // Lines between rows; on Security each row is its own card on a grey tray (.dt-cards in globals.css)
  mobileList: "dt-cards divide-y divide-zinc-800/70",
  mobileRow: "flex items-start gap-3 px-4 py-3 hover:bg-[#fff8f6] transition-colors",
};

/** Avatar initials + name + optional chip + secondary line. */
export function PersonCell({
  name,
  chip,
  sub,
  className,
}: {
  name: string;
  chip?: React.ReactNode;
  sub?: React.ReactNode;
  className?: string;
}) {
  const initials =
    name
      .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";
  return (
    <div className={cn("flex items-center gap-3 min-w-0", className)}>
      <span className="icon-tile flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold tracking-wide">
        {initials}
      </span>
      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate text-sm font-semibold text-zinc-100">{name}</span>
          {chip}
        </div>
        {sub && <div className="mt-0.5 truncate text-xs font-medium text-zinc-300">{sub}</div>}
      </div>
    </div>
  );
}

/** Right-aligned group of IconActions. */
export function RowActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("inline-flex items-center justify-end gap-1.5", className)} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

const TONES = {
  neutral: "text-zinc-400 hover:border-zinc-700 hover:text-zinc-100",
  coral: "text-orange-600 hover:border-orange-500/40 hover:bg-orange-500/[0.06]",
  success: "text-emerald-600 hover:border-emerald-500/40 hover:bg-emerald-500/[0.06]",
  danger: "text-red-500 hover:border-red-500/40 hover:bg-red-500/[0.06]",
} as const;

/**
 * Round icon-only button with a hover label (the label is also the accessible
 * name). Use for row actions: History, Edit, View details, Expand…
 */
export function IconAction({
  label,
  icon,
  onClick,
  href,
  tone = "neutral",
  disabled = false,
  active = false,
  className,
}: {
  label: string;
  icon: React.ReactNode;
  onClick?: () => void;
  href?: string;
  tone?: keyof typeof TONES;
  disabled?: boolean;
  /** Pressed state, e.g. an expanded row */
  active?: boolean;
  className?: string;
}) {
  const cls = cn(
    "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-colors [&>svg]:h-4 [&>svg]:w-4",
    TONES[tone],
    active && "border-orange-500/40 bg-orange-500/[0.06] text-orange-600",
    disabled && "pointer-events-none opacity-40",
    className
  );
  return (
    <Tooltip label={label}>
      {href && !disabled ? (
        <IntentLink href={href} aria-label={label} className={cls} onClick={(e) => e.stopPropagation()}>
          {icon}
        </IntentLink>
      ) : (
        <button
          type="button"
          aria-label={label}
          aria-pressed={active || undefined}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            onClick?.();
          }}
          className={cls}
        >
          {icon}
        </button>
      )}
    </Tooltip>
  );
}
