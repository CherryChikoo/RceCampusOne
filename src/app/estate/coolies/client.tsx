"use client";

import { Banner } from "@/components/ui/banner";
import { useEffect, useMemo, useRef, useState } from "react";
import { SearchBox, ToolbarDate, useKeepPrevious, scrollListIntoView } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { RecordPopup } from "@/components/registers/register-pages";
import { Loader2, BadgeCheck, CheckCircle2, ChevronRight, Clock, LogIn, LogOut, Power, TriangleAlert, Users, Wallet, X, CalendarDays } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Modal, StatCard } from "@/components/ui/primitives";
import { ReminderTile } from "@/components/ui/reminder-tile";
import { ViewingDay } from "@/components/ui/viewing-day";
import { PagerBar } from "@/components/ui/pager-bar";
import { newClientToken } from "@/components/registers/format";
import { CoolieActionForm, CoolieRowCard, type CoolieKind, type CoolieRowInfo } from "@/components/registers/coolie-actions";
import { registerMessage } from "@/components/registers/localize";
import { actionErrorMessage } from "@/lib/deployment";
import { slugForKey } from "@/lib/registers/custom";
import { COOLIE_BOOKS, canEstateAct, REGISTER_BY_KEY, type RegisterKey } from "@/lib/registers/definitions";
import type { CoolieDay, CoolieDayRow, CoolieReminders } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { matchesEveryWord } from "@/lib/search/words";

// A save in either coolie book (Security's entry or Out, or a payment) refreshes the day
const LIVE = COOLIE_BOOKS.map((k) => `reg:${k}`);
const PAGE_SIZE = 30;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

type Dialog = { kind: CoolieKind; rows: CoolieDayRow[] };
type Notice = { tone: "ok" | "warn"; text: string };
const rowKey = (r: CoolieDayRow) => `${r.entryId}:${r.index}`;
const GRADIENT = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]";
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

export function CooliePaymentsView({ canPay, role, startUnverified }: { canPay: boolean; role?: string; startUnverified?: boolean }) {
  // A tapped row opens its record right here (pop-up), not the whole book
  const [openRecord, setOpenRecord] = useState<{ key: string; id: string; date: string } | null>(null);
  const t = useT();
  const [date, setDate] = useState(() => (startUnverified ? "" : today()));
  const [book, setBook] = useState<Book>("ALL");
  const [state, setState] = useState<State>("ALL");
  // "Review" on the not-verified reminder: only the coolies whose record is not verified yet (all dates)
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
  const canOut = canPay || role === "ESTATE_MANAGER" || role === "ADMIN";
  // The Estate Manager only views the Siros rows (the Civil Engineer handles them)
  const act = (r: CoolieDayRow) => canEstateAct(role ?? "", r.book);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (notice?.tone !== "ok") return;
    const id = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(id);
  }, [notice]);
  const toggle = (r: CoolieDayRow) =>
    setPicked((cur) => {
      const next = new Set(cur);
      const k = rowKey(r);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const openDialog = (kind: CoolieKind, rows: CoolieDayRow[]) => {
    if (rows.length === 0) return;
    setDialog({ kind, rows });
  };
  const goPage = (p: number) => {
    setPage(p);
    scrollListIntoView(listRef.current);
  };

  const found = ok && q
    ? ok.rows.filter((r) => matchesEveryWord(q, r.no, r.name, r.contractor, REGISTER_BY_KEY[r.book as RegisterKey]?.title))
    : ok?.rows ?? [];
  const inBook = found.filter((r) => (book === "ALL" || r.book === book) && (!unverifiedOnly || (!r.verified && act(r))));
  const paidCount = inBook.filter((r) => r.paid).length;
  const shown = inBook.filter((r) => state === "ALL" || (state === "PAID") === !!r.paid);
  const pickedRows = useMemo(() => (ok ? ok.rows.filter((r) => picked.has(rowKey(r)) && canEstateAct(role ?? "", r.book)) : []), [ok, picked, role]);
  const outable = pickedRows.filter((r) => r.open && !r.outTime && !r.final);
  const inable = pickedRows.filter((r) => r.open && !!r.outTime && !r.final);
  const finalable = pickedRows.filter((r) => r.open && !r.final);
  const payable = pickedRows.filter((r) => !r.paid);
  const allShownPicked = shown.every((r) => !act(r) || picked.has(rowKey(r)));
  const pageRows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function save(input: { amount: string; mode: string; remark: string }): Promise<string | null> {
    if (!dialog || busy) return null;
    const { kind, rows } = dialog;
    setBusy(true);
    const groups = new Map<string, CoolieDayRow[]>();
    for (const r of rows) groups.set(r.entryId, [...(groups.get(r.entryId) ?? []), r]);
    const entries = [...groups.entries()];
    const results = await Promise.all(
      entries.map(async ([entryId, rs]): Promise<string | null> => {
        const indexes = rs.map((r) => r.index);
        try {
          const res: any =
            kind === "out" || kind === "final"
              ? await callGate("markCoolieOut", [entryId, indexes, input.remark, newClientToken(), kind === "final"])
              : kind === "in"
              ? await callGate("markCoolieIn", [entryId, indexes, input.remark, newClientToken()])
              : await callGate("markCooliesPaid", [entryId, indexes, { amount: input.amount, mode: input.mode, remark: input.remark }]);
          return res?.error ? registerMessage(t, res.error) : null;
        } catch (err) {
          return actionErrorMessage(err, t("Could not save. Please try again."));
        }
      })
    );
    setBusy(false);
    const done = new Set<string>();
    let saved = 0;
    let reason = "";
    results.forEach((err, i) => {
      if (err) reason = reason || err;
      else {
        saved += entries[i][1].length;
        entries[i][1].forEach((r) => done.add(rowKey(r)));
      }
    });
    void reload();
    if (saved === 0) return reason;
    setPicked((cur) => new Set([...cur].filter((k) => !done.has(k))));
    setDialog(null);
    const failed = rows.length - saved;
    setNotice(
      failed === 0
        ? { tone: "ok", text: t("Saved for {n} coolies", { n: saved }) }
        : { tone: "warn", text: t("{ok} of {n} saved; {bad} failed: {reason}", { ok: saved, n: rows.length, bad: failed, reason }) }
    );
    return null;
  }

  const bookTabs: { key: Book; title: string }[] = [
    { key: "ALL", title: t("All books") },
    ...COOLIE_BOOKS.map((k) => ({ key: k as Book, title: t(REGISTER_BY_KEY[k as RegisterKey].title) })),
  ];
  const stateCards: { key: State; title: string; value: number | string; icon: React.ReactNode; tone: "info" | "waiting" | "done" }[] = [
    { key: "ALL", title: t("Coolies"), value: ok ? inBook.length : 0, icon: <Users />, tone: "info" },
    { key: "UNPAID", title: t("Not paid"), value: ok ? inBook.length - paidCount : 0, icon: <Wallet />, tone: "waiting" },
    { key: "PAID", title: t("Paid"), value: ok ? paidCount : 0, icon: <BadgeCheck />, tone: "done" },
  ];

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      {openRecord && (
        <RecordPopup registerKey={openRecord.key} id={openRecord.id} date={openRecord.date} estateRole={role} onClose={() => setOpenRecord(null)} />
      )}
      {/* Title, then one bar: the books as a segmented switch and the day picker on the right */}
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Coolie payments")}</h1>
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("Search coolies…")} />
        <ToolbarDate allowAll value={date} max={today()} onChange={(v) => { setDate(v); setPage(1); setPicked(new Set()); }} />
      </div>
      {/* Which days are shown, and the way back to today */}
      {!unverifiedOnly && <ViewingDay gap="pt-5 sm:pt-6" date={date} today={today()} onToday={() => { setDate(today()); setState("ALL"); setUnverifiedOnly(false); setPage(1); setPicked(new Set()); }} />}
      <CoolieReminderCards
        onShowUnpaid={canPay ? () => { setDate(""); setState("UNPAID"); setUnverifiedOnly(false); setBook("ALL"); setPage(1); setPicked(new Set()); } : undefined}
        onShowUnverified={() => { setDate(""); setState("ALL"); setUnverifiedOnly(true); setBook("ALL"); setPage(1); setPicked(new Set()); }}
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
            onClick={() => { setDate(today()); setState("ALL"); setUnverifiedOnly(false); setPage(1); setPicked(new Set()); }}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" /> {t("Back to today")}
          </button>
        </div>
      )}
      <div className="flex">
      <div role="tablist" className="flex w-full gap-1 overflow-x-auto rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] scrollbar-none md:w-auto">
        {bookTabs.map((b) => {
          const on = b.key === book;
          return (
            <button
              key={b.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setBook(b.key);
                setPage(1);
              }}
              className={cn(
                "h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold transition-[background-color,color,box-shadow]",
                on
                  ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)]"
                  : "text-zinc-400 hover:bg-orange-500/5 hover:text-zinc-100"
              )}
            >
              {b.title}
            </button>
          );
        })}
      </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4" role="tablist">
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
              className={cn("min-w-0 rounded-3xl text-left transition-transform active:scale-[0.98]", on && "ring-2 ring-orange-500 ring-offset-2 ring-offset-transparent")}
            >
              <StatCard title={c.title} value={c.value} icon={c.icon} tone={c.tone} />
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
        <div className="space-y-3 pb-28">
          {pageRows.map((r) => {
            const def = REGISTER_BY_KEY[r.book as RegisterKey];
            const info: CoolieRowInfo = {
              no: r.no,
              name: r.name,
              sub: [r.contractor, def ? t(def.title) : null].filter(Boolean).join(" · ") || null,
              inTime: r.inTime,
              outTime: r.outTime,
              final: r.final,
              trips: r.trips,
              paid: r.paid ? { amount: r.paid.amount, title: [r.paid.mode ? t(r.paid.mode) : "", r.paid.by].filter(Boolean).join(" · "), by: r.paid.by } : null,
            };
            const k = rowKey(r);
            return (
              <ul key={k} className={cn("overflow-hidden rounded-3xl border border-orange-500/15 bg-white shadow-card", picked.has(k) && "ring-2 ring-orange-500")}>
                <CoolieRowCard
                  r={info}
                  open={r.open}
                  tick={act(r) ? { checked: picked.has(k), toggle: () => toggle(r) } : undefined}
                  onOpen={() => setOpenRecord({ key: r.book, id: r.entryId, date: r.date })}
                  actions={{
                    out: canOut && act(r) && !r.outTime && !r.final ? { onClick: () => openDialog("out", [r]) } : undefined,
                    in: canOut && act(r) && !!r.outTime && !r.final ? { onClick: () => openDialog("in", [r]) } : undefined,
                    final: canOut && act(r) && !r.final ? { onClick: () => openDialog("final", [r]) } : undefined,
                    pay: canPay && act(r) ? { onClick: () => openDialog("pay", [r]) } : undefined,
                  }}
                  extra={
                    <>
                      {!date && <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-[13px] font-semibold tabular-nums text-zinc-300"><CalendarDays className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />{shortDay(r.date)}</span>}
                      <ChevronRight className="h-4 w-4 text-orange-500" aria-hidden="true" />
                    </>
                  }
                />
              </ul>
            );
          })}
        </div>
      )}

      {ok && <PagerBar page={page} pageSize={PAGE_SIZE} total={shown.length} onPageChange={goPage} itemLabel={t("coolies")} />}
      </div>
      <p className="px-1 text-xs text-zinc-500">
        {canPay
          ? t("Tick coolies to mark them Out or paid.")
          : canOut && shown.some(act)
            ? t("Tick coolies to mark them Out. The Civil Engineer marks them paid.")
            : t("The Civil Engineer marks coolies paid in the record.")}
      </p>

      {notice && (
        <div role="status" className={cn("fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-start gap-3 rounded-2xl border bg-white p-4 shadow-card", notice.tone === "ok" ? "border-emerald-500/40" : "border-amber-500/50")}>
          {notice.tone === "ok" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" /> : <TriangleAlert className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />}
          <p className="min-w-0 flex-1 break-words text-[15px] font-semibold text-zinc-100">{notice.text}</p>
          <button type="button" aria-label={t("Clear")} onClick={() => setNotice(null)} className="-m-2.5 flex h-11 w-11 shrink-0 items-center justify-center text-zinc-400"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
      )}

      {pickedRows.length > 0 && (
        <div className="sticky bottom-4 z-30 flex flex-wrap items-center gap-2 rounded-3xl border border-orange-500/30 bg-white p-3 shadow-card">
          <p className="px-2 text-base font-bold text-zinc-100">{t("{n} selected", { n: pickedRows.length })}</p>
          <button
            type="button"
            disabled={!shown.some(act) || allShownPicked}
            onClick={() => setPicked((cur) => new Set([...cur, ...shown.filter(act).map(rowKey)]))}
            className="h-11 rounded-full border border-zinc-300 bg-white px-4 text-[15px] font-semibold text-zinc-200 disabled:opacity-50"
          >
            {t("Select all")}
          </button>
          <span className="flex-1" />
          {canOut && outable.length > 0 && (
            <button type="button" onClick={() => openDialog("out", outable)} className="inline-flex h-11 items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-50 px-4 text-[15px] font-semibold text-sky-700 active:scale-[0.97]">
              <LogOut className="h-4 w-4" aria-hidden="true" /> {t("Mark selected Out")}
            </button>
          )}
          {canOut && inable.length > 0 && (
            <button type="button" onClick={() => openDialog("in", inable)} className="inline-flex h-11 items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-50 px-4 text-[15px] font-semibold text-orange-700 active:scale-[0.97]">
              <LogIn className="h-4 w-4" aria-hidden="true" /> {t("Mark selected In")}
            </button>
          )}
          {canOut && finalable.length > 0 && (
            <button type="button" onClick={() => openDialog("final", finalable)} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-slate-700 px-4 text-[15px] font-semibold text-white active:scale-[0.97]">
              <Power className="h-4 w-4" aria-hidden="true" /> {t("Final Out selected")}
            </button>
          )}
          {canPay && payable.length > 0 && (
            <button type="button" onClick={() => openDialog("pay", payable)} className={cn("inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold active:scale-[0.97]", GRADIENT)}>
              <Wallet className="h-4 w-4" aria-hidden="true" /> {t("Mark selected paid")}
            </button>
          )}
          <button type="button" onClick={() => setPicked(new Set())} className="inline-flex h-11 items-center gap-1 px-3 text-[15px] font-semibold text-zinc-500 hover:text-zinc-100">
            <X className="h-4 w-4" aria-hidden="true" /> {t("Clear")}
          </button>
        </div>
      )}

      <Modal
        open={!!dialog}
        onClose={() => !busy && setDialog(null)}
        className="md:max-w-2xl"
        title={dialog ? t(dialog.kind === "pay" ? "Mark paid" : dialog.kind === "in" ? "Mark In" : dialog.kind === "final" ? "Final Out" : "Mark Out") : ""}
      >
        {dialog && (
          <div className="space-y-4">
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-3 text-[15px] font-semibold text-zinc-100">
              {dialog.rows.map((r) => (
                <li key={rowKey(r)} className="break-words">{[r.no, r.name].filter(Boolean).join(" · ")}</li>
              ))}
            </ul>
            <CoolieActionForm
              key={`${dialog.kind}-${dialog.rows.length}`}
              kind={dialog.kind}
              count={dialog.rows.length}
              remarkRequired
              onSubmit={save}
              onCancel={() => setDialog(null)}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
