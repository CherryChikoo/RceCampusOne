"use client";

import { Banner } from "@/components/ui/banner";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { SearchBox, ToolbarDate, useKeepPrevious, scrollListIntoView } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { RecordPopup } from "@/components/registers/register-pages";
import { Loader2, BadgeCheck, Wallet, ChevronRight, FileX, Paperclip, Receipt, CalendarClock, Store, Clock, IndianRupee } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { StatCard } from "@/components/ui/primitives";
import { ReminderTile } from "@/components/ui/reminder-tile";
import { ViewingDay } from "@/components/ui/viewing-day";
import { useEstateReminders } from "@/lib/estate-reminders";
import { PagerBar } from "@/components/ui/pager-bar";
import { formatFieldValue, formatInstant } from "@/components/registers/format";
import { slugForKey } from "@/lib/registers/custom";
import { BookTag } from "@/components/registers/book-tag";
import { BILL_BOOKS, REGISTER_BY_KEY, type BillState, type RegisterKey } from "@/lib/registers/definitions";
import type { BillsPage, BillRow } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";

// A save in a stock book (by Security or by us) refreshes the lists and counts
const LIVE = [...BILL_BOOKS.map((k) => `reg:${k}`), "estate"];

const TABS: { state: BillState; title: string; icon: React.ReactNode }[] = [
  { state: "NONE", title: "No bill attached", icon: <FileX /> },
  { state: "UNPAID", title: "Attached, not paid", icon: <Paperclip /> },
  { state: "PAID", title: "Paid", icon: <BadgeCheck /> },
];

export function BillsView({ role }: { role?: string }) {
  // A tapped row opens its record right here (pop-up), not the whole book
  const [openRecord, setOpenRecord] = useState<{ key: string; id: string; date: string } | null>(null);
  const t = useT();
  const [state, setState] = useState<BillState>("NONE");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300).slice(0, 100);
  // Today by default (earlier days are one tap away: the reminder tiles or the date box)
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const { data, error } = useGateData<BillsPage>(`estate-bills|${state}|${page}|${q}|${date}`, () => callGate("listEstateBills", [state, page, q, date], 15_000) as Promise<BillsPage>, LIVE, { keepPrevious: true });
  // Keeps the live connection open on this screen (the lists refresh by themselves)
  useLiveTopics(LIVE, () => {});
  const kept = useKeepPrevious(data);
  const ok = kept.shown && "success" in kept.shown ? kept.shown : null;
  const listRef = useRef<HTMLDivElement>(null);
  const goPage = (p: number) => {
    setPage(p);
    scrollListIntoView(listRef.current);
  };
  const reminders = useEstateReminders();
  const showState = (st: BillState) => {
    setState(st);
    setDate("");
    setPage(1);
  };

  const line = (r: BillRow) => {
    if (r.state === "PAID") return t("Paid by {name}", { name: r.paidBy ?? "" }) + (r.paidAt ? ` · ${formatInstant(r.paidAt)}` : "");
    if (r.state === "UNPAID" && r.attachedBy) return t("Bill attached by {name}", { name: r.attachedBy }) + (r.attachedAt ? ` · ${formatInstant(r.attachedAt)}` : "");
    return formatInstant(r.createdAt);
  };

  // The list is drawn from a deferred copy and only rebuilt when its rows change: taps on the date,
  // tabs and Back to today answer at once, and quick repeated taps never queue up heavy redraws
  const listOk = useDeferredValue(ok);
  const listView = useMemo(
    () =>
        listOk && listOk.rows.length > 0 ? (
          <ul className="space-y-3">
            {listOk.rows.map((r) => {
              const def = REGISTER_BY_KEY[r.register as RegisterKey];
              const amount = money(r.state === "PAID" ? r.paidAmount ?? r.billAmount : r.billAmount);
              return (
                <li key={r.id}>
                  {/* One record: item on top, then clear labelled columns (supplier, book, when, amount) and its status */}
                  <button
                    type="button"
                    onClick={() => setOpenRecord({ key: r.register, id: r.id, date: r.day })}
                    className="glass-card group block w-full rounded-3xl p-4 text-left transition-transform duration-200 active:scale-[0.99] sm:p-5"
                  >
                    {/* Top: what came, from which book, and where it stands */}
                    <span className="flex items-start gap-3 sm:gap-4">
                      <span className="icon-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl">
                        <Receipt className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-[17px] font-semibold leading-snug text-zinc-100">{r.itemName ?? "—"}</span>
                        {/* Book and bill state together under the name (nothing squeezed beside the name) */}
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {def && <BookTag book={r.register} />}
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-semibold",
                            r.state === "PAID" ? "bg-orange-500/10 text-orange-700" : r.state === "UNPAID" ? "bg-sky-500/10 text-sky-700" : "bg-amber-500/15 text-amber-800"
                          )}
                        >
                          {r.state === "PAID" ? <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> : r.state === "UNPAID" ? <Paperclip className="h-3.5 w-3.5" aria-hidden="true" /> : <FileX className="h-3.5 w-3.5" aria-hidden="true" />}
                          {r.state === "PAID" ? t("Paid") : r.state === "UNPAID" ? t("Attached, not paid") : t("No bill attached")}
                        </span>
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center pt-0.5">
                        <ChevronRight className="h-5 w-5 text-orange-500 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
                      </span>
                    </span>
                    {/* The facts, each in its own labelled box */}
                    <dl className={cn("mt-4 grid grid-cols-2 gap-2 sm:gap-3", r.state === "NONE" ? "md:grid-cols-3" : "md:grid-cols-4")}>
                      <Cell icon={<Store />} label={t("Supplier")} value={r.supplierName ?? "—"} />
                      <Cell icon={<Clock />} label={t("Came on")} value={formatInstant(r.createdAt)} />
                      <Cell icon={<IndianRupee />} label={t("Amount")} value={amount ?? t("Not added")} muted={!amount} />
                      {r.state === "UNPAID" && (
                        <Cell icon={<Paperclip />} label={t("Bill attached")} value={[r.attachedBy, r.attachedAt ? formatInstant(r.attachedAt) : null].filter(Boolean).join(" · ") || "—"} />
                      )}
                      {r.state === "PAID" && (
                        <Cell icon={<BadgeCheck />} label={t("Paid")} value={[r.paidBy, r.paidAt ? formatInstant(r.paidAt) : null].filter(Boolean).join(" · ") || "—"} />
                      )}
                    </dl>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null,
    [listOk, t]
  );

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      {openRecord && (
        <RecordPopup registerKey={openRecord.key} id={openRecord.id} date={openRecord.date} estateRole={role} onClose={() => setOpenRecord(null)} />
      )}
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Bills")}</h1>
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("Search bills…")} />
        <ToolbarDate value={date} max={todayIst} allowAll onChange={(v) => { setDate(v); setPage(1); }} />
      </div>
      {/* Which days are shown, and the way back to today */}
      <ViewingDay gap="pt-5 sm:pt-6" date={date} today={todayIst} onToday={() => { setDate(todayIst); setPage(1); }} />

      {reminders && (reminders.bills.noneEarlier > 0 || reminders.bills.unpaidEarlier > 0) && (
        <div role="status" className={cn("grid grid-cols-1 gap-3", reminders.bills.noneEarlier > 0 && reminders.bills.unpaidEarlier > 0 && "md:grid-cols-2")}>
          {reminders.bills.noneEarlier > 0 && (
            <ReminderTile tone="amber" icon={<FileX />} count={reminders.bills.noneEarlier} title={t("records with no bill")} detail={t("From earlier days")} action={t("Review")} onClick={() => showState("NONE")} />
          )}
          {reminders.bills.unpaidEarlier > 0 && (
            <ReminderTile tone="amber" icon={<Wallet />} count={reminders.bills.unpaidEarlier} title={t("bills not paid")} detail={t("From earlier days")} action={t("Review")} onClick={() => showState("UNPAID")} />
          )}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 sm:gap-4" role="tablist">
        {TABS.map((tab) => {
          const on = tab.state === state;
          return (
            <button
              key={tab.state}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setState(tab.state);
                setPage(1);
              }}
              className={cn("min-w-0 rounded-2xl text-left transition-transform active:scale-[0.98] sm:rounded-3xl", on && "ring-2 ring-orange-500/70 shadow-[0_10px_24px_-16px_rgba(232,73,46,0.6)]")}
            >
              <StatCard compact className="h-full" title={t(tab.title)} value={ok ? ok.counts[tab.state] : "…"} icon={tab.icon} tone={tab.state === "NONE" ? "waiting" : tab.state === "UNPAID" ? "info" : "done"} />
            </button>
          );
        })}
      </div>

      {error && !kept.shown && <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>}
      {kept.shown && "error" in kept.shown && !kept.stale && <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>}

      <div ref={listRef} className="relative scroll-mt-4 space-y-5 sm:space-y-6" aria-busy={kept.stale}>
      {/* Refreshing: a small floating sign (it never pushes the list down) */}
      {kept.stale && (
        <span className="absolute -top-3 right-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-card">
          <Loader2 className="h-4 w-4 animate-spin text-orange-500" aria-label={t("Loading…")} />
        </span>
      )}
      {ok && ok.rows.length === 0 && (
        <p className="glass-card rounded-3xl px-5 py-8 text-center text-base font-medium text-zinc-400">{t("No records here.")}</p>
      )}

      {listView}

      {ok && <PagerBar page={ok.page} pageSize={ok.pageSize} total={ok.total} onPageChange={goPage} itemLabel={t("records")} />}
      </div>
      <p className="px-1 text-[13px] text-zinc-500">{t("Bills show the last 120 days.")}</p>
    </div>
  );
}

const money = (v: number | null) => (v === null ? null : formatFieldValue({ key: "a", label: "Amount (₹)", type: "number" }, v));

/** One labelled fact of a bill row, in its own soft box */
function Cell({ icon, label, value, muted }: { icon: React.ReactNode; label: string; value: string; muted?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-700 bg-white px-3 py-2.5 shadow-[0_4px_12px_-10px_rgba(16,24,40,0.35)] sm:px-4">
      <dt className="flex items-center gap-1.5 text-[13px] font-medium text-zinc-500 [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:shrink-0 [&>svg]:text-orange-500">
        {icon}
        {label}
      </dt>
      <dd className={cn("mt-1 break-words text-[15px] font-semibold leading-snug", muted ? "text-zinc-400" : "text-zinc-100")}>{value}</dd>
    </div>
  );
}
