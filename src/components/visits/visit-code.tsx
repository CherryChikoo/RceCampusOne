"use client";

/**
 * Exit code at the gate: the visitor tells Security the 4-digit code they got from the person
 * they met (or from Reception). Head Security / Main Admin can instead let the visitor out with
 * a written reason (forgotten code, nobody can give it...).
 *
 * VisitCodeFields: the inputs (inside a form, e.g. the register's Out form)
 * VisitExitDialog: a popup with the inputs (Visitors Book "Mark exit")
 *
 * Security screens: phones and tablets first, large bold text, solid colours, buttons 48px+.
 */
import { useState } from "react";
import { KeyRound, Loader2, LogOut, ShieldAlert } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { hostNameLabel } from "@/lib/visits/host-label";
import { Modal } from "@/components/ui/primitives";

export type VisitExitInput = { visitCode?: string; visitOverride?: string };

export function VisitCodeFields({
  hostName,
  canOverride,
  locked = false,
  value,
  onChange,
}: {
  hostName: string;
  canOverride: boolean;
  /** Too many wrong codes: only the override is left */
  locked?: boolean;
  value: VisitExitInput;
  onChange: (v: VisitExitInput) => void;
}) {
  const t = useT();
  const overriding = value.visitOverride !== undefined;
  return (
    <div className="space-y-3 rounded-2xl border-2 border-amber-400 bg-amber-50 p-4">
      {!overriding && !locked && (
        <div className="space-y-2">
          <label htmlFor="visit-exit-code" className="flex items-center gap-2 text-lg font-bold text-zinc-100">
            <KeyRound className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
            {t("Enter the exit code")}
          </label>
          <input
            id="visit-exit-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={4}
            autoFocus
            value={value.visitCode ?? ""}
            onChange={(e) => onChange({ visitCode: e.target.value.replace(/\D/g, "").slice(0, 4) })}
            className="h-16 w-full rounded-2xl border-2 border-zinc-700 bg-zinc-900 text-center font-mono text-3xl font-bold tracking-[0.5em] text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
          />
          <p className="text-sm text-zinc-500">{t("The visitor gets it from {name} or Reception.", { name: hostNameLabel(hostName, t) })}</p>
        </div>
      )}
      {locked && <p className="text-base font-bold text-red-700">{t(canOverride ? "Code locked after 5 wrong tries." : "Code locked after 5 wrong tries. Ask Head Security to let the visitor out.")}</p>}
      {overriding ? (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-lg font-bold text-zinc-100" htmlFor="visit-override">
            <ShieldAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" /> {t("Why without the code?")}
          </label>
          <textarea
            id="visit-override"
            rows={2}
            maxLength={300}
            autoFocus
            value={value.visitOverride}
            onChange={(e) => onChange({ visitOverride: e.target.value })}
            className="flex min-h-[88px] w-full resize-none rounded-2xl border-2 border-zinc-700 bg-zinc-900 px-4 py-3 text-base font-medium leading-snug text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
          />
          {!locked && (
            <button type="button" onClick={() => onChange({ visitCode: "" })} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-orange-500 bg-white px-4 text-base font-bold text-orange-700 transition-colors hover:bg-orange-50 active:scale-[0.99]">
              <KeyRound className="h-5 w-5 shrink-0" aria-hidden="true" /> {t("Enter the code instead")}
            </button>
          )}
        </div>
      ) : (
        !locked || canOverride ? (
          // No code: what to do, then (Head Security) one clear red button
          <div className="space-y-2.5 border-t-[1.5px] border-amber-300 pt-3">
            {!locked && (
              <p className="text-base text-zinc-300">
                <span className="font-bold text-zinc-100">{t("No code?")}</span> {t("Call {name} or Reception to send it.", { name: hostNameLabel(hostName, t) })}
              </p>
            )}
            {canOverride && (
              <button
                type="button"
                onClick={() => onChange({ visitOverride: "" })}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-red-600 bg-white px-4 text-base font-bold text-red-700 transition-colors hover:bg-red-50 active:scale-[0.99]"
              >
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" /> {t("Let out without code")}
              </button>
            )}
          </div>
        ) : null
      )}
    </div>
  );
}

/** The input is ready to send: 4 digits, or a reason of at least 5 letters. */
export function visitInputReady(v: VisitExitInput): boolean {
  if (v.visitOverride !== undefined) return v.visitOverride.trim().length >= 5;
  return /^\d{4}$/.test(v.visitCode ?? "");
}

type ExitResult = { success: boolean; error?: string; locked?: boolean; canOverride?: boolean; triesLeft?: number };

/** A server message on screen in the guard's language, plus the tries left after a wrong code. */
export function visitExitMessage(
  t: (s: string, v?: Record<string, string | number>) => string,
  res: { error?: string; triesLeft?: number; locked?: boolean }
): string {
  const msg = t(res.error ?? "Could not mark the exit");
  return res.error === "Wrong code." && !res.locked && typeof res.triesLeft === "number"
    ? `${msg} ${t("{n} tries left.", { n: res.triesLeft })}`
    : msg;
}

/** Popup for marking a visitor out with their exit code. */
export function VisitExitDialog({
  open,
  onClose,
  visitorName,
  hostName,
  canOverride,
  locked: lockedAtStart = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  visitorName: string;
  hostName: string;
  canOverride: boolean;
  locked?: boolean;
  /** Returns the server's answer; a success closes the popup */
  onSubmit: (input: { code?: string; overrideReason?: string }) => Promise<ExitResult>;
}) {
  const t = useT();
  // Locked is also read from the server's answer (a wrong 5th try)
  const [lockedNow, setLockedNow] = useState(false);
  const locked = lockedAtStart || lockedNow;
  const [value, setValue] = useState<VisitExitInput>(canOverride && lockedAtStart ? { visitOverride: "" } : { visitCode: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!visitInputReady(value) || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onSubmit(value.visitOverride !== undefined ? { overrideReason: value.visitOverride } : { code: value.visitCode });
      if (res.success) {
        setValue({ visitCode: "" });
        onClose();
        return;
      }
      setError(visitExitMessage(t, res));
      if (res.locked) {
        setLockedNow(true);
        if (canOverride) setValue({ visitOverride: "" });
      } else if (value.visitOverride === undefined) setValue({ visitCode: "" });
    } catch {
      setError(t("Could not mark the exit. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={t("Mark exit — {name}", { name: visitorName })} className="max-w-md">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <VisitCodeFields hostName={hostName} canOverride={canOverride} locked={locked} value={value} onChange={setValue} />
        {error && (
          <p role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold text-red-700">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !visitInputReady(value)}
          className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-full bg-sky-600 text-lg font-bold text-white transition-colors hover:bg-sky-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
          {busy ? t("Checking…") : value.visitOverride !== undefined ? t("Let out and mark exit") : t("Check code & mark exit")}
        </button>
      </form>
    </Modal>
  );
}
