/**
 * Helpers for "version skew": a tab opened before a new deployment still runs the
 * old JavaScript, so its server-action IDs no longer exist on the server.
 */

import { isPassScreenHeld } from "@/lib/signed-out";

export const CLIENT_BUILD_VERSION = process.env.NEXT_PUBLIC_BUILD_VERSION || "dev";

/** True for the error Next.js throws when a server action from an old build is called. */
export function isStaleDeploymentError(err: unknown): boolean {
  const msg = String((err as any)?.message ?? err ?? "");
  // …or a page piece (chunk) of the old build that the new deployment no longer has
  return /Server Action .* was not found on the server|failed-to-find-server-action|Failed to find Server Action|ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module/i.test(msg);
}

/**
 * User-facing message for an unexpected server-action failure. Reloads the page
 * if the failure is caused by a newer deployment; never shows raw internals.
 */
export function actionErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.name === "TimeoutError") return err.message;
  if (isStaleDeploymentError(err)) {
    reloadForNewDeployment();
    return "A new version of CampusOne is available. Reloading…";
  }
  return fallback;
}

const RELOAD_GUARD_KEY = "gatepass:stale-reload-at";

/**
 * A new version is waiting. Nothing is shown: the next tap on a link in the
 * portal opens that page fresh (on the new version) — see VersionWatcher.
 */
let updatePending = false;
export function offerRefresh() {
  updatePending = true;
}
export function isUpdatePending(): boolean {
  return updatePending;
}

/**
 * Reloads the page to pick up the new deployment (at most once per 30 s to avoid loops).
 * Never while a student / faculty pass is waiting or showing its QR: a notice offers the refresh instead.
 */
export function reloadForNewDeployment(): boolean {
  if (typeof window === "undefined") return false;
  if (isPassScreenHeld()) {
    offerRefresh();
    return false;
  }
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {}
  window.location.reload();
  return true;
}
