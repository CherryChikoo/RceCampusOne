"use client";

import { useEffect, useRef } from "react";
import { useOwnLive } from "@/lib/realtime/live";
import { useSafetyReload } from "@/lib/realtime/safety-reload";
import { isPassWatched } from "@/hooks/use-pass-watch";
import { markGateDataChanged } from "@/lib/gate-cache";
import {
  useAppStore,
  hardNavigate,
  subscribeSessionEvents,
  type StoreUser,
} from "@/stores/app-store";

/**
 * StoreHydrator — renders nothing visible.
 * Dropped inside every signed-in layout. It:
 * 1. Initializes the client data store for this user (single preload request)
 * 2. Keeps this tab in sync with the browser's single session:
 *    - another tab logged out  → this tab goes to /login
 *    - another tab logged in   → this tab reloads as that user (or to /login)
 *    - page restored by Back/swipe from the browser cache → re-validated on the server
 */
/** Roles with requests to approve: their list reloads the moment a request arrives */
const APPROVER_ROLES = ["FACULTY_ADMIN", "DEAN", "DIRECTOR", "WARDEN", "FACULTY"];
/**
 * A request for this approver changed: the dashboard data (counts, and the HOD /
 * Dean request lists) and every paged request list on screen (the warden's
 * queue, cached under the "requests" topic) reload at once.
 */
function reloadRequests() {
  markGateDataChanged(["requests"]);
  return useAppStore.getState().refresh(true);
}
/** Approver's screen open: a safety refresh this often while live… */
const APPROVER_SAFETY_MS = 10 * 60_000;
/** …and this often while the live connection is down (every approver's full reload each minute weighed on the server) */
const APPROVER_DOWN_MS = 2 * 60_000;

export function StoreHydrator({ user }: { user: StoreUser }) {
  const initialize = useAppStore((s) => s.initialize);
  const initialized = useRef(false);

  // A request for this approver arrived, was cancelled or decided elsewhere:
  // a small refresh (requests and counts, not the directories).
  const isApprover = APPROVER_ROLES.includes(user.role);
  // Everyone listens on their own private topic: approvers for "requests", and
  // pass holders (students, faculty…) for "pass:<id>" — approved, rejected or
  // scanned shows at once instead of on the next 5-minute refresh.
  const approverLive = useOwnLive((changed) => {
    // Reconnected (only "*"): every open screen catches up — at a random moment within 2 s, so a live
    // blip does not make every signed-in person reload in the same instant
    if (changed.length === 1 && changed[0] === "*") {
      setTimeout(() => {
        if (isApprover) void reloadRequests();
        else void useAppStore.getState().refresh(true);
      }, Math.random() * 2_000);
      return;
    }
    if (isApprover && (changed.includes("requests") || changed.includes("*"))) {
      void reloadRequests();
      return;
    }
    // A pass being watched on screen (waiting / QR) has its own watcher, which reloads on the same
    // ping: leaving it to that one means one reload, not two in a row
    // Details changed by an admin / HOD ("profile"): the screens load the new details at once
    if (changed.includes("*") || changed.includes("profile") || changed.some((c) => c.startsWith("pass:") && !isPassWatched(c.slice(5)))) void useAppStore.getState().refresh(true);
  }, user.role !== "SECURITY" && user.role !== "SECURITY_SUPERVISOR" && user.role !== "GUARD_SUPERVISOR" && user.role !== "ESTATE_MANAGER" && user.role !== "CIVIL_ENGINEER" && user.role !== "CIVIL_SUPERVISOR" && user.role !== "RECEPTION", {
    // Students (the large group): no connection of their own; they hear pings while their pass waits / shows its QR
    passive: user.role === "STUDENT",
  });
  // If that live connection quietly died (laptop asleep, Wi-Fi change), new
  // requests must still show without reloading the page
  useSafetyReload(reloadRequests, {
    isLive: () => approverLive,
    whenLiveMs: APPROVER_SAFETY_MS,
    whenDownMs: APPROVER_DOWN_MS,
    enabled: isApprover,
  });

  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      initialize(user);
    }
  }, [user, initialize]);

  useEffect(() => {
    const unsubscribe = subscribeSessionEvents((event) => {
      useAppStore.getState().reset();
      hardNavigate(event.type === "logout" ? "/login" : "/");
    });

    // (A page restored from the back/forward cache is reloaded by <SignOutNotice /> in the root layout.)

    // Internet back after a drop: anything that changed meanwhile shows at once
    const onOnline = () => {
      markGateDataChanged(["requests"]);
      useAppStore.getState().refresh(true);
    };
    window.addEventListener("online", onOnline);

    // When the tab becomes visible again, confirm the session still belongs to this user
    // (at most once every 30 s — switching apps back and forth sends no extra requests).
    const onVisible = () => {
      if (document.visibilityState === "visible") useAppStore.getState().refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      unsubscribe();
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}

/**
 * True once the store has loaded data for the current user.
 */
export function useStoreReady(): boolean {
  const isInitialized = useAppStore((s) => s.isInitialized);
  const isLoading = useAppStore((s) => s.isLoading);
  return isInitialized && !isLoading;
}
