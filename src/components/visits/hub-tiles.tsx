"use client";

/**
 * The 4-button screens of the Visitors Book and the Admission Book (Security):
 * At the gate · Type it myself · Inside now · Old records, plus the round QR
 * button by the title (the check-in QR in a pop-up). Each button opens its
 * screen in place (`?view=…`, no server round trip), and every screen has the
 * same header (HubScreenHeader: round "←", title, count) to come back.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Loader2, QrCode, type LucideIcon } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { scrollPageToTop } from "@/lib/ui/scroll-top";
import { useSecurityLook } from "@/lib/ui/security-look";
import { cn } from "@/lib/utils";
import type { Translate } from "@/lib/i18n";
import type { CheckInRegister } from "./arrival-alert";
import { loadQrLib, warmCheckInQr } from "./checkin-qr-cache";

export type HubTile = {
  key: string;
  icon: LucideIcon;
  /** 2–3 words */
  title: string;
  /** One short line under the title */
  hint: string;
  /** Live count in a pill next to the title (e.g. Inside now 4); hidden when null / undefined */
  count?: number | null;
  /** The main button (At the gate): coral */
  primary?: boolean;
  onClick: () => void;
};

/**
 * The page's first box on the 4-button screens and their screens: when a link
 * opens the page (menu, "Open now" banner), the router scrolls this box into
 * view; the margin keeps it, with its Back button, below the floating top bar.
 */
export const HUB_PAGE_TOP = "scroll-mt-[calc(var(--bar-top,4.75rem)_+_1.25rem)]";

/** One colour per button (in order): the icon and the count use it; the card stays white */
const TILE_TONES = [
  { icon: "bg-orange-600", count: "bg-orange-600", ring: "border-orange-500 bg-orange-50" },
  { icon: "bg-sky-600", count: "bg-sky-600", ring: "border-sky-500 bg-sky-50" },
  { icon: "bg-emerald-600", count: "bg-emerald-600", ring: "border-emerald-500 bg-emerald-50" },
  { icon: "bg-purple-600", count: "bg-purple-600", ring: "border-purple-500 bg-purple-50" },
];

/**
 * Big buttons in a 2 × 2 grid at every width (phones too), all alike: a white
 * card, its own coloured icon on the left and the count on the right, the
 * title on one line under them. The main button (Waiting) lights up in its
 * colour only while someone is waiting.
 */
/** Other logins: the same buttons in the portal's premium look (gradient icon, soft card) */
const PREMIUM_TONES = [
  "bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[0_8px_16px_-10px_rgba(210,52,32,0.75)]",
  "bg-gradient-to-b from-[#38bdf8] to-[#0284c7] shadow-[0_8px_16px_-10px_rgba(2,132,199,0.7)]",
  "bg-gradient-to-b from-[#34d399] to-[#059669] shadow-[0_8px_16px_-10px_rgba(5,150,105,0.7)]",
  "bg-gradient-to-b from-[#c084fc] to-[#9333ea] shadow-[0_8px_16px_-10px_rgba(147,51,234,0.7)]",
];

function PremiumHubTiles({ tiles }: { tiles: HubTile[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
      {tiles.map((tile, i) => {
        const Icon = tile.icon;
        const hasCount = tile.count !== null && tile.count !== undefined;
        const lit = !!tile.primary && !!tile.count;
        return (
          <button
            key={tile.key}
            type="button"
            onClick={tile.onClick}
            className={cn(
              "group flex w-full min-w-0 items-center gap-4 rounded-3xl border bg-white p-4 text-left shadow-card transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-orange-500/30 hover:shadow-[0_18px_34px_-24px_rgba(207,62,37,0.55)] active:translate-y-0 active:scale-[0.99] sm:p-5",
              lit ? "border-orange-500/40" : "border-zinc-800/80"
            )}
          >
            <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white", PREMIUM_TONES[i % PREMIUM_TONES.length])}>
              <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-semibold text-zinc-100">{tile.title}</span>
              {tile.hint && <span className="mt-0.5 block truncate text-xs text-zinc-500">{tile.hint}</span>}
            </span>
            {hasCount && (
              <span className={cn("shrink-0 text-2xl font-light tabular-nums", tile.count ? "text-zinc-100" : "text-zinc-500")}>{tile.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function HubTiles({ tiles }: { tiles: HubTile[] }) {
  const security = useSecurityLook();
  if (!security) return <PremiumHubTiles tiles={tiles} />;
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5">
      {tiles.map((tile, i) => {
        const Icon = tile.icon;
        const hasCount = tile.count !== null && tile.count !== undefined;
        const tone = TILE_TONES[i % TILE_TONES.length];
        // Highlighted only when there is something to do (e.g. visitors waiting)
        const lit = !!tile.primary && !!tile.count;
        return (
          <button
            key={tile.key}
            type="button"
            onClick={tile.onClick}
            className={cn(
              "flex h-full min-h-[8.5rem] w-full min-w-0 flex-col items-stretch justify-between gap-3 rounded-3xl border-2 p-4 text-left text-zinc-100 shadow-card transition-[background-color,transform,border-color] active:scale-[0.98] sm:min-h-[11rem] sm:p-6 lg:min-h-[12rem]",
              lit ? tone.ring : "border-orange-500/60 bg-zinc-900 hover:border-orange-500"
            )}
          >
            {/* Top line: the icon, and the count on the right */}
            <span className="flex w-full items-center justify-between gap-2">
              <span
                className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white sm:h-14 sm:w-14", tone.icon)}
              >
                <Icon className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true" />
              </span>
              {hasCount && (
                <span
                  className={cn(
                    "flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full px-2.5 text-base font-bold tabular-nums sm:h-10 sm:min-w-10 sm:text-lg",
                    tile.count ? cn(tone.count, "text-white") : "border-[1.5px] border-zinc-700 bg-zinc-950 text-zinc-400"
                  )}
                >
                  {tile.count}
                </span>
              )}
            </span>
            {/* Just the title: one line, large (no second line under it) */}
            <span className="block w-full min-w-0 text-balance break-words text-xl font-bold leading-tight [hyphens:manual] sm:text-2xl lg:text-[1.75rem]">{tile.title}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The round QR button next to the page title (same as the registers list's):
 * opens the check-in QR pop-up. Touching it gets the QR ready while the tap
 * completes (no request when one is already kept in this tab, see
 * checkin-qr-cache.ts); the QR drawing code loads with the buttons (a file, no
 * server call).
 */
export function HubQrButton({ onClick, label, register }: { onClick: () => void; label: string; register: CheckInRegister }) {
  const t = useT();
  useEffect(() => {
    void loadQrLib().catch(() => {});
  }, []);
  const warm = () => warmCheckInQr(register);
  return (
    <button
      type="button"
      onPointerDown={warm}
      onFocus={warm}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="ml-auto inline-flex h-14 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border-2 border-zinc-700 bg-zinc-900 pl-2 pr-4 text-lg font-bold min-[420px]:gap-2.5 min-[420px]:pr-5 text-zinc-100 shadow-card transition-[background-color,transform] hover:bg-zinc-950 active:scale-95"
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-zinc-100 text-white">
        <QrCode className="h-5 w-5" aria-hidden="true" />
      </span>
      {/* Small phones: just "QR", so the page name next to it is never cut */}
      <span className="max-[419px]:hidden">{t("Show QR")}</span>
      <span className="min-[420px]:hidden">QR</span>
    </button>
  );
}

/**
 * The round "←" back to the 4 buttons (same place on every screen): an arrow
 * only, so the title beside it keeps the room (the label is read aloud).
 */
export function HubBackButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const t = useT();
  const security = useSecurityLook();
  if (!security) {
    // Other logins: the portal's back pill (white, coral arrow button)
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "group inline-flex h-11 w-fit shrink-0 items-center gap-2.5 rounded-full border border-orange-500/15 bg-white py-1 pl-1 pr-5 text-sm font-semibold text-zinc-100 shadow-[0_10px_24px_-18px_rgba(207,62,37,0.55),0_1px_2px_rgba(16,24,40,0.05)] transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-px hover:border-orange-500/35 active:translate-y-0 active:scale-[0.98]",
          className
        )}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_12px_-6px_rgba(210,52,32,0.7)] transition-transform duration-200 group-hover:-translate-x-0.5">
          <ArrowLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
        </span>
        {t("Back")}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group inline-flex h-14 w-fit shrink-0 items-center gap-3 rounded-full border-2 border-zinc-700 bg-zinc-900 pl-2 pr-6 text-lg font-bold text-zinc-100 shadow-card transition-[background-color,transform] hover:bg-zinc-950 active:scale-[0.98]",
        className
      )}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-600 text-white transition-transform group-hover:-translate-x-0.5">
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
      </span>
      {t("Go Back")}
    </button>
  );
}

/**
 * The heading of every screen behind the buttons: "←", the title with its live
 * count (and a small spinner while it refreshes), one muted line under it.
 */
export function HubScreenHeader({
  onBack,
  title,
  subtitle,
  count,
  busy = false,
}: {
  onBack: () => void;
  title: string;
  subtitle?: string;
  /** Pill next to the title; hidden when 0 / unknown (the list says "nobody") */
  count?: number | null;
  /** A small spinner while the list refreshes */
  busy?: boolean;
}) {
  const security = useSecurityLook();
  if (!security) {
    // Other logins: light page title as on every portal page, with a soft count pill
    return (
      <header className="space-y-3">
        <HubBackButton onClick={onBack} />
        <div className="flex min-w-0 items-end gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="min-w-0 truncate text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">
              {title}
              {busy && <Loader2 className="ml-2 inline-block h-4 w-4 animate-spin align-middle text-zinc-500" aria-hidden="true" />}
            </h1>
            {subtitle && <p className="mt-1 truncate text-sm text-zinc-500">{subtitle}</p>}
          </div>
          {!!count && (
            <span className="inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-orange-50 px-3 text-sm font-semibold tabular-nums text-[#b4412c] ring-1 ring-inset ring-orange-200">
              {count}
            </span>
          )}
        </div>
      </header>
    );
  }
  return (
    <header className="space-y-3">
      <HubBackButton onClick={onBack} />
      <div className="flex min-w-0 items-center gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="min-w-0 truncate text-xl font-bold leading-tight tracking-tight text-zinc-100 sm:text-2xl">
          {title}
          {busy && <Loader2 className="ml-2 inline-block h-4 w-4 animate-spin align-middle text-zinc-500" aria-hidden="true" />}
        </h1>
      </div>
      {/* The count in its own spot on the right: never drops onto a line of its own */}
      {!!count && (
        <span className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-orange-600 px-2.5 text-base font-semibold tabular-nums text-white">
          {count}
        </span>
      )}
      </div>
    </header>
  );
}

/**
 * Which screen is open: `?view=<one of views>`, else the buttons ("hub").
 * go() opens a screen without a server round trip (the phone's Back button
 * returns to the buttons); back() is the round "←" of HubScreenHeader.
 */
export function useHubView<V extends string>(views: readonly V[]) {
  const params = useSearchParams();
  const raw = params.get("view");
  const view: V | "hub" = raw && (views as readonly string[]).includes(raw) ? (raw as V) : "hub";
  // The screen opened from the buttons on this page (so Back returns to them).
  // A link that opens another screen (the "Open now" banner) makes it stale.
  const pushed = useRef<string | null>(null);
  // Opened from a link: the router scrolls the page under the floating top bar
  // (back button and title hidden). Show it from the very top instead, once the
  // router has finished its own scroll (two frames later).
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => scrollPageToTop());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  useEffect(() => {
    const onPop = () => {
      pushed.current = null;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = useCallback((next: V | "hub", opts?: { replace?: boolean }) => {
    const url = next === "hub" ? window.location.pathname : `${window.location.pathname}?view=${next}`;
    if (opts?.replace) {
      window.history.replaceState(null, "", url);
      // Still one entry above the buttons (e.g. the form replaced by Inside now)
      if (pushed.current) pushed.current = next === "hub" ? null : next;
    } else {
      window.history.pushState(null, "", url);
      pushed.current = next === "hub" ? null : next;
    }
    scrollPageToTop();
  }, []);
  const back = useCallback(() => {
    if (pushed.current && pushed.current === new URLSearchParams(window.location.search).get("view")) {
      pushed.current = null;
      window.history.back();
    } else {
      // Opened by a link (menu, Registers list): no history entry of ours to go back to
      window.history.replaceState(null, "", window.location.pathname);
    }
    scrollPageToTop();
  }, []);
  return { view, go, back };
}

/** The current time, moved on once a minute while `enabled` (labels like "Inside 2 h 10 min"; no requests). */
export function useMinuteClock(enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 60_000);
    // A phone waking up shows the right time at once
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  return now;
}

/** "Inside 2 h 10 min" since `since` (ISO / Date); null when unknown. */
export function insideForLabel(t: Translate, since: string | Date | null | undefined, now: number): string | null {
  if (!since) return null;
  const start = new Date(since).getTime();
  if (!Number.isFinite(start)) return null;
  const mins = Math.max(0, Math.floor((now - start) / 60_000));
  if (mins < 1) return t("Inside less than a minute");
  if (mins < 60) return t("Inside {m} min", { m: mins });
  const h = Math.floor(mins / 60);
  if (h < 24) return t("Inside {h} h {m} min", { h, m: mins % 60 });
  return t("Inside {d} d {h} h", { d: Math.floor(h / 24), h: h % 24 });
}
