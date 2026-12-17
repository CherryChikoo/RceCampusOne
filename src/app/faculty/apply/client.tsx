"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { ArrowLeft, CheckCircle2, ChevronRight, Layers, LogIn, LogOut, Plus, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scrollPageToTop } from "@/lib/ui/scroll-top";
import { usePassWatch, QR_LIVE_CHECK_MS } from "@/hooks/use-pass-watch";
import { holdPassScreen } from "@/lib/signed-out";
import { passSig } from "@/lib/passes/pass-sig";
import { cameToWork, cancelFacultyPermissionRequest, markLeaveVisit, undoLeaveVisit } from "@/server/actions/faculty-permissions";
import { callGate } from "@/lib/gate-call";
import { prefetchLiveQr, takePrefetchedLiveQr } from "@/lib/passes/live-qr-prefetch";
import { canMakeOfflineQr, nextQrToken, qrRotateMs } from "@/lib/qr/offline-qr";
import { useAppStore } from "@/stores/app-store";
import { Modal } from "@/components/ui/primitives";
import { Banner } from "@/components/ui/banner";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { PassFullDetails } from "@/components/passes/pass-full-details";
import { useT } from "@/components/providers/language-provider";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { delayMinutes, returnDueAt } from "@/lib/passes/return-scan";
import { cn } from "@/lib/utils";
import { actionErrorMessage } from "@/lib/deployment";
import { passWindow } from "@/lib/passes/faculty-trips";
import { ApplyForm } from "./apply-form";
import type { HalfDayTimings } from "@/lib/passes/faculty-window";
import { PassHistory } from "./pass-history";
import { PinnedPass } from "./pinned-pass";
import { isAwayOnLeave, isOutOnPass, passDates, type FacultyApproverOptions } from "./parts";
import { lastOfTrip, tripAround } from "@/lib/passes/faculty-trips";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { StatusBadge } from "@/components/ui/primitives";
import { istStartOfDay } from "@/lib/time/ist";

type TabState = "APPLY" | "HISTORY";

/** The last QR drawn (kept across tab switches and visits): shown at once while it is still fresh */
let lastQr: { id: string; url: string; at: number } | null = null;
/** A code is valid 60 s and refreshed every 45 s: one drawn less than 40 s ago is still good to show */
const QR_FRESH_MS = 40_000;

/**
 * Faculty's own passes (FACULTY login only: /faculty/apply): the request form and
 * the pass history, with today's active pass pinned on top (its QR when approved).
 */
/** "09:00" + 65 → "10:05 AM" */
function hmAfter(hm: string, minutes: number) {
  const [h, m] = hm.split(":").map(Number);
  const total = (h * 60 + m + minutes) % 1440;
  const hh = Math.floor(total / 60);
  return `${hh % 12 || 12}:${String(total % 60).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
}

export function FacultyApplyClient({ initialTab = "APPLY", halfDay }: { initialTab?: TabState; halfDay: HalfDayTimings }) {
  const t = useT();
  const isReady = useStoreReady();
  const myPasses = useAppStore((s) => s.data.myPasses) as any[] | undefined;
  const approverOptions = useAppStore((s) => s.data.approverOptions) as FacultyApproverOptions | undefined;

  const [activeTab, setActiveTab] = useState<TabState>(initialTab);
  // Apply ↔ Pass history slide like steps (history comes from the right, Apply from the left); none on first load
  const [tabMoved, setTabMoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  useEffect(() => {
    if (success) scrollPageToTop();
  }, [success]);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [detailsPass, setDetailsPass] = useState<any | null>(null);

  // Leave day: came to college anyway (the leave QR is scanned on the way out), or came to work
  // (the leave ends; the entry scan decides what the time until then counts as)
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [confirmWorkId, setConfirmWorkId] = useState<string | null>(null);
  async function leaveDay(kind: "visit" | "work" | "undo", id: string) {
    setLeaveBusy(true);
    setError(null);
    try {
      const res: any = kind === "visit" ? await markLeaveVisit(id) : kind === "undo" ? await undoLeaveVisit(id) : await cameToWork(id);
      if (res?.error) setError(res.error);
      else if (kind === "undo") setQrPassId(null);
      else {
        setHiddenKey(null);
        setQrPassId(res?.permissionId ?? id);
      }
      useAppStore.getState().refresh(true);
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not change the leave. Please try again.")));
    }
    setLeaveBusy(false);
    setConfirmWorkId(null);
  }

  async function doCancel(id: string) {
    setCancelling(true);
    setError(null);
    try {
      const res: any = await cancelFacultyPermissionRequest(id);
      if (res?.error) setError(res.error);
      useAppStore.getState().refresh(true);
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not cancel the request. Please try again.")));
    }
    setCancelling(false);
    setConfirmCancelId(null);
  }

  // The pass pinned on top: out on an exit pass (the same QR is shown again for the return scan),
  // approved for today with a live QR, or waiting for approval. Several passes at once are fine:
  // the others are listed under it, and the form stays open to add another.
  const passes: any[] = myPasses || [];
  const outOnPass = passes.find((p: any) => isOutOnPass(p)) ?? null;
  const pendingPass = passes.find((p: any) => p.status === "PENDING") ?? null;
  const liveQr = (p: any) => p.status === "APPROVED" && p.qr?.active && (!p.qr?.expiresAt || new Date(p.qr.expiresAt) > new Date());
  // Today's (or an earlier day's still running): a pass for a later day is "upcoming", not pinned
  const startedDay = (p: any) => !!p.exitDate && istStartOfDay(new Date(p.exitDate)).getTime() <= Date.now();
  const activeApprovedPass = isReady ? passes.find((p: any) => liveQr(p) && startedDay(p)) ?? null : null;
  const pinned: any = outOnPass ?? activeApprovedPass ?? pendingPass;
  // Passes joined with the pinned one by time (one trip: one scan for all)
  const tripPool = passes.filter((p: any) => isOutOnPass(p) || liveQr(p));
  const pinnedTrip: any[] = pinned && pinned.status !== "PENDING" ? tripAround(tripPool, pinned.id) : pinned ? [pinned] : [];
  const joined = pinnedTrip.filter((p: any) => p.id !== pinned?.id);
  // Past the planned return of the trip's LAST pass: the QR still works, shown as delayed
  const outDelay = outOnPass ? delayMinutes(returnDueAt(lastOfTrip(tripAround(passes.filter(isOutOnPass), outOnPass.id)) ?? outOnPass)) : 0;
  // Every other open pass (waiting, approved, out), soonest first
  const otherPasses = passes
    .filter((p: any) => p.id !== pinned?.id && (p.status === "PENDING" || liveQr(p) || isOutOnPass(p)))
    .sort((a: any, b: any) => new Date(a.expectedExit ?? a.exitDate).getTime() - new Date(b.expectedExit ?? b.exitDate).getTime());
  // While out: the delay (and what a 1-Hour Permission becomes) moves on every 30 s — on this phone only, no network
  const isOut = !!outOnPass;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isOut) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [isOut]);

  // Waiting for approval: reloads the moment the pass is approved or rejected
  // (live ping, or a tiny status check every 4 s while there is no live connection)
  const firstPendingId: string | null = pendingPass?.id ?? null;
  // Only on the Apply tab: Pass history never watches, polls or holds the screen (free tier)
  const onApply = activeTab === "APPLY";
  const hasPending = !!firstPendingId && onApply;
  usePassWatch(
    firstPendingId,
    pendingPass ? passSig(pendingPass, pendingPass.movements?.length ?? 0) : null,
    hasPending,
    () => {
      // Probably approved: ask for the QR now, alongside the reload, so it shows with the status
      prefetchLiveQr(firstPendingId);
      return useAppStore.getState().refresh(true);
    },
    4000
  );

  // The QR on the pinned card: shown by itself for an approved pass (and the return QR
  // while out), until hidden with "Hide QR"
  const [qrPassId, setQrPassId] = useState<string | null>(null);
  const [hiddenKey, setHiddenKey] = useState<string | null>(null);
  // On leave at home: no QR until they say they came to college (then it opens by itself)
  const pinnedKey = pinned && pinned.status !== "PENDING" && !isAwayOnLeave(pinned) ? `${pinned.id}:${pinned.status}:${pinned.passKind ?? ""}` : null;
  useEffect(() => {
    if (pinnedKey && pinnedKey !== hiddenKey && qrPassId !== pinned.id) setQrPassId(pinned.id);
    if (!pinnedKey && qrPassId) setQrPassId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinnedKey, hiddenKey, qrPassId]);
  const selectedQrPass: any = qrPassId && onApply ? passes.find((p: any) => p.id === qrPassId) ?? null : null;

  // QR shown: the moment the gate scans it (or it was scanned before the QR
  // opened, from older data), close the QR and show the updated pass
  usePassWatch(
    selectedQrPass?.id ?? null,
    selectedQrPass ? passSig(selectedQrPass, selectedQrPass.movements?.length ?? 0) : null,
    !!selectedQrPass,
    () => {
      setHiddenKey(pinnedKey);
      setQrPassId(null);
      useAppStore.getState().refresh(true);
    },
    5000,
    QR_LIVE_CHECK_MS
  );
  // Never reloaded automatically while a pass is waiting or showing its QR
  const passScreenBusy = hasPending || !!selectedQrPass;
  useEffect(() => {
    if (!passScreenBusy) return;
    return holdPassScreen();
  }, [passScreenBusy]);

  // Rotating QR while it is on screen: a fresh 60-second signed token every 45 seconds
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const selectedQrPassId: string | null = selectedQrPass?.id ?? null;
  useEffect(() => {
    if (!selectedQrPassId) {
      // Hidden: the last code stays drawn while the QR folds away (it is never shown for another pass, see below)
      setQrError(null);
      return;
    }
    let cancelled = false;
    // The first code may already be here (asked for the moment the approval arrived)
    let first = true;
    // Back on this pass within 40 s (another tab, Request another pass, the home screen): the same code at once
    const cached = lastQr && lastQr.id === selectedQrPassId && Date.now() - lastQr.at < QR_FRESH_MS ? lastQr : null;
    if (cached) {
      setQrImage(cached.url);
      setQrError(null);
    } else {
      // No fresh code for this pass: nothing old on screen until the new one comes
      setQrImage(null);
    }
    async function refreshToken() {
      try {
        const early = first ? await takePrefetchedLiveQr(selectedQrPassId!) : null;
        // Made on the phone when it holds this pass's key (no request); the first time on this screen
        // also checks with the server in the background
        const res: any = await nextQrToken(selectedQrPassId!, { early, check: first && !cached });
        first = false;
        if (cancelled) return;
        if ("error" in res && res.error) {
          setQrError(res.error);
          setQrImage(null);
          return;
        }
        if ("token" in res && res.token) {
          const url = await QRCode.toDataURL(res.token, {
            width: 360, // rendered large: crisp dots scan faster from a screen
            margin: 4, // the standard white border scanners need
            color: { dark: "#000000", light: "#ffffff" },
            errorCorrectionLevel: "M",
          });
          lastQr = { id: selectedQrPassId!, url, at: Date.now() };
          if (!cancelled) {
            setQrImage(url);
            setQrError(null);
          }
        }
      } catch {
        if (!cancelled) setQrError("Could not refresh the QR code. Check your connection.");
      }
    }
    // Phone-made codes: a new one at once and every 20 s (no requests). Server codes: a fresh cached
    // code is used until it is 45 s old
    const rotate = qrRotateMs();
    const offline = canMakeOfflineQr();
    const firstTimer = setTimeout(() => refreshToken(), cached && !offline ? Math.max(0, cached.at + rotate - Date.now()) : 0);
    // Only while the QR is on screen (a locked phone / hidden tab makes no
    // requests); coming back refreshes at once unless the code shown is still fresh.
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refreshToken();
    }, rotate);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (offline) return void refreshToken();
      if (lastQr && lastQr.id === selectedQrPassId && Date.now() - lastQr.at < QR_FRESH_MS) return;
      refreshToken();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(firstTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selectedQrPassId]);

  // Fresh pass data on open: a light refresh, skipped if one ran in the last 30 s
  // (live pings bring approvals and gate scans in between)
  useEffect(() => {
    useAppStore.getState().refresh();
  }, []);

  // Set when the reader picks a tab themselves during the success screen
  const switchedRef = useRef(false);
  // While a pass is active the form stays folded: "Add another pass" (above the pass) opens it and scrolls to it
  // Two steps while a pass is active: 1 = my pass (QR) · 2 = "Add another pass" (its own screen, slides in).
  // The phone's Back returns to step 1 (one history entry while step 2 is open).
  const [formOpen, setFormOpen] = useState(false);
  const [cameBack, setCameBack] = useState(false);
  function openForm() {
    setCameBack(false);
    setFormOpen(true);
    try {
      window.history.pushState({ ...(window.history.state ?? {}), addPass: true }, "");
    } catch {
      /* only a convenience */
    }
    scrollPageToTop();
  }
  function closeForm() {
    if (window.history.state?.addPass) window.history.back();
    else {
      setCameBack(true);
      setFormOpen(false);
      scrollPageToTop();
    }
  }
  useEffect(() => {
    const onPop = () => {
      setCameBack(true);
      setFormOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  function submitted(r: { permissionId?: string; emergency?: boolean }) {
    if (window.history.state?.addPass) {
      try {
        window.history.replaceState({ ...window.history.state, addPass: false }, "");
      } catch {
        /* only a convenience */
      }
    }
    setCameBack(true);
    setFormOpen(false);
    // Emergency: approved at once — straight to the pass and its QR (no "Request submitted" screen)
    if (r.emergency && r.permissionId) {
      prefetchLiveQr(r.permissionId);
      setHiddenKey(null);
      setActiveTab("APPLY");
      scrollPageToTop();
      return;
    }
    switchedRef.current = false;
    setSuccess(true);
    // Shown for a moment, then the Apply tab with the new request (and its QR once approved)
    setTimeout(() => {
      setSuccess(false);
      if (!switchedRef.current) {
        setActiveTab("APPLY");
        scrollPageToTop();
      }
    }, 2000);
  }

  const pinnedCard = pinned ? (
    <PinnedPass
      pass={pinned}
      options={approverOptions}
      delayMin={pinned === outOnPass ? outDelay : 0}
      qrOpen={!!selectedQrPass && selectedQrPass.id === pinned.id}
      qrImage={qrImage}
      qrError={qrError}
      canCancel={pinned.status === "PENDING" || (pinned.status === "APPROVED" && !pinned.movements?.length && !pinned.qr?.usedForExit && (pinned.passKind === "IN_COLLEGE" || (pinned.requestType !== "FULL_DAY_CL" && pinned.requestType !== "MULTI_DAY_CL")))}
      leaveBusy={leaveBusy}
      onLeaveVisit={() => leaveDay("visit", pinned.id)}
      onNotInCollege={() => leaveDay("undo", pinned.id)}
      onCameToWork={() => setConfirmWorkId(pinned.id)}
      cancelling={cancelling}
      onShowQr={() => {
        setHiddenKey(null);
        setQrPassId(pinned.id);
      }}
      onHideQr={() => {
        setHiddenKey(pinnedKey);
        setQrPassId(null);
      }}
      onCancel={() => setConfirmCancelId(pinned.id)}
      onDetails={() => setDetailsPass(pinned)}
      joined={joined}
    />
  ) : null;

  // The other open passes: tap for details (each has its own QR on its day)
  const otherList = otherPasses.length ? (
    <section className="space-y-2.5">
      <h2 className="text-[15px] font-semibold text-zinc-300">{t("Other active passes")}</h2>
      <ul className="space-y-2.5">
        {otherPasses.map((p: any) => {
          const inTrip = joined.some((j: any) => j.id === p.id);
          const when = [passDates(p), facultyWindowText(p)].filter(Boolean).join(" · ");
          // Approved: running now, or not started yet (its day / time is still ahead)
          const win = p.status === "APPROVED" ? passWindow(p) : null;
          const notYet = !!win && win.start.getTime() > Date.now();
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setDetailsPass(p)}
                className="glass-card group flex w-full items-center gap-3 rounded-3xl px-3.5 py-3 text-left transition-transform duration-200 active:scale-[0.99] sm:px-4"
              >
                <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                  {p.type === "ENTRY" ? <LogIn className="h-[18px] w-[18px]" aria-hidden="true" /> : <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[15px] font-semibold text-zinc-100">{t(facultyRequestTypeLabel(p.requestType) || (p.type === "ENTRY" ? "Coming in" : "Going out"))}</span>
                    {inTrip && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                        <Layers className="h-3 w-3" aria-hidden="true" />
                        {t("Same trip")}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] font-medium text-zinc-400">{when}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {p.status === "APPROVED" ? (
                    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ring-1 ring-inset", notYet ? "bg-sky-50 text-sky-700 ring-sky-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200")}>
                      <span className={cn("h-1.5 w-1.5 rounded-full", notYet ? "bg-sky-500" : "bg-emerald-500")} aria-hidden="true" />
                      {notYet ? t("Not active yet") : t("Active now")}
                    </span>
                  ) : (
                    <StatusBadge status={p.status} by="faculty" />
                  )}
                  <ChevronRight className="h-5 w-5 text-orange-500 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("My Passes")}</h1>

        {/* Apply / Pass history: the coral pill slides under the chosen tab */}
        <div role="tablist" aria-label={t("My Passes")} className="relative isolate grid w-full grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)] md:w-[420px]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 -z-10 w-[calc((100%-18px)/2)] rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ transform: activeTab === "APPLY" ? "translateX(0)" : "translateX(calc(100% + 6px))" }}
          />
          {(
            [
              ["APPLY", t("Apply")],
              ["HISTORY", t("Pass history")],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              onClick={() => {
                switchedRef.current = true;
                if (key !== activeTab) setTabMoved(true);
                setActiveTab(key);
              }}
              className="h-11 rounded-full text-[15px] font-semibold text-zinc-500 hover:text-zinc-200"
            >
              {label}
            </button>
          ))}
          {/* White labels shown only where the pill is: they move with it (clip), so no label ever changes colour mid-slide */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-1.5 grid grid-cols-2 gap-1.5 text-[15px] font-semibold text-white transition-[clip-path] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ clipPath: activeTab === "APPLY" ? "inset(0 calc(50% + 3px) 0 0 round 9999px)" : "inset(0 0 0 calc(50% + 3px) round 9999px)" }}
          >
            <span className="flex h-11 items-center justify-center">{t("Apply")}</span>
            <span className="flex h-11 items-center justify-center">{t("Pass history")}</span>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmWorkId !== null}
        onClose={() => setConfirmWorkId(null)}
        title="End your leave and come to work?"
        description="The gate scan when you arrive decides what counts."
        confirmText="Yes, came to work"
        cancelText="Cancel"
        variant="success"
        onConfirm={() => confirmWorkId && leaveDay("work", confirmWorkId)}
      >
        {/* Arrival time → what the time before it counts as */}
        <ul className="divide-y divide-zinc-800/60 overflow-hidden rounded-2xl bg-zinc-950/60 ring-1 ring-inset ring-zinc-800/70">
          {[
            { when: t("By {time}", { time: hmAfter(halfDay.morningStart, 5) }), what: t("Leave cancelled"), dot: "bg-emerald-500" },
            { when: t("By {time}", { time: hmAfter(halfDay.morningStart, 65) }), what: t("1-Hour Permission"), dot: "bg-orange-500" },
            { when: t("By {time}", { time: hmAfter(halfDay.afternoonStart, 5) }), what: t("Half-Day CL"), dot: "bg-amber-500" },
            { when: t("Later"), what: t("Full-Day CL stays"), dot: "bg-slate-400" },
          ].map((r) => (
            <li key={r.what} className="flex min-h-11 items-center gap-3 px-3.5 py-2">
              <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", r.dot)} aria-hidden="true" />
              <span className="w-24 shrink-0 text-[14px] font-semibold tabular-nums text-zinc-100">{r.when}</span>
              <span className="min-w-0 text-[14px] font-medium text-zinc-300">{r.what}</span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmCancelId !== null}
        onClose={() => setConfirmCancelId(null)}
        title="Cancel request"
        description="Are you sure you want to cancel this request? This cannot be undone."
        confirmText="Yes, cancel request"
        cancelText="Keep request"
        onConfirm={() => confirmCancelId && doCancel(confirmCancelId)}
        variant="danger"
      />

      {error && (
        <Banner tone="error" onClose={() => setError(null)}>
          {t(error)}
        </Banner>
      )}

      {!isReady ? (
        <div aria-hidden="true" className="space-y-4">
          <div className="glass-card h-24 rounded-3xl" />
          <div className="glass-card h-[420px] rounded-3xl" />
        </div>
      ) : success ? (
        <div className="flex min-h-[50vh] items-center justify-center px-4">
          <div className="animate-scale-in text-center">
            <span className="icon-tile mb-5 inline-flex h-20 w-20 items-center justify-center rounded-3xl">
              <CheckCircle2 className="h-10 w-10" aria-hidden="true" />
            </span>
            <h2 className="text-2xl font-semibold text-zinc-100 sm:text-3xl">{t("Request submitted")}</h2>
          </div>
        </div>
      ) : activeTab === "APPLY" ? (
        pinnedCard && formOpen ? (
          // Step 2: a new pass, on its own screen (Back returns to the pass)
          <div className="step-enter-next space-y-4 sm:space-y-5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={closeForm}
                aria-label={t("Back to my pass")}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-white text-zinc-200 shadow-card transition-colors hover:border-orange-500/40 hover:text-orange-600"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold leading-snug text-zinc-100 sm:text-xl">{t("Request another pass")}</h2>
                <p className="truncate text-[13px] font-medium text-zinc-500">{t("Your current pass stays as it is")}</p>
              </div>
              {/* Back to the pass with its QR, one tap */}
              <button
                type="button"
                onClick={closeForm}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-b from-emerald-500 to-emerald-700 px-3.5 text-[14px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(4,120,87,0.9)] transition-[filter] hover:brightness-105"
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span className="whitespace-nowrap">{t("My QR")}</span>
              </button>
            </div>
            <ApplyForm onSubmitted={submitted} halfDay={halfDay} />
          </div>
        ) : (
          // Step 1: the current pass (QR first), the other passes, and Add another pass on top
          <div className={cn("space-y-5 sm:space-y-6", cameBack ? "step-enter-back" : tabMoved && "animate-fade-in")}>
            {pinnedCard && (
              <div className="flex sm:justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={openForm}
                  className="h-12 w-full bg-gradient-to-b from-[#34446e] to-[#1d2747] px-6 text-[15px] font-semibold text-white ring-1 ring-inset ring-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_22px_-12px_rgba(29,39,71,0.85)] hover:bg-transparent hover:text-white hover:brightness-110 sm:w-auto"
                >
                  <Plus className="h-5 w-5 text-[#ffb4a6]" aria-hidden="true" /> {t("Request another pass")}
                </Button>
              </div>
            )}
            {pinnedCard}
            {otherList}
            {!pinnedCard && <ApplyForm onSubmitted={submitted} halfDay={halfDay} />}
          </div>
        )
      ) : (
        <div className={cn(tabMoved && "animate-fade-in")}>
          <PassHistory pinnedId={null} onOpen={setDetailsPass} />
        </div>
      )}

      <Modal open={!!detailsPass} onClose={() => setDetailsPass(null)} className="max-w-2xl" anchor="top" title={t("Permission Details")}>
        {detailsPass && <PassFullDetails permissionId={detailsPass.id} preview={detailsPass} />}
      </Modal>
    </div>
  );
}
