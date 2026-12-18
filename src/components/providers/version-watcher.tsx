"use client";

import { useEffect } from "react";
import { CLIENT_BUILD_VERSION, isStaleDeploymentError, isUpdatePending, offerRefresh, reloadForNewDeployment } from "@/lib/deployment";
import { isPassScreenHeld } from "@/lib/signed-out";
import { timeoutSignal } from "@/lib/timeout-signal";

/** Away from the tab at least this long: a new version may load by itself (when nothing is in progress) */
const AWAY_RELOAD_MS = 10 * 60_000;

/** Something typed in a form on this screen: never reloaded over */
function hasUnsavedInput(): boolean {
  try {
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="search"])'
    );
    for (const f of fields) {
      if (!f.disabled && !f.readOnly && f.value.trim() !== "") return true;
    }
  } catch {}
  return false;
}

/**
 * Keeps open tabs on the current deployment:
 * - compares its build version with /api/version when the tab becomes visible again (and every
 *   on the first tap after 15 quiet minutes — no timer, so an unused screen sends nothing). A newer one loads by itself only when the tab was away 10 minutes or more AND
 *   nothing is in progress (no typed form, no pass waiting / showing its QR); otherwise nothing
 *   is shown: the next tap on a link in the portal opens that page fresh, on the new version;
 * - if a server action still fails with "not found on the server" (an old build), reloads — or,
 *   on the pass screen, offers the same notice.
 */
export function VersionWatcher() {
  useEffect(() => {
    if (CLIENT_BUILD_VERSION === "dev") return; // local development

    let checking = false;
    let hiddenAt = 0;
    let offered = false;
    let lastCheck = 0;
    const check = async (awayMs = 0) => {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      lastCheck = Date.now();
      try {
        const res = await fetch("/api/version", { cache: "no-store", signal: timeoutSignal(8_000) });
        if (res.ok) {
          const { version } = await res.json();
          if (version && version !== "dev" && version !== CLIENT_BUILD_VERSION) {
            if (awayMs >= AWAY_RELOAD_MS && !isPassScreenHeld() && !hasUnsavedInput()) {
              if (reloadForNewDeployment()) return;
            }
            if (!offered) {
              offered = true;
              offerRefresh();
            }
          }
        }
      } catch {
        // offline — try again later
      } finally {
        checking = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      void check(away);
    };
    const onFocus = () => void check();
    // A screen kept open all day (gate tablets): checked again on the first tap after 15 minutes
    const onTap = () => {
      if (Date.now() - lastCheck >= 15 * 60_000) void check();
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isStaleDeploymentError(e.reason)) reloadForNewDeployment();
    };

    // A new version is waiting: the next link tap loads that page fully (one normal page load,
    // no message, never over a pass screen)
    const onClick = (e: MouseEvent) => {
      if (!isUpdatePending() || isPassScreenHeld() || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.protocol.startsWith("tel") || url.hash && url.pathname === window.location.pathname) return;
      e.preventDefault();
      window.location.assign(url.href);
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("pointerdown", onTap, { passive: true });
    void check();

    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("pointerdown", onTap);
    };
  }, []);

  return null;
}
