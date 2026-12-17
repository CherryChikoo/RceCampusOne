"use client";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { FilterSelect } from "@/components/ui/filter-select";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronRight, History, ListFilter, LogIn, LogOut } from "lucide-react";
import { prefetchPassDetails } from "@/components/passes/pass-full-details";
import { useT } from "@/components/providers/language-provider";
import { Banner } from "@/components/ui/banner";
import { PagerBar } from "@/components/ui/pager-bar";
import { StatusBadge } from "@/components/ui/primitives";
import { SearchBox, ToolbarDate, scrollListIntoView } from "@/components/ui/search-box";
import { ViewingDay } from "@/components/ui/viewing-day";
import { callList } from "@/lib/gate-call";
import { useDebounced, usePagedList } from "@/hooks/use-paged-list";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { overstayTag } from "@/lib/passes/overstay-rule";
import { istDateString } from "@/lib/time/ist";
import { useAppStore } from "@/stores/app-store";
import { cn, formatTime } from "@/lib/utils";
import { LoadingVeil } from "@/components/ui/table-fade";
import { passDates } from "./parts";

type Tab = "ALL" | "APPROVED" | "PENDING" | "REJECTED" | "EXPIRED" | "CANCELLED";
type Kind = "" | "EXIT" | "ENTRY";
const PAGE_SIZE = 10;
const NO_ROWS: any[] = [];
type PassesPage = { rows?: any[]; total?: number; page?: number; counts?: Record<Tab, number>; monthUsage?: { permissions: number; halfDays: number; fullDays?: number; multiDays?: number; ods?: number } | null; error?: string };
const NO_COUNTS: Record<Tab, number> = { ALL: 0, APPROVED: 0, PENDING: 0, REJECTED: 0, EXPIRED: 0, CANCELLED: 0 };

/**
 * Pass history: every pass of the signed-in faculty member, today and earlier.
 * Newest first, paged on the server, with outcome / type / day / search filters
 * (the counts follow the filters). Tapping a row opens the full details. The page
 * reloads on the live "requests" ping and whenever the person's own pass data
 * changes (approved, rejected, scanned): no polling.
 */
export function PassHistory({ pinnedId, onOpen }: { pinnedId: string | null; onOpen: (pass: any) => void }) {
  const t = useT();
  const myPasses = useAppStore((s) => s.data.myPasses) as any[] | undefined;
  // "Today" follows the clock: recomputed when the screen comes back (e.g. left open past midnight)
  const [today, setToday] = useState(() => istDateString());
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setToday(istDateString());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const [tab, setTab] = useState<Tab>("ALL");
  const [kind, setKind] = useState<Kind>("");
  // "" = all dates (default)
  const [date, setDate] = useState("");
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 350).slice(0, 100);
  const [page, setPage] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);

  const params = { tab, kind, q, date, page, pageSize: PAGE_SIZE, excludeId: pinnedId ?? undefined };
  const list = usePagedList<PassesPage>("faculty-pass-history", params, () => callList("getMyFacultyPasses", [params], 20_000) as Promise<PassesPage>, ["requests"]);

  // My own pass data changed (live ping, store refresh): the list follows
  const sig = (myPasses ?? []).map((p: any) => `${p.id}:${p.status}:${p.movements?.length ?? 0}`).join("|");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void list.reloadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const counts = list.data?.counts ?? NO_COUNTS;
  // This month's numbers: kept from the last answer while a new one loads
  const month = list.data?.monthUsage ?? null;
  const rows = list.data?.rows ?? NO_ROWS;
  // Skeleton only before the first answer. Changing a filter keeps what is on screen (rows or "No passes")
  // under the Loading veil — swapping a short message for tall skeleton rows made the page jump up and down
  const loading = !list.data && !list.error;
  const filtered = !!(date || q || kind || tab !== "ALL");
  // The rows fade in when they are the answer to a new day / filter (not on a live refresh of the same list)
  const viewKey = `${date}|${tab}|${kind}|${q}|${page}`;
  const [shownFor, setShownFor] = useState({ data: list.data, key: viewKey, n: 0 });
  if (list.data !== shownFor.data) setShownFor({ data: list.data, key: viewKey, n: shownFor.key === viewKey ? shownFor.n : shownFor.n + 1 });

  const FILTERS: { id: Tab; label: string }[] = [
    { id: "ALL", label: t("All") },
    { id: "APPROVED", label: t("Approved") },
    { id: "PENDING", label: t("Pending") },
    { id: "REJECTED", label: t("Rejected") },
    { id: "EXPIRED", label: t("Expired") },
    { id: "CANCELLED", label: t("Cancelled") },
  ];
  const KINDS: { id: Kind; label: string }[] = [
    { id: "", label: t("All types") },
    { id: "EXIT", label: t("Going out") },
    { id: "ENTRY", label: t("Coming in") },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={t("Search purpose or destination…")}
        />
        <ToolbarDate
          value={date}
          max={today}
          allowAll
          onChange={(v) => {
            setDate(v);
            setPage(1);
          }}
        />
      </div>

      <ViewingDay
        date={date}
        today={today}
        onToday={() => {
          setDate(today);
          setPage(1);
        }}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <FilterSelect
          icon={<ListFilter />}
          label={t("Status")}
          value={tab}
          onChange={(v) => {
            setTab(v as Tab);
            setPage(1);
          }}
          className="w-full sm:w-60"
        >
          {FILTERS.map((f) => (
            <option key={f.id} value={f.id}>
              {`${f.label} · ${counts[f.id] ?? 0}`}
            </option>
          ))}
        </FilterSelect>
        <SlideTabs
          label={t("Type")}
          value={(kind || "ALL") as "ALL" | "EXIT" | "ENTRY"}
          onChange={(v) => {
            setKind((v === "ALL" ? "" : v) as Kind);
            setPage(1);
          }}
          options={KINDS.map((k) => ({ id: (k.id || "ALL") as "ALL" | "EXIT" | "ENTRY", label: k.label }))}
          className="w-full sm:w-[340px]"
        />
      </div>

      {/* This month: 1-Hour Permissions (one that ran into a second hour counts as 2) and Half-Day CLs */}
      {/* Always in place (dashes until the numbers come), so nothing below it moves when they arrive */}
      <section className="glass-card rounded-2xl px-3.5 py-3 sm:px-4" aria-label={t("This month")}>
        <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-zinc-300">
          <CalendarDays className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
          {t("This month")}
        </h3>
        <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {[
            { label: t("1-Hour"), n: month ? month.permissions : "–", tone: "bg-orange-500/[0.08] text-[#b4412c]" },
            { label: t("Half-Day CL"), n: month ? month.halfDays : "–", tone: "bg-amber-500/10 text-amber-800" },
            { label: t("Full-Day CL"), n: month ? (month.fullDays ?? 0) : "–", tone: "bg-sky-500/10 text-sky-800" },
            { label: t("Multi-Day CL"), n: month ? (month.multiDays ?? 0) : "–", tone: "bg-violet-500/10 text-violet-800" },
            { label: t("OD"), n: month ? (month.ods ?? 0) : "–", tone: "bg-emerald-500/10 text-emerald-800" },
          ].map((x) => (
            <div key={x.label} className={`min-w-0 rounded-xl px-2 py-2 text-center ${x.tone}`}>
              <dd className="stat-number text-2xl font-normal leading-none tabular-nums">{x.n}</dd>
              <dt className="mt-1 truncate text-[12px] font-semibold">{x.label}</dt>
            </div>
          ))}
        </dl>
      </section>

      {list.error && (
        <Banner
          tone="error"
          action={
            <button type="button" onClick={() => void list.reload()} className="h-11 rounded-full px-4 text-sm font-semibold text-orange-600">
              {t("Try again")}
            </button>
          }
        >
          {t(list.error)}
        </Banner>
      )}

      <div ref={listRef} className="relative" data-list-top="">
        {loading ? (
          <ul className="animate-pulse space-y-2.5" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex h-[76px] items-center gap-3 rounded-3xl bg-white/90 px-4 ring-1 ring-inset ring-zinc-800/60">
                <span className="h-10 w-10 shrink-0 rounded-xl bg-zinc-950" />
                <span className="flex-1 space-y-2">
                  <span className="block h-3.5 w-1/3 rounded-full bg-zinc-950" />
                  <span className="block h-3 w-1/2 rounded-full bg-zinc-950" />
                </span>
              </li>
            ))}
          </ul>
        ) : rows.length === 0 && !list.error ? (
          <p key={`empty-${shownFor.n}`} className="glass-card animate-fade-in flex items-center justify-center gap-2.5 rounded-3xl px-5 py-10 text-center text-base font-medium text-zinc-400">
            <History className="h-5 w-5 text-orange-500" aria-hidden="true" />
            {filtered ? t("No passes match these filters.") : t("You have not requested any passes yet.")}
          </p>
        ) : (
          // A new day / filter: the new rows fade in (never a hard swap)
          <ul key={`rows-${shownFor.n}`} className="animate-fade-in space-y-2.5">
            {rows.map((p: any) => {
              const reqType = facultyRequestTypeLabel(p.requestType);
              const when = [passDates(p), facultyWindowText(p) ?? (p.expectedExit ? formatTime(p.expectedExit) : null)].filter(Boolean).join(" · ");
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onPointerDown={() => prefetchPassDetails(p.id)}
                    onClick={() => onOpen(p)}
                    className="glass-card group flex w-full items-center gap-3 rounded-3xl px-3.5 py-3 text-left transition-transform duration-200 active:scale-[0.99] sm:px-4"
                  >
                    <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                      {p.type === "ENTRY" ? <LogIn className="h-[18px] w-[18px]" aria-hidden="true" /> : <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[15px] font-semibold text-zinc-100">{reqType || (p.type === "ENTRY" ? t("Coming in") : t("Going out"))}</span>
                        {p.overstay && !p.overstay.undone && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            {t(overstayTag(p.overstay))}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] font-medium text-zinc-400">
                        {when}
                        {p.purpose ? ` · ${p.purpose}` : ""}
                      </span>
                      {p.rejectionReason && <span className="mt-0.5 block truncate text-[13px] font-semibold text-red-600">{p.rejectionReason}</span>}
                      {/* Never used at the gate: kept on record, left out of the month's counts */}
                      {p.status === "EXPIRED" && p.requestType && <span className="mt-0.5 block truncate text-[13px] font-semibold text-slate-500">{t("Not used · not counted")}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <StatusBadge status={p.status} by="faculty" />
                      <ChevronRight className="h-5 w-5 text-orange-500 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <LoadingVeil show={list.switching && !loading} label={t("Loading…")} />
      </div>

      <PagerBar
        page={list.data?.page ?? page}
        pageSize={PAGE_SIZE}
        total={list.data?.total ?? 0}
        onPageChange={(p) => {
          setPage(p);
          scrollListIntoView(listRef.current);
        }}
        itemLabel={t("passes")}
      />
    </div>
  );
}
