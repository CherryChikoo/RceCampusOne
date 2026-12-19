"use client";

import { scrollPageToTop } from "@/lib/ui/scroll-top";
import { usePassWatch, QR_LIVE_CHECK_MS } from "@/hooks/use-pass-watch";
import { nextQrToken, qrRotateMs, rememberOfflineQr } from "@/lib/qr/offline-qr";
import { holdPassScreen } from "@/lib/signed-out";
import { DateField } from "@/components/ui/date-field";
import { startTransition, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea, Select, StatusBadge } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import {
  createPermissionRequest,
  createEntryRequest,
  createHostelVisitRequest,
  cancelPermissionRequest,
} from "@/server/actions/permissions";
import { formatDateTime } from "@/lib/utils";
import { istDateString } from "@/lib/time/ist";
import { normalizeTime } from "@/lib/time/parse-time";
import { TimeField } from "@/components/ui/time-field";
import { AssignedApproverCard, type AssignedApprover } from "@/components/student/assigned-approver";
import QRCode from "qrcode";
import { callGate } from "@/lib/gate-call";
import { delayMinutes, formatDelay, returnDueAt } from "@/lib/passes/return-scan";
import { studyLabel } from "@/lib/students/study";

/** Phone: 10–15 digits, optional +, spaces or dashes (same rule as the server). */
const PHONE_RE = /^\+?[0-9][0-9\s-]{8,16}[0-9]$/;
/** Keeps only characters that can appear in a phone number. */
/** Which way a pass goes, in plain words (students mix up "exit" and "entry"). */
/** Last expired pass whose "pass expired" note the student has already seen */
const EXPIRY_ALERT_SEEN_KEY = "gatepass_expired_alert_seen";

function passDirection(p: { type?: string; passKind?: string | null }): string {
  if (p?.passKind === "HOSTEL") return "college → hostel";
  return p?.type === "ENTRY" ? "coming into campus" : "going out of campus";
}

export function phoneOnly(value: string): string {
  return value.replace(/[^0-9+\s-]/g, "");
}
import Link from "next/link";
import {
  Clock,
  QrCode,
  MapPin,
  LogIn,
  LogOut,
  BedDouble,
  Calendar,
  Phone,
  FileText,
  Send,
  ShieldCheck,
  AlertCircle,
  XCircle,
  CheckCircle2,
  Hourglass,
  UserCheck,
  Sparkles,
  X,
  Home, PencilLine,
} from "lucide-react";
import { useAppStore, logoutAndClear } from "@/stores/app-store";
import { SigningOutOverlay } from "@/components/ui/signing-out-overlay";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import type { MentorOption } from "@/lib/permissions/mentor";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { Part } from "@/components/users/form-part";
import { Banner } from "@/components/ui/banner";
import { useT } from "@/components/providers/language-provider";
import { IconBadge } from "@/components/ui/icon-badge";
import { actionErrorMessage } from "@/lib/deployment";

interface Props {
  user: { name: string; email: string; role: string; profileId: string };
}

export function StudentDashboardClient({ user }: Props) {
  const router = useRouter();
  const t = useT();

  const isReady = useStoreReady();
  const dashboardData = useAppStore((s) => s.data.dashboard);

  const state = dashboardData?.state;

  // Waiting on someone else — the approver (PENDING) or the gate scan (QR_CODE):
  // the screen reloads the moment the pass changes (live ping, or a tiny status
  // check while there is no live connection), e.g. straight to the
  // confirmation after the guard scans. Compared with the pass as shown here, so
  // a QR shown from data loaded before the scan is noticed too.
  const waiting = state === "PENDING" || state === "QR_CODE";
  usePassWatch(
    dashboardData?.latestPermission?.id,
    dashboardData?.latestPermission?.sig,
    waiting,
    async () => {
      const before = useAppStore.getState().lastSyncAt;
      // Resolves after the newest answer is in (even when one answer had to be asked again)
      await useAppStore.getState().refresh(true);
      // Not reloaded (network blip): the watcher reports the change again shortly
      return useAppStore.getState().lastSyncAt !== before;
    },
    5000,
    // QR on screen: the quicker safety check (one indexed lookup); waiting for approval: once a minute
    state === "QR_CODE" ? QR_LIVE_CHECK_MS : undefined
  );
  // Never reloaded automatically while the pass is waiting or showing its QR
  useEffect(() => {
    if (!waiting) return;
    return holdPassScreen();
  }, [waiting]);

  // Each screen (form, waiting, QR, rejected) starts at the top — the student was
  // scrolled down at the Submit button, and the next screen is shorter
  useEffect(() => {
    if (state) scrollPageToTop();
  }, [state]);

  // A rejection is shown once; after the student dismisses it (button/timer) we go back to the form.
  const latestId: string | undefined = dashboardData?.latestPermission?.id;
  const [dismissedRejectionId, setDismissedRejectionId] = useState<string | null>(null);
  useEffect(() => {
    if (state !== "REJECTED" || !latestId) return;
    try {
      if (sessionStorage.getItem(REJECTION_ACK_KEY) === latestId) setDismissedRejectionId(latestId);
    } catch {}
  }, [state, latestId]);

  const dismissRejection = () => {
    if (!latestId) return;
    try {
      sessionStorage.setItem(REJECTION_ACK_KEY, latestId);
    } catch {}
    setDismissedRejectionId(latestId);
  };

  if (!isReady || dashboardData === undefined) {
    return <DashboardSkeleton />;
  }

  // If no dashboard data or student record
  if (!dashboardData || !dashboardData.student) {
    return (
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="w-full max-w-md text-center p-6 sm:p-8 rounded-3xl bg-zinc-900 border border-zinc-800 shadow-card">
            <IconBadge tone="amber" size="lg" className="mx-auto mb-4">
              <AlertCircle className="h-7 w-7" />
            </IconBadge>
            <h2 className="text-lg font-medium text-zinc-100 mb-1">Student Record Not Found</h2>
            <p className="text-sm text-zinc-500 leading-relaxed mb-6">
              Please contact the campus administrator to initialize your student profile.
            </p>
            <RecordMissingSignOut />
          </div>
        </div>

    );
  }

  const { student, isHosteller, assignedApprover, latestPermission, hostelPassApprover, mentorNeeded, mentors } = dashboardData;
  const showRejected = state === "REJECTED" && latestPermission && dismissedRejectionId !== latestPermission.id;
  const hasParentPhone = !!(student.fatherPhone || student.motherPhone || student.guardianPhone);
  const showForm = state === "FORM" || (state === "REJECTED" && !showRejected);

  return (
    <>
      <div className="mx-auto w-full max-w-2xl py-1 sm:py-2">
        {!hasParentPhone && (
          <Banner
            tone="warning"
            keep
            className="mb-4"
            action={
              <Link
                href="/settings"
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 text-sm font-semibold text-white"
              >
                {t("Add details")}
              </Link>
            }
          >
            {t("Add your parents' mobile numbers. Your mentor needs them to approve passes.")}
          </Banner>
        )}
        {showRejected && (
          <RejectedView permission={latestPermission} onDone={dismissRejection} />
        )}

        {state === "QR_CODE" && latestPermission && (
          <QrCodeView
            user={user}
            student={student}
            permission={latestPermission}
          />
        )}

        {state === "PENDING" && latestPermission && (
          <PendingApprovalView
            student={student}
            permission={latestPermission}
            isHosteller={isHosteller}
          />
        )}

        {showForm && (
          <PermissionFormView
            student={student}
            assignedApprover={assignedApprover}
            hostelPassApprover={hostelPassApprover}
            mentorNeeded={!!mentorNeeded}
            mentors={(mentors ?? []) as MentorOption[]}
            isHosteller={isHosteller}
            latestPermission={latestPermission}
          />
        )}
      </div>

    </>
  );
}

function RecordMissingSignOut() {
  const [signingOut, setSigningOut] = useState(false);
  return (
    <>
      <Button
        onClick={async () => {
          setSigningOut(true);
          if (!(await logoutAndClear())) setSigningOut(false);
        }}
        variant="outline"
        loading={signingOut}
        disabled={signingOut}
        className="w-full sm:w-auto"
      >
        {signingOut ? "Signing out…" : "Sign Out"}
      </Button>
      {signingOut && <SigningOutOverlay />}
    </>
  );
}

/** Matches the TimeField (shared, not editable here) to the h-12 rounded-2xl white inputs. */
const TIME_FIELD_CLS = "h-14! rounded-2xl! text-base!";

const REJECTION_ACK_KEY = "gatepass:rejection-ack";
const REJECTED_AUTO_RETURN_S = 12;

/** Alerts go away by themselves once the student has had time to read them */
const ALERT_SHOW_MS = 6000;

function useAutoClear(value: string | null, clear: (v: null) => void) {
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => clear(null), ALERT_SHOW_MS);
    return () => clearTimeout(timer);
  }, [value, clear]);
}

// ──────────────────────────────────────────────────────────────
// VIEW 0: REJECTED (reason from HOD / warden, then back to the form)
// ──────────────────────────────────────────────────────────────

function RejectedView({ permission, onDone }: { permission: any; onDone: () => void }) {
  const [secondsLeft, setSecondsLeft] = useState(REJECTED_AUTO_RETURN_S);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onDone();
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft, onDone]);

  const approverRole =
    permission.approverType === "WARDEN" ? "Hostel Warden" : permission.approverType === "FACULTY_ADMIN" ? "HOD" : "approver";

  return (
    <div className="space-y-5 sm:space-y-6 animate-scale-in" role="alert">
      <div className="text-center px-2">
        <IconBadge tone="red" size="lg" className="mx-auto mb-4">
          <XCircle className="h-7 w-7" />
        </IconBadge>
        <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
          Request rejected: {passDirection(permission)}
        </h1>
        <p className="mt-2 text-sm text-zinc-500 leading-relaxed">
          {permission.mentorStatus === "REJECTED"
            ? `Your request was rejected by your mentor${permission.mentorName ? ` (${permission.mentorName})` : ""}.`
            : `Your request was rejected by your ${approverRole}${permission.approverName ? ` (${permission.approverName})` : ""}.`}
        </p>
      </div>

      <Card>
        <CardContent className="p-5 sm:p-6 space-y-4">
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20">
            <span className="text-[11px] font-medium text-red-400 uppercase tracking-wider block mb-1.5">Reason</span>
            <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap break-words">
              {permission.rejectionReason || "No reason was provided."}
            </p>
          </div>
          <dl className="divide-y divide-zinc-800/70">
            <SummaryRow label="Purpose">{permission.purpose}</SummaryRow>
          </dl>
          <Button type="button" onClick={onDone} className="w-full h-12">
            Submit a new request
          </Button>
          <p className="text-center text-xs text-zinc-500" aria-live="polite">
            Returning to the request form in {secondsLeft}s
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// VIEW 1: QR CODE DISPLAY (Valid Approved Request Only)
// ──────────────────────────────────────────────────────────────

function QrCodeView({
  user,
  student,
  permission,
}: {
  user: { name: string; email: string };
  student: any;
  permission: any;
}) {
  // Hostel pass: HOD-approved, scanned by the hostel warden (not gate security)
  const isHostelPass = permission?.passKind === "HOSTEL";
  // Hosteller out on this pass: the same QR is scanned again when they come back
  const isReturning = permission?.status === "EXITED" && permission?.type !== "ENTRY" && !isHostelPass;
  // Past the planned return: the return QR keeps working; the student is told it is delayed
  const returnDelay = isReturning ? delayMinutes(returnDueAt(permission)) : 0;
  const isHostellerStudent = student?.studentType === "HOSTELLER";
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  // The image on screen, readable inside the effect below (a passing error keeps it)
  const qrShownRef = useRef(false);

  // Rotating QR: a fresh 60-second signed token every 45 seconds, so a
  // screenshot of this screen stops working almost immediately.
  useEffect(() => {
    let cancelled = false;

    async function showToken(token: string) {
      const url = await QRCode.toDataURL(token, {
        width: 360, // rendered large: crisp dots scan faster from a screen
        margin: 4, // the standard white border scanners need
        color: { dark: "#000000", light: "#ffffff" },
        errorCorrectionLevel: "M",
      });
      if (!cancelled) {
        qrShownRef.current = true;
        setQrImage(url);
        setQrError(null);
      }
    }

    async function refreshToken() {
      try {
        // Made on the phone when it holds this pass's key (no request); otherwise from the server
        const res: any = await nextQrToken(permission.id, { check: firstCheck });
        firstCheck = false;
        if (cancelled) return;
        if ("error" in res && res.error) {
          // A definite answer (used, expired, not approved): the image goes
          qrShownRef.current = false;
          setQrError(res.error);
          setQrImage(null);
          // Pass was just scanned/used or expired → reload state (shows the confirmation / form)
          useAppStore.getState().refresh(true);
          return;
        }
        if ("token" in res && res.token) await showToken(res.token);
      } catch {
        // A passing error (connection, timeout, busy server): the last good code stays up (it
        // lives 60 s and the next try is soon); the message shows only when there is no image
        if (!cancelled && !qrShownRef.current) setQrError("Could not refresh your QR code. Check your connection.");
      }
    }

    // The first code came with the screen's data: shown at once (it lives 60 s;
    // used only while that data is under 40 s old), else asked for now
    let firstCheck = true;
    const { data, lastSyncAt } = useAppStore.getState();
    const seed = data.dashboard?.liveQr;
    // The page's data also brings this pass's key: later codes are made on the phone
    if (seed?.permissionId === permission.id && seed.offline) rememberOfflineQr(permission.id, seed.offline);
    if (seed?.permissionId === permission.id && seed.token && Date.now() - lastSyncAt < 40_000) {
      firstCheck = false;
      showToken(seed.token).catch(() => refreshToken());
    } else {
      refreshToken();
    }
    // Only while the QR is on screen (a locked phone / hidden tab makes no
    // requests); coming back refreshes at once so the code shown is current.
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") refreshToken();
    }, qrRotateMs());
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshToken();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      // The pass changed (or this screen closes): the old code must not stay up
      qrShownRef.current = false;
      setQrImage(null);
    };
    // Also when the pass is scanned out / back in (status, return state): a fresh code for the new
    // state, instead of the old one until the next 45-second tick
  }, [permission.id, permission.status, isReturning]);


  return (
    <div className="space-y-5 sm:space-y-6 animate-scale-in">
      {/* Header */}
      <div className="text-center px-2">
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${
          permission.type === "ENTRY"
            ? "bg-emerald-500/10 text-emerald-400"
            : "bg-orange-500/10 text-orange-400"
        }`}>
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{isHostelPass ? "Pass: college → hostel" : isReturning ? "Return pass: coming back" : permission.type === "ENTRY" ? "Pass: coming into campus" : "Pass: going out of campus"}</span>
        </span>
        <h1 className="mt-3 text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
          {isHostelPass ? "Show to Your Hostel Warden" : isReturning ? "Scan When You Return" : "Scan at Campus Gate"}
        </h1>
        {returnDelay > 0 && (
          <p role="status" data-keep className="mx-auto mt-3 flex max-w-md items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-white px-4 py-3 text-sm font-semibold text-amber-800 shadow-[0_10px_24px_-18px_rgba(217,119,6,0.5)]">
            Delayed return — {formatDelay(returnDelay)} late. Your QR still works; show it at the gate.
          </p>
        )}
      </div>

      {/* Main QR Card */}
      <Card className="overflow-hidden">
        {/* Countdown header */}
        <div className="border-b border-zinc-800/70 px-5 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <ValidityCountdown expiresAt={permission.qr?.expiresAt ?? null} status={permission.status} />
          <StatusBadge status={permission.status} by="student" />
        </div>

        <CardContent className="p-5 sm:p-8 flex flex-col items-center text-center space-y-5 sm:space-y-6 min-w-0">
          {/* QR Code Container — always black on white with a quiet zone, so it scans fast */}
          <div className="w-full max-w-[18rem] sm:max-w-[20rem] rounded-3xl border border-zinc-800 bg-white p-2.5 sm:p-3">
            {qrError ? (
              <div className="aspect-square w-full flex items-center justify-center rounded-2xl bg-zinc-950 p-5">
                <p className="text-sm text-zinc-300 font-medium leading-relaxed">{qrError}</p>
              </div>
            ) : qrImage ? (
              <img
                src={qrImage}
                alt="Gate Pass QR Code"
                className="block w-full h-auto aspect-square object-contain [image-rendering:pixelated]"
              />
            ) : (
              <div className="aspect-square w-full flex items-center justify-center rounded-2xl bg-zinc-950">
                <QrCode className="h-12 w-12 sm:h-14 sm:w-14 text-zinc-600 animate-pulse" />
              </div>
            )}
          </div>

          {/* Student & Pass Meta */}
          <dl className="w-full rounded-2xl border border-zinc-800 divide-y divide-zinc-800/70 text-left min-w-0">
            <div className="flex items-center justify-between gap-3 px-4 py-3 min-w-0">
              <dt className="text-xs text-zinc-500 shrink-0">Student</dt>
              <dd className="text-sm font-medium text-zinc-100 truncate min-w-0 text-right">
                {user.name} ({student.studentRoll})
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3 min-w-0">
              <dt className="text-xs text-zinc-500 shrink-0">Purpose</dt>
              <dd className="text-sm font-medium text-zinc-100 truncate min-w-0 text-right">
                {permission.purpose}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3 min-w-0">
              <dt className="text-xs text-zinc-500 shrink-0">Valid Until</dt>
              <dd className="text-sm font-medium text-amber-400 truncate min-w-0 text-right">
                {permission.qr?.expiresAt
                  ? formatDateTime(permission.qr.expiresAt)
                  : "End of allocated slot"}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-zinc-500 leading-relaxed max-w-sm">
            {isHostelPass ? (
              <>This QR code refreshes automatically every minute — screenshots will not work. Once your warden scans it, your arrival at the hostel is recorded and this pass is completed.</>
            ) : (
              <>
                This QR code refreshes automatically every minute — screenshots will not work at the gate.
                {isReturning
                  ? "Once security scans it at the gate, your return is logged and this pass is completed."
                  : permission.type === "ENTRY"
                  ? "Once scanned by security, your entry will be logged and this pass will be completed."
                  : isHostellerStudent
                  ? "Security scans it when you leave, and again when you come back."
                  : "Once scanned by security, your exit will be logged and this pass will be completed."}
              </>
            )}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// VIEW 2: PENDING APPROVAL VIEW (Waiting for Faculty / Warden)
// ──────────────────────────────────────────────────────────────

function PendingApprovalView({
  student,
  permission,
  isHosteller,
}: {
  student: any;
  permission: any;
  isHosteller: boolean;
}) {
  const router = useRouter();
  const t = useT();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useAutoClear(error, setError);
  const [showCancelDialog, setShowCancelDialog] = useState(false);

  const approverLabel =
    permission.approverType === "WARDEN"
      ? "Hostel Warden"
      : permission.approverType === "FACULTY_ADMIN"
      ? "HOD"
      : isHosteller
      ? "Hostel Warden"
      : "Faculty";

  async function handleCancelConfirm() {
    setCancelling(true);
    setError(null);
    try {
      const res = await cancelPermissionRequest(permission.id);
      if (res?.error) {
        setError(res.error);
        // The pass may have changed meanwhile: reload so the screen is not stale
        useAppStore.getState().refresh(true);
        setCancelling(false);
      } else {
        // The screen changes once the refreshed pass arrives; the button is freed either way
        await useAppStore.getState().refresh(true);
        setCancelling(false);
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("Failed to cancel request. Please try again.")));
      setCancelling(false);
    }
  }

  return (
    <>
      <ConfirmDialog
        open={showCancelDialog}
        onClose={() => setShowCancelDialog(false)}
        title="Cancel this request?"
        description="It will be withdrawn. You can send a new one any time."
        confirmText="Yes, cancel"
        cancelText="Keep it"
        onConfirm={handleCancelConfirm}
        variant="danger"
      />
      <div className="space-y-4 sm:space-y-6 animate-scale-in">
      {/* Status (feature card) */}
      <div
        className="relative overflow-hidden rounded-3xl border border-orange-500/20 p-5 sm:p-6 shadow-card"
        style={{ background: "linear-gradient(160deg, #fff1ee 0%, #ffe1d9 55%, #ffd2c7 100%)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/80 border border-white text-orange-400">
            <Hourglass className="h-6 w-6 animate-spin" style={{ animationDuration: "6s" }} />
          </span>
          <StatusBadge status="PENDING" />
        </div>
        <h1 className="mt-4 text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
          Waiting for approval: {passDirection(permission)}
        </h1>
        <p className="mt-2 text-sm text-zinc-300 leading-relaxed">
          {permission.mentorStatus === "WAITING" ? (
            <>
              Your request ({passDirection(permission)}) has been sent to your{" "}
              <span className="text-zinc-100 font-medium">mentor</span>
              {permission.mentorName ? ` (${permission.mentorName})` : ""}. Your HOD decides after your mentor approves.
            </>
          ) : permission.mentorStatus === "APPROVED" ? (
            <>
              Your mentor approved it. It is now waiting for your{" "}
              <span className="text-zinc-100 font-medium">{approverLabel}</span>
              {permission.approverName ? ` (${permission.approverName})` : ""}.
            </>
          ) : (
            <>
              Your request ({passDirection(permission)}) has been sent and is waiting for approval from your{" "}
              <span className="text-zinc-100 font-medium">{approverLabel}</span>
              {permission.approverName ? ` (${permission.approverName})` : ""}.
            </>
          )}
        </p>

        <ApprovalSteps permission={permission} approverLabel={approverLabel} />
        {permission.shortNotice && (
          <p className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-500/25 bg-white/70 px-4 py-3 text-xs font-medium text-amber-700">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Short notice — your mentor and HOD will see this was raised late</span>
          </p>
        )}

        {/* Live waiting indicator */}
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-white/70 border border-white px-4 py-3">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full rounded-full bg-orange-500 opacity-60 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-500" />
          </span>
          <p className="text-xs text-zinc-300 leading-relaxed">
            This page automatically refreshes every few seconds. Once approved, your QR pass will appear here instantly.
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
          <AlertCircle className="h-5 w-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Request summary: a plain list (label left, value right, thin lines between) */}
      <Card>
        <CardContent className="p-5 sm:p-6">
          <h2 className="text-base font-semibold text-zinc-100">Request summary</h2>
          <dl className="mt-2 divide-y divide-zinc-800/70">
            <SummaryRow label="Purpose">{permission.purpose}</SummaryRow>
            <SummaryRow label="Date">{permission.exitDate ? formatDateTime(permission.exitDate).split(",")[0] : "Today"}</SummaryRow>
            <SummaryRow label={permission.type === "ENTRY" ? "Coming in at" : "Leaving at"}>
              {permission.expectedExit ? formatDateTime(permission.expectedExit).split(", ")[1]?.toUpperCase() : "--:--"}
            </SummaryRow>
            {permission.remarks && <SummaryRow label="Remarks">{permission.remarks}</SummaryRow>}
          </dl>
          <button
            type="button"
            disabled={cancelling}
            onClick={() => setShowCancelDialog(true)}
            className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ff6b5e] to-[#d92d20] text-[15px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_12px_24px_-12px_rgba(217,45,32,0.65)] transition-[filter,transform] duration-150 hover:brightness-105 active:scale-[0.98] disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" />
            {cancelling ? "Cancelling…" : "Cancel request"}
          </button>
        </CardContent>
      </Card>
      </div>
    </>
  );
}

/**
 * Where the request stands. 1st-3rd years: Mentor, then HOD (two steps). Everyone
 * else, or no mentor assigned: just the one approver.
 */
function ApprovalSteps({ permission, approverLabel }: { permission: any; approverLabel: string }) {
  const mStatus: string | null = permission.mentorStatus ?? null;
  const hasMentorStep = mStatus === "WAITING" || mStatus === "APPROVED";
  const mentorDone = mStatus === "APPROVED";
  const hodName: string | null = permission.approverName ?? null;

  type Step = { key: string; title: string; name: string | null; state: "done" | "now" | "next"; note: string };
  const steps: Step[] = [];
  if (hasMentorStep) {
    steps.push({
      key: "mentor",
      title: "Mentor",
      name: permission.mentorName ?? null,
      state: mentorDone ? "done" : "now",
      note: mentorDone ? "Approved · Parents informed" : "Waiting",
    });
  }
  steps.push({
    key: "approver",
    title: approverLabel,
    name: hodName,
    state: hasMentorStep && !mentorDone ? "next" : "now",
    note: hasMentorStep && !mentorDone ? "After your mentor" : "Waiting",
  });

  return (
    <div className="mt-5 rounded-2xl border border-white bg-white/70 px-4 py-3">
      <ol className="space-y-3">
        {steps.map((st) => (
          <li key={st.key} className="flex items-center gap-3">
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                st.state === "done"
                  ? "bg-emerald-500 text-white"
                  : st.state === "now"
                  ? "bg-orange-500 text-white"
                  : "bg-zinc-200 text-zinc-500"
              }`}
            >
              {st.state === "done" ? <CheckCircle2 className="h-5 w-5" /> : st.key === "mentor" ? <UserCheck className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-zinc-100">
                {st.title}
                {st.name ? <span className="font-medium text-zinc-500"> · {st.name}</span> : null}
              </span>
              <span className={`block text-xs font-medium ${st.state === "done" ? "text-emerald-600" : st.state === "now" ? "text-orange-600" : "text-zinc-500"}`}>
                {st.note}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {mStatus === "NO_MENTOR" && (
        <p className="mt-3 border-t border-zinc-200/70 pt-3 text-xs font-medium text-zinc-500">
          No mentor assigned — your request went straight to your HOD.
        </p>
      )}
    </div>
  );
}

/** Pick one of the student's mentors (large touch targets) */
function MentorPicker({ mentors, value, onChange, error }: { mentors: MentorOption[]; value: string; onChange: (id: string) => void; error?: string }) {
  return (
    <div id="mentor-picker" className="space-y-2">
      <p className="field-label text-sm font-semibold text-zinc-200">Your mentor</p>
      {mentors.length === 1 ? (
        <div className="flex items-center gap-3 rounded-2xl border border-orange-500/20 bg-white px-3 py-3">
          <span className="icon-chip h-9! w-9! shrink-0 rounded-xl!"><UserCheck /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-zinc-100">{mentors[0].name}</span>
            {mentors[0].designation && <span className="block text-xs font-semibold leading-snug text-orange-600">{mentors[0].designation}</span>}
          </span>
        </div>
      ) : (
        <div role="radiogroup" aria-label="Your mentor" className="grid gap-2 sm:grid-cols-2">
          {mentors.map((m) => {
            const on = m.id === value;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChange(m.id)}
                className={`flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-3 text-left transition-colors ${
                  on ? "border-orange-500 bg-orange-500/10 ring-2 ring-orange-500/30" : "border-orange-500/20 bg-white hover:border-orange-500/50"
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${on ? "bg-orange-500 text-white" : "bg-orange-500/10 text-orange-500"}`}>
                  {on ? <CheckCircle2 className="h-5 w-5" /> : <UserCheck className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-zinc-100">{m.name}</span>
                  {m.designation && <span className="block truncate text-xs font-medium text-zinc-500">{m.designation}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

/** One line of a summary: the label on the left, the value on the right */
function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4 py-3">
      <dt className="shrink-0 text-sm text-zinc-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-[15px] font-semibold text-zinc-100">{children}</dd>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// VIEW 3: PERMISSION REQUEST FORM (When no active request or rejected)
// ──────────────────────────────────────────────────────────────

function PermissionFormView({
  student,
  assignedApprover,
  hostelPassApprover,
  mentorNeeded,
  mentors,
  isHosteller,
  latestPermission,
}: {
  student: any;
  assignedApprover: AssignedApprover | undefined;
  /** 1st-3rd years: HOD-approved passes go to a mentor first */
  mentorNeeded: boolean;
  mentors: MentorOption[];
  /** Hostellers going to the hostel: their department HOD */
  hostelPassApprover?: AssignedApprover | null;
  isHosteller: boolean;
  latestPermission: any | null;
}) {
  const router = useRouter();
  const t = useT();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useAutoClear(error, setError);
  // Errors shown under the input they belong to
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const showFieldError = (field: string, message: string) => {
    setFieldErrors({ [field]: message });
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[name="${field}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus();
    }, 0);
  };

  const wasExpired =
    latestPermission?.status === "EXPIRED" ||
    (latestPermission?.status === "APPROVED" &&
      latestPermission?.qr &&
      !latestPermission.qr.usedForExit &&
      new Date(latestPermission.qr.expiresAt) <= new Date());

  // The "pass expired" note is shown once per pass: after it is closed (or
  // fades after a few seconds) it doesn't come back on the next sign-in.
  const expiredPassId: string | null = wasExpired ? latestPermission.id : null;
  const [expiryAlertId, setExpiryAlertId] = useState<string | null>(null);
  const closeExpiryAlert = () => {
    if (expiredPassId) {
      try {
        localStorage.setItem(EXPIRY_ALERT_SEEN_KEY, expiredPassId);
      } catch {}
    }
    setExpiryAlertId(null);
  };
  useEffect(() => {
    if (!expiredPassId) return;
    let seen = false;
    try {
      seen = localStorage.getItem(EXPIRY_ALERT_SEEN_KEY) === expiredPassId;
    } catch {}
    if (seen) return;
    const show = setTimeout(() => setExpiryAlertId(expiredPassId), 0);
    const hide = setTimeout(() => {
      try {
        localStorage.setItem(EXPIRY_ALERT_SEEN_KEY, expiredPassId);
      } catch {}
      setExpiryAlertId(null);
    }, ALERT_SHOW_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [expiredPassId]);
  const showExpiryAlert = !!expiredPassId && expiryAlertId === expiredPassId;

  // Always opens on "Going out"; the student switches if they need another pass
  const [requestType, setRequestType] = useState<"EXIT" | "ENTRY" | "HOSTEL">("EXIT");
  // Switching Going out ⇄ Coming in: the form's header slides in from the side of the chosen button and
  // its colour wash fades in, so it is plain that it is now a different pass. Only the small header
  // moves (sliding the whole tall form card was heavy on phones); the graphics card does it.
  const headRef = useRef<HTMLDivElement>(null);
  const washRef = useRef<HTMLDivElement>(null);
  const lastType = useRef(requestType);
  useEffect(() => {
    if (lastType.current === requestType) return;
    const fromRight = lastType.current === "EXIT";
    lastType.current = requestType;
    const el = headRef.current;
    if (!el || typeof el.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
    el.animate(
      [{ opacity: 0, transform: `translate3d(${fromRight ? 24 : -24}px,0,0)` }, { opacity: 1, transform: "none" }],
      { duration: 340, easing: ease }
    );
    washRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: ease });
  }, [requestType]);
  // Hostellers' exit requests are outing passes (date range + parent contact)
  const isOuting = isHosteller && requestType === "EXIT";
  const studentName = useAppStore((s) => s.user?.name) ?? "";
  const [outingFrom, setOutingFrom] = useState(() => istDateString());

  // Mentor step: day passes (out and in) and the hostel pass; not the hosteller's outing (warden)
  const needsMentor = mentorNeeded && !isOuting;
  const [chosenMentor, setChosenMentor] = useState("");
  // One mentor is picked for them; with several the student chooses (a stale choice is ignored)
  const mentorId = mentors.length === 1 ? mentors[0].id : mentors.some((m) => m.id === chosenMentor) ? chosenMentor : "";

  // Coming in less than an hour from now: the mentor and HOD are shown it was raised late.
  // The time picker keeps its value in a hidden input; watch it (no polling, only changes).
  const formRef = useRef<HTMLFormElement>(null);
  const [shortNotice, setShortNotice] = useState(false);
  useEffect(() => {
    const form = formRef.current;
    if (!form || requestType !== "ENTRY") return;
    const read = () => {
      const hhmm = (form.elements.namedItem("expectedExit") as HTMLInputElement | null)?.value ?? "";
      const at = /^\d{2}:\d{2}$/.test(hhmm) ? new Date(`${istDateString()}T${hhmm}:00+05:30`).getTime() : NaN;
      setShortNotice(Number.isFinite(at) && at - Date.now() < 60 * 60_000);
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(form, { subtree: true, attributes: true, attributeFilter: ["value"] });
    // Time passing can make a later time short notice too (checked once a minute, on this device only)
    const tick = setInterval(read, 60_000);
    return () => {
      observer.disconnect();
      clearInterval(tick);
      setShortNotice(false);
    };
  }, [requestType]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setFieldErrors({});

    const formData = new FormData(e.currentTarget);

    // Phone numbers: checked here so the message appears at the field
    for (const field of ["contactNumber", "videoCallNumber"] as const) {
      const v = String(formData.get(field) ?? "").trim();
      if (v && !PHONE_RE.test(v)) {
        showFieldError(field, "Enter a valid phone number (10–15 digits)");
        setLoading(false);
        return;
      }
    }

    if (needsMentor && mentors.length > 1 && !mentorId) {
      showFieldError("mentorId", "Choose your mentor");
      document.getElementById("mentor-picker")?.scrollIntoView({ behavior: "smooth", block: "center" });
      setLoading(false);
      return;
    }

    // The time picker already gives "HH:mm"; normalize anyway for older browsers
    // that fall back to a plain text box (accepts "11 59 am", "4pm", "16:30", ...).
    for (const field of ["expectedExit", "expectedReturn", "inTime"] as const) {
      const raw = formData.get(field) as string | null;
      if (!raw) continue;
      const normalized = normalizeTime(raw);
      if (!normalized) {
        setError("Please choose a valid time, e.g. 04:30 PM.");
        setLoading(false);
        return;
      }
      formData.set(field, normalized);
    }
    try {
      const result: { error?: string; field?: string; success?: boolean } =
        requestType === "ENTRY"
          ? await createEntryRequest(formData)
          : requestType === "HOSTEL"
          ? await createHostelVisitRequest(formData)
          : await createPermissionRequest(formData);
      if (result?.error) {
        if (result.field && document.querySelector(`[name="${result.field}"]`)) showFieldError(result.field, result.error);
        else setError(result.error);
        // Reload so the screen does not keep stale data
        useAppStore.getState().refresh(true);
        setLoading(false);
      } else if (result?.success) {
        // The screen changes once the refreshed pass arrives; the button is freed either way
        await useAppStore.getState().refresh(true);
        setLoading(false);
      } else {
        setError(t("Could not submit. Please try again."));
        // Reload so the screen does not keep stale data
        useAppStore.getState().refresh(true);
        setLoading(false);
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("An unexpected error occurred. Please try again.")));
      setLoading(false);
    }
  }

  // Campus date (IST) — identical on server and client
  const [todayStr, setTodayStr] = useState(() => istDateString());

  useEffect(() => {
    const interval = setInterval(() => setTodayStr(istDateString()), 60000);
    return () => clearInterval(interval);
  }, []);
  return (
    <div className="space-y-5 sm:space-y-6 animate-scale-in">
      {/* Title: says plainly which way the student is going */}
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
          {requestType === "ENTRY"
            ? "Come into campus"
            : requestType === "HOSTEL"
            ? "Go to the hostel"
            : "Go out of campus"}
        </h1>
      </div>

      {/* Which way are you going? The switch moves at once on its own; the form follows in the
          background (a transition), so the tap never waits for the whole form to redraw */}
      <PassTypeSwitch
        value={requestType}
        hosteller={isHosteller}
        onChange={(t) =>
          startTransition(() => {
            setRequestType(t);
            if (t === "HOSTEL") setFieldErrors({});
          })
        }
      />

      {/* Expiry Alert Banner */}
      {showExpiryAlert && (
        <div className="relative rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-50 to-white px-4 py-3.5 shadow-[0_10px_24px_-18px_rgba(217,119,6,0.5)] animate-[fadeIn_0.28s_ease-out_both]">
          <button
            type="button"
            aria-label="Dismiss"
            onClick={closeExpiryAlert}
            className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-amber-700/70 transition-colors hover:bg-amber-500/10 hover:text-amber-800"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="flex items-center gap-2.5 pr-10 text-base font-bold text-amber-800">
            <Clock className="h-5 w-5 flex-shrink-0" />
            <span>Gate Pass Expired</span>
          </div>
          <p className="mt-1.5 pl-[1.875rem] pr-2 text-sm leading-relaxed text-zinc-400">
            Your <span className="font-semibold text-zinc-100">&ldquo;{latestPermission.purpose}&rdquo;</span> pass was not scanned at the gate in time. Send a new request below.
          </p>
        </div>
      )}

      {/* Error message */}
      {error && (
        <div role="alert" className="flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
          <AlertCircle className="h-5 w-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Request form: the same numbered, boxed parts as the Edit details window */}
      <div>
      <Card>
        <CardContent className="p-4 sm:p-6">
          {/* The form's own header: which pass it makes, in the pass's colour — a soft wash across the top
              of the card (edge to edge, not a box inside it), a glowing icon and a faint watermark */}
          {(() => {
            const d =
              requestType === "ENTRY"
                ? { Icon: LogIn, name: "Entry pass", line: "Coming into campus", sub: "Checked at the gate when you arrive", tag: "IN", wash: "from-emerald-500/[0.13] via-emerald-400/[0.05]", chip: "from-[#34d399] via-[#16a34a] to-[#15803d] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_12px_26px_-10px_rgba(21,128,61,0.65)]", tagCls: "from-emerald-500 to-emerald-700", mark: "text-emerald-600 opacity-[0.07]", text: "text-emerald-700" }
                : requestType === "HOSTEL"
                ? { Icon: BedDouble, name: "Hostel pass", line: "College to hostel", sub: "Checked at the gate", tag: "HOSTEL", wash: "from-sky-500/[0.13] via-sky-400/[0.05]", chip: "from-[#7dd3fc] via-[#0ea5e9] to-[#0369a1] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_12px_26px_-10px_rgba(3,105,161,0.65)]", tagCls: "from-sky-500 to-sky-700", mark: "text-sky-600 opacity-[0.07]", text: "text-sky-700" }
                : { Icon: LogOut, name: "Exit pass", line: "Going out of campus", sub: "Checked at the gate as you leave", tag: "OUT", wash: "from-orange-500/[0.14] via-orange-400/[0.05]", chip: "from-[#ff8a75] via-[#ff5a43] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_12px_26px_-10px_rgba(224,68,42,0.7)]", tagCls: "from-[#ff6a55] to-[#d23420]", mark: "text-orange-600 opacity-[0.07]", text: "text-[#c2410c]" };
            return (
              <div className="relative -mx-4 -mt-4 mb-4 overflow-hidden rounded-t-3xl px-4 pb-6 pt-5 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6">
                {/* The colour wash fades away at the bottom, so the header melts into the form (no line, no edge) */}
                <div ref={washRef} aria-hidden="true" className={`pointer-events-none absolute inset-0 bg-gradient-to-br to-transparent [mask-image:linear-gradient(to_bottom,black_45%,transparent)] ${d.wash}`} />
                {/* Faint big icon on the right: the pass's mark, like a watermark on a ticket; faded as one piece so crossing lines do not darken */}
                <d.Icon aria-hidden="true" className={`pointer-events-none absolute -right-3 -top-3 h-28 w-28 rotate-[-12deg] ${d.mark}`} strokeWidth={1.5} />
                <div ref={headRef} className="relative flex min-w-0 items-center gap-4">
                  <span className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-[1.1rem] bg-gradient-to-br text-white ring-4 ring-white/70 ${d.chip}`}>
                    <d.Icon className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-xl font-semibold leading-tight tracking-tight text-zinc-100">{d.name}</span>
                      {/* Text box trimmed to the capitals, so the padding is truly equal above and below; the left side gets
                          extra padding equal to the letter spacing (the last letter carries it on the right), so it is
                          centred side to side at every screen scale (measured at 1x–3x) */}
                      <span data-pass-tag className={`inline-block rounded-full bg-gradient-to-b py-[5px] pl-[calc(0.5rem+0.14em)] pr-2 text-[10px] font-bold leading-none tracking-[0.14em] text-white [text-box:trim-both_cap_alphabetic] ${d.tagCls}`}>{d.tag}</span>
                    </p>
                    <p className={`mt-1 text-sm font-semibold leading-snug ${d.text}`}>{d.line}</p>
                    <p className="text-[13px] leading-snug text-zinc-500">{d.sub}</p>
                  </div>
                </div>
              </div>
            );
          })()}
          <form ref={formRef} onSubmit={handleSubmit} className="form-metal space-y-4">
            <input type="hidden" name="type" value={requestType} />

            <Part no={1} title={requestType === "HOSTEL" ? "Hostel pass" : "Reason"} hint="Why you need the pass" oneColumn>
              <Input
                id="purpose"
                name="purpose"
                label={requestType === "ENTRY" ? "Why are you coming in *" : "Purpose *"}
                required
                className="h-14 pl-[3.6rem] text-base"
                icon={<span className="icon-chip"><FileText /></span>}
                error={fieldErrors.purpose}
              />
              <AssignedApproverCard
                approver={requestType === "HOSTEL" ? hostelPassApprover ?? undefined : assignedApprover}
                isHosteller={isHosteller && requestType !== "HOSTEL"}
                viaMentor={needsMentor && mentors.length > 0}
              />
              {needsMentor && mentors.length > 0 && (
                <MentorPicker mentors={mentors} value={mentorId} onChange={setChosenMentor} error={fieldErrors.mentorId} />
              )}
              {needsMentor && mentors.length === 0 && (
                <p className="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-white px-4 py-3 text-sm font-semibold text-amber-800 shadow-[0_10px_24px_-18px_rgba(217,119,6,0.5)]">
                  No mentor is assigned to you yet, so this request goes straight to your HOD.
                </p>
              )}
              {needsMentor && <input type="hidden" name="mentorId" value={mentorId} />}
            </Part>

            {isOuting ? (
              <Part no={2} title="Outing" hint="Dates and who to call" oneColumn>
                <HostelOutingFields
                  student={student}
                  studentName={studentName}
                  todayStr={todayStr}
                  outingFrom={outingFrom}
                  setOutingFrom={setOutingFrom}
                  fieldErrors={fieldErrors}
                />
              </Part>
            ) : (
              <Part no={2} title="When" hint={requestType === "ENTRY" ? "Today, the time you come in" : "Today, the time you leave"}>
                <div className="flex flex-col gap-1">
                  <span className="field-label block text-sm font-medium text-zinc-300">Date</span>
                  {/* Passes are for today */}
                  <input type="hidden" name="exitDate" value={todayStr} />
                  <span className="field-box flex h-14 items-center justify-center rounded-2xl border px-4 text-base font-semibold text-zinc-100">
                    Today · {new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(`${todayStr}T12:00:00+05:30`))}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="field-label block text-sm font-medium text-zinc-300">{requestType === "ENTRY" ? "Coming in at *" : "Leaving at *"}</span>
                  <TimeField name="expectedExit" required defaultToNow notPast className={TIME_FIELD_CLS} />
                  {fieldErrors.expectedExit && <p className="text-xs text-red-400">{fieldErrors.expectedExit}</p>}
                </div>
                {requestType === "ENTRY" && shortNotice && (
                  <p role="status" className="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-white px-4 py-3 text-sm font-semibold text-amber-800 shadow-[0_10px_24px_-18px_rgba(217,119,6,0.5)] sm:col-span-2">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Short notice — your mentor and HOD will see this was raised late</span>
                  </p>
                )}
              </Part>
            )}

            <Part no={3} title="Emergency contact" hint="Someone we can call in an emergency" oneColumn>
              <Input
                id="contactNumber"
                name="contactNumber"
                label="Emergency contact number"
                type="tel"
                inputMode="tel"
                maxLength={15}
                className="h-14 pl-[3.6rem] text-base"
                icon={<span className="icon-chip"><Phone /></span>}
                onInput={(e) => {
                  e.currentTarget.value = phoneOnly(e.currentTarget.value);
                }}
                error={fieldErrors.contactNumber}
              />
              <div className="flex flex-col gap-1">
                <label htmlFor="remarks" className="field-label block text-sm font-medium text-zinc-300">
                  Remarks <span className="font-normal text-zinc-500">(optional)</span>
                </label>
                <Textarea id="remarks" name="remarks" rows={3} className="px-4 py-3 text-base" />
              </div>
            </Part>

            {/* Submit Button */}
            <Button
              type="submit"
              size="lg"
              disabled={loading || !(requestType === "HOSTEL" ? hostelPassApprover?.available : assignedApprover?.available)}
              className="w-full"
            >
              {loading ? (
                <>
                  <span className="h-4 w-4 rounded-full border-2 border-white/20 border-t-white animate-spin" />
                  Sending…
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  {requestType === "ENTRY" ? "Send coming-in request" : requestType === "HOSTEL" ? "Send hostel pass request" : "Send going-out request"}
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
      </div>
    </div>
  );
}

/** Hostel student outing pass (Forms 12/13): student details, outing dates, parent contact. */
function HostelOutingFields({
  student,
  studentName,
  todayStr,
  outingFrom,
  setOutingFrom,
  fieldErrors = {},
}: {
  student: any;
  studentName: string;
  todayStr: string;
  outingFrom: string;
  setOutingFrom: (v: string) => void;
  /** Errors shown under the input they belong to */
  fieldErrors?: Record<string, string>;
}) {
  const maxDate = istDateString(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const [outingTo, setOutingTo] = useState(todayStr);
  const [informed, setInformed] = useState<"" | "yes" | "no">("");
  const label = "field-label text-sm font-medium text-zinc-300 flex items-center gap-2";
  const inputCls = "text-base sm:text-sm";

  const details = [
    { k: "Name", v: studentName },
    { k: "Roll Number", v: student?.studentRoll },
    { k: "Branch", v: student?.department },
    {
      k: "Year",
      v: [studyLabel(student?.year, student?.semester) || null]
        .filter(Boolean)
        .join(" • "),
    },
  ];

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 rounded-2xl bg-zinc-950 p-4">
        {details.map((d) => (
          <div key={d.k} className="min-w-0">
            <dt className="text-[11px] uppercase tracking-wider text-zinc-500">{d.k}</dt>
            <dd className="mt-0.5 text-sm font-medium text-zinc-200 truncate">{d.v || "—"}</dd>
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
        <div className="space-y-2">
          <label htmlFor="exitDate" className={label}>
            <Calendar className="h-4 w-4 text-orange-500" /> Outing Date From <span className="text-orange-400">*</span>
          </label>
          <DateField
            id="exitDate"
            name="exitDate"
            value={outingFrom}
            min={todayStr}
            max={maxDate}
            onChange={(e) => {
              if (!e.target.value) return;
              setOutingFrom(e.target.value);
              if (outingTo < e.target.value) setOutingTo(e.target.value);
            }}
            required
            className="h-12 w-full rounded-2xl"
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="outingDateTo" className={label}>
            <Calendar className="h-4 w-4 text-orange-500" /> Outing Date To <span className="text-orange-400">*</span>
          </label>
          <DateField
            id="outingDateTo"
            name="outingDateTo"
            value={outingTo}
            min={outingFrom}
            onChange={(e) => e.target.value && setOutingTo(e.target.value)}
            required
            className={`h-12 w-full rounded-2xl ${fieldErrors.outingDateTo ? "border-red-500/50" : ""}`}
          />
          {fieldErrors.outingDateTo && <p className="text-xs text-red-400">{fieldErrors.outingDateTo}</p>}
        </div>
        <div className="space-y-2">
          <label htmlFor="expectedExit" className={label}>
            <Clock className="h-4 w-4 text-orange-500" /> Out Time (on the From date) <span className="text-orange-400">*</span>
          </label>
          <TimeField name="expectedExit" required defaultToNow className={TIME_FIELD_CLS} />
          {fieldErrors.expectedExit && <p className="text-xs text-red-400">{fieldErrors.expectedExit}</p>}
        </div>
        <div className="space-y-2">
          <label htmlFor="inTime" className={label}>
            <Clock className="h-4 w-4 text-orange-500" /> In Time (on the To date)
          </label>
          <TimeField name="inTime" className={TIME_FIELD_CLS} />
          {fieldErrors.inTime && <p className="text-xs text-red-400">{fieldErrors.inTime}</p>}
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-zinc-300">
          Informed to Parent / Guardian <span className="text-orange-400">*</span>
        </legend>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-zinc-950 p-1 border border-zinc-800">
          {(["yes", "no"] as const).map((v) => (
            <label
              key={v}
              className={`flex h-10 cursor-pointer items-center justify-center rounded-full px-3 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-orange-500/40 ${
                informed === v ? "bg-zinc-900 shadow-card text-orange-400" : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              <input
                type="radio"
                name="parentInformed"
                value={v}
                checked={informed === v}
                onChange={() => setInformed(v)}
                required
                className="sr-only"
              />
              {v === "yes" ? "Yes" : "No"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
        <div className="space-y-2">
          <label htmlFor="guardianName" className={label}>Parent / Guardian Name</label>
          <Input id="guardianName" name="guardianName" maxLength={100} className={inputCls} />
        </div>
        <div className="space-y-2">
          <label htmlFor="guardianRelation" className={label}>Relation with Student</label>
          <Input id="guardianRelation" name="guardianRelation" maxLength={50} className={inputCls} />
        </div>
        <div className="space-y-2">
          <label htmlFor="videoCallNumber" className={label}>
            <Phone className="h-3.5 w-3.5 text-zinc-500" /> Video Call Made to Phone
          </label>
          <Input
            id="videoCallNumber"
            name="videoCallNumber"
            type="tel"
            inputMode="tel"
            maxLength={15}
            onInput={(e) => {
              e.currentTarget.value = phoneOnly(e.currentTarget.value);
            }}
            error={fieldErrors.videoCallNumber}
            className={inputCls}
          />
        </div>
      </div>

      <div className="space-y-2">
        <label htmlFor="hostelInchargeDetails" className={label}>Hostel In-charge Details</label>
        <Input
          id="hostelInchargeDetails"
          name="hostelInchargeDetails"
          maxLength={200}
          className={inputCls}
        />
      </div>
    </div>
  );
}

/** The pass countdown: ticks every second on its own (the pass card around it is not redrawn) */
function ValidityCountdown({ expiresAt, status }: { expiresAt: string | Date | null; status: string }) {
  const [timeLeft, setTimeLeft] = useState<string>("");
  const [isExpired, setIsExpired] = useState(false);
  useEffect(() => {
    if (!expiresAt || status === "EXITED") {
      setTimeLeft(status === "EXITED" ? "Valid for Return" : "");
      return;
    }

    const updateTimer = () => {
      const now = new Date().getTime();
      const expiry = new Date(expiresAt).getTime();
      const diff = expiry - now;

      if (diff <= 0) {
        setIsExpired(true);
        setTimeLeft("Expired");
        return;
      }

      const hours = Math.floor(diff / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      if (hours > 0) {
        setTimeLeft(`${hours}h ${minutes}m ${seconds}s remaining`);
      } else if (minutes > 0) {
        setTimeLeft(`${minutes}m ${seconds}s remaining`);
      } else {
        setTimeLeft(`${seconds}s remaining`);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [expiresAt, status]);

  return (
        <div className="flex items-center gap-2 min-w-0">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${isExpired ? "bg-red-500/10 text-red-400" : "bg-emerald-500/10 text-emerald-400"}`}>
            <Clock className={`h-4 w-4 ${isExpired ? "" : "animate-pulse"}`} />
          </span>
          <span className={`text-sm font-medium tabular-nums truncate ${isExpired ? "text-red-400" : "text-emerald-400"}`}>
            {isExpired ? "Pass Expired" : timeLeft || "Calculating validity..."}
          </span>
        </div>
  );
}

// The Going out ⇄ Coming in (or To hostel) switch. It keeps its own "shown" side so the pill slides
// on the very frame of the tap; the parent's form updates afterwards in a transition.
type PassType = "EXIT" | "ENTRY" | "HOSTEL";
function PassTypeSwitch({ value, hosteller, onChange }: { value: PassType; hosteller: boolean; onChange: (t: PassType) => void }) {
  const [shown, setShown] = useState<PassType>(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setShown(value);
  }
  return (
    <div
      role="radiogroup"
      aria-label="Which way are you going?"
      className="relative isolate grid grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06),0_10px_24px_-20px_rgba(207,62,37,0.5)]"
    >
      {/* The red-orange pill slides under the chosen side (transform only: smooth, no layout work) */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 -z-10 w-[calc((100%-18px)/2)] rounded-full bg-gradient-to-b transition-transform duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none ${
          shown === "ENTRY"
            ? "from-[#22c55e] to-[#15803d] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-10px_rgba(21,128,61,0.7)]"
            : shown === "HOSTEL"
            ? "from-[#38bdf8] to-[#0369a1] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-10px_rgba(3,105,161,0.7)]"
            : "from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-10px_rgba(224,68,42,0.7)]"
        }`}
        style={{ transform: shown === "EXIT" ? "translate3d(0,0,0)" : "translate3d(calc(100% + 6px),0,0)" }}
      />
      {(
        [
          {
            type: "EXIT" as const,
            icon: LogOut,
            tone: "text-orange-400",
            title: "Going out",
            hint: "Leave campus",
          },
          // Hostellers come back on their outing pass's QR (no entry request);
          // instead they get the college → hostel pass
          ...(hosteller
            ? [
                {
                  type: "HOSTEL" as const,
                  icon: BedDouble,
                  tone: "text-sky-400",
                  title: "To hostel",
                  hint: "From college",
                },
              ]
            : [
                {
                  type: "ENTRY" as const,
                  icon: LogIn,
                  tone: "text-emerald-400",
                  title: "Coming in",
                  hint: "Enter campus",
                },
              ]),
        ]
      ).map((opt) => {
        const selected = shown === opt.type;
        const Icon = opt.icon;
        return (
          <button
            key={opt.type}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => {
              if (opt.type === shown) return;
              setShown(opt.type);
              onChange(opt.type);
            }}
            className={`flex min-w-0 items-center justify-center gap-2 rounded-full px-2 sm:px-4 py-2 text-center transition-colors duration-300 ${
              selected ? "text-white" : "text-zinc-500 hover:text-zinc-200"
            }`}
          >
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-300 ${selected ? "bg-white/20 text-white ring-1 ring-white/30" : "bg-orange-500/10 text-orange-500 ring-1 ring-transparent"}`}>
              <Icon className="h-4 w-4" />
            </span>
            <span className="truncate text-[14px] sm:text-[15px] font-semibold leading-tight">{opt.title}</span>
          </button>
        );
      })}
    </div>
  );
}
