"use client";

import { Banner } from "@/components/ui/banner";
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SearchBox, ToolbarDate, useKeepPrevious, scrollListIntoView } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { RecordPopup } from "@/components/registers/register-pages";
import { Loader2, BadgeCheck, ChevronRight, Clock, Power, Users, Wallet, CalendarDays, LogIn, LogOut, ShieldAlert } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { StatCard } from "@/components/ui/primitives";
import { ReminderTile } from "@/components/ui/reminder-tile";
import { ViewingDay } from "@/components/ui/viewing-day";
import { PagerBar } from "@/components/ui/pager-bar";
import { clock12 } from "@/components/registers/coolie-actions";
import { BookTag } from "@/components/registers/book-tag";
import { COOLIE_BOOKS, canEstateAct, REGISTER_BY_KEY, type RegisterKey } from "@/lib/registers/definitions";
import type { CoolieDay, CoolieDayRow, CoolieGroup, CoolieReminders } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { matchesEveryWord } from "@/lib/search/words";

// A save in either coolie book (Security's entry or Out, or a payment) refreshes the day
const LIVE = COOLIE_BOOKS.map((k) => `reg:${k}`);
const PAGE_SIZE = 20;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** "2026-11-29" to "29 Nov" */
const shortDay = (d: string) => {
  const dt = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(+dt) ? d : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};

/** Earlier days: coolies not paid / coolie entries not verified (alert tiles). The paid one only where asked for. */
export function CoolieReminderCards({ onShowUnpaid, onShowUnverified }: { onShowUnpaid?: () => void; onShowUnverified?: () => void }) {
  const t = useT();
  const { data } = useGateData<CoolieReminders>("estate-coolie-reminders", () => callGate("getCoolieReminders", [], 15_000) as Promise<CoolieReminders>, LIVE);
  if (!data || !("success" in data)) return null;
  const unpaid = !!onShowUnpaid && data.unpaid > 0;
  const unverified = data.unverified > 0 && !!data.unverifiedBook;
  if (!unpaid && !unverified) return null;
  return (
    <div role="status" className={cn("grid grid-cols-1 gap-3", unpaid && unverified && "md:grid-cols-2")}>
      {unpaid && <ReminderTile tone="amber" icon={<Wallet />} count={data.unpaid} title={t("coolies not paid")} detail={t("From earlier days")} action={t("Review")} onClick={onShowUnpaid} />}
      {unverified && (
        <ReminderTile
          tone="amber"
          icon={<Clock />}
          count={data.unverified}
          title={t("coolie records not verified")}
          detail={t("From earlier days")}
          action={t("Review")}
          // On Coolie payments: shows them right here; on the home screen: opens Coolie payments
          {...(onShowUnverified ? { onClick: onShowUnverified } : { href: "/estate/coolies?show=unverified" })}
        />
      )}
    </div>
  );
}

type Book = "ALL" | (typeof COOLIE_BOOKS)[number];
type State = "ALL" | "UNPAID" | "PAID";
/** One contractor's group (one record) with its coolies counted */
type Group = CoolieGroup & { rows: CoolieDayRow[]; total: number; paid: number; inside: number; left: number };

/**
 * The book switch. The coral pill slides to the tapped book (only its position moves, on the
 * graphics card), so it never jumps or stutters while the list below changes.
 */
function BookSwitch({ tabs, value, onChange }: { tabs: { key: Book; title: string }[]; value: Book; onChange: (b: Book) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const place = () => {
      const btn = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (btn) setPill((p) => (p && p.x === btn.offsetLeft && p.w === btn.offsetWidth ? p : { x: btn.offsetLeft, w: btn.offsetWidth }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, tabs.length]);
  return (
    <div className="flex">
      <div
        ref={wrap}
        role="tablist"
        className="relative flex w-full gap-1 overflow-x-auto rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] scrollbar-none md:w-auto"
      >
        {pill && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 h-11 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)] transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none"
            style={{ width: pill.w, transform: `translateX(${pill.x}px)` }}
          />
        )}
        {tabs.map((b) => {
          const on = b.key === value;
          return (
            <button
              key={b.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onChange(b.key)}
              className={cn(
                "relative z-10 h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold transition-colors duration-200",
                on ? "text-white" : "text-zinc-400 hover:text-zinc-100",
                // Before the pill is measured (first paint): the chosen tab still looks chosen
                on && !pill && "bg-gradient-to-b from-[#ff6a55] to-[#d23420]"
              )}
            >
              {b.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One group: contractor, what for, In / Out, and how many are inside, left and paid */
function GroupCard({ g, showDate, needsVerify, onOpen }: { g: Group; showDate: boolean; needsVerify: boolean; onOpen: () => void }) {
  const t = useT();
  const allPaid = g.total > 0 && g.paid === g.total;
  const pct = g.total ? Math.round((g.paid / g.total) * 100) : 0;
  // "17 coolies" when it is all of them, else "5 of 17 coolies"
  const countText = (n: number) => (n === g.total ? t("{n} coolies", { n }) : t("{count} of {n} coolies", { count: n, n: g.total }));
  // Work for, when it says more than the book does (not "Siros Venture" / "General")
  const workFor = g.workFor && g.workFor !== "General" && g.workFor !== "Siros Venture" ? g.workFor : null;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group block w-full rounded-3xl border border-zinc-700 bg-white p-4 text-left shadow-card transition-[border-color,transform] duration-150 hover:border-orange-500/35 active:scale-[0.995] sm:p-5"
      >
        <div className="flex items-start gap-3 sm:gap-4">
          {/* How many coolies: the big number */}
          <span className="icon-tile flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl leading-none">
            <span className="text-xl font-bold tabular-nums">{g.total}</span>
            <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-80">{t("coolies")}</span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-lg font-semibold leading-snug text-zinc-100">{g.contractor ?? t("Coolies")}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <BookTag book={g.book} />
              {workFor && <span className="min-w-0 break-words text-[13px] font-medium text-zinc-400">{workFor}</span>}
            </span>
            {g.work && <span className="mt-1 line-clamp-2 break-words text-sm text-zinc-300">{g.work}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {showDate && (
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-[13px] font-semibold tabular-nums text-zinc-300">
                <CalendarDays className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                {shortDay(g.date)}
              </span>
            )}
            <ChevronRight className="h-5 w-5 text-orange-500 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </span>
        </div>

        {/* In | Out | Who is where: three equal labelled boxes across the card */}
        <div className="mt-3.5 grid grid-cols-3 divide-x divide-zinc-800 overflow-hidden rounded-xl border border-zinc-700 bg-white">
          <span className="min-w-0 px-2.5 py-2">
            <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> {t("In")}
            </span>
            <span className="mt-0.5 block whitespace-nowrap text-sm font-bold tabular-nums text-zinc-100 min-[400px]:text-[15px]">{g.inTime ? clock12(g.inTime) : "—"}</span>
          </span>
          <span className="min-w-0 px-2.5 py-2">
            <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-sky-700">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> {t("Out")}
            </span>
            <span className={cn("mt-0.5 block whitespace-nowrap text-sm font-bold tabular-nums min-[400px]:text-[15px]", g.outTime ? "text-zinc-100" : "text-zinc-500")}>{g.outTime ? clock12(g.outTime) : "—"}</span>
          </span>
          <span className={cn("min-w-0 px-2.5 py-2", g.inside > 0 ? "bg-amber-50" : g.left > 0 ? "bg-rose-50" : "")}>
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{t("Status")}</span>
            {g.inside > 0 ? (
              <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold leading-tight text-amber-800">
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                <span className="min-w-0 break-words">{t("Inside")} · {g.inside}</span>
              </span>
            ) : g.left > 0 ? (
              <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold leading-tight text-rose-700">
                <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {/* Short, on one line in the small box ("Left for the day" wrapped) */}
                <span className="min-w-0 truncate whitespace-nowrap" title={t("Left for the day")}>{t("All left")}</span>
              </span>
            ) : (
              <span className="mt-0.5 block text-[13px] font-bold text-zinc-500">—</span>
            )}
          </span>
        </div>
        {/* Some inside and some left: say both plainly under the boxes */}
        {g.inside > 0 && g.left > 0 && (
          <p className="mt-1.5 px-1 text-[13px] font-medium tabular-nums text-zinc-500">
            {t("Left for the day")}: {countText(g.left)}
          </p>
        )}

        {/* Footer: verify state on the left, paid so far on the right — one aligned line */}
        <div className="mt-3 flex items-center gap-3 border-t border-zinc-800/70 pt-3">
          {needsVerify && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-dashed border-orange-500/60 bg-white px-2.5 py-1 text-[13px] font-semibold text-orange-700">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              {t("Not verified")}
            </span>
          )}
          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-zinc-950">
            <span className={cn("block h-full rounded-full", allPaid ? "bg-emerald-500" : "bg-gradient-to-r from-[#ff6a55] to-[#d23420]")} style={{ width: `${pct}%` }} />
          </span>
          <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold tabular-nums", allPaid ? "text-emerald-700" : "text-zinc-300")}>
            {allPaid ? <BadgeCheck className="h-4 w-4" aria-hidden="true" /> : <Wallet className="h-4 w-4 text-orange-500" aria-hidden="true" />}
            {allPaid ? t("All paid") : t("{paid} of {n} paid", { paid: g.paid, n: g.total })}
          </span>
        </div>
      </button>
    </li>
  );
}

export function CooliePaymentsView({ canPay, role, startUnverified }: { canPay: boolean; role?: string; startUnverified?: boolean }) {
  // A tapped group opens its record right here (pop-up): the coolies are marked Out / paid there
  const [openRecord, setOpenRecord] = useState<{ key: string; id: string; date: string } | null>(null);
  const t = useT();
  const [date, setDate] = useState(() => (startUnverified ? "" : today()));
  const [book, setBook] = useState<Book>("ALL");
  const [state, setState] = useState<State>("ALL");
  // "Review" on the not-verified reminder: only the groups whose record is not verified yet (all dates)
  const [unverifiedOnly, setUnverifiedOnly] = useState(!!startUnverified);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300).slice(0, 100).toLowerCase();
  const { data, error, reload } = useGateData<CoolieDay>(`estate-coolies|${date}`, () => callGate("getCoolieDay", [date], 15_000) as Promise<CoolieDay>, LIVE);
  // Keeps the live connection open on this screen (the day refreshes by itself)
  useLiveTopics(LIVE, () => {});
  const kept = useKeepPrevious(data);
  const ok = kept.shown && "success" in kept.shown ? kept.shown : null;
  const listRef = useRef<HTMLDivElement>(null);
  const act = (bookKey: string) => canEstateAct(role ?? "", bookKey);
  // The tapped tab / card moves at once; the list follows a moment later (no stutter on a long day)
  const shownBook = useDeferredValue(book);
  const shownState = useDeferredValue(state);

  // Coolies under their group (one record each), counted once per data load
  const groups = useMemo<Group[]>(() => {
    if (!ok) return [];
    const byId = new Map<string, CoolieDayRow[]>();
    for (const r of ok.rows) {
      const list = byId.get(r.entryId);
      if (list) list.push(r);
      else byId.set(r.entryId, [r]);
    }
    // Older answers (before groups were sent): built from the coolie rows
    const base: CoolieGroup[] =
      ok.groups ??
      [...byId.values()].map((rs) => ({ entryId: rs[0].entryId, date: rs[0].date, book: rs[0].book, contractor: rs[0].contractor, workFor: null, work: null, phone: null, inTime: null, outTime: null, open: rs[0].open, verified: rs[0].verified }));
    return base.map((g) => {
      const rows = byId.get(g.entryId) ?? [];
      return {
        ...g,
        rows,
        total: rows.length,
        paid: rows.filter((r) => r.paid).length,
        inside: rows.filter((r) => !r.final && !r.outTime).length,
        left: rows.filter((r) => r.final).length,
      };
    });
  }, [ok]);

  const found = q
    ? groups.filter(
        (g) =>
          matchesEveryWord(q, g.contractor, g.workFor, g.work, g.phone, REGISTER_BY_KEY[g.book as RegisterKey]?.title) ||
          g.rows.some((r) => matchesEveryWord(q, r.no, r.name))
      )
    : groups;
  const inBook = found.filter((g) => (shownBook === "ALL" || g.book === shownBook) && (!unverifiedOnly || (!g.verified && act(g.book))));
  const coolies = inBook.reduce((n, g) => n + g.total, 0);
  const paidCount = inBook.reduce((n, g) => n + g.paid, 0);
  const shown = inBook.filter((g) => shownState === "ALL" || (shownState === "PAID" ? g.total > 0 && g.paid === g.total : g.paid < g.total));
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const goPage = (p: number) => {
    setPage(p);
    scrollListIntoView(listRef.current);
  };

  const bookTabs: { key: Book; title: string }[] = [
    { key: "ALL", title: t("All books") },
    ...COOLIE_BOOKS.map((k) => ({ key: k as Book, title: t(REGISTER_BY_KEY[k as RegisterKey].title) })),
  ];
  const stateCards: { key: State; title: string; value: number | string; icon: React.ReactNode; tone: "info" | "waiting" | "done" }[] = [
    { key: "ALL", title: t("Coolies"), value: ok ? coolies : 0, icon: <Users />, tone: "info" },
    { key: "UNPAID", title: t("Not paid"), value: ok ? coolies - paidCount : 0, icon: <Wallet />, tone: "waiting" },
    { key: "PAID", title: t("Paid"), value: ok ? paidCount : 0, icon: <BadgeCheck />, tone: "done" },
  ];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      {openRecord && (
        <RecordPopup
          registerKey={openRecord.key}
          id={openRecord.id}
          date={openRecord.date}
          estateRole={role}
          onClose={() => {
            setOpenRecord(null);
            void reload();
          }}
        />
      )}
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Coolie payments")}</h1>
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("Search coolies…")} />
        <ToolbarDate allowAll value={date} max={today()} onChange={(v) => { setDate(v); setPage(1); }} />
      </div>
      {/* Which days are shown, and the way back to today */}
      {!unverifiedOnly && <ViewingDay gap="pt-5 sm:pt-6" date={date} today={today()} onToday={() => { setDate(today()); setState("ALL"); setUnverifiedOnly(false); setPage(1); }} />}
      <CoolieReminderCards
        onShowUnpaid={canPay ? () => { setDate(""); setState("UNPAID"); setUnverifiedOnly(false); setBook("ALL"); setPage(1); } : undefined}
        onShowUnverified={() => { setDate(""); setState("ALL"); setUnverifiedOnly(true); setBook("ALL"); setPage(1); }}
      />
      {/* Showing only the not-verified ones: said plainly, one tap to show all again */}
      {unverifiedOnly && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-2.5">
          <p className="flex items-center gap-2.5 text-[15px] font-semibold text-amber-800">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("Only coolies whose record is not verified")}
          </p>
          <button
            type="button"
            onClick={() => { setDate(today()); setState("ALL"); setUnverifiedOnly(false); setPage(1); }}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" /> {t("Back to today")}
          </button>
        </div>
      )}
      <BookSwitch tabs={bookTabs} value={book} onChange={(b) => { setBook(b); setPage(1); }} />

      <div className="grid grid-cols-3 gap-2 sm:gap-4" role="tablist">
        {stateCards.map((c) => {
          const on = c.key === state;
          return (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setState(c.key);
                setPage(1);
              }}
              className={cn("min-w-0 rounded-2xl text-left transition-transform active:scale-[0.98] sm:rounded-3xl", on && "ring-2 ring-orange-500/70 shadow-[0_10px_24px_-16px_rgba(232,73,46,0.6)]")}
            >
              <StatCard className="h-full" title={c.title} value={c.value} icon={c.icon} tone={c.tone} />
            </button>
          );
        })}
      </div>

      {((error && !kept.shown) || (kept.shown && "error" in kept.shown && !kept.stale)) && (
        <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>
      )}
      {ok?.cut && <Banner tone="warning" keep>{t("This day has very many entries; only the first ones are shown.")}</Banner>}
      {ok && !date && <p className="px-1 text-[13px] text-zinc-500">{t("All dates: the last 60 days, newest first (up to 300 entries).")}</p>}

      <div ref={listRef} className="relative scroll-mt-4 space-y-5 sm:space-y-6" aria-busy={kept.stale}>
        {/* Refreshing: a small floating sign (it never pushes the list down) */}
        {kept.stale && (
          <span className="absolute -top-3 right-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-card">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" aria-label={t("Loading…")} />
          </span>
        )}
        {ok && shown.length === 0 && <p className="glass-card rounded-3xl px-5 py-8 text-center text-base font-medium text-zinc-400">{t("No coolies here.")}</p>}

        {pageRows.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
            {pageRows.map((g) => (
              <GroupCard
                key={g.entryId}
                g={g}
                showDate={!date}
                needsVerify={!g.verified && act(g.book)}
                onOpen={() => setOpenRecord({ key: g.book, id: g.entryId, date: g.date })}
              />
            ))}
          </ul>
        )}

        {ok && <PagerBar page={page} pageSize={PAGE_SIZE} total={shown.length} onPageChange={goPage} itemLabel={t("groups")} />}
      </div>
      <p className="px-1 pb-6 text-xs text-zinc-500">
        {canPay ? t("Open a group to mark its coolies Out or paid.") : t("The Civil Engineer marks coolies paid in the record.")}
      </p>
    </div>
  );
}
