"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Trash2, Bell, CheckCheck, DoorOpen, FileText, Loader2, ShieldCheck, ShieldX, Smartphone, UserRound, X, type LucideIcon, Send } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { noteBodyLabel } from "@/lib/visits/host-label";
import { useOwnLive } from "@/lib/realtime/live";
import { autoAskOnFirstTap, syncPush, usePush } from "@/lib/push/client";
import { IphoneAlertsHint } from "./iphone-alerts-hint";
import { collapseAway } from "@/lib/ui/collapse-away";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/ui/icon-badge";

type Note = {
  id: string;
  kind: string;
  level: "URGENT" | "IMPORTANT" | "INFO" | string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: string;
  readAt: string | null;
};

const ICONS: Record<string, LucideIcon> = { request: FileText, pass: ShieldCheck, scan: DoorOpen, visitor: UserRound, system: Bell };
const iconFor = (n: Note) => (n.kind === "pass" && n.title.toLowerCase().includes("reject") ? ShieldX : ICONS[n.kind] ?? Bell);

/** "now", "5 min", "2 h", "3 d" */
function ago(iso: string, now: number) {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

/**
 * The bell (every login): unread count, a glass panel with the newest 30, and
 * a short on-screen alert when a new Important / Urgent one arrives while the
 * portal is open. Updates on the person's live "notify" ping — never polled.
 */
/** Notifications shown at a time in the bell */
const PAGE = 8;

/**
 * A row that can be swiped left or right (finger, or mouse drag) to remove it:
 * past a short distance it slides out and calls onGone; otherwise it springs
 * back. A swipe never counts as a tap. Up/down still scrolls the list.
 */
function SwipeAway({ children, onGone }: { children: React.ReactNode; onGone: () => void }) {
  // The row follows the finger by writing its style directly (no re-render on every move)
  const rowRef = useRef<HTMLLIElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const dx = useRef(0);
  const leaving = useRef(false);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const moved = useRef(false);
  const place = (x: number, animate: boolean) => {
    const el = cardRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 200ms ease-out, opacity 200ms ease-out" : "none";
    el.style.transform = x ? `translate3d(${x}px,0,0)` : "";
    el.style.opacity = x ? String(1 - Math.min(0.6, Math.abs(x) / 400)) : "";
  };
  return (
    <li
      ref={rowRef}
      className="relative overflow-hidden"
      style={{ touchAction: "pan-y" }}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        moved.current = false;
      }}
      onPointerMove={(e) => {
        const st = start.current;
        if (!st || st.id !== e.pointerId || leaving.current) return;
        const x = e.clientX - st.x;
        if (!moved.current) {
          // A sideways move starts the swipe; an up/down one is a scroll
          if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(e.clientY - st.y)) return;
          moved.current = true;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        }
        dx.current = x;
        place(x, false);
      }}
      onPointerUp={(e) => {
        const st = start.current;
        start.current = null;
        if (!st || !moved.current) return;
        const w = (e.currentTarget as HTMLElement).offsetWidth || 320;
        const x = dx.current;
        dx.current = 0;
        if (Math.abs(x) > Math.min(110, w * 0.3)) {
          leaving.current = true;
          const card = cardRef.current;
          // Slides out the way it was swiped, then the rows below glide up into its place
          const out = card?.animate(
            [
              { transform: `translate3d(${x}px,0,0)`, opacity: card.style.opacity || "1" },
              { transform: `translate3d(${x > 0 ? 110 : -110}%,0,0)`, opacity: 0 },
            ],
            { duration: 180, easing: "ease-in", fill: "forwards" }
          );
          const gone = () => collapseAway(rowRef.current, onGone, { skipOut: true });
          if (out) out.onfinish = gone;
          else gone();
        } else place(0, true);
      }}
      onPointerCancel={() => {
        start.current = null;
        dx.current = 0;
        place(0, true);
      }}
      onClickCapture={(e) => {
        // The end of a swipe is not a tap on the notification
        if (moved.current) {
          e.preventDefault();
          e.stopPropagation();
          moved.current = false;
        }
      }}
    >
      <div ref={cardRef} className="bg-white will-change-transform">
        {children}
      </div>
    </li>
  );
}

/** listenOnly: no live connection of its own (students); hears pings while another screen keeps it open */
export function NotificationBell({ showTest = true, listenOnly = false }: { showTest?: boolean; listenOnly?: boolean } = {}) {
  const t = useT();
  const router = useRouter();
  const [items, setItems] = useState<Note[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<Note | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef<Set<string> | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const push = usePush();
  const [testState, setTestState] = useState<"idle" | "sending" | "sent">("idle");
  // A few at a time; "Show more" adds the next ones
  const [visible, setVisible] = useState(PAGE);
  // Phone notifications already allowed on this device: kept saved for whoever is signed in now
  useEffect(() => {
    void syncPush();
    // Alerts on by default: the first tap asks the browser once
    autoAskOnFirstTap();
  }, []);
  // A device notification tapped while the portal is open: go to its screen in place
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; link?: string } | null;
      if (d?.type === "gatepass:open" && typeof d.link === "string" && d.link.startsWith("/")) router.push(d.link);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [router]);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store", credentials: "include", signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return;
      const data = (await res.json()) as { items: Note[]; unread: number };
      const list = data.items ?? [];
      // A new Important / Urgent one since the last look: shown on screen for a few seconds
      if (seen.current) {
        const fresh = list.find((n) => !n.readAt && n.level !== "INFO" && !seen.current!.has(n.id));
        if (fresh) setToast(fresh);
      }
      seen.current = new Set(list.map((n) => n.id));
      setItems(list);
      setUnread(data.unread ?? 0);
      setNow(Date.now());
    } catch {
      // offline for a moment: the next ping or visit loads it
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  // The person's own live topic: "notify" when one arrives ("*" after a reconnect).
  // Students (7,000+) don't open a connection for the bell: it loads when the page opens or comes
  // back, and hears pings while their pass screen keeps the connection open.
  useOwnLive(
    (changed) => {
      if (changed.includes("notify") || changed.includes("*")) void load();
    },
    true,
    { passive: listenOnly }
  );

  // The on-screen alert leaves by itself
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), toast.level === "URGENT" ? 10_000 : 6_000);
    return () => clearTimeout(id);
  }, [toast]);

  // Close on a tap outside / Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const markRead = async (body: { ids?: string[]; all?: boolean }) => {
    const ids = body.ids;
    setItems((list) => list.map((n) => (body.all || ids?.includes(n.id) ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)));
    setUnread((u) => (body.all ? 0 : Math.max(0, u - (ids?.length ?? 0))));
    await fetch("/api/notifications", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});
  };

  // Clear all: the first tap asks ("Clear all?"), a second tap within 3 s clears; the list fades out
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    if (!confirmClear) return;
    const id = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(id);
  }, [confirmClear]);
  const clearAll = () => {
    if (!confirmClear) return setConfirmClear(true);
    setConfirmClear(false);
    setClearing(true);
    window.setTimeout(() => {
      setItems([]);
      setUnread(0);
      setClearing(false);
    }, 200);
    void fetch("/api/notifications", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismissAll: true }),
    }).catch(() => {});
  };

  /** Swiped away: out of the list now, and for good on the server */
  const dismiss = (n: Note) => {
    setItems((list) => list.filter((x) => x.id !== n.id));
    if (!n.readAt) setUnread((u) => Math.max(0, u - 1));
    void fetch("/api/notifications", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dismiss: [n.id] }),
    }).catch(() => {});
  };

  const openNote = (n: Note) => {
    if (!n.readAt) void markRead({ ids: [n.id] });
    setOpen(false);
    setToast(null);
    if (n.link) router.push(n.link);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setNow(Date.now());
          setVisible(PAGE);
        }}
        aria-label={unread ? `${t("Notifications")} (${unread})` : t("Notifications")}
        aria-expanded={open}
        className={cn(
          "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors",
          open ? "border-orange-500/20 bg-orange-500/10 text-orange-500" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:bg-zinc-950 hover:text-zinc-200"
        )}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gradient-to-r from-[#f2492f] to-[#b82c18] px-1 text-[10px] font-bold tabular-nums text-white ring-2 ring-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={t("Notifications")}
            className="fixed inset-x-3 top-[4.75rem] z-[70] flex max-h-[min(55dvh,420px)] flex-col overflow-hidden rounded-3xl border border-zinc-800/80 bg-white shadow-[0_24px_60px_-20px_rgba(16,24,40,0.35)] animate-scale-in sm:inset-x-auto sm:right-6 sm:max-h-[min(62vh,500px)] sm:w-[380px]"
          >
            {/* Row 1: the title (never cut, even in Telugu) and close. Row 2: the two actions, half each */}
            <div className="space-y-2.5 border-b border-zinc-800/70 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-zinc-100">
                  <span className="min-w-0 break-words">{t("Notifications")}</span>
                  {unread > 0 && (
                    <span className="shrink-0 rounded-full bg-orange-500/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-orange-600">{unread}</span>
                  )}
                </h2>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t("Close")}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-zinc-950 hover:text-zinc-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              {(unread > 0 || items.length > 0) && (
                <div className="flex gap-2">
                  {unread > 0 && (
                    <button
                      type="button"
                      onClick={() => void markRead({ all: true })}
                      className="inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-orange-50 px-3 text-xs font-semibold text-[#b4412c] ring-1 ring-inset ring-orange-200 transition-colors hover:bg-orange-100"
                    >
                      <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Mark all read")}</span>
                    </button>
                  )}
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={clearAll}
                      aria-label={confirmClear ? t("Tap again to clear all") : t("Clear all")}
                      className={cn(
                        "inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-semibold ring-1 ring-inset transition-colors",
                        confirmClear ? "bg-red-600 text-white ring-red-600 hover:bg-red-700" : "bg-white text-zinc-300 ring-zinc-700 hover:bg-zinc-950"
                      )}
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> <span className="truncate">{confirmClear ? t("Clear all?") : t("Clear all")}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
            {push.state === "off" && (
              <div className="mx-3 mb-2 flex items-center gap-3 rounded-2xl border border-orange-500/20 bg-orange-500/[0.06] p-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-orange-500">
                  <Smartphone className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-200">{t("Get alerts on this device")}</span>
                <button
                  type="button"
                  onClick={() => void push.enable()}
                  disabled={push.busy}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f2492f] to-[#b82c18] px-4 text-xs font-semibold text-white shadow-[0_8px_18px_-10px_rgba(207,62,37,0.7)] disabled:opacity-60"
                >
                  {push.busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t("Turn on")}
                </button>
              </div>
            )}
            <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain transition-opacity duration-200", clearing && "opacity-0")}>
              {items.length === 0 ? (
                <div className="flex flex-col items-center px-6 py-10 text-center">
                  <IconBadge size="md" className="rounded-2xl">
                    <Bell className="h-5 w-5" />
                  </IconBadge>
                  <p className="mt-3 text-sm font-medium text-zinc-400">{t("You're all caught up")}</p>
                </div>
              ) : (
                <ul className="divide-y divide-zinc-800/60">
                  {items.slice(0, visible).map((n) => {
                    const Icon = iconFor(n);
                    const unreadNote = !n.readAt;
                    return (
                      <SwipeAway key={n.id} onGone={() => dismiss(n)}>
                        <button
                          type="button"
                          onClick={() => openNote(n)}
                          className={cn(
                            "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
                            unreadNote ? "bg-orange-500/[0.05] hover:bg-orange-500/10" : "hover:bg-zinc-950"
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl",
                              n.level === "URGENT" ? "bg-gradient-to-br from-[#f2492f] to-[#b82c18] text-white" : "bg-orange-500/10 text-orange-500"
                            )}
                          >
                            <Icon className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className={cn("truncate text-[13px]", unreadNote ? "font-semibold text-zinc-100" : "font-medium text-zinc-300")}>{t(n.title)}</span>
                              <span className="shrink-0 text-[11px] tabular-nums text-zinc-500">{ago(n.createdAt, now)}</span>
                            </span>
                            {n.body && <span className="block truncate text-xs leading-snug text-zinc-500">{noteBodyLabel(n.body, t)}</span>}
                          </span>
                          {unreadNote && <span className="h-2 w-2 shrink-0 rounded-full bg-orange-500" aria-label="Unread" />}
                        </button>
                      </SwipeAway>
                    );
                  })}
                </ul>
              )}
              {items.length > visible && (
                <div className="px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => setVisible((v) => v + PAGE)}
                    className="flex h-10 w-full items-center justify-center rounded-full text-sm font-semibold text-orange-600 transition-colors hover:bg-orange-500/[0.06]"
                  >
                    {t("Show more")} · {items.length - visible}
                  </button>
                </div>
              )}
            </div>
            {/* Test (every login except Security): arrives in 5 s — in the bell, and on the device if the portal is closed */}
            {showTest && (
              <div className="border-t border-zinc-800/70 px-3 py-2.5">
                <button
                  type="button"
                  disabled={testState === "sending"}
                  onClick={() => {
                    setTestState("sending");
                    void push.test().finally(() => setTestState("sent"));
                  }}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-orange-500/25 bg-orange-500/5 text-xs font-semibold text-orange-600 transition-colors hover:bg-orange-500/10 disabled:opacity-70"
                >
                  {testState === "sending" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  {testState === "idle" ? t("Send a test notification") : testState === "sending" ? t("Arrives in 5 seconds…") : t("Test sent")}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      {toast &&
        !open &&
        createPortal(
          <div className="fixed inset-x-3 top-[4.75rem] z-[75] flex justify-center sm:inset-x-auto sm:right-6 sm:w-[380px]" role="status" data-keep>
            <div className="flex w-full items-start gap-3 rounded-[22px] glass p-3.5 shadow-[0_24px_60px_-20px_rgba(16,24,40,0.4)] animate-slide-in">
              <button type="button" onClick={() => openNote(toast)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                <span
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl",
                    toast.level === "URGENT" ? "bg-gradient-to-br from-[#f2492f] to-[#b82c18] text-white" : "bg-orange-500/10 text-orange-500"
                  )}
                >
                  {(() => {
                    const Icon = iconFor(toast);
                    return <Icon className="h-[18px] w-[18px]" />;
                  })()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-zinc-100">{t(toast.title)}</span>
                  {toast.body && <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-zinc-500">{noteBodyLabel(toast.body, t)}</span>}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label={t("Close")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-950 hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>,
          document.body
        )}
      {/* iPhone / iPad: how to get alerts (once) */}
      <IphoneAlertsHint />
    </>
  );
}
