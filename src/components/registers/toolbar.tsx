"use client";
import { DateField } from "@/components/ui/date-field";
import { useT } from "@/components/providers/language-provider";
import { useSecurityLook } from "@/lib/ui/security-look";

import { useEffect, useRef, useState } from "react";
import { revealBelow } from "@/lib/ui/scroll-top";
import { CalendarRange, CheckCircle2, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { istDateString } from "@/lib/time/ist";

export type RegisterFilters = ReturnType<typeof useRegisterFilters>;

/** Date (default today, or all dates), debounced search and page. */
export function useRegisterFilters(initialDate?: string) {
  const [date, setDateState] = useState(() => initialDate ?? istDateString());
  const [allDates, setAllDatesState] = useState(false);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  /** Registers with a Shift field: "" = all shifts */
  const [shift, setShiftState] = useState("");
  /** Merged books (Coolie Book, Gate Stock Register): "" = every "Work for" */
  const [workFor, setWorkForState] = useState("");

  // Opened with ?date=YYYY-MM-DD (e.g. from the Bills list): that day's records
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("date");
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDateState(d);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [qInput]);

  return {
    date,
    setDate: (d: string) => {
      setDateState(d || istDateString());
      setPage(1);
    },
    allDates,
    setAllDates: (v: boolean) => {
      setAllDatesState(v);
      setPage(1);
    },
    dateParam: allDates ? "all" : date,
    qInput,
    setQInput,
    q,
    page,
    setPage,
    shift,
    setShift: (v: string) => {
      setShiftState(v);
      setPage(1);
    },
    workFor,
    setWorkFor: (v: string) => {
      setWorkForState(v);
      setPage(1);
    },
  };
}

export function RegisterToolbar({ filters, action, searchPlaceholder = "Search…" }: { filters: RegisterFilters; action?: React.ReactNode; searchPlaceholder?: string }) {
  const t = useT();
  // Security (tablets): the date and New entry on one line, the search on its own full line under them
  const security = useSecurityLook();
  // The toolbar: after a date tap the records under it glide into view
  const rootRef = useRef<HTMLDivElement>(null);
  const dates = (
    <div className="flex min-w-0 items-center gap-2">
      <DateField
        aria-label={t("Date")}
        value={filters.date}
        max={istDateString()}
        disabled={filters.allDates}
        onChange={(e) => {
          filters.setDate(e.target.value);
          revealBelow(rootRef.current);
        }}
        className="h-12 min-w-0 flex-1 sm:flex-none rounded-full border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-base font-semibold text-zinc-100 [color-scheme:light] outline-none transition-colors hover:border-zinc-500 focus:border-orange-500 focus:bg-zinc-900 focus:ring-4 focus:ring-orange-500/15 disabled:opacity-60"
      />
      {/* A clear toggle (no small checkbox): on = solid blue with ✓ */}
      <button
        type="button"
        aria-pressed={filters.allDates}
        onClick={() => {
          filters.setAllDates(!filters.allDates);
          revealBelow(rootRef.current);
        }}
        className={`inline-flex h-12 shrink-0 select-none items-center gap-2 rounded-full border-[1.5px] px-4 text-base font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] active:scale-[0.98] ${
          // Its own colour (blue): off light blue; selected solid blue with white text
          filters.allDates
            ? "border-sky-600 bg-sky-600 text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.7)]"
            : "border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15"
        }`}
      >
        {filters.allDates ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <CalendarRange className="h-5 w-5 shrink-0" aria-hidden="true" />}
        {t("All dates")}
      </button>
    </div>
  );
  const search = (wide: boolean) => (
    <div className={wide ? "relative w-full" : "relative flex-1 min-w-0 sm:min-w-[220px]"}>
      <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400 pointer-events-none" />
      <input
        type="search"
        aria-label={t("Search")}
        value={filters.qInput}
        onChange={(e) => filters.setQInput(e.target.value)}
        placeholder={t(searchPlaceholder)}
        className="h-12 w-full rounded-full border-[1.5px] border-zinc-600 bg-zinc-950 pl-12 pr-4 text-base text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-500 focus:border-orange-500 focus:bg-zinc-900 focus:ring-4 focus:ring-orange-500/15"
      />
    </div>
  );

  if (security) {
    return (
      <div ref={rootRef} className="space-y-2.5 sm:space-y-3">
        {/* Phones: New entry on its own full line first (nothing squeezed) */}
        {action && <div className="sm:hidden [&>*]:h-12 [&>*]:w-full">{action}</div>}
        {/* The date and All dates; from tablets up New entry joins this line */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">{dates}</div>
          {action && <div className="hidden shrink-0 sm:block [&>*]:h-12 [&>*]:whitespace-nowrap">{action}</div>}
        </div>
        {/* The search: its own line, full width */}
        {search(true)}
      </div>
    );
  }
  return (
    <div ref={rootRef} className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
      {/* Primary action first on phones (full width), at the end of the row on larger screens */}
      {action && <div className="order-first sm:order-last sm:ml-auto [&>*]:w-full sm:[&>*]:w-auto">{action}</div>}
      {dates}
      {search(false)}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between text-xs text-zinc-400">
      <span>
        {t("{from}–{to} of {total}", { from: (page - 1) * pageSize + 1, to: Math.min(page * pageSize, total), total })}
      </span>
      <div className="flex items-center gap-2">
        <button
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-zinc-800 hover:bg-zinc-800 disabled:opacity-40"
          aria-label={t("Previous page")}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span>{t("Page {page} of {pages}", { page, pages })}</span>
        <button
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-zinc-800 hover:bg-zinc-800 disabled:opacity-40"
          aria-label={t("Next page")}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
