"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";
import { useSecurityLook } from "@/lib/ui/security-look";
import { glideToListTop, holdListForSwap } from "@/lib/ui/scroll-top";

/** The app frames (dashboard shell, student shell) render this slot at the bottom of the screen. */
export const PAGE_FOOTER_SLOT_ID = "page-footer-slot";

type PagerBarProps = {
  page: number;
  pageSize: number;
  total: number;
  /** Client-side paging */
  onPageChange?: (page: number) => void;
  /** URL paging (server pages): the link for a page number */
  hrefForPage?: (page: number) => string;
  /** "students", "requests"… shown as "Showing 1–10 of 57 students" */
  itemLabel?: string;
  /** Render in place (e.g. inside a popup) instead of docking at the bottom of the screen */
  inline?: boolean;
  className?: string;
};

/** 1 … 4 5 6 … 12 */
function pageList(page: number, pages: number): (number | "…")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(pages - 1, page + 1);
  if (start > 2) out.push("…");
  for (let p = start; p <= end; p++) out.push(p);
  if (end < pages - 1) out.push("…");
  out.push(pages);
  return out;
}

/**
 * Pagination bar. By default it docks at the bottom of the screen (always
 * visible, whatever the amount of data); with `inline` it renders in place.
 */
export function PagerBar({ page, pageSize, total, onPageChange, hrefForPage, itemLabel = "results", inline = false, className }: PagerBarProps) {
  // Translated where the screen offers Telugu (Security); English everywhere else
  const t = useT();
  // Security: big, bold buttons; other logins: the portal's compact pager
  const big = useSecurityLook();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!inline) setSlot(document.getElementById(PAGE_FOOTER_SLOT_ID));
  }, [inline]);

  // Marks where this pager sits in the page, so the glide finds the list it belongs to
  const anchorRef = useRef<HTMLSpanElement>(null);
  // Page change: load the new rows and glide up to the list together (a pager inside a popup: change at once)
  const goTo = (p: number) => {
    if (!onPageChange) return;
    if (anchorRef.current?.closest("[role=dialog], [role=alertdialog]")) {
      holdListForSwap(anchorRef.current);
      onPageChange(p);
      return;
    }
    // The next page starts loading at once while the screen glides up to the list (no waiting for the
    // glide first); the list keeps its height until the new rows arrive, then they fade in (no jump)
    holdListForSwap(anchorRef.current);
    onPageChange(p);
    void glideToListTop(anchorRef.current);
  };
  // Pages that are links (server pages): the same glide and hold, while the page loads
  const linkGo = () => {
    void glideToListTop(anchorRef.current);
    holdListForSwap(anchorRef.current);
  };

  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const current = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);

  const go = (p: number, label: React.ReactNode, opts: { disabled?: boolean; active?: boolean; ariaLabel?: string; wide?: boolean } = {}) => {
    const cls = big
      ? cn(
          "inline-flex h-11 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-[background-color,transform] active:scale-95",
          opts.wide ? "min-w-11 px-3 sm:px-4" : "min-w-11 px-2",
          opts.active
            ? "bg-orange-600 text-white shadow-[0_6px_14px_-8px_rgba(207,62,37,0.7)]"
            : "border-[1.5px] border-zinc-600 bg-zinc-900 text-zinc-100 hover:bg-zinc-950",
          opts.disabled && "pointer-events-none opacity-35"
        )
      : cn(
          "inline-flex h-9 items-center justify-center gap-1 rounded-full text-xs font-medium transition-colors",
          opts.wide ? "px-3" : "min-w-9 px-2",
          opts.active
            ? "bg-zinc-100 text-zinc-900"
            : "border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950 hover:text-zinc-100",
          opts.disabled && "pointer-events-none opacity-40"
        );
    if (hrefForPage && !opts.disabled && !opts.active) {
      return (
        <Link key={`${p}-${String(opts.ariaLabel)}`} href={hrefForPage(p)} scroll={false} onClick={linkGo} className={cls} aria-label={opts.ariaLabel}>
          {label}
        </Link>
      );
    }
    return (
      <button
        key={`${p}-${String(opts.ariaLabel)}`}
        type="button"
        disabled={opts.disabled}
        aria-current={opts.active ? "page" : undefined}
        aria-label={opts.ariaLabel}
        onClick={() => !opts.active && goTo(p)}
        className={cls}
      >
        {label}
      </button>
    );
  };

  const bar = (
    <nav
      aria-label={t("Pagination")}
      className={cn(
        "flex items-center justify-between gap-3 rounded-[22px] px-3 sm:px-4 py-2.5",
        inline ? "border border-zinc-800 bg-zinc-900" : "glass shadow-card",
        className
      )}
    >
      <p className={cn("min-w-0 truncate", big ? "text-sm text-zinc-400" : "text-xs text-zinc-500")}>
        {total === 0 ? (
          t("No {items}", { items: t(itemLabel) })
        ) : (
          <>
            <span className="hidden sm:inline">{t("Showing")} </span>
            <span className={cn("tabular-nums", big ? "font-bold text-zinc-100" : "font-medium text-zinc-200")}>
              {from}–{to}
            </span>{" "}
            {t("of")} <span className={cn("tabular-nums", big ? "font-bold text-zinc-100" : "font-medium text-zinc-200")}>{total}</span>
            <span className="hidden sm:inline"> {t(itemLabel)}</span>
          </>
        )}
      </p>
      {/* One page: just the count (no Previous / 1 / Next that do nothing) */}
      <div className={cn("flex shrink-0 items-center gap-1.5", pages <= 1 && !inline && "hidden")}>
        {go(current - 1, <><ChevronLeft className={big ? "h-5 w-5" : "h-4 w-4"} /><span className={big ? "hidden sm:inline" : "hidden md:inline"}>{t("Previous")}</span></>, {
          disabled: current <= 1,
          ariaLabel: t("Previous page"),
          wide: true,
        })}
        <span className="hidden sm:flex items-center gap-1">
          {pageList(current, pages).map((p, i) =>
            p === "…" ? (
              <span key={`gap-${i}`} className={big ? "px-1 text-sm font-bold text-zinc-400" : "px-1 text-xs text-zinc-600"}>…</span>
            ) : (
              go(p, p, { active: p === current, ariaLabel: t("Page {page}", { page: p }) })
            )
          )}
        </span>
        <span className={cn("sm:hidden px-1.5 tabular-nums", big ? "text-base font-bold text-zinc-100" : "text-xs font-medium text-zinc-300")}>
          {current} / {pages}
        </span>
        {go(current + 1, <><span className={big ? "hidden sm:inline" : "hidden md:inline"}>{t("Next")}</span><ChevronRight className={big ? "h-5 w-5" : "h-4 w-4"} /></>, {
          disabled: current >= pages,
          ariaLabel: t("Next page"),
          wide: true,
        })}
      </div>
    </nav>
  );

  if (inline)
    return (
      <>
        <span ref={anchorRef} hidden aria-hidden="true" />
        {bar}
      </>
    );
  // One page only: nothing to page through — the count sits right under the list (not docked at the
  // bottom of the screen, which left an empty gap between a short list and the bar)
  if (pages <= 1) {
    // Nothing in the list: the empty card already says so — no bar at all
    if (total === 0) return <span ref={anchorRef} hidden aria-hidden="true" />;
    return (
      <div className="mt-3">
        <span ref={anchorRef} hidden aria-hidden="true" />
        {bar}
      </div>
    );
  }

  // End of the list: a clear "Next page" right where the reader arrives (when there is one)
  const nextLabel = (
    <>
      <span>{t("Next page")}</span>
      <span className={cn("rounded-full px-2.5 py-0.5 tabular-nums", big ? "bg-white/20 text-base" : "bg-white/20 text-xs")}>
        {current + 1} / {pages}
      </span>
      <ChevronRight className={big ? "h-6 w-6" : "h-5 w-5"} aria-hidden="true" />
    </>
  );
  const nextCls = cn(
    // Phones and tablets only: on a computer the page bar below already shows the pages and Next
    "mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] font-semibold lg:hidden text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_22px_-14px_rgba(210,52,32,0.75)] transition-[filter,transform] hover:brightness-105 active:scale-[0.99]",
    big ? "h-16 text-lg" : "h-12 text-sm"
  );
  // Computers: end of the list — a quiet "End of page 1 of 2" and a clear coral Next page button
  const deskCls =
    "inline-flex h-10 items-center gap-1.5 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#e2432b] pl-5 pr-4 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_22px_-14px_rgba(210,52,32,0.85)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]";
  const deskLabel = (
    <>
      {t("Next page")}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </>
  );
  const deskHint =
    current < pages && (hrefForPage || onPageChange) ? (
      <div className="mt-2 hidden items-center justify-center gap-4 border-t border-zinc-800/70 px-4 py-5 lg:flex">
        <span className="text-sm text-zinc-500">
          {t("End of page {page} of {pages}", { page: current, pages })}
        </span>
        {hrefForPage ? (
          <Link href={hrefForPage(current + 1)} scroll={false} onClick={linkGo} className={deskCls}>
            {deskLabel}
          </Link>
        ) : (
          <button type="button" className={deskCls} onClick={() => goTo(current + 1)}>
            {deskLabel}
          </button>
        )}
      </div>
    ) : null;
  const endButton =
    current < pages ? (
      hrefForPage ? (
        <Link href={hrefForPage(current + 1)} scroll={false} onClick={linkGo} className={nextCls}>
          {nextLabel}
        </Link>
      ) : onPageChange ? (
        <button
          type="button"
          className={nextCls}
          onClick={() => goTo(current + 1)}
        >
          {nextLabel}
        </button>
      ) : null
    ) : null;

  // Docked at the bottom of the screen; until the slot is found (first paint) the bar is not drawn
  return (
    <>
      <span ref={anchorRef} hidden aria-hidden="true" />
      {endButton}
      {deskHint}
      {slot ? createPortal(bar, slot) : null}
    </>
  );
}
