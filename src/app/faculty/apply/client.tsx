"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2 } from "lucide-react";
import { scrollPageToTop } from "@/lib/ui/scroll-top";
import { usePassWatch, QR_LIVE_CHECK_MS } from "@/hooks/use-pass-watch";
import { holdPassScreen } from "@/lib/signed-out";
import { passSig } from "@/lib/passes/pass-sig";
import { cancelFacultyPermissionRequest } from "@/server/actions/faculty-permissions";
import { callGate } from "@/lib/gate-call";
import { prefetchLiveQr, takePrefetchedLiveQr } from "@/lib/passes/live-qr-prefetch";
import { useAppStore } from "@/stores/app-store";
import { Modal } from "@/components/ui/primitives";
import { Banner } from "@/components/ui/banner";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { PassFullDetails } from "@/components/passes/pass-full-details";
import { useT } from "@/components/providers/language-provider";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { delayMinutes, returnDueAt } from "@/lib/passes/return-scan";
import { cn } from "@/lib/utils";
import { ApplyForm } from "./apply-form";
import type { HalfDayTimings } from "@/lib/passes/faculty-window";
import { PassHistory } from "./pass-history";
import { PinnedPass } from "./pinned-pass";
import { isOutOnPass, type FacultyApproverOptions } from "./parts";

type TabState = "APPLY" | "HISTORY";

/**
 * Faculty's own passes (FACULTY login only: /faculty/apply): the request form and
 * the pass history, with today's active pass pinned on top (its QR when approved).
 */
export function FacultyApplyClient({ initialTab = "APPLY", halfDay }: { initialTab?: TabState; halfDay: HalfDayTimings }) {
  const t = useT();
  const isReady = useStoreReady();
  const myPasses = useAppStore((s) => s.data.myPasses) as any[] | undefined;
  const approverOptions = useAppStore((s) => s.data.approverOptions) as FacultyApproverOptions | undefined;

  const [activeTab, setActiveTab] = useState<TabState>(initialTab);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  useEffect(() => {
    if (success) scrollPageToTop();
  }, [success]);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [detailsPass, setDetailsPass] = useState<any | null>(null);

  async function doCancel(id: string) {
    setCancelling(true);
    setError(null);
    try {
      const res: any = await cancelFacultyPermissionRequest(id);
      if (res?.error) setError(res.error);
      useAppStore.getState().refresh(true);
    } catch {
      setError("Could not cancel the request. Please try again.");
    }
    setCancelling(false);
    setConfirmCancelId(null);
  }

  // The pass pinned on top: out on an exit pass (the same QR is shown again for the
  // return scan), waiting for approval, or approved with a live QR. One request at a time.
  const passes: any[] = myPasses || [];
  const outOnPass = passes.find((p: any) => isOutOnPass(p)) ?? null;
  const pendingPass = passes.find((p: any) => p.status === "PENDING") ?? null;
  const activeApprovedPass = isReady
    ? passes.find((p: any) => p.status === "APPROVED" && p.qr?.active && (!p.qr?.expiresAt || new Date(p.qr.expiresAt) > new Date())) ?? null
    : null;
  const pinned: any = outOnPass ?? pendingPass ?? activeApprovedPass;
  // Past the planned return (end of the last day of the pass): the QR still works, shown as delayed
  const outDelay = outOnPass ? delayMinutes(returnDueAt(outOnPass)) : 0;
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
  const pinnedKey = pinned && pinned.status !== "PENDING" ? `${pinned.id}:${pinned.status}` : null;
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
      setQrImage(null);
      setQrError(null);
      return;
    }
    let cancelled = false;
    // The first code may already be here (asked for the moment the approval arrived)
    let first = true;
    async function refreshToken() {
      try {
        const early = first ? await takePrefetchedLiveQr(selectedQrPassId!) : null;
        first = false;
        const res: any = early ?? (await callGate("generateLiveQrToken", [selectedQrPassId!], 15_000));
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
          if (!cancelled) {
            setQrImage(url);
            setQrError(null);
          }
        }
      } catch {
        if (!cancelled) setQrError("Could not refresh the QR code. Check your connection.");
      }
    }
    refreshToken();
    // Only while the QR is on screen (a locked phone / hidden tab makes no
    // requests); coming back refreshes at once so the code shown is current.
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refreshToken();
    }, 45_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshToken();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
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
  function submitted() {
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
      canCancel={pinned.status === "PENDING" || (pinned.status === "APPROVED" && !pinned.movements?.length && !pinned.qr?.usedForExit)}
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
    />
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
                setActiveTab(key);
              }}
              className={cn("h-11 rounded-full text-[15px] font-semibold transition-colors", activeTab === key ? "text-white" : "text-zinc-400 hover:text-zinc-100")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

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
        // One request at a time: while a pass is pending, approved or out, no new form
        pinnedCard ?? <ApplyForm onSubmitted={submitted} halfDay={halfDay} />
      ) : (
        <PassHistory pinnedId={null} onOpen={setDetailsPass} />
      )}

      <Modal open={!!detailsPass} onClose={() => setDetailsPass(null)} className="max-w-2xl" anchor="top" title={t("Permission Details")}>
        {detailsPass && <PassFullDetails permissionId={detailsPass.id} preview={detailsPass} />}
      </Modal>
    </div>
  );
}
