"use client";

import { create } from "zustand";
import { goToSignIn, isLoggingOut, isLoginEnded, isPassScreenHeld, recoverFromUnauthorized, signOutEverywhere, trackedSignal } from "@/lib/signed-out";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface StoreUser {
  name: string;
  email: string;
  role: string;
  profileId: string;
}

/**
 * All data is stored flat under string keys.
 * Each role uses the keys it needs:
 *
 * FACULTY:  dashboard, requests, students, wardens
 * WARDEN:   dashboard, wardens (the request queue is paged: getWardenRequests)
 * STUDENT:  dashboard, formData, history
 * SECURITY: dashboard, log, outsiders, gates
 * ADMIN:    dashboard, users, gates, activity, faculty, wardens, allGates
 */
export type StoreData = Record<string, any>;

interface AppState {
  user: StoreUser | null;
  data: StoreData;
  isInitialized: boolean;
  isLoading: boolean;
  lastSyncAt: number;
  error: string | null;
}

interface AppActions {
  /** First-time init: sets user, fetches all data */
  initialize: (user: StoreUser) => Promise<void>;
  /**
   * Background refresh — silent, no loading state. force=true bypasses the
   * throttle (after a save). full=true also reloads the people directories
   * (after adding / changing users); otherwise they come at most every 30 min.
   * since = when the thing that asked for this happened: a request already running that
   * started after that moment is joined instead of asking again.
   */
  refresh: (force?: boolean, full?: boolean, since?: number) => Promise<void>;
  /** Set a single data key */
  setData: (key: string, value: any) => void;
  /** Immutably update a single data key */
  updateData: (key: string, updater: (prev: any) => any) => void;
  /** Completely reset the store (logout) */
  reset: () => void;
}

export type AppStore = AppState & AppActions;

// ─── Constants ──────────────────────────────────────────────────────────────

// Background sync while the tab is visible. Data is also refreshed immediately
// after every action and whenever the user returns to the tab, and the screens
// that wait on something (pass approval, gate scan, gate registers) get live
// pings — so this slow sync is only a safety net. Every request counts against
// Vercel Hobby's monthly function allowance (1M): at 45 s, 500 open tabs alone
// would use it up in under a month.
const SYNC_INTERVAL_MS = 5 * 60_000;
const LEGACY_STORE_NAME = "gatepass-store";
const STALE_THRESHOLD_MS = 5 * 60_000; // 5 minutes — force re-fetch if older
/**
 * People directories (department students, hostellers, faculty lists) are the
 * bulk of each role's data and rarely change, so the regular refresh skips
 * them (?light=1) and they are reloaded in full at most this often. Keeps the
 * repeated downloads small (Supabase free plan: 5 GB of data out a month).
 */
const FULL_RELOAD_MS = 30 * 60_000;
/** When the last full (with directories) load arrived */
let lastFullAt = 0;
const THROTTLE_MS = 30_000; // 30 seconds — switching tabs back and forth reloads at most this often

// Data is kept in memory only. Older versions persisted every dashboard's
// data (names, phones, QR tokens) to localStorage; wipe any leftover copy.
if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem(LEGACY_STORE_NAME);
  } catch {}
}

// ─── Helpers ────────────────────────────────────────────────────────────────

class SessionExpiredError extends Error {}

async function fetchPreload(light = false, retried = false): Promise<StoreData> {
  // Signing out: nothing new is asked for (an answer could renew the login being cleared)
  if (isLoggingOut()) throw new Error("Signing out");
  // The login has really ended (the Sign in again notice is up): nothing more is asked for
  if (isLoginEnded()) throw new Error("Signed out");
  let res: Response;
  try {
    res = await fetch(light ? "/api/data/preload?light=1" : "/api/data/preload", {
      credentials: "include",
      cache: "no-store",
      // Never waits forever (e.g. after the portal sat idle): the screen offers Retry
      signal: trackedSignal(20_000),
    });
  } catch (err: any) {
    throw new Error(
      err?.name === "TimeoutError" || err?.name === "AbortError"
        ? "Taking too long to load. Check the connection and retry."
        : "No internet connection. Check the network and retry."
    );
  }
  if (res.status === 401) {
    // Often the hourly renewal racing another request: renew the login, then ask once more
    if (!retried) {
      await recoverFromUnauthorized();
      return fetchPreload(light, true);
    }
    throw new SessionExpiredError("Session expired");
  }
  if (!res.ok) {
    // A short blip (server restarting / redeploying answers 404 or 5xx for a moment): one quiet retry
    if (!retried && res.status !== 400 && res.status !== 403) {
      await new Promise((r) => setTimeout(r, 1200));
      return fetchPreload(light, true);
    }
    throw new Error(res.status >= 500 ? "Server error while loading data. Retrying…" : "Could not load your data. Please tap Retry.");
  }
  return res.json();
}

/** Data asked for right after signing in (see prefetchPreload) */
let earlyPreload: { promise: Promise<StoreData>; at: number } | null = null;
const EARLY_PRELOAD_MAX_AGE_MS = 15_000;

/**
 * Just signed in: ask for the dashboard data now, at the same time as the
 * dashboard page, instead of after the page has arrived. The store uses this
 * answer when it starts (a sign-in is one wait instead of two in a row).
 */
export function prefetchPreload() {
  const promise = fetchPreload();
  promise.catch(() => {});
  earlyPreload = { promise, at: Date.now() };
}

/** The data asked for at sign-in, if fresh; null = ask now */
async function takeEarlyPreload(): Promise<StoreData | null> {
  const early = earlyPreload;
  earlyPreload = null;
  if (!early || Date.now() - early.at > EARLY_PRELOAD_MAX_AGE_MS) return null;
  try {
    return await early.promise;
  } catch {
    return null;
  }
}

/**
 * Full-page navigation that REPLACES the current history entry. Used whenever
 * the session ends or changes, so the in-app router cache and the back/forward
 * history of the old session are discarded (swiping back cannot reveal it).
 */
export function hardNavigate(path: string) {
  if (typeof window === "undefined") return;
  window.location.replace(path);
}

function handleSessionExpired() {
  // The pass screen (QR / waiting) keeps syncing quietly; everyone else stops
  if (!isPassScreenHeld()) stopBackgroundSync();
  // A clear message with a 5-second countdown, then signed out and the sign-in page
  goToSignIn();
}

// ─── Cross-tab session sync ─────────────────────────────────────────────────
// One browser = one signed-in user. Tabs tell each other when someone logs in
// or out, so a tab never keeps showing a previous user's screens.

const SESSION_CHANNEL = "gatepass-session";
const SESSION_EVENT_KEY = "gatepass:session-event";

export type SessionEvent = { type: "login" | "logout"; at: number };

export function broadcastSessionEvent(type: SessionEvent["type"]) {
  if (typeof window === "undefined") return;
  const event: SessionEvent = { type, at: Date.now() };
  try {
    const ch = new BroadcastChannel(SESSION_CHANNEL);
    ch.postMessage(event);
    ch.close();
  } catch {}
  // Fallback for browsers without BroadcastChannel (fires `storage` in other tabs)
  try {
    window.localStorage.setItem(SESSION_EVENT_KEY, JSON.stringify(event));
  } catch {}
}

export function subscribeSessionEvents(onEvent: (e: SessionEvent) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(SESSION_CHANNEL);
    ch.onmessage = (m) => onEvent(m.data as SessionEvent);
  } catch {}
  const onStorage = (e: StorageEvent) => {
    if (e.key !== SESSION_EVENT_KEY || !e.newValue) return;
    try {
      onEvent(JSON.parse(e.newValue));
    } catch {}
  };
  window.addEventListener("storage", onStorage);
  return () => {
    ch?.close();
    window.removeEventListener("storage", onStorage);
  };
}

/** The server says the cookie now belongs to someone else → load that user's home. */
function handleSessionChanged() {
  stopBackgroundSync();
  hardNavigate("/");
}

// ─── Store ──────────────────────────────────────────────────────────────────

/** Taps / keys: a screen not refreshed for SYNC_INTERVAL_MS refreshes on the next one (no timer) */
let activityHandler: (() => void) | null = null;
let lastActivitySync = 0;
/** The preload request currently running, shared by concurrent refresh() calls */
let refreshInFlight: Promise<void> | null = null;
/** A forced refresh asked for while another was running: runs right after it */
let forcedFollowUp: Promise<void> | null = null;
/**
 * Bumped on every local change (setData / updateData, e.g. a row removed right
 * after a delete). A preload answer whose request started before a local change
 * holds the data from before it, so it must not overwrite the screen — the
 * forced refresh the screen asks for after its save brings the new data.
 */
let localChangeNo = 0;
/** When the last local change was made */
let localChangeAt = 0;
/** When the running preload request started */
let refreshStartedAt = 0;
let visibilityHandler: (() => void) | null = null;

/** Quick retries after a failed first load (only until one works; never while signing out) */
const FIRST_LOAD_RETRY_MS = [2_000, 5_000, 10_000, 20_000];
let firstLoadTimer: ReturnType<typeof setTimeout> | null = null;
function retryFirstLoad(get: () => AppStore, attempt = 0) {
  if (firstLoadTimer || attempt >= FIRST_LOAD_RETRY_MS.length) return;
  firstLoadTimer = setTimeout(async () => {
    firstLoadTimer = null;
    const state = get();
    if (state.isInitialized || !state.user || isLoggingOut() || isLoginEnded()) return;
    await state.refresh(true, true);
    if (!get().isInitialized) retryFirstLoad(get, attempt + 1);
  }, FIRST_LOAD_RETRY_MS[attempt]);
}

function startBackgroundSync(refresh: (force?: boolean) => Promise<void>) {
  stopBackgroundSync();

  // No timer: changes arrive as live pings. A safety refresh happens only when the
  // person uses the screen (first tap / key after SYNC_INTERVAL_MS) or returns to the tab,
  // so an open but unused screen sends nothing.
  lastActivitySync = Date.now();
  activityHandler = () => {
    const now = Date.now();
    if (now - lastActivitySync < SYNC_INTERVAL_MS) return;
    if (typeof document !== 'undefined' && document.visibilityState !== "visible") return;
    lastActivitySync = now;
    void refresh();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener("pointerdown", activityHandler, { passive: true });
    window.addEventListener("keydown", activityHandler);
  }

  // Visibility change — refresh immediately when user returns to tab
  visibilityHandler = () => {
    if (typeof document !== 'undefined' && document.visibilityState === "visible") {
      refresh(); // Will be throttled if called too recently
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener("visibilitychange", visibilityHandler);
  }
}

/** A sign-out is starting: the periodic sync and tab-return refresh stop */
export function prepareForSignOut() {
  stopBackgroundSync();
}

/** The sign-out failed and the person stays signed in: the sync starts again */
export function resumeAfterFailedSignOut() {
  const state = useAppStore.getState();
  if (state.user) startBackgroundSync(state.refresh);
  // Calls that were cancelled when the sign-out began: the screens load again, once
  void state.refresh(true);
}

function stopBackgroundSync() {
  if (activityHandler) {
    window.removeEventListener("pointerdown", activityHandler);
    window.removeEventListener("keydown", activityHandler);
    activityHandler = null;
  }
  if (visibilityHandler) {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
}

export const useAppStore = create<AppStore>()(
    (set, get) => ({
      // ── State ───────────────────────────────
      user: null,
      data: {},
      isInitialized: false,
      isLoading: false,
      lastSyncAt: 0,
      error: null,

      // ── Actions ─────────────────────────────
      initialize: async (user: StoreUser) => {
        const state = get();

        // Already loaded for this user: show it at once. An older copy (over 5 min,
        // e.g. back from Settings or a hidden tab) is refreshed in the background
        // instead of hiding every screen behind a loading skeleton.
        if (state.isInitialized && state.user?.profileId === user.profileId) {
          startBackgroundSync(get().refresh);
          if (Date.now() - state.lastSyncAt >= STALE_THRESHOLD_MS) void get().refresh(true);
          return;
        }

        // Different user — reset first
        if (state.user && state.user.profileId !== user.profileId) {
          stopBackgroundSync();
          set({ data: {}, isInitialized: false, lastSyncAt: 0 });
        }

        set({ user, isLoading: true, error: null });

        try {
          const preloadData = (await takeEarlyPreload()) ?? (await fetchPreload());
          // Another tab signed in as a different user → this tab must not show the old screens
          if (preloadData.__profileId && preloadData.__profileId !== get().user?.profileId) {
            handleSessionChanged();
            return;
          }
          lastFullAt = Date.now();
          set({
            data: preloadData,
            isInitialized: true,
            isLoading: false,
            lastSyncAt: Date.now(),
            error: null,
          });
          startBackgroundSync(get().refresh);
        } catch (err: any) {
          if (err instanceof SessionExpiredError) {
            set({ isLoading: false });
            handleSessionExpired();
            return;
          }
          set({ error: err.message, isLoading: false });
          // Even on error, start sync so it retries
          startBackgroundSync(get().refresh);
          // The first load failed (server waking up, a network blip): try again soon — 2, 5, 10,
          // 20 s — instead of leaving the screens empty until the 5-minute sync or a reload
          retryFirstLoad(get);
        }
      },

      refresh: async (force = false, full = false, since?: number) => {
        const state = get();
        if (!state.user || isLoggingOut() || isLoginEnded()) return;
        const askedAt = Date.now();

        // Throttle rapid refreshes (e.g. tab spam) unless explicitly forced
        if (!force && Date.now() - state.lastSyncAt < THROTTLE_MS) {
          return;
        }
        if (refreshInFlight) {
          // Not forced (poll, tab return): share the running request.
          if (!force) return refreshInFlight;
          // Forced because of something that happened before the running request began: it already
          // carries that (one preload, not two in a row)
          if (since !== undefined && refreshStartedAt >= since) return refreshInFlight;
          // Forced (after a save): the running request may have left before the
          // save reached the database, so ask again once it is done (one follow-up
          // for any number of saves meanwhile).
          forcedFollowUp ??= refreshInFlight.then(() => {
            forcedFollowUp = null;
            return get().refresh(true, full, askedAt);
          });
          return forcedFollowUp;
        }

        const startedAt = localChangeNo;
        // Light unless asked for, or the directories are due (or never loaded)
        const light = !full && state.isInitialized && Date.now() - lastFullAt < FULL_RELOAD_MS;
        refreshStartedAt = Date.now();
        // The answer was older than a change made on screen: asked again once, and this call
        // resolves only after that newer answer is in (callers need not wait a fixed time)
        let again = false;
        const running = (async () => {
        try {
          const preloadData = await fetchPreload(light);
          // Another tab signed in as a different user → this tab must not show the old screens
          if (preloadData.__profileId && preloadData.__profileId !== get().user?.profileId) {
            handleSessionChanged();
            return;
          }
          // Changed on screen while this was loading: this answer is older than
          // that change (the follow-up refresh brings the up-to-date data)
          if (localChangeNo !== startedAt) {
            again = true;
            return;
          }
          if (!light) lastFullAt = Date.now();
          set({
            // Light answer: everything except the directories — keep those from the last full load
            data: light ? { ...get().data, ...preloadData } : preloadData,
            isInitialized: true,
            lastSyncAt: Date.now(),
            error: null,
          });
        } catch (err: any) {
          if (isLoggingOut() || isLoginEnded()) return;
          if (err instanceof SessionExpiredError) {
            handleSessionExpired();
            return;
          }
          // Keep showing existing data; surface the error if we have nothing yet
          if (!get().isInitialized) set({ error: err.message });
        }
        })().finally(() => {
          refreshInFlight = null;
        });
        refreshInFlight = running;
        return running.then(() => (again ? get().refresh(true, full, localChangeAt) : undefined));
      },

      setData: (key, value) => {
        localChangeNo++;
        localChangeAt = Date.now();
        set((state) => ({
          data: { ...state.data, [key]: value },
        }));
      },

      updateData: (key, updater) => {
        localChangeNo++;
        localChangeAt = Date.now();
        set((state) => ({
          data: { ...state.data, [key]: updater(state.data[key]) },
        }));
      },

      reset: () => {
        stopBackgroundSync();
        lastFullAt = 0;
        set({
          user: null,
          data: {},
          isInitialized: false,
          isLoading: false,
          lastSyncAt: 0,
          error: null,
        });
        try {
          localStorage.removeItem(LEGACY_STORE_NAME);
        } catch {}
      },
    })
);

/**
 * Logs the user out (the shared routine in src/lib/signed-out.ts: one run at a time, nothing on
 * screen changes until the server confirms, a clear message when it fails). Resolves true when
 * signed out (the page is then leaving for the sign-in page) and false when it failed — the
 * caller then lets the person press the button again.
 */
export function logoutAndClear(): Promise<boolean> {
  return signOutEverywhere();
}
