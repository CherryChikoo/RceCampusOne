import { showToast } from "@/lib/toast";
import { timeoutSignal } from "@/lib/timeout-signal";
/**
 * Signing a device out with a clear message and a 5-second countdown, then
 * the sign-in page — instead of screens that quietly stop loading.
 * - The server no longer accepts this login ("Your login has ended").
 * - No use for a long time (every role except Security): "Stay signed in"
 *   cancels it when someone is there.
 * (Security tablets never come here: they stay signed in until Log out.)
 */
export type SignOutReason = "ended" | "idle";
/** "Are you there?" waits this long for an answer, then signs out */
export const SIGN_OUT_SECONDS = 30;
/** Shown by <SignOutNotice /> (in the root layout) */
export const SIGN_OUT_EVENT = "gatepass:sign-out";
let open = false;

/** Signing out: the screen is blanked first, so a Back / swipe snapshot of it shows nothing */
export function hideScreenForSignOut() {
  try {
    document.documentElement.classList.add("signed-out");
    sessionStorage.setItem("gatepass:signed-out", String(Date.now()));
  } catch {}
}

/** The logout did not happen (cookies stay): undo the blanking so /login → dashboard cannot loop */
export function undoHideScreenForSignOut() {
  try {
    document.documentElement.classList.remove("signed-out");
    sessionStorage.removeItem("gatepass:signed-out");
  } catch {}
}

// ─── One sign-out routine for every caller ─────────────────────────────────

let loggingOut = false;
/** True from the moment a sign-out starts until it fails: background requests stand still meanwhile */
export function isLoggingOut() {
  return loggingOut;
}

/** Requests of the portal's own that can be cancelled when a sign-out starts (see trackedSignal) */
const tracked = new Set<AbortController>();

/** Like timeoutSignal, but also cancelled when a sign-out starts (so no answer can renew the login) */
export function trackedSignal(ms: number): AbortSignal {
  const c = new AbortController();
  const id = setTimeout(() => {
    try {
      c.abort(new DOMException("The operation timed out.", "TimeoutError"));
    } catch {
      c.abort();
    }
  }, ms);
  tracked.add(c);
  c.signal.addEventListener("abort", () => {
    clearTimeout(id);
    tracked.delete(c);
  });
  return c.signal;
}

function abortTracked() {
  for (const c of [...tracked]) {
    try {
      c.abort();
    } catch {}
  }
  tracked.clear();
}

export const SIGN_OUT_FAILED_MESSAGE = "Could not sign out. Check the connection and try again.";

let signOutInFlight: Promise<boolean> | null = null;

async function postLogout(pushEndpoint: string | null): Promise<{ ok: boolean; to?: string }> {
  // Twice at most: a plain request with its own timeout (no server-action fallback)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pushEndpoint }),
        signal: timeoutSignal(8_000),
      });
      if (res.ok) {
        // An enrolled gate tablet is sent back to the guard cards
        const data = await res.json().catch(() => null);
        return { ok: true, to: data && typeof data.to === "string" && data.to.startsWith("/") ? data.to : undefined };
      }
    } catch {}
  }
  return { ok: false };
}

/**
 * Signs this device out. Every caller (Log out buttons, the idle notice, an ended login, the
 * access-denied timer) shares one run: a double press or a timer plus a press cannot clash.
 * Nothing on screen changes until the server says the login is cleared; on failure the screen
 * stays as it was and a message says so. Resolves true once the sign-out is done (the page is
 * then on its way to the sign-in page).
 */
export function signOutEverywhere(to = "/login"): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  signOutInFlight ??= (async () => {
    let store: typeof import("@/stores/app-store") | null = null;
    let done = false;
    let target = to;
    try {
      // Stand still first: no background sync, no new requests, cancel the ones running — a
      // request still in flight could otherwise renew the login while it is being cleared
      loggingOut = true;
      store = await import("@/stores/app-store");
      store.prepareForSignOut();
      abortTracked();
      // This device's phone alerts are removed on the server with the logout (never waited for long)
      let endpoint: string | null = null;
      try {
        const push = await import("@/lib/push/client");
        endpoint = await push.currentPushEndpoint();
      } catch {}
      const out = await postLogout(endpoint);
      done = out.ok;
      if (out.to && to === "/login") target = out.to;
    } catch {
      // Anything unexpected (e.g. a script chunk that could not load offline) counts as a failed sign-out
      done = false;
    }
    if (!done) {
      // The app must never be left dead: requests run again, the screen is restored, and it says so
      loggingOut = false;
      open = false;
      undoHideScreenForSignOut();
      try {
        store?.resumeAfterFailedSignOut();
      } catch {}
      showToast({ id: "sign-out-failed", message: SIGN_OUT_FAILED_MESSAGE, tone: "error", durationMs: 8_000 });
      return false;
    }
    try {
      // Next sign-in starts a new inactivity clock
      resetActivity();
      // Blank the screen first: a Back / swipe snapshot of it shows nothing
      hideScreenForSignOut();
      store?.broadcastSessionEvent("logout");
      store?.useAppStore.getState().reset();
    } catch {}
    // The blank screen is drawn before leaving, so the Back / swipe snapshot of this page shows nothing
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    // Replace (not push) so Back/swipe cannot return to the signed-in screens
    window.location.replace(target);
    return true;
  })().finally(() => {
    signOutInFlight = null;
  });
  return signOutInFlight;
}

/** Signs out for a reason (login ended / idle); navigates only after the server confirmed */
export function signOutNow(reason: SignOutReason): Promise<boolean> {
  return signOutEverywhere(`/login?${reason}=1`);
}

// ─── Screens that must never be reloaded (a student / faculty pass waiting or showing its QR) ───

let passScreenBusy = 0;
/** The pass screen is in PENDING or QR_CODE: no automatic reload while true (returns the release function) */
export function holdPassScreen(): () => void {
  passScreenBusy++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    passScreenBusy = Math.max(0, passScreenBusy - 1);
  };
}
export function isPassScreenHeld() {
  return passScreenBusy > 0;
}

// ─── A refused request: renew the login first, then retry once ──────────────

/** ok = accepted; refused = an explicit 401 / 403; unknown = network error or server trouble (says nothing about the login) */
export type RenewResult = "ok" | "refused" | "unknown";
let renewing: Promise<RenewResult> | null = null;
/**
 * One cheap GET the proxy covers: it renews the login cookie when it is due (the hourly renewal
 * can race across server instances, so a request made a moment earlier may have been refused).
 * Shared by every caller at the same time. True = the login is accepted now.
 */
export function renewLogin(): Promise<RenewResult> {
  renewing ??= fetch("/api/auth/ping", { credentials: "include", cache: "no-store", signal: timeoutSignal(8_000) })
    .then((res): RenewResult => (res.ok ? "ok" : res.status === 401 || res.status === 403 ? "refused" : "unknown"))
    .catch((): RenewResult => "unknown")
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

/**
 * Called after a 401. Renews the login and waits about 3 s in all, then says whether to retry
 * the original call (always once; a second 401 goes to goToSignIn).
 */
export async function recoverFromUnauthorized(): Promise<void> {
  await Promise.all([renewLogin(), new Promise((r) => setTimeout(r, 3_000))]);
}

/**
 * The login has really ended on the pass screen (the "Sign in again" notice is up): every
 * background request stops (pass-watch checks, store refresh, live token, quiet pings) until the
 * person taps Sign in again or the page reloads.
 */
let loginEnded = false;
export function isLoginEnded() {
  return loginEnded;
}

let quietTimer: ReturnType<typeof setTimeout> | null = null;
let quietTries = 0;
/** When the login was first refused on the pass screen (0 = accepted) */
let refusedSince = 0;
/** Refused this long on the pass screen: the QR can no longer refresh, so say so clearly */
const PASS_SCREEN_ENDED_MS = 2 * 60_000;
/**
 * On the pass screen (QR / waiting): never reload or sign out by itself — keep asking quietly
 * for the login (a short renewal hiccup must never take the QR away at the gate). If it stays
 * refused for 2 minutes the login has really ended (the QR could not refresh any more):
 * a clear "Sign in again" notice instead of a silent, useless screen.
 */
function renewQuietly() {
  if (quietTimer || loginEnded) return;
  refusedSince ||= Date.now();
  const attemptFrom = Date.now();
  const wait = Math.min(60_000, 10_000 * 2 ** Math.min(quietTries, 3));
  quietTries++;
  quietTimer = setTimeout(async () => {
    quietTimer = null;
    if (isLoggingOut() || loginEnded) return;
    const result = await renewLogin();
    if (result === "ok") {
      quietTries = 0;
      refusedSince = 0;
    } else if (result === "unknown") {
      // Network / server trouble says nothing about the login: try again later, and the
      // 2-minute clock does not run while we cannot tell
      refusedSince += Date.now() - attemptFrom;
      renewQuietly();
    } else if (isPassScreenHeld()) {
      if (Date.now() - refusedSince >= PASS_SCREEN_ENDED_MS) {
        loginEnded = true;
        showToast({
          id: "login-ended",
          tone: "error",
          message: "Your sign-in has ended",
          actionLabel: "Sign in again",
          onAction: () => window.location.replace("/login"),
        });
        return;
      }
      renewQuietly();
    } else goToSignIn("ended");
  }, wait);
}

/** "Stay signed in" on the notice */
export function staySignedIn() {
  open = false;
  markActive(true);
}

/**
 * ended: the login is no longer accepted (unauthorized) — signed out at once.
 * idle: no use for a long time — "Are you there?", then signed out.
 */
export function goToSignIn(reason: SignOutReason = "ended") {
  if (typeof window === "undefined" || open || loggingOut || loginEnded || window.location.pathname === "/login") return;
  // The pass screen (QR / waiting) is never reloaded or signed out by a refused request
  if (reason === "ended" && isPassScreenHeld()) {
    renewQuietly();
    return;
  }
  // A refused request (often right after the laptop wakes, while the login is being renewed by
  // another request) never signs out at once: the page reloads with the newest login and the
  // server decides — it sends a really ended login to the sign-in page itself. Only a second
  // refusal within a minute signs out here. (Every role; Security also renews on the server.)
  if (reason === "ended") {
    let last = 0;
    try {
      last = Number(sessionStorage.getItem("gatepass:auth-reload") || 0);
    } catch {}
    if (Date.now() - last > 60_000) {
      try {
        sessionStorage.setItem("gatepass:auth-reload", String(Date.now()));
      } catch {}
      open = true;
      window.location.reload();
      return;
    }
  }
  open = true;
  if (reason === "ended") {
    void signOutNow(reason);
    return;
  }
  window.dispatchEvent(new CustomEvent<SignOutReason>(SIGN_OUT_EVENT, { detail: reason }));
}

/** Just signed in / signed out: the activity clock starts again (an old visit never counts as "away") */
export function resetActivity() {
  try {
    localStorage.setItem(IDLE_KEY, String(Date.now()));
    // Pass QR keys kept on this phone (offline-qr.ts) never pass to the next login
    localStorage.removeItem("gatepass:offline-qr");
    // Signed in again: Back / swipe no longer needs to be sent to the sign-in page
    sessionStorage.removeItem("gatepass:signed-out");
  } catch {
    // storage blocked: nothing kept
  }
}

// ─── Sign-out after a long time without use (every role except Security) ───

/** No taps, typing or scrolling for this long (any tab of this browser): signed out */
export const IDLE_LIMIT_MS = 2 * 60 * 60_000;
const IDLE_KEY = "gatepass:last-active";
let lastWrite = 0;

function readLastActive(): number {
  try {
    return Number(localStorage.getItem(IDLE_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Someone used the screen (written at most every 30 s; shared by all tabs) */
export function markActive(force = false) {
  const now = Date.now();
  if (!force && now - lastWrite < 30_000) return;
  lastWrite = now;
  try {
    localStorage.setItem(IDLE_KEY, String(now));
  } catch {
    // storage blocked: this tab alone keeps the time
  }
}

/** Starts watching; returns a stop function. Reopening after the limit signs out straight away (with the notice). */
export function watchIdle(): () => void {
  const last = readLastActive();
  // Back after a long time away (tab reopened, phone woken): "Are you there?"
  if (last && Date.now() - last > IDLE_LIMIT_MS) goToSignIn("idle");
  else markActive(true);
  const onUse = () => markActive();
  const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
  for (const e of events) window.addEventListener(e, onUse, { passive: true, capture: true });
  const check = () => {
    const at = readLastActive() || lastWrite;
    if (at && Date.now() - at > IDLE_LIMIT_MS) goToSignIn("idle");
  };
  const onVisible = () => document.visibilityState === "visible" && check();
  document.addEventListener("visibilitychange", onVisible);
  const timer = setInterval(check, 60_000);
  return () => {
    for (const e of events) window.removeEventListener(e, onUse, { capture: true });
    document.removeEventListener("visibilitychange", onVisible);
    clearInterval(timer);
  };
}
