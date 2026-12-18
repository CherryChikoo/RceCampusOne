"use client";

import { Banner } from "@/components/ui/banner";
import { useRef, useState, useEffect } from "react";
import { SearchBox, ToolbarDate, useKeepPrevious, scrollListIntoView } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { AlertCircle, BadgeCheck, Camera, CheckCircle2, Clock, Loader2, Pause, Play, Timer, Truck, Wallet, ChevronRight, LogIn, LogOut } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { StatCard, Modal } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { ReminderTile } from "@/components/ui/reminder-tile";
import { ViewingDay } from "@/components/ui/viewing-day";
import { useEstateReminders } from "@/lib/estate-reminders";
import { PagerBar } from "@/components/ui/pager-bar";
import { PhotoInput, StoredPhoto } from "@/components/registers/register-form";
import { formatFieldValue, newClientToken } from "@/components/registers/format";
import { registerMessage } from "@/components/registers/localize";
import { useMinuteClock } from "@/components/visits/hub-tiles";
import { BILL_PAY_MODES } from "@/lib/registers/definitions";
import { BLOCK_MIN, GRACE_MIN, VEHICLE_BOOK, vehicleState, workHours, type VehicleState } from "@/lib/registers/work-vehicle";
import type { VehicleBoard, VehicleRow } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import type { Translate } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { RecordPopup } from "@/components/registers/register-pages";
import { IconBadge } from "@/components/ui/icon-badge";

// Any save in the Work Vehicles Book (Security's In / Out, or ours) refreshes the screen
const LIVE = [`reg:${VEHICLE_BOOK}`];

/** The portal's input box (grey, coral focus ring) */
const FIELD = "field-box flex h-12 w-full rounded-2xl border px-4 text-base text-zinc-100 outline-none";
export const GRADIENT = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]";
const CLOCK_FMT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
export const clock = (ms: number) => CLOCK_FMT.format(new Date(ms));
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function dur(t: Translate, ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  return mins >= 60 ? t("{h} h {m} min", { h: Math.floor(mins / 60), m: mins % 60 }) : t("{m} min", { m: mins });
}

/** "1:02:35" (or "2:35" under an hour) */
function tick(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
/** "0:12" hours:minutes */
const hm = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};

/** "4 h worked · 3 photos on time · 1 late · 0 missed" */
function proofText(t: Translate, st: VehicleState) {
  return t("{time} worked · {n} photos on time · {late} late · {missed} missed", { time: dur(t, st.workMs), n: st.proof.onTime, late: st.proof.late, missed: st.proof.missed });
}

/** Working vehicles per page */
const WORKING_PAGE = 6;

export type Dialog = { kind: "hour" | "finish" | "paid"; row: VehicleRow; state: VehicleState };

export type QuickFn = "startVehicle" | "pauseVehicle" | "resumeVehicle" | "markVehicleOut";
/** Start / Break / Resume / Mark Out: one tap, saved once (fresh token) */
export function runQuick(row: VehicleRow, fn: QuickFn): Promise<unknown> {
  return fn === "pauseVehicle" ? callGate("pauseVehicle", [row.id, "", newClientToken()]) : callGate(fn, [row.id, newClientToken()]);
}

/** "09:46" → "9:46 AM" */
export const clockText = (v: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  if (!m) return v;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
};

/** "Did it leave now?" before saving the Out time (it ends the clock) */
export function ConfirmOut({ row, onClose, onYes, big = false }: { row: VehicleRow; onClose: () => void; onYes: () => void; big?: boolean }) {
  const t = useT();
  const h = big ? "h-14 text-lg" : "h-12 text-base";
  return (
    <Modal open onClose={onClose} title={t("Mark Out")} className="md:max-w-md">
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <VehicleThumb photo={row.photo} small />
          <p className={cn("min-w-0 break-words font-semibold text-zinc-100", big ? "text-xl" : "text-base")}>{t("{vehicle} left the college now?", { vehicle: row.number ?? row.details ?? t("Vehicle") })}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className={cn("inline-flex items-center justify-center rounded-full border border-zinc-800 bg-white px-4 font-semibold text-zinc-200", h)}>
            {t("Cancel")}
          </button>
          <button type="button" onClick={onYes} className={cn("inline-flex items-center justify-center gap-2 rounded-full px-4 font-semibold", h, GRADIENT)}>
            <LogOut className="h-5 w-5" aria-hidden="true" /> {t("Mark Out")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function VehiclesView({ canPay }: { canPay: boolean }) {
  // A tapped finished vehicle opens its record right here
  const [openRecord, setOpenRecord] = useState<{ id: string; date: string } | null>(null);
  const t = useT();
  const now = useMinuteClock(true);
  const [workingPage, setWorkingPage] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300).slice(0, 100);
  // "" = all dates (default); a day filters the Finished list only
  const [day, setDay] = useState("");
  // Finished list: only the vehicles not paid yet
  const [unpaidOnly, setUnpaidOnly] = useState(false);
  const reminders = useEstateReminders();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // "Mark Out": asked once before saving (it ends the clock)
  const [confirmOut, setConfirmOut] = useState<VehicleRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, error: loadError, reload } = useGateData<VehicleBoard>(`estate-vehicles|${page}|${q}|${day}|${unpaidOnly ? "u" : ""}`, () => callGate("getVehicleBoard", [page, q, day, unpaidOnly], 15_000) as Promise<VehicleBoard>, LIVE, { keepPrevious: true });
  useLiveTopics(LIVE, () => {});
  const kept = useKeepPrevious(data);
  const ok = kept.shown && "success" in kept.shown ? kept.shown : null;
  // null = not chosen: Working now if any vehicle is working, else Finished
  const [tab, setTab] = useState<"working" | "finished" | null>(null);
  const view = tab ?? (!ok || ok.counts.working > 0 ? "working" : "finished");
  const workingPageNow = ok ? Math.min(workingPage, Math.max(1, Math.ceil(ok.working.length / WORKING_PAGE))) : 1;
  const workingRows = ok ? ok.working.slice((workingPageNow - 1) * WORKING_PAGE, workingPageNow * WORKING_PAGE) : [];
  const listRef = useRef<HTMLDivElement>(null);
  const goPage = (p: number) => {
    setPage(p);
    scrollListIntoView(listRef.current);
  };

  async function quick(row: VehicleRow, fn: QuickFn) {
    if (busyId) return;
    setBusyId(row.id);
    setError(null);
    try {
      const res: any = await runQuick(row, fn);
      if (res?.error) setError(res.error);
      else await reload();
    } catch (err: any) {
      // callGate gives readable messages (offline, timeout, sign in again)
      setError(err?.message || "Could not save. Please try again.");
    }
    setBusyId(null);
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      {openRecord && (
        <RecordPopup registerKey={VEHICLE_BOOK} id={openRecord.id} date={openRecord.date} estateRole={canPay ? "CIVIL_ENGINEER" : "ESTATE_MANAGER"} onClose={() => setOpenRecord(null)} />
      )}
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Work vehicles")}</h1>
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); setWorkingPage(1); }} placeholder={t("Search vehicles…")} />
        <ToolbarDate value={day} max={today()} allowAll onChange={(v) => { setDay(v); setPage(1); setWorkingPage(1); }} />
      </div>
      {/* An earlier day picked: said plainly, one tap back */}
      <ViewingDay gap="pt-5 sm:pt-6" date={day || today()} today={today()} onToday={() => { setDay(""); setUnpaidOnly(false); setPage(1); setWorkingPage(1); }} />

      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <StatCard compact title={t("Working now")} value={ok ? ok.counts.working : 0} icon={<Truck />} tone="entry" />
        <StatCard compact title={t("Photo due")} value={ok ? ok.counts.photoDue : 0} icon={<Camera />} tone="alert" />
        <StatCard compact title={t("Finished, not paid")} value={ok ? ok.counts.unpaid : 0} icon={<Wallet />} tone="waiting" />
      </div>

      {reminders && (reminders.vehicles.overdueNow > 0 || reminders.vehicles.unpaidEarlier > 0) && (
        <div role="status" className={cn("grid grid-cols-1 gap-3", reminders.vehicles.overdueNow > 0 && reminders.vehicles.unpaidEarlier > 0 && "md:grid-cols-2")}>
          {reminders.vehicles.overdueNow > 0 && (
            <ReminderTile tone="red" icon={<Camera />} count={reminders.vehicles.overdueNow} title={t("vehicles with photo overdue")} detail={t("Right now")} action={t("Review")} onClick={() => { setTab("working"); setWorkingPage(1); }} />
          )}
          {reminders.vehicles.unpaidEarlier > 0 && (
            <ReminderTile tone="amber" icon={<Wallet />} count={reminders.vehicles.unpaidEarlier} title={t("vehicles finished, not paid")} detail={t("From earlier days")} action={t("Review")} onClick={() => { setTab("finished"); setUnpaidOnly(true); setPage(1); }} />
          )}
        </div>
      )}

      {/* One bar: Working now / Finished on the left; on Finished, All / Not paid on the right */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div role="tablist" className="relative isolate grid w-full grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] md:w-[420px]">
        {/* The red-orange pill slides under the chosen tab */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 -z-10 w-[calc((100%-18px)/2)] rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ transform: view === "working" ? "translateX(0)" : "translateX(calc(100% + 6px))" }}
        />
        {([
          ["working", t("Working now"), ok?.counts.working],
          ["finished", t("Finished"), ok?.total],
        ] as const).map(([key, title, n]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            // Only the view changes (both lists are already loaded): no reload, no spinner
            onClick={() => { setTab(key); setWorkingPage(1); }}
            className={cn(
              "h-11 whitespace-nowrap rounded-full px-4 text-[15px] font-semibold transition-colors duration-300",
              view === key ? "text-white" : "text-zinc-400 hover:text-zinc-100"
            )}
          >
            {title} · {n ?? 0}
          </button>
        ))}
      </div>
      {view === "finished" && (
        <div role="radiogroup" aria-label={t("Finished")} className="grid w-full grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] md:w-auto">
          {([[false, t("All")], [true, t("Not paid")]] as const).map(([v, label]) => (
            <button
              key={String(v)}
              type="button"
              role="radio"
              aria-checked={unpaidOnly === v}
              onClick={() => { setUnpaidOnly(v); setPage(1); }}
              className={cn(
                "h-11 whitespace-nowrap rounded-full px-6 text-[15px] font-semibold transition-colors",
                unpaidOnly === v ? "bg-orange-500/10 text-orange-700 ring-1 ring-inset ring-orange-500/40" : "text-zinc-400 hover:text-zinc-100"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      </div>

      {(loadError && !kept.shown) || (kept.shown && "error" in kept.shown && !kept.stale) ? (
        <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>
      ) : null}
      {error && <Banner tone="error" onClose={() => setError(null)}>{registerMessage(t, error)}</Banner>}

      <div ref={listRef} className="relative scroll-mt-4 space-y-3" aria-busy={kept.stale}>
      {kept.stale && (
        <span className="absolute -top-3 right-2 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-card">
          <Loader2 className="h-4 w-4 animate-spin text-orange-500" aria-label={t("Loading…")} />
        </span>
      )}
      <section className={cn("space-y-3", view !== "working" && "hidden")}>
        {ok && ok.working.length === 0 && (
          <div className="glass-card flex flex-col items-center gap-3 rounded-3xl px-5 py-10 text-center">
            <IconBadge size="lg" className="rounded-2xl">
              <Truck className="h-7 w-7" aria-hidden="true" />
            </IconBadge>
            <p className="text-base font-semibold text-zinc-100">{t("No vehicle is working now.")}</p>
            {ok.total > 0 && (
              <button
                type="button"
                onClick={() => { setTab("finished"); setWorkingPage(1); }}
                className="inline-flex h-11 items-center gap-1.5 rounded-full border border-orange-500/25 bg-orange-500/5 px-4 text-sm font-semibold text-orange-600 transition-colors hover:bg-orange-500/10"
              >
                {t("See finished vehicles")} <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {ok && ok.working.length > WORKING_PAGE && (
          <PagerBar page={workingPageNow} pageSize={WORKING_PAGE} total={ok.working.length} onPageChange={(p) => { setWorkingPage(p); scrollListIntoView(listRef.current); }} itemLabel={t("vehicles")} />
        )}
        <div className={cn("grid grid-cols-1 gap-3 lg:gap-4", ok && ok.working.length > 1 && "xl:grid-cols-2")}>
          {workingRows.map((row) => {
            const st = vehicleState(row.src, row.events, now);
            if (!st) return null;
            const busy = busyId === row.id;
            return (
              <article
                key={row.id}
                role="button"
                tabIndex={0}
                onClick={() => setOpenRecord({ id: row.id, date: row.src.entryDay })}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setOpenRecord({ id: row.id, date: row.src.entryDay });
                  }
                }}
                className="glass-card cursor-pointer rounded-3xl p-4 transition-transform duration-200 active:scale-[0.995] sm:px-5"
              >
                {/* Vehicle · live timer · actions — one row on wide screens, stacked on phones */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-center lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
                  {/* Which vehicle */}
                  <div className="flex min-w-0 items-center gap-3">
                    <VehicleThumb photo={row.photo} small />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 break-words text-base font-semibold text-zinc-100">{row.number ?? row.details ?? t("Vehicle")}</p>
                        <StateChip st={st} />
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {row.workArea && <span className="rounded-full bg-zinc-950 px-2.5 py-0.5 text-[13px] font-semibold text-zinc-300">{row.workArea}</span>}
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2.5 py-0.5 text-[13px] font-semibold text-sky-700">
                          <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> {st.started ? clock(st.startedAt) : row.src.timeIn ? clockText(row.src.timeIn) : ""}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Live timer (only this part redraws every second) */}
                  {st.waiting ? (
                    <div className="rounded-2xl bg-zinc-950 px-4 py-3">
                      <p className="text-2xl font-light tracking-tight text-zinc-400">{t("Not started")}</p>
                      <p className="mt-1 text-sm font-medium text-zinc-500">{t("The clock starts when Start is pressed")}</p>
                    </div>
                  ) : (
                    <LiveTimer src={row.src} events={row.events} />
                  )}

                  {/* Actions */}
                  {canPay && (
                  <div className="grid grid-cols-2 gap-2 md:col-span-2 md:flex md:flex-wrap lg:col-span-1 lg:flex-col lg:items-stretch" onClick={(e) => e.stopPropagation()}>
                    {st.waiting ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => quick(row, "startVehicle")}
                        className={cn("col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold disabled:opacity-60 md:min-w-[170px] md:flex-1 lg:flex-none", GRADIENT)}
                      >
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />} {t("Start")}
                      </button>
                    ) : null}
                    {!st.waiting && (<>
                    {st.missing.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setDialog({ kind: "hour", row, state: st })}
                        className={`col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold md:min-w-[170px] md:flex-1 lg:flex-none bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]`}
                      >
                        <Camera className="h-4 w-4" aria-hidden="true" /> {t("Photo for hour {n}", { n: st.missing[0] })}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => quick(row, st.paused ? "resumeVehicle" : "pauseVehicle")}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-zinc-800 bg-white px-4 text-[15px] font-semibold text-zinc-200 transition-colors hover:border-orange-500/40 hover:text-orange-600 disabled:opacity-60 md:min-w-[170px] md:flex-1 lg:flex-none"
                    >
                      {busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : st.paused ? (
                        <Play className="h-4 w-4 text-orange-500" aria-hidden="true" />
                      ) : (
                        <Pause className="h-4 w-4 text-orange-500" aria-hidden="true" />
                      )}
                      {st.paused ? t("Resume") : t("Pause")}
                    </button>
                    <button
                      type="button"
                      disabled={busy || st.missing.length > 0}
                      onClick={() => setDialog({ kind: "finish", row, state: st })}
                      className={`inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 md:min-w-[170px] md:flex-1 lg:flex-none bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]`}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("Finish work")}
                    </button>
                    </>)}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmOut(row)}
                      className="col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-full border border-zinc-800 bg-white px-4 text-[15px] font-semibold text-zinc-200 transition-colors hover:border-orange-500/40 hover:text-orange-600 disabled:opacity-60 md:min-w-[170px] md:flex-1 lg:flex-none"
                    >
                      <LogOut className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t("Mark Out")}
                    </button>
                  </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className={cn("space-y-3", view !== "finished" && "hidden")}>
        {ok && ok.finished.length === 0 && <p className="glass-card rounded-3xl px-5 py-8 text-center text-base font-medium text-zinc-400">{t("No finished vehicles yet.")}</p>}
        <ul className="space-y-3">
          {ok?.finished.map((row) => {
            const st = vehicleState(row.src, row.events, now);
            if (!st) return null;
            return (
              <li key={row.id}>
                {/* Tap the row: the record opens here (photos, timer, history); the action stays on the right */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setOpenRecord({ id: row.id, date: row.src.entryDay })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setOpenRecord({ id: row.id, date: row.src.entryDay });
                    }
                  }}
                  className="glass-card group flex cursor-pointer flex-col gap-3.5 rounded-3xl p-4 transition-transform duration-200 active:scale-[0.995] sm:p-5"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
                    <VehicleThumb photo={row.photo} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="break-words text-[17px] font-semibold leading-snug text-zinc-100">{row.number ?? row.details ?? t("Vehicle")}</p>
                        <span
                          className={cn(
                            "rounded-full px-2.5 py-0.5 text-[13px] font-semibold",
                            st.paid ? "bg-emerald-500/10 text-emerald-700" : !st.started ? "bg-zinc-500/10 text-zinc-300" : st.missing.length > 0 ? "bg-red-500/10 text-red-600" : "bg-amber-500/15 text-amber-700"
                          )}
                        >
                          {st.paid ? t("Paid") : !st.started ? t("Never started") : st.missing.length > 0 ? t("Photo due for hour {n}", { n: st.missing[0] }) : t("Not paid")}
                        </span>
                      </div>
                      {/* Photo proof under the number: small chips, one line */}
                      <p className="mt-1.5 text-[13px] font-medium text-zinc-500">{proofText(t, st)}</p>
                    </div>
                  </div>
                  {/* The facts: equal bordered boxes across the whole card (2 per row on phones, 4 on laptops) */}
                  <dl className="grid grid-cols-2 gap-2 sm:order-none lg:grid-cols-4">
                    {row.workArea && <VCell label={t("Work area")} value={row.workArea} />}
                    <VCell label={t("Date")} value={formatFieldValue({ key: "d", label: "", type: "date" }, row.src.entryDay)} />
                    <VCell label={t("Time")} value={st.started ? `${clock(st.startedAt)} – ${clock(st.endAt ?? st.startedAt)}` : t("Not started")} />
                    <VCell label={t("Worked")} value={`${dur(t, st.workMs)} · ${workHours(st.workMs)} ${t("h")}`} />
                  </dl>
                  <MissedTag st={st} />
                  <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden [&>button]:max-sm:flex-1" onClick={(e) => e.stopPropagation()}>
                    {canPay && !row.src.timeOut && (
                      <button type="button" onClick={() => setConfirmOut(row)} className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-zinc-800 bg-white px-4 text-[15px] font-semibold text-zinc-200 transition-colors hover:border-orange-500/40 hover:text-orange-600">
                        <LogOut className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t("Mark Out")}
                      </button>
                    )}
                    {st.paid ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1.5 text-sm font-semibold text-emerald-700">
                        <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                        {st.paid.by ? t("Paid by {name}", { name: st.paid.by }) : t("Paid")}
                        {st.paid.amount ? ` · ₹${st.paid.amount}` : ""}
                      </span>
                    ) : st.missing.length > 0 && canPay ? (
                      <Button className="h-11" onClick={() => setDialog({ kind: "hour", row, state: st })}>
                        <Camera className="h-5 w-5" aria-hidden="true" /> {t("Take photo")}
                      </Button>
                    ) : canPay && st.started ? (
                      <button type="button" onClick={() => setDialog({ kind: "paid", row, state: st })} className={cn("inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-semibold", GRADIENT)}>
                        <Wallet className="h-5 w-5" aria-hidden="true" /> {t("Mark paid")}
                      </button>
                    ) : null}
                    </div>
                </div>
              </li>
            );
          })}
        </ul>
        {ok && <PagerBar page={ok.page} pageSize={ok.pageSize} total={ok.total} onPageChange={goPage} itemLabel={t("records")} />}
        <p className="px-1 text-[13px] text-zinc-500">{t("Finished vehicles show the last 60 days.")}</p>
      </section>
      </div>

      {confirmOut && (
        <ConfirmOut
          row={confirmOut}
          onClose={() => setConfirmOut(null)}
          onYes={() => {
            const row = confirmOut;
            setConfirmOut(null);
            quick(row, "markVehicleOut");
          }}
        />
      )}
      {dialog && (
        <ActionDialog
          key={`${dialog.kind}-${dialog.row.id}-${dialog.kind === "hour" ? dialog.state.missing[0] : ""}`}
          dialog={dialog}
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null);
            await reload();
          }}
        />
      )}
    </div>
  );
}

export function VehicleThumb({ photo, small = false }: { photo: string | null; small?: boolean }) {
  const size = small ? "h-14 w-14" : "h-16 w-16 sm:h-20 sm:w-20";
  return photo ? (
    <StoredPhoto path={photo} className={cn(size, "shrink-0 rounded-2xl border border-zinc-800 object-cover")} alt="" />
  ) : (
    <span className={cn(size, "icon-tile flex shrink-0 items-center justify-center rounded-2xl")}>
      <Truck className={small ? "h-6 w-6" : "h-7 w-7"} aria-hidden="true" />
    </span>
  );
}

/** The working timer: time worked and this hour's time left, ticking every second (only this redraws) */
export function LiveTimer({ src, events }: { src: VehicleRow["src"]; events: VehicleRow["events"] }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const st = vehicleState(src, events, now);
  if (!st) return null;
  const block = BLOCK_MIN * 60_000;
  const inBlock = (st.workMs % block) / block;
  return (
    <div className="rounded-2xl bg-zinc-950 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-2xl font-light tracking-tight tabular-nums text-zinc-100">{tick(st.workMs)}</p>
        {st.paused ? (
          <p className="text-sm font-semibold text-amber-700">{t("Paused")} · {clock(st.pauses[st.pauses.length - 1].from)}</p>
        ) : (
          <p className="text-sm font-semibold tabular-nums text-zinc-300">
            {t("Hour {n}", { n: st.blocksDone + 1 })} · <span className="text-orange-600">{tick(block - (st.workMs % block))}</span> <span className="text-[13px] font-medium text-zinc-500">{t("left")}</span>
          </p>
        )}
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuenow={Math.round(inBlock * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={cn("h-full rounded-full transition-[width] duration-700", st.paused ? "bg-amber-500" : "bg-gradient-to-r from-[#ff6a55] to-[#d23420]")}
          style={{ width: `${Math.max(2, Math.round(inBlock * 100))}%` }}
        />
      </div>
      {st.missingInfo[0] && <PhotoDue endedAt={st.missingInfo[0].endedAt} now={now} />}
      {st.pausedMs >= 60_000 && <p className="mt-1.5 text-[13px] font-medium text-zinc-500">{t("Paused in total: {time}", { time: dur(t, st.pausedMs) })}</p>}
    </div>
  );
}

/** Amber while the 10-minute window runs ("take within mm:ss"), red after it ("hh:mm late") */
function PhotoDue({ endedAt, now }: { endedAt: number; now: number }) {
  const t = useT();
  const left = endedAt + GRACE_MIN * 60_000 - now;
  const overdue = left <= 0;
  return (
    <p
      className={cn(
        "mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums",
        overdue ? "bg-red-500/10 text-red-600" : "bg-amber-500/15 text-amber-700"
      )}
    >
      <Camera className="h-4 w-4" aria-hidden="true" />
      {overdue ? t("Photo overdue · {time} late", { time: hm(-left) }) : t("Photo due · take within {time}", { time: tick(left) })}
    </p>
  );
}

/** "1 hour photo missed" warning (red); tap to read the reason(s) */
function MissedTag({ st }: { st: VehicleState }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!st.missed.length) return null;
  const why = st.missed.map((m) => t("Hour {n}", { n: m.block }) + ": " + m.remark).join("\n");
  return (
    <div className="mt-2" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        title={why}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-red-500/10 px-3.5 text-sm font-semibold text-red-600"
      >
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
        {st.missed.length === 1 ? t("1 hour photo missed") : t("{n} hour photos missed", { n: st.missed.length })}
      </button>
      {open && (
        <ul className="mt-1.5 space-y-1 text-[15px] text-zinc-300">
          {st.missed.map((m) => (
            <li key={m.block} className="break-words">
              <span className="font-semibold">{t("Hour {n}", { n: m.block })}:</span> {m.remark}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function StateChip({ st }: { st: VehicleState }) {
  const t = useT();
  const overdue = st.missingInfo.some((m) => m.overdue);
  const [text, tone, Icon] = st.waiting
    ? [t("Not started"), "bg-zinc-500/10 text-zinc-300", Clock]
    : st.missing.length
    ? overdue
      ? [t("Photo overdue"), "bg-red-500/15 text-red-700", Camera]
      : [t("Photo due"), "bg-amber-500/15 text-amber-700", Camera]
    : st.paused
    ? [t("Paused"), "bg-amber-500/15 text-amber-700", Pause]
    : [t("Working"), "bg-orange-500/10 text-orange-700", Timer];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-semibold", tone)}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {text}
    </span>
  );
}

/** The hour photos and the final photo of a vehicle, small, tap to see big */
function HourGallery({ st }: { st: VehicleState }) {
  const t = useT();
  const hours = Object.entries(st.photos).sort((a, b) => Number(a[0]) - Number(b[0]));
  const final = st.finish?.photo;
  if (!hours.length && !final && !st.missing.length && !st.missed.length) return null;
  return (
    <div className="flex flex-wrap gap-3">
      {hours.map(([n, path]) => (
        <figure key={n} className="space-y-1">
          <StoredPhoto path={path} className="h-16 w-16 rounded-xl border border-zinc-800 object-cover sm:h-20 sm:w-20" alt={t("Hour {n}", { n })} />
          <figcaption className={cn("max-w-20 text-center text-xs font-medium sm:max-w-24", st.photoLate[Number(n)] > 0 ? "text-red-600" : "text-zinc-500")}>
            {st.photoLate[Number(n)] > 0 ? t("Hour {n} · {m} min late", { n, m: st.photoLate[Number(n)] }) : t("Hour {n} · on time", { n })}
          </figcaption>
        </figure>
      ))}
      {st.missed.map((m) => (
        <div key={`x${m.block}`} className="space-y-1" title={m.remark}>
          <span className="flex h-16 w-16 items-center justify-center rounded-xl border-2 border-red-500/50 bg-red-500/10 text-red-500 sm:h-20 sm:w-20">
            <AlertCircle className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="max-w-20 text-center text-xs font-medium text-red-600 sm:max-w-24">{t("Hour {n} · missed", { n: m.block })}</p>
        </div>
      ))}
      {st.missing.map((n) => (
        <div key={`m${n}`} className="space-y-1">
          <span className="flex h-16 w-16 items-center justify-center rounded-xl border-2 border-dashed border-red-500/50 bg-red-500/5 text-red-500 sm:h-20 sm:w-20">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-center text-xs font-medium text-red-600">{t("Hour {n}", { n })}</p>
        </div>
      ))}
      {final && (
        <figure className="space-y-1">
          <StoredPhoto path={final} className="h-16 w-16 rounded-xl border border-emerald-500/60 object-cover sm:h-20 sm:w-20" alt={t("Final photo")} />
          <figcaption className="text-center text-xs font-medium text-zinc-500">{t("Final photo")}</figcaption>
        </figure>
      )}
    </div>
  );
}

/** A form problem: compact white card with a red tile (same as the record screens) */
function DialogAlert({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="flex w-fit max-w-full items-center gap-2.5 rounded-2xl border border-red-500/20 bg-white py-2 pl-2 pr-4 text-[15px] font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.6)] animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-b from-[#ff6b5e] to-[#d92d20] text-white">
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Hour photo / Finish work (photo + remark) / Mark paid, one popup; the token is made once so a double tap saves once */
export function ActionDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useT();
  const token = useRef(newClientToken());
  const [photo, setPhoto] = useState("");
  const [remark, setRemark] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [how, setHow] = useState<string>(BILL_PAY_MODES[0]);
  // "Can't take photo": a reason instead of the photo
  const [cant, setCant] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { kind, row, state } = dialog;
  const block = state.missing[0];
  const missedMode = kind === "hour" && cant;
  const title = kind === "hour" ? t("Photo due for hour {n}", { n: block }) : kind === "finish" ? t("Finish work") : t("Mark paid");
  const label = (text: string, optional = false) => (
    <span className="text-[15px] font-bold text-zinc-100">
      {text} {optional && <span className="font-medium text-zinc-500">({t("optional")})</span>}
    </span>
  );

  async function save() {
    if (busy) return;
    if (missedMode && remark.trim().length < 3) return setError("Remark: write why the photo could not be taken");
    if (kind !== "paid" && !missedMode && !photo) return setError(kind === "hour" ? "Take the photo again" : "Take the final photo");
    setBusy(true);
    setError(null);
    try {
      const res: any = missedMode
        ? await callGate("markHourPhotoMissed", [row.id, block, remark.trim(), token.current])
        : kind === "hour"
        ? await callGate("addVehicleHourPhoto", [row.id, block, photo, token.current])
        : kind === "finish"
        ? await callGate("finishVehicleWork", [row.id, photo, remark.trim(), token.current])
        : await callGate("markVehiclePaid", [row.id, { amount, mode: how, date, remark: remark.trim() }, token.current]);
      if (res?.error) setError(res.error);
      else {
        await onDone();
        return;
      }
    } catch (err: any) {
      // callGate gives readable messages (offline, timeout, sign in again)
      setError(err?.message || "Could not save. Please try again.");
    }
    setBusy(false);
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={title} className="md:max-w-2xl">
      <div className="space-y-4">
        {/* Which vehicle */}
        <div className="flex items-center gap-3 rounded-2xl border border-zinc-800/80 bg-white p-3">
          <VehicleThumb photo={row.photo} small />
          <div className="min-w-0 flex-1">
            <p className="break-words text-base font-semibold text-zinc-100">{row.number ?? row.details ?? t("Vehicle")}</p>
            {row.workArea && <p className="mt-0.5 break-words text-[15px] text-zinc-400">{row.workArea}</p>}
            {kind === "paid" && <p className="mt-1 text-sm font-semibold text-zinc-300">{proofText(t, state)}</p>}
          </div>
        </div>
        {kind === "paid" && <HourGallery st={state} />}

        {kind !== "paid" && !missedMode && (
          <div className="mx-auto w-full max-w-xs">
            <PhotoInput id="vehicle-action-photo" value={photo} onChange={setPhoto} registerKey={VEHICLE_BOOK} label={kind === "hour" ? t("Vehicle photo") : t("Final photo")} required />
          </div>
        )}

        {kind === "paid" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                {label(t("Amount (₹)"))}
                <span className={cn(FIELD, "items-center gap-2")}>
                  <span className="text-zinc-500" aria-hidden="true">₹</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="off"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    className="min-w-0 flex-1 bg-transparent text-base text-zinc-100 outline-none"
                  />
                </span>
                <span className="block text-sm font-medium text-zinc-500">{t("For {time} of work", { time: dur(t, state.workMs) })}</span>
              </label>
              <div className="space-y-1.5">
                {label(t("Paid on"))}
                <DateField value={date} max={today()} required onChange={(e) => setDate(e.target.value)} className="w-full rounded-2xl sm:h-12" />
              </div>
            </div>
            <div className="space-y-1.5">
              {label(t("Mode"))}
              <div role="radiogroup" aria-label={t("Mode")} className="flex flex-wrap gap-2">
                {BILL_PAY_MODES.map((o) => (
                  <button
                    key={o}
                    type="button"
                    role="radio"
                    aria-checked={how === o}
                    onClick={() => setHow(o)}
                    className={cn(
                      "h-11 rounded-full px-5 text-[15px] font-semibold transition-colors",
                      how === o ? GRADIENT : "border border-zinc-800 bg-white text-zinc-200 active:border-orange-500/40"
                    )}
                  >
                    {t(o)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {(kind !== "hour" || missedMode) && (
          <label className="block space-y-1.5">
            {missedMode ? label(t("Why could the photo not be taken?")) : label(t("Remark"), true)}
            <textarea value={remark} rows={2} maxLength={300} onChange={(e) => setRemark(e.target.value)} className={cn(FIELD, "h-auto min-h-[72px] resize-none py-3")} />
          </label>
        )}

        {kind === "hour" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setCant((c) => !c);
              setError(null);
            }}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-zinc-800 bg-white px-4 text-[15px] font-semibold text-zinc-200 transition-colors active:border-orange-500/40 disabled:opacity-60"
          >
            {cant ? <Camera className="h-4 w-4 text-orange-500" aria-hidden="true" /> : <AlertCircle className="h-4 w-4 text-orange-500" aria-hidden="true" />}
            {cant ? t("Take the photo instead") : t("Can't take photo")}
          </button>
        )}

        {error && <DialogAlert>{registerMessage(t, error)}</DialogAlert>}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="inline-flex h-12 items-center justify-center rounded-full border border-zinc-800 bg-white px-4 text-base font-semibold text-zinc-200 transition-colors active:border-zinc-700 disabled:opacity-60"
          >
            {t("Cancel")}
          </button>
          <button type="button" disabled={busy} onClick={save} className={cn("inline-flex h-12 items-center justify-center gap-2 rounded-full px-4 text-base font-semibold disabled:opacity-70", GRADIENT)}>
            {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
            {missedMode ? t("Mark as missed") : kind === "finish" ? t("Finish work") : kind === "paid" ? t("Mark paid") : t("Save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** One labelled value of a finished vehicle row */
function VCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-700 bg-white px-3 py-2.5 shadow-[0_4px_12px_-10px_rgba(16,24,40,0.35)]">
      <dt className="text-[12px] font-medium text-zinc-500">{label}</dt>
      <dd className="mt-0.5 break-words text-[15px] font-semibold leading-snug text-zinc-100">{value}</dd>
    </div>
  );
}
