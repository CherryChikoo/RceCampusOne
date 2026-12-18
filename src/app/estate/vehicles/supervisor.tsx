"use client";

import { useState } from "react";
import { BadgeCheck, CalendarDays, Camera, ChevronRight, Loader2, LogIn, LogOut, Pause, Play, Square, Truck, Wallet } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { RecordPopup } from "@/components/registers/register-pages";
import { registerMessage } from "@/components/registers/localize";
import { useMinuteClock } from "@/components/visits/hub-tiles";
import { PagerBar } from "@/components/ui/pager-bar";
import { ToolbarDate, useKeepPrevious } from "@/components/ui/search-box";
import { ViewingDay } from "@/components/ui/viewing-day";
import { Banner } from "@/components/ui/banner";
import { VEHICLE_BOOK, vehicleState, type VehicleEvent, type VehicleState } from "@/lib/registers/work-vehicle";
import type { VehicleBoard, VehicleRow } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { ActionDialog, ConfirmOut, GRADIENT, LiveTimer, StateChip, VehicleThumb, clock, clockText, dur, runQuick, type Dialog, type QuickFn } from "./client";
import { IconBadge } from "@/components/ui/icon-badge";

const LIVE = [`reg:${VEHICLE_BOOK}`];

/** The last step anyone took, shown as "Break · Ramesh · 10:30 AM" (the Civil Engineer and the Civil Supervisor both see it) */
const STEP_TEXT: Partial<Record<VehicleEvent["event"], string>> = {
  START: "Started",
  PAUSE: "Break",
  RESUME: "Resumed",
  HOUR_PHOTO: "Hour photo taken",
  MISSED: "Hour photo missed",
  FINISH: "Work ended",
  PAID: "Paid",
};
function lastStep(events: VehicleEvent[]): VehicleEvent | null {
  for (let i = events.length - 1; i >= 0; i--) if (STEP_TEXT[events[i].event]) return events[i];
  return null;
}

/**
 * Civil Supervisor's Work vehicles: simple, big, one clear next step per vehicle.
 * Start → (hour photos) → Break / Resume → End work → Mark Out → Mark paid.
 * Same records and rules as the Civil Engineer's screen.
 */
export function SupervisorVehiclesView() {
  const t = useT();
  const now = useMinuteClock(true);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<"working" | "finished">("working");
  // Finished list: one day, or "" = all dates (newest first, under date headings)
  const [day, setDay] = useState("");
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const { data, error: loadError, reload } = useGateData<VehicleBoard>(`estate-vehicles|${page}||${day}|`, () => callGate("getVehicleBoard", [page, "", day, false], 15_000) as Promise<VehicleBoard>, LIVE, { keepPrevious: true });
  useLiveTopics(LIVE, () => {});
  const kept = useKeepPrevious(data);
  const ok = kept.shown && "success" in kept.shown ? kept.shown : null;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [confirmOut, setConfirmOut] = useState<VehicleRow | null>(null);
  const [openRecord, setOpenRecord] = useState<VehicleRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const name = (row: VehicleRow) => row.number ?? row.details ?? t("Vehicle");

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      {openRecord && (
        <RecordPopup registerKey={VEHICLE_BOOK} id={openRecord.id} date={openRecord.src.entryDay} estateRole="CIVIL_SUPERVISOR" onClose={() => setOpenRecord(null)} />
      )}
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">{t("Work vehicles")}</h1>

      {/* Working now / Finished: two big buttons */}
      <div role="tablist" className="grid grid-cols-2 gap-2 rounded-3xl border border-zinc-800 bg-white p-1.5">
        {([
          ["working", t("Working now"), ok?.counts.working],
          ["finished", t("Finished"), ok?.total],
        ] as const).map(([key, title, n]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "flex h-14 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-2 text-base font-semibold transition-colors min-[400px]:text-lg",
              tab === key ? GRADIENT : "text-zinc-400 hover:text-zinc-100"
            )}
          >
            {title}
            <span className={cn("rounded-full px-2.5 py-0.5 text-base tabular-nums", tab === key ? "bg-white/25" : "bg-zinc-950 text-zinc-300")}>{n ?? 0}</span>
          </button>
        ))}
      </div>

      {(loadError && !kept.shown) || (kept.shown && "error" in kept.shown && !kept.stale) ? (
        <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>
      ) : null}
      {error && (
        <Banner tone="error" onClose={() => setError(null)}>
          {registerMessage(t, error)}
        </Banner>
      )}
      {!ok && !loadError && (
        <p className="flex items-center justify-center gap-2 py-10 text-base font-semibold text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-orange-500" aria-hidden="true" /> {t("Loading…")}
        </p>
      )}

      {/* Working now */}
      {ok && tab === "working" && (
        <div className="space-y-4">
          {ok.working.length === 0 && <Empty text={t("No vehicle is working now.")} />}
          {ok.working.map((row) => {
            const st = vehicleState(row.src, row.events, now);
            if (!st) return null;
            const busy = busyId === row.id;
            const last = lastStep(row.events);
            return (
              <article key={row.id} className="overflow-hidden rounded-3xl border border-zinc-800 bg-white shadow-card">
                {/* Which vehicle (tap: the full record) */}
                <div role="button" tabIndex={0} onClick={() => setOpenRecord(row)} onKeyDown={(e) => openOnKey(e, () => setOpenRecord(row))} className="flex w-full cursor-pointer items-center gap-3 p-4 text-left sm:p-5">
                  <VehicleThumb photo={row.photo} small />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-xl font-semibold leading-snug text-zinc-100">{name(row)}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <StateChip st={st} />
                      {row.workArea && <span className="rounded-full bg-zinc-950 px-2.5 py-1 text-[13px] font-semibold text-zinc-300">{row.workArea}</span>}
                    </span>
                  </span>
                  <ChevronRight className="h-6 w-6 shrink-0 text-orange-500" aria-hidden="true" />
                </div>

                <div className="space-y-3 px-4 pb-4 sm:px-5 sm:pb-5">
                  {/* The clock */}
                  {st.waiting ? (
                    <div className="flex items-center gap-3 rounded-2xl bg-zinc-950 px-4 py-4">
                      <LogIn className="h-6 w-6 shrink-0 text-zinc-500" aria-hidden="true" />
                      <p className="text-lg font-semibold text-zinc-100">
                        {t("Inside since {time}", { time: row.src.timeIn ? clockText(row.src.timeIn) : "—" })}
                        <span className="mt-0.5 block text-base font-medium text-zinc-500">{t("Not started")}</span>
                      </p>
                    </div>
                  ) : (
                    <LiveTimer src={row.src} events={row.events} />
                  )}
                  {last && (
                    <p className="px-1 text-[15px] font-medium text-zinc-500">
                      {t(STEP_TEXT[last.event] ?? "Updated")} · {last.by ? `${last.by} · ` : ""}
                      {clock(Date.parse(last.at))}
                    </p>
                  )}

                  {/* The next step: big buttons */}
                  <div className="grid grid-cols-2 gap-2.5">
                    {st.waiting ? (
                      <Big tone="go" wide busy={busy} onClick={() => quick(row, "startVehicle")} icon={<Play />}>
                        {t("Start")}
                      </Big>
                    ) : (
                      <>
                        {st.missing.length > 0 && (
                          <Big tone="main" wide onClick={() => setDialog({ kind: "hour", row, state: st })} icon={<Camera />}>
                            {t("Photo for hour {n}", { n: st.missing[0] })}
                          </Big>
                        )}
                        {st.paused ? (
                          <Big tone="go" busy={busy} onClick={() => quick(row, "resumeVehicle")} icon={<Play />}>
                            {t("Resume")}
                          </Big>
                        ) : (
                          <Big tone="break" busy={busy} onClick={() => quick(row, "pauseVehicle")} icon={<Pause />}>
                            {t("Break")}
                          </Big>
                        )}
                        <Big tone="end" disabled={busy || st.missing.length > 0} onClick={() => setDialog({ kind: "finish", row, state: st })} icon={<Square />}>
                          {t("End work")}
                        </Big>
                      </>
                    )}
                    <Big tone="out" wide disabled={busy} onClick={() => setConfirmOut(row)} icon={<LogOut />}>
                      {t("Mark Out (vehicle left)")}
                    </Big>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Finished: pick a day (or all dates); an earlier day says so, with Back to today */}
      {tab === "finished" && (
        <div className="space-y-3">
          <ToolbarDate value={day} max={todayStr} allowAll onChange={(v) => { setDay(v); setPage(1); }} />
          <ViewingDay gap="pt-3" date={day || todayStr} today={todayStr} onToday={() => { setDay(todayStr); setPage(1); }} />
        </div>
      )}
      {ok && tab === "finished" && (
        <div className="space-y-5">
          {ok.finished.length === 0 && <Empty text={day ? t("No finished vehicles on this day.") : t("No finished vehicles yet.")} />}
          {groupByDay(ok.finished).map((g) => (
            // One panel per day: a heading band, then that day's vehicles
            <section key={g.day} className="space-y-2.5 rounded-[28px] bg-zinc-800/60 p-2.5 sm:p-3">
              <h2 className="flex items-center justify-between gap-2 px-2 pt-1 text-lg font-semibold text-zinc-100">
                <span className="flex items-center gap-2">
                  <CalendarDays className="h-5 w-5 text-orange-500" aria-hidden="true" />
                  {g.day === todayStr ? t("Today") : longDay(g.day)}
                </span>
                <span className="rounded-full bg-white px-3 py-0.5 text-base font-semibold tabular-nums text-zinc-400">{g.rows.length}</span>
              </h2>
              {g.rows.map((row) => {
                const st = vehicleState(row.src, row.events, now);
                if (!st) return null;
                const needsOut = !row.src.timeOut;
                const needsPay = !st.paid && st.started && st.missing.length === 0;
                const hasActions = st.missing.length > 0 || needsOut || needsPay;
                return (
                  <article key={row.id} className="overflow-hidden rounded-3xl border border-zinc-800 bg-white shadow-card">
                    {/* The vehicle, its tag, and the worked time on the right */}
                    <div role="button" tabIndex={0} onClick={() => setOpenRecord(row)} onKeyDown={(e) => openOnKey(e, () => setOpenRecord(row))} className="flex w-full cursor-pointer items-center gap-3 p-4 text-left sm:px-5">
                      <VehicleThumb photo={row.photo} small />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-lg font-semibold leading-snug text-zinc-100">{name(row)}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <PayChip st={st} />
                        </span>
                      </span>
                      <ChevronRight className="h-6 w-6 shrink-0 text-orange-500" aria-hidden="true" />
                    </div>
                    {/* Worked | Time: two equal boxes across the card (nothing squeezed beside the name) */}
                    <div className="-mt-1 grid grid-cols-2 gap-2 px-4 pb-4 sm:px-5">
                      <span className="min-w-0 rounded-xl border border-zinc-700 bg-white px-3 py-2">
                        <span className="block text-[12px] font-medium text-zinc-500">{t("Worked")}</span>
                        <span className={cn("mt-0.5 block truncate text-lg font-semibold tabular-nums leading-tight", st.started ? "text-zinc-100" : "text-zinc-500")}>{st.started ? dur(t, st.workMs) : "—"}</span>
                      </span>
                      <span className="min-w-0 rounded-xl border border-zinc-700 bg-white px-3 py-2">
                        <span className="block text-[12px] font-medium text-zinc-500">{t("Time")}</span>
                        <span className={cn("mt-0.5 block truncate text-[15px] font-semibold tabular-nums leading-tight", st.started ? "text-zinc-100" : "text-zinc-500")}>{st.started ? `${clock(st.startedAt)} – ${clock(st.endAt ?? st.startedAt)}` : t("Not started")}</span>
                      </span>
                    </div>
                    {/* What is left to do, set apart below a line */}
                    {hasActions && (
                      <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-800 bg-zinc-950/70 px-4 py-3 sm:px-5">
                        {st.missing.length > 0 && (
                          <Big tone="main" wide onClick={() => setDialog({ kind: "hour", row, state: st })} icon={<Camera />}>
                            {t("Photo for hour {n}", { n: st.missing[0] })}
                          </Big>
                        )}
                        {needsOut && (
                          <Big tone="out" wide={!needsPay} disabled={busyId === row.id} onClick={() => setConfirmOut(row)} icon={<LogOut />}>
                            {t("Mark Out")}
                          </Big>
                        )}
                        {needsPay && (
                          <Big tone="main" wide={!needsOut} onClick={() => setDialog({ kind: "paid", row, state: st })} icon={<Wallet />}>
                            {t("Mark paid")}
                          </Big>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          ))}
          <PagerBar page={ok.page} pageSize={ok.pageSize} total={ok.total} onPageChange={setPage} itemLabel={t("records")} />
        </div>
      )}

      {confirmOut && (
        <ConfirmOut
          big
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

/** Enter / Space on a tappable card header (it is not a <button>: the vehicle photo inside is one) */
function openOnKey(e: React.KeyboardEvent, open: () => void) {
  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    open();
  }
}

/** Finished vehicles under their day (the list comes newest first) */
function groupByDay(rows: VehicleRow[]): { day: string; rows: VehicleRow[] }[] {
  const out: { day: string; rows: VehicleRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.day === r.src.entryDay) last.rows.push(r);
    else out.push({ day: r.src.entryDay, rows: [r] });
  }
  return out;
}

/** "2026-11-29" → "Saturday, 29 Nov" */
function longDay(d: string) {
  const dt = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(+dt) ? d : dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-zinc-800 bg-white px-5 py-12 text-center">
      <IconBadge size="xl" className="rounded-2xl">
        <Truck className="h-8 w-8" aria-hidden="true" />
      </IconBadge>
      <p className="text-lg font-semibold text-zinc-100">{text}</p>
    </div>
  );
}

function PayChip({ st }: { st: VehicleState }) {
  const t = useT();
  const [text, tone] = st.paid
    ? [st.paid.amount ? `${t("Paid")} · ₹${st.paid.amount}` : t("Paid"), "bg-orange-500/10 text-orange-700"]
    : !st.started
    ? [t("Never started"), "bg-zinc-500/10 text-zinc-300"]
    : st.missing.length > 0
    ? [t("Photo due for hour {n}", { n: st.missing[0] }), "bg-red-500/10 text-red-600"]
    : [t("Not paid"), "bg-amber-500/15 text-amber-800"];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold", tone)}>
      {st.paid && <BadgeCheck className="h-4 w-4" aria-hidden="true" />}
      {text}
    </span>
  );
}

/** The big tablet buttons */
function Big({
  tone,
  wide = false,
  busy = false,
  disabled = false,
  onClick,
  icon,
  children,
}: {
  tone: "main" | "go" | "break" | "end" | "out";
  wide?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={busy || disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-14 min-w-0 items-center justify-center gap-2 rounded-2xl px-4 text-lg font-semibold transition-[filter,transform,background-color] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0",
        wide && "col-span-2",
        // Everyday colours anyone reads at a glance:
        // photo / pay = coral (the portal colour)
        tone === "main" && GRADIENT,
        // Start / Resume = green (go)
        tone === "go" && "bg-gradient-to-b from-[#22c55e] to-[#15803d] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(21,128,61,0.75)] hover:brightness-105",
        // Break = yellow (wait), dark text for contrast
        tone === "break" && "bg-gradient-to-b from-[#fde047] to-[#eab308] text-[#3f2a04] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_10px_20px_-12px_rgba(202,138,4,0.75)] hover:brightness-105",
        // End work = red (stop)
        tone === "end" && "bg-gradient-to-b from-[#ef4444] to-[#b91c1c] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(185,28,28,0.75)] hover:brightness-105",
        // Mark Out = blue (left the college)
        tone === "out" && "bg-gradient-to-b from-[#3b82f6] to-[#1d4ed8] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(29,78,216,0.75)] hover:brightness-105"
      )}
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : icon}
      <span className="truncate">{children}</span>
    </button>
  );
}
