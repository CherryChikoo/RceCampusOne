"use client";

import { useEffect, useState } from "react";
import { Briefcase, CalendarDays, ChevronRight, Clock, FileText, Loader2, LogIn, LogOut, MapPin, QrCode, ShieldCheck, Siren, Undo2, UserRound, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { StatusBadge } from "@/components/ui/primitives";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { facultyWindowText, halfDaySession } from "@/lib/passes/faculty-window";
import { formatDelay } from "@/lib/passes/return-scan";
import { OVERSTAY_GRACE_MINUTES, durationText, overstayOutcome } from "@/lib/passes/overstay-rule";
import { PERMISSION_MINUTES } from "@/lib/passes/faculty-window";
import { cn, formatDateTime } from "@/lib/utils";
import { Cell, approverText, isAwayOnLeave, isOutOnPass, passDates, type FacultyApproverOptions } from "./parts";
import { isNoExpiry } from "@/lib/passes/no-expiry";

/** Milliseconds now, ticking every second while `on` (0 until the page has loaded: nothing differs from the server) */
function useNow(on: boolean) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/** The QR countdown: the only part that redraws every second */
function TimeLeft({ expiresAt }: { expiresAt: string | Date }) {
  const t = useT();
  const now = useNow(true);
  const left = now ? new Date(expiresAt).getTime() - now : null;
  return (
    <div>
      <p className="text-[13px] font-medium text-zinc-500">{t("Time left")}</p>
      <p className="text-3xl font-semibold tabular-nums text-zinc-100 sm:text-4xl">{left === null ? "\u00a0" : left > 0 ? clock(left) : t("Expired")}</p>
    </div>
  );
}

const two = (n: number) => String(n).padStart(2, "0");
function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? `${two(h)}:` : ""}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/**
 * Today's active pass, pinned at the top: waiting for approval, approved (the QR to
 * show at the gate) or out on a pass (the same QR comes back). The QR itself and its
 * rotating token are driven by the page; this only draws them.
 */
export function PinnedPass({
  pass,
  options,
  delayMin,
  qrOpen,
  qrImage,
  qrError,
  canCancel,
  cancelling,
  onShowQr,
  onHideQr,
  onCancel,
  onDetails,
  joined = [],
  leaveBusy = false,
  onLeaveVisit,
  onNotInCollege,
  onCameToWork,
}: {
  pass: any;
  options: FacultyApproverOptions | undefined;
  delayMin: number;
  qrOpen: boolean;
  qrImage: string | null;
  qrError: string | null;
  canCancel: boolean;
  cancelling: boolean;
  onShowQr: () => void;
  onHideQr: () => void;
  onCancel: () => void;
  onDetails: () => void;
  /** Other passes joined with this one by time (one trip: one scan for all) */
  joined?: any[];
  leaveBusy?: boolean;
  /** Leave day: came to college anyway (still on leave) */
  onLeaveVisit?: () => void;
  /** Leave day: "I came to college" was a mistake — back to the leave at home */
  onNotInCollege?: () => void;
  /** Leave day: came to work (the leave ends at the entry scan) */
  onCameToWork?: () => void;
}) {
  const t = useT();
  const pending = pass.status === "PENDING";
  const out = isOutOnPass(pass);
  // On leave, not in college: no QR (it opens after "I came to college", for the exit scan)
  const away = isAwayOnLeave(pass);
  const hasQr = !pending && !away;
  const noLimit = isNoExpiry(pass.qr?.expiresAt);
  const expiresAt: string | null = !pending && !out && !noLimit ? pass.qr?.expiresAt ?? null : null;
  // The countdown ticks inside its own small piece (TimeLeft): the card is not redrawn every second
  const showTimer = !!expiresAt && qrOpen;

  const waitingFor =
    pass.approvalMode === "BOTH"
      ? [!pass.hodApprovedAt && t("HOD"), !pass.deanApprovedAt && t("Dean")].filter(Boolean).join(` ${t("and")} `)
      : pass.approverType === "DIRECTOR"
      ? t("Principal")
      : pass.approverType === "DEAN"
      ? t("Dean")
      : t("HOD");
  const title = pending ? t("Waiting for approval") : out ? t("You're out on a pass") : away ? t("You're on leave today") : t("Show this at the gate");
  const reqType = facultyRequestTypeLabel(pass.requestType);
  const windowText = facultyWindowText(pass);
  const session = halfDaySession(pass);
  // 1-Hour Permission past its hour: what it becomes if they come back now (the gate settles it)
  const hourOver =
    out && delayMin > 0
      ? pass.requestType === "ONE_HOUR"
        ? overstayOutcome(delayMin)
        : pass.requestType === "HALF_DAY_CL" && delayMin > OVERSTAY_GRACE_MINUTES
        ? "FULL_DAY"
        : null
      : null;
  const toHalfDay = PERMISSION_MINUTES + OVERSTAY_GRACE_MINUTES - delayMin;
  // A leave running today, not used at the gate: they may still come in (visit, or to work)
  const leaveToday =
    pass.status === "APPROVED" && pass.type !== "ENTRY" && !out && !pass.movements?.length && !pass.qr?.usedForExit && (pass.requestType === "FULL_DAY_CL" || pass.requestType === "MULTI_DAY_CL");
  // Already inside (came in on leave, or was in college when the leave began): only the exit scan is left
  const visiting = leaveToday && (pass.passKind === "VISIT" || pass.passKind === "IN_COLLEGE");
  const cameIn = pass.passKind === "CAME_TO_WORK" && pass.status === "APPROVED";

  // The QR with its time line (drawn in two places: folding in under the title on phones / tablets, on the right on laptops)
  const qrPanel = (
    <>
          {qrError ? (
            <div className="flex h-60 w-60 max-w-full items-center justify-center rounded-3xl border border-orange-500/15 bg-white p-5 shadow-card sm:h-64 sm:w-64">
              <p className="text-sm font-medium text-zinc-300">{qrError}</p>
            </div>
          ) : qrImage ? (
            <div className="rounded-3xl border border-orange-500/15 bg-white p-3 shadow-[0_18px_40px_-20px_rgba(207,62,37,0.45)]">
              <img src={qrImage} alt={t("Gate pass QR code")} className="h-56 w-56 max-w-full sm:h-60 sm:w-60" />
            </div>
          ) : (
            <div className="flex h-60 w-60 max-w-full items-center justify-center rounded-3xl border border-orange-500/15 bg-white shadow-card sm:h-64 sm:w-64">
              <QrCode className="h-12 w-12 text-orange-300" aria-hidden="true" />
            </div>
          )}
          {showTimer && expiresAt ? (
            <TimeLeft expiresAt={expiresAt} />
          ) : out ? (
            <p className="text-[15px] font-semibold text-zinc-100">{t("Show this when you come back")}</p>
          ) : noLimit ? (
            <p className="rounded-full bg-red-50 px-3.5 py-1.5 text-[14px] font-semibold text-red-700 ring-1 ring-inset ring-red-200">{t("Emergency · no time limit")}</p>
          ) : expiresAt ? (
            <p className="text-[15px] font-semibold text-zinc-100">{formatDateTime(expiresAt)}</p>
          ) : null}
    </>
  );

  return (
    <section className="glass-card relative overflow-hidden rounded-3xl">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-br from-orange-500/[0.09] via-orange-500/[0.03] to-transparent" />
      {/* Phones: title, then the QR, then the details (the QR without scrolling). Wide screens: the QR on the right. */}
      <div className={cn("relative grid gap-4 p-4 sm:gap-5 sm:p-6", hasQr && qrOpen && "lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-x-8")}>
        <div className={cn("min-w-0 space-y-4", hasQr && qrOpen && "lg:col-start-1 lg:row-start-1")}>
          <div className="flex items-start gap-3 sm:gap-4">
            <span className="icon-tile flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
              {pending ? <Clock className="h-6 w-6" aria-hidden="true" /> : away ? <CalendarDays className="h-6 w-6" aria-hidden="true" /> : <ShieldCheck className="h-6 w-6" aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-semibold leading-snug text-zinc-100 sm:text-2xl">{title}</h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-[14px] font-medium text-zinc-500">
                {away ? <MapPin className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" /> : pass.type === "ENTRY" ? <LogIn className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" /> : <LogOut className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />}
                {pending ? `${t("Waiting for")} ${waitingFor}` : away ? t("Not in college") : pass.type === "ENTRY" ? t("Coming in") : t("Going out")}
              </p>
            </div>
            <StatusBadge status={pass.status} by="faculty" />
          </div>

          {out && delayMin > 0 && (
            <div className="rounded-2xl bg-amber-500/15 px-4 py-2.5 text-[15px] font-semibold text-amber-800">
              <p>
                {t("Delayed return")} · {formatDelay(delayMin)} {t("late")}
              </p>
              {hourOver && (
                <p className="mt-0.5 text-[14px]">
                  {t("Out {time}", { time: durationText(PERMISSION_MINUTES + delayMin) })} ·{" "}
                  {hourOver === "TWO_HOURS" ? t("now counts as 2 hours (2 passes)") : hourOver === "FULL_DAY" ? t("now becomes a Full-Day CL") : t("now becomes a Half-Day CL")}
                </p>
              )}
              {hourOver === "TWO_HOURS" && toHalfDay > 0 && (
                <p className="mt-0.5 text-[13px] font-medium">{t("Back within {min} min, or it becomes a Half-Day CL", { min: String(toHalfDay) })}</p>
              )}
              {!hourOver && pass.requestType === "ONE_HOUR" && delayMin <= OVERSTAY_GRACE_MINUTES && (
                <p className="mt-0.5 text-[13px] font-medium">{t("After {min} min it counts as 2 hours", { min: String(OVERSTAY_GRACE_MINUTES) })}</p>
              )}
              {!hourOver && pass.requestType === "HALF_DAY_CL" && delayMin <= OVERSTAY_GRACE_MINUTES && (
                <p className="mt-0.5 text-[13px] font-medium">{t("After {min} min it becomes a Full-Day CL", { min: String(OVERSTAY_GRACE_MINUTES) })}</p>
              )}
            </div>
          )}

          {joined.length > 0 && (
            <div className="rounded-2xl bg-indigo-500/10 px-4 py-2.5 text-[14px] font-semibold text-indigo-800">
              <p>{t("One scan for {n} passes", { n: String(joined.length + 1) })}</p>
              {joined.map((p: any) => (
                <p key={p.id} className="mt-0.5 break-words text-[13px] font-medium">
                  + {t(facultyRequestTypeLabel(p.requestType) || "Pass")}
                  {facultyWindowText(p) ? ` · ${facultyWindowText(p)}` : ""}
                </p>
              ))}
            </div>
          )}
        </div>

        {hasQr && (
          <>
            {/* Phones / tablets: the QR folds open and closed smoothly (the negative margin cancels the grid gap while closed) */}
            <div className="-mt-4 sm:-mt-5 lg:hidden">
              <Collapse open={qrOpen}>
                <div className="pt-4 sm:pt-5">
                  <div className="flex flex-col items-center justify-center gap-3 rounded-3xl bg-white/70 p-3 text-center sm:gap-4 sm:p-4">{qrPanel}</div>
                </div>
              </Collapse>
            </div>
            {qrOpen && (
              <div className="hidden flex-col items-center justify-center gap-4 rounded-3xl bg-white/70 p-4 text-center lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex">{qrPanel}</div>
            )}
          </>
        )}

        {/* On leave (no QR beside it): laptops split it — the pass on the left, what to do on the right */}
        <div className={cn("min-w-0 space-y-4", hasQr && qrOpen && "lg:col-start-1 lg:row-start-2", away && "lg:grid lg:grid-cols-2 lg:items-start lg:gap-5 lg:space-y-0")}>
          <div className="min-w-0 space-y-4">
          {/* The pass at a glance: type and date as chips, the time large */}
          <div className="rounded-2xl bg-gradient-to-br from-[#fff1ec] via-white to-white p-3.5 ring-1 ring-inset ring-orange-500/15 sm:p-4">
            {/* Emergency: its own full-width line on top (the chips below stay on one row) */}
            {pass.approvalMode === "EMERGENCY" && (
              <p className="mb-2.5 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-red-500 to-red-600 px-3 py-2 text-[14px] sm:inline-flex sm:rounded-full sm:py-1 sm:text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
                <Siren className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t("Emergency pass")}
              </p>
            )}
            {/* Phones: centred under the centred QR; wider screens: left-aligned */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-3 py-1 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                {t(reqType || "Pass")}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[13px] font-semibold text-zinc-200 ring-1 ring-inset ring-zinc-800">
                <CalendarDays className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />
                {passDates(pass)}
              </span>
              {session && (
                <span className="inline-flex items-center rounded-full bg-amber-500/10 px-3 py-1 text-[13px] font-semibold text-amber-800">{t(session === "MORNING" ? "Morning" : session === "AFTERNOON" ? "Afternoon" : "Custom")}</span>
              )}
            </div>
            {windowText && (
              <p className="mt-2.5 flex items-center justify-center gap-2 text-[22px] sm:justify-start font-semibold leading-tight tracking-tight text-zinc-100 tabular-nums sm:text-2xl">
                <Clock className="h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
                {windowText}
              </p>
            )}
          </div>

          {/* Who approved, why, when asked: one neat row each */}
          <dl className="divide-y divide-zinc-800/60 rounded-2xl bg-white/80 px-3.5 ring-1 ring-inset ring-zinc-800/70 sm:px-4">
            {(
              [
                pass.approvalMode === "EMERGENCY"
                  ? [<Siren key="a" />, t("Emergency pass"), t("No approval needed · HOD, Dean and Principal informed"), ""]
                  : [<UserRound key="a" />, t("Approver"), approverText(pass, options, t), ""],
                [<FileText key="r" />, t("Reason"), pass.purpose, ""],
                [<Clock key="q" />, t("Requested"), pass.createdAt ? formatDateTime(pass.createdAt) : "", "max-sm:hidden"],
              ] as [React.ReactNode, string, string, string][]
            )
              .filter(([, , v]) => !!v)
              .map(([icon, label, value, cls]) => (
                <div key={label} className={cn("flex min-w-0 items-start gap-3 py-2.5", cls)}>
                  <span className="icon-tile mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
                    {icon}
                  </span>
                  <div className="min-w-0">
                    <dt className="text-[12px] font-medium text-zinc-500">{label}</dt>
                    <dd className="break-words text-[15px] font-semibold leading-snug text-zinc-100">{value}</dd>
                  </div>
                </div>
              ))}
          </dl>
          </div>
          <div className="min-w-0 space-y-4">

          {/* Leave day: the guard lets them in; the app says what the gate scan means */}
          {((visiting && pass.passKind === "VISIT") || cameIn) && (
            <div className={cn("flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[14px] font-semibold leading-snug ring-1 ring-inset", cameIn ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-sky-50 text-sky-800 ring-sky-200")}>
              {cameIn ? <Briefcase className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
              <span>
                {cameIn ? t("Came to work: scan this QR as you come in") : t("Came to college during leave")}
                <span className="mt-0.5 block text-[13px] font-medium opacity-90">
                  {cameIn ? t("Show this QR at the gate as you come in. The time until the scan counts.") : t("Show this QR at the gate when you leave. The leave stays.")}
                </span>
              </span>
            </div>
          )}
          {/* Leave day: its own panel — a heading, then one tap row per choice (icon, what it does, ›) */}
          {leaveToday && !visiting && (onLeaveVisit || onCameToWork) && (
            <div className="rounded-2xl bg-white/80 p-3 ring-1 ring-inset ring-zinc-800/70 sm:p-3.5">
              <p className="px-0.5 text-[15px] font-semibold text-zinc-100">{t("Came to college today?")}</p>
              <p className="mt-0.5 px-0.5 text-[13px] font-medium leading-snug text-zinc-500">{t("Tell us first. The QR opens for the gate.")}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {onLeaveVisit && (
                  <LeaveChoice
                    onClick={onLeaveVisit}
                    disabled={leaveBusy}
                    tone="sky"
                    icon={<MapPin className="h-5 w-5" aria-hidden="true" />}
                    title={t("I came to college")}
                    sub={t("Still on leave · scan the QR when you leave")}
                  />
                )}
                {onCameToWork && (
                  <LeaveChoice
                    onClick={onCameToWork}
                    disabled={leaveBusy}
                    tone="emerald"
                    icon={<Briefcase className="h-5 w-5" aria-hidden="true" />}
                    title={t("Came to work")}
                    sub={t("Ends the leave · scan the QR as you come in")}
                  />
                )}
              </div>
            </div>
          )}

          <div className={cn("grid grid-cols-2 gap-2 sm:flex sm:flex-row sm:gap-2.5", away && "border-t border-zinc-800/60 pt-4")}>
            {hasQr && !qrOpen && (
              <Button onClick={onShowQr} size="lg" className="col-span-2 h-12 w-full text-[15px] font-semibold sm:w-auto">
                <QrCode className="h-4 w-4" aria-hidden="true" /> {out ? t("Show return QR") : t("Show QR")}
              </Button>
            )}
            {hasQr && qrOpen && (
              <Button onClick={onHideQr} variant="outline" className="h-11 w-full font-semibold sm:h-12 sm:w-auto">
                <X className="h-4 w-4" aria-hidden="true" /> {t("Hide QR")}
              </Button>
            )}
            <Button onClick={onDetails} variant="outline" className={cn("h-11 w-full font-semibold sm:h-12 sm:w-auto", !canCancel && (!hasQr || !qrOpen) && "col-span-2")}>
              {t("Details")}
            </Button>
            {/* "I came to college" tapped by mistake: back to the leave at home (clear, its own colour) */}
            {visiting && pass.passKind === "VISIT" && onNotInCollege && (
              <button
                type="button"
                onClick={onNotInCollege}
                disabled={leaveBusy}
                className="col-span-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-sky-600 px-5 text-[15px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-colors hover:bg-sky-700 active:bg-sky-700 disabled:opacity-60 sm:h-12 sm:w-auto"
              >
                {leaveBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
                {t("I'm not in college")}
              </button>
            )}
            {canCancel && (
              <Button onClick={onCancel} disabled={cancelling} variant="outline" className={cn("h-11 w-full font-semibold sm:h-12 sm:w-auto", hasQr && qrOpen && "col-span-2")}>
                {cancelling ? t("Cancelling…") : t("Cancel request")}
              </Button>
            )}
          </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** One leave-day choice: a coloured icon tile, what it does in two short lines, and an arrow */
function LeaveChoice({ onClick, disabled, tone, icon, title, sub }: { onClick: () => void; disabled: boolean; tone: "sky" | "emerald"; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-[64px] w-full items-center gap-3 rounded-2xl border bg-white px-3 py-2.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.99] disabled:opacity-60",
        tone === "sky" ? "border-sky-200 hover:bg-sky-50" : "border-emerald-200 hover:bg-emerald-50"
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]",
          tone === "sky" ? "bg-gradient-to-b from-sky-500 to-sky-600" : "bg-gradient-to-b from-emerald-500 to-emerald-600"
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-snug text-zinc-100">{title}</span>
        <span className="mt-0.5 block text-[13px] font-medium leading-snug text-zinc-500">{sub}</span>
      </span>
      <ChevronRight className={cn("h-5 w-5 shrink-0", tone === "sky" ? "text-sky-500" : "text-emerald-500")} aria-hidden="true" />
    </button>
  );
}
