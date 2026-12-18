"use client";

import { useEffect, useRef } from "react";
import { useOwnLive } from "@/lib/realtime/live";
import { goToSignIn, isLoggingOut, isLoginEnded, recoverFromUnauthorized } from "@/lib/signed-out";
import { timeoutSignal } from "@/lib/timeout-signal";

/** A reload that never answers (radio asleep) counts as "not reloaded", so the watcher is never stuck busy */
function withinTime<T>(p: Promise<T> | T, ms = 15_000): Promise<T | false> {
  return Promise.race([Promise.resolve(p), new Promise<false>((r) => setTimeout(() => r(false), ms))]);
}

/**
 * Waiting for approval with the live connection up: the ping brings the answer at
 * once, so a safety check once a minute is enough (thousands of students may be
 * waiting at the same time — every check is a request).
 */
const LIVE_CHECK_MS = 60_000;
/**
 * QR on screen after its first quick minutes: kept shorter — a phone's live
 * connection can die silently (screen dimmed at the gate), and the student must
 * not stay on the QR after the guard has scanned it.
 */
const QR_LATE_CHECK_MS = 20_000;
/** QR on screen (waiting for the gate scan): a quicker safety check — pass-status is one indexed lookup */
export const QR_LIVE_CHECK_MS = 9_000;
/** The quick check only runs this long after the QR appears (the live ping does the real work); then QR_LATE_CHECK_MS */
const QR_QUICK_FOR_MS = 2 * 60_000;

/** Passes being watched right now: the one owner of their live pings (the store hydrator leaves them alone) */
const watched = new Map<string, number>();
export function isPassWatched(id: string): boolean {
  return (watched.get(id) ?? 0) > 0;
}
/** The screen could not reload after a change (network blip): try again this soon */
const RETRY_MS = 3_000;
/**
 * Without a live connection the checks slow down the longer nothing changes:
 * from `intervalMs` up to this. Thousands of students waiting at once must not
 * flood the server (Vercel / Supabase free plans) — a change is still seen
 * within half a minute, and at once when the screen is opened again.
 */
const MAX_POLL_MS = 30_000;

/**
 * Watches one pass while the holder is waiting on someone else (QR shown at the
 * gate, or waiting for approval), and calls `onChange` the moment it changes
 * (scanned, approved, rejected…).
 *
 * - Live (normal): the server pings this user's private topic when the pass
 *   changes (after the change is saved); the screen reloads straight away —
 *   no status check first, so approval → QR and scan → form are one round
 *   trip. A safety check of the fingerprint runs once a minute while waiting for approval (QR shown: every 9 s, then 20 s).
 * - Not live (no connection yet, or none free): it checks the fingerprint
 *   every `intervalMs` instead, slowing down to every 30 s.
 *
 * `shownSig` is the fingerprint of the pass as the screen shows it (passSig,
 * sent with the screen's data). The server's fingerprint is compared with it,
 * not with the first answer: a screen opened from data loaded before the scan
 * (back from another page, phone woken up) still sees that it is out of date.
 * Without it, a change is any change after the first answer.
 *
 * Checks run only while the screen is visible; coming back checks at once.
 *
 * `onChange` may return `false` when it could not reload the screen: the change
 * is then reported again a few seconds later, so the screen never stays stuck.
 */
export function usePassWatch(
  permissionId: string | null | undefined,
  shownSig: string | null | undefined,
  enabled: boolean,
  onChange: () => unknown,
  intervalMs = 5000,
  liveCheckMs = LIVE_CHECK_MS,
) {
  const onChangeRef = useRef(onChange);
  const shownRef = useRef(shownSig);
  const liveMsRef = useRef(liveCheckMs);
  useEffect(() => {
    onChangeRef.current = onChange;
    shownRef.current = shownSig;
    liveMsRef.current = liveCheckMs;
  });

  // While this runs for a pass, it alone reacts to that pass's pings
  useEffect(() => {
    if (!enabled || !permissionId) return;
    watched.set(permissionId, (watched.get(permissionId) ?? 0) + 1);
    return () => {
      const n = (watched.get(permissionId) ?? 1) - 1;
      if (n > 0) watched.set(permissionId, n);
      else watched.delete(permissionId);
    };
  }, [enabled, permissionId]);

  const checkNow = useRef<(() => void) | null>(null);
  const reloadNow = useRef<(() => void) | null>(null);
  const live = useOwnLive((changed) => {
    // This pass changed: reload at once. Reconnected (changes may have been missed): check first.
    if (changed.includes(`pass:${permissionId}`)) reloadNow.current?.();
    else if (changed.includes("*")) checkNow.current?.();
  }, enabled && !!permissionId, { keepAlive: true });
  const liveRef = useRef(live);
  const reschedule = useRef<(() => void) | null>(null);
  useEffect(() => {
    liveRef.current = live;
    // Connection came up or dropped: use the new pace from now on
    reschedule.current?.();
  }, [live]);

  useEffect(() => {
    if (!enabled || !permissionId) return;
    // Server fingerprint already acted on (or, without shownSig, the first one seen)
    let handled: string | null = null;
    let stopped = false;
    const startedAt = Date.now();
    let busy = false;
    // A ping came during a check: check once more right after
    let again = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Current pace without a live connection (grows while nothing changes)
    let pollMs = intervalMs;

    const check = async () => {
      if (stopped || isLoggingOut() || isLoginEnded() || document.visibilityState !== "visible") return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      again = false;
      try {
        const url = `/api/pass-status?id=${encodeURIComponent(permissionId)}`;
        let res = await fetch(url, { cache: "no-store", signal: timeoutSignal(10_000) });
        // Refused: often the login's renewal racing another request — renew it and ask once more
        if (res.status === 401) {
          await recoverFromUnauthorized();
          if (stopped) return;
          res = await fetch(url, { cache: "no-store", signal: timeoutSignal(10_000) });
        }
        // Still refused: this is NOT a change of the pass, so onChange (which would close the QR) is
        // never called. The sign-in path decides: quiet retries on the pass screen (and, after 2
        // minutes of refusals, the "Sign in again" notice), otherwise the usual sign-out.
        if (res.status === 401) {
          goToSignIn("ended");
          return;
        }
        if (!res.ok) return;
        const { sig } = (await res.json()) as { sig?: string };
        if (!sig || stopped) return;
        const shown = shownRef.current;
        if (!shown && handled === null) {
          handled = sig;
        } else if (sig !== (shown || handled) && sig !== handled) {
          // Keep watching: the same pass can change again (e.g. out, then back in)
          const done = await withinTime(onChangeRef.current());
          if (stopped) return;
          if (done === false) {
            // Not reloaded: report this change again shortly
            setTimeout(() => void check(), RETRY_MS);
          } else {
            handled = sig;
          }
        }
      } catch {
        // offline for a moment: the next check tries again
      } finally {
        busy = false;
      }
      if (again && !stopped) void check();
    };

    // Live: QR quick checks first, then every 20 s; waiting for approval once a minute
    const liveGap = () => {
      const ms = liveMsRef.current;
      if (ms >= LIVE_CHECK_MS) return ms;
      return Date.now() - startedAt < QR_QUICK_FOR_MS ? ms : Math.max(ms, QR_LATE_CHECK_MS);
    };
    // The next check comes sooner when there is no live connection
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(async () => {
        timer = null;
        await check();
        if (!liveRef.current) pollMs = Math.min(MAX_POLL_MS, Math.round(pollMs * 1.5));
        // Rescheduled meanwhile (connection changed): that timer carries on
        if (!timer) schedule();
      }, liveRef.current ? liveGap() : pollMs);
    };

    // The server said this pass changed: no need to ask for its fingerprint first
    const reload = async () => {
      if (stopped) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      again = false;
      try {
        const done = await withinTime(onChangeRef.current());
        if (stopped) return;
        // Not reloaded (network blip): check again shortly
        if (done === false) setTimeout(() => void check(), RETRY_MS);
        // Without shownSig, the next answer is the new starting point
        else if (!shownRef.current) handled = null;
      } catch {
        if (!stopped) setTimeout(() => void check(), RETRY_MS);
      } finally {
        busy = false;
      }
      if (again && !stopped) void check();
    };

    checkNow.current = () => void check();
    reloadNow.current = () => void reload();
    reschedule.current = () => {
      if (timer) clearTimeout(timer);
      schedule();
    };
    check();
    schedule();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Back on the screen: check now, then at the quick pace again
      pollMs = intervalMs;
      check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      checkNow.current = null;
      reloadNow.current = null;
      reschedule.current = null;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [permissionId, enabled, intervalMs]);
}
