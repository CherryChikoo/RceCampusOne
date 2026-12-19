"use client";

/**
 * Browser-side cache for gate screens (memory only, gone on reload/logout).
 *
 * Opening a screen shows the data it had last time at once. It is fetched
 * again only when needed, so switching between sections sends no requests:
 * - the server said this data changed (a live ping, see onGatePing in realtime/live.ts), or
 * - the live connection is not up, and the copy is older than 15 s, or
 * - the copy is older than 5 minutes (a safety net).
 * A screen that is open refreshes quietly when its data changes; the old
 * copy stays on screen until the new one arrives.
 */
import { useCallback, useEffect, useState, useSyncExternalStore, useRef } from "react";
import { liveSince, onGatePing } from "@/lib/realtime/live";

type Entry = { data: unknown; at: number; topics: string[] };

/** Data loaded after the live connection came up is trusted until a ping (or this age) */
const MAX_TRUSTED_AGE_MS = 60_000;
/** Without live updates: refetched when older than this */
const MAX_UNTRUSTED_AGE_MS = 15_000;
const MAX_KEYS = 60;

const store = new Map<string, Entry>();
/** When each key was last reported changed (ping), so a fetch already running doesn't hide it */
const changedAt = new Map<string, number>();
const inFlight = new Map<string, Promise<unknown>>();
const subs = new Map<string, Set<() => void>>();

function notify(key: string) {
  subs.get(key)?.forEach((fn) => fn());
}

/** Topic matching: "reg:" (ending in a colon) matches every "reg:<KEY>"; "*" = anything may have changed. */
const hits = (topics: string[], changed: string[]) =>
  changed.includes("*") || changed.some((c) => topics.some((t) => (t.endsWith(":") ? c.startsWith(t) : c === t)));

/** Does this copy still need no request? */
function isFresh(key: string): boolean {
  const e = store.get(key);
  if (!e) return false;
  if ((changedAt.get(key) ?? 0) >= e.at) return false;
  const age = Date.now() - e.at;
  const since = liveSince();
  // Loaded while live updates were on: a change would have come as a ping
  return since !== null && e.at >= since ? age < MAX_TRUSTED_AGE_MS : age < MAX_UNTRUSTED_AGE_MS;
}

/** Live ping: these topics changed on the server. Open screens refresh; others refetch when opened. */
export function markGateDataChanged(changed: string[]) {
  const now = Date.now();
  for (const [key, e] of store) {
    if (!hits(e.topics, changed)) continue;
    changedAt.set(key, now);
    notify(key);
  }
}

// Every change on the gate channel, whichever screen is open
onGatePing(markGateDataChanged);

/** Loads `key` (or joins the request already running) and keeps the result. */
export function loadGateData<T>(key: string, fetcher: () => Promise<T>, topics: string[]): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const startedAt = Date.now();
  // A request that never answers would hold this key forever (every screen joining a dead load):
  // after 45 s it counts as failed, so the screen shows its error / retries
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const req = Promise.race([
    fetcher(),
    new Promise<never>((_, reject) => {
      giveUp = setTimeout(() => reject(new Error("The request took too long. Please try again.")), 45_000);
    }),
  ])
    .finally(() => clearTimeout(giveUp))
    .then((data) => {
      // An error answer ({ error }) is not kept: the next open asks again
      // An empty answer (null) is not kept either: a screen waiting on it would stay on its loading state
      if (data != null && !(typeof data === "object" && "error" in data && (data as any).error)) {
        if (store.size >= MAX_KEYS && !store.has(key)) {
          // Make room with the oldest copy no open screen is showing (an open screen would lose its data)
          const old = [...store.keys()].find((k) => !subs.has(k));
          if (old !== undefined) store.delete(old);
        }
        // A ping that arrived while this was loading still counts (changedAt > startedAt)
        store.set(key, { data, at: startedAt, topics });
        notify(key);
      }
      return data;
    })
    .finally(() => {
      inFlight.delete(key);
      // Changed on the server while this was loading (a screen pinged then joined
      // this older request): the screen still on it loads once more, right away
      if ((changedAt.get(key) ?? 0) >= startedAt && subs.has(key)) {
        loadGateData(key, fetcher, topics).catch(() => {});
      }
    });
  inFlight.set(key, req);
  return req;
}

/** Warm the cache before a screen opens (no request when the copy is still good). */
export function prefetchGateData<T>(key: string, fetcher: () => Promise<T>, topics: string[]) {
  if (isFresh(key) || inFlight.has(key)) return;
  loadGateData(key, fetcher, topics).catch(() => {});
}

/**
 * Data the page already has (server-rendered at `loadedAt`): kept under `key`
 * unless a copy is there. Shown at once; fetched again when no longer fresh
 * (a page pre-loaded minutes ago is refreshed quietly on open).
 */
export function seedGateData(key: string, data: unknown, loadedAt: number, topics: string[] = []) {
  if (!store.has(key)) store.set(key, { data, at: Math.min(loadedAt, Date.now()), topics });
}

/** The copy already on this phone for a key (or undefined), without loading */
export function peekGateData<T>(key: string): T | undefined {
  return store.get(key)?.data as T | undefined;
}

/** Forget cached data whose key starts with `prefix` (after this screen changed it). */
export function forgetGateData(prefix: string) {
  for (const key of [...store.keys()]) {
    if (!key.startsWith(prefix)) continue;
    store.delete(key);
    notify(key);
  }
}

const noop = () => () => {};

/**
 * Data for a gate screen. `key` holds everything the fetcher depends on
 * (e.g. "visitors" or "log|2026-10-21"); null = nothing to load yet.
 *
 * Returns the cached copy at once (data), whether the first load is still
 * running with nothing to show (loading), an error message when it failed
 * with nothing to show (error), and reload() to fetch again now.
 */
/**
 * keepPrevious (paged lists): moving to another page / filter keeps the rows shown until the new ones
 * arrive (`loading` stays true, so the list can fade), so the list and its page bar never vanish and jump.
 */
export function useGateData<T>(key: string | null, fetcher: () => Promise<T>, topics: string[], opts?: { keepPrevious?: boolean }) {
  const subscribe = useCallback(
    (fn: () => void) => {
      if (!key) return () => {};
      let set = subs.get(key);
      if (!set) subs.set(key, (set = new Set()));
      set.add(fn);
      return () => {
        set!.delete(fn);
        if (!set!.size) subs.delete(key);
      };
    },
    [key]
  );
  const entry = useSyncExternalStore(
    key ? subscribe : noop,
    () => (key ? store.get(key) : undefined),
    () => undefined
  );
  // A ping for this key: changedAt moves past entry.at
  const changedNo = useSyncExternalStore(
    key ? subscribe : noop,
    () => (key ? changedAt.get(key) ?? 0 : 0),
    () => 0
  );
  const hasEntry = !!entry;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const topicsKey = topics.join("|");

  const run = useCallback(
    /**
     * quiet: a background refresh with a copy already on screen (live ping, tab shown
     * again, back online) — the new copy just replaces the old one; no busy / refreshing
     * state, so lists never dim or show a spinner for it (gate screens must not flicker).
     */
    (force: boolean, quiet = false) => {
      if (!key || (!force && isFresh(key))) return Promise.resolve();
      // Forced (after a save here): a request already running started before the save,
      // so it is marked old and loads once more when it ends
      if (force) changedAt.set(key, Date.now() - 1);
      const shows = !quiet || !store.has(key);
      if (shows) setPending(true);
      return loadGateData(key, fetcher, topicsKey ? topicsKey.split("|") : [])
        .then((res: any) =>
          setError(res == null ? "Could not load. Check the connection and try again." : typeof res === "object" && res.error ? String(res.error) : null)
        )
        .catch((err: any) => setError(err?.message || "Could not load. Check the connection and try again."))
        .finally(() => {
          if (shows) setPending(false);
        });
    },
    // The fetcher is rebuilt every render; `key` holds everything it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, topicsKey]
  );

  // On open (and when the key changes or the data changes on the server): fetch only if needed.
  // The same key again (a ping changed it) with a copy on screen: quietly.
  const ranKey = useRef<string | null>(null);
  useEffect(() => {
    setError(null);
    const same = ranKey.current === key;
    ranKey.current = key;
    // Someone else's change (a live ping) with a copy already on screen: refreshed quietly within
    // ~1 s, at a random moment — one guard's save used to make every open screen of every user ask
    // the server in the same instant. The person's own saves refresh at once (forced elsewhere).
    if (same && key && store.has(key)) {
      const t = setTimeout(() => void run(false, true), Math.random() * 1_000);
      return () => clearTimeout(t);
    }
    void run(false, same);
    // `hasEntry`: a copy dropped while this screen is open (cleared elsewhere) is loaded again, not left on the loading state
  }, [run, key, changedNo, hasEntry]);

  // Safety net: nothing on screen, nothing loading, no error — (the copy was dropped by a clear / eviction
  // while a load was ending, or a result went to another key) — load again instead of waiting forever.
  const rescues = useRef(0);
  const rescueKey = useRef(key);
  useEffect(() => {
    // A new key (another page / filter) gets its own tries
    if (rescueKey.current !== key) {
      rescueKey.current = key;
      rescues.current = 0;
    }
    if (entry) {
      rescues.current = 0;
      return;
    }
    if (!key || pending || error || inFlight.has(key) || rescues.current >= 3) return;
    rescues.current++;
    void run(true);
  });

  // A refresh failed with an old copy on screen: tried again (5 s, 15 s, 45 s), not left old
  const failures = useRef(0);
  useEffect(() => {
    if (!error) {
      failures.current = 0;
      return;
    }
    if (failures.current >= 3) return;
    const id = setTimeout(() => {
      failures.current++;
      void run(true);
    }, 5_000 * 3 ** failures.current);
    return () => clearTimeout(id);
  }, [error, run]);

  // Screen shown again / back online: fetched if it may be old
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "visible") return;
      // Fresh tries for the automatic retries too (they stop after 3)
      failures.current = 0;
      void run(false, true);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("online", again);
    };
  }, [run]);

  // The last rows shown (for keepPrevious): kept while the next page loads, dropped on an error
  const [kept, setKept] = useState<unknown>(undefined);
  if (opts?.keepPrevious && entry && entry.data !== kept) setKept(entry.data);
  const shown = entry ? entry.data : opts?.keepPrevious && key && !error ? kept : undefined;
  return {
    data: shown as T | undefined,
    /** Nothing to show yet and a load is running */
    loading: !entry && (pending || (!!key && !error)),
    /** A request for this key is really running (use this, not `loading`, to fade a list) */
    busy: pending,
    /** Refreshing quietly with a copy on screen */
    refreshing: !!entry && pending,
    /** Only shown when there is nothing cached to show instead */
    error: entry ? null : error,
    /** Fetch again now (after this screen saved something) */
    reload: () => run(true),
  };
}
