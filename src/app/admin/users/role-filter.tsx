"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export const ROLE_TAB_LABEL: Record<string, string> = {
  STUDENT: "Students",
  FACULTY: "Faculty",
  FACULTY_ADMIN: "HOD",
  DIRECTOR: "Director",
  DEAN: "Dean",
  WARDEN: "Wardens",
  SECURITY: "Security",
  GUARD_SUPERVISOR: "Security Supervisors",
  SECURITY_SUPERVISOR: "Campus Supervisors",
  RECEPTION: "Reception",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineers",
  CIVIL_SUPERVISOR: "Civil Supervisors",
  ADMIN: "Admins",
};

const EDGE = 44; // keep the chosen pill clear of the arrow buttons

/**
 * Which login type the list shows. Phones: one line of pills; tablets and up: every pill, wrapping.
 * When the line is longer than the screen it moves with a finger swipe, the mouse wheel,
 * click-and-drag, the arrow buttons at its ends, or ← → keys — not only touch screens.
 */
export function RoleFilter({
  roles,
  value,
  onChange,
  onWarm,
}: {
  roles: string[];
  value: string;
  onChange: (role: string) => void;
  onWarm?: (role: string) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const [more, setMore] = useState({ left: false, right: false });

  /** Is there more of the line to the left / right? (arrow buttons show only then) */
  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = max > 2 && el.scrollLeft > 2;
    const right = max > 2 && el.scrollLeft < max - 2;
    setMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  /** Scroll the line (not the page) just enough to show this pill */
  const reveal = useCallback((btn: HTMLElement, smooth = true) => {
    const el = track.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const l = btn.offsetLeft;
    const r = l + btn.offsetWidth;
    const behavior: ScrollBehavior = smooth ? "smooth" : "auto";
    if (l < el.scrollLeft + EDGE) el.scrollTo({ left: l - EDGE, behavior });
    else if (r > el.scrollLeft + el.clientWidth - EDGE) el.scrollTo({ left: r - el.clientWidth + EDGE, behavior });
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // Mouse wheel: up/down moves the line sideways; at either end the page scrolls as usual
    const onWheel = (e: WheelEvent) => {
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 2 || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [measure]);

  // The chosen type is always in view (e.g. after picking it, or on first load)
  useEffect(() => {
    const btn = track.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (btn) reveal(btn, false);
  }, [value, reveal]);

  function page(dir: 1 | -1) {
    const el = track.current;
    if (el) el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.7), behavior: "smooth" });
  }

  /** ← → Home End move between types (Enter / Space picks one) */
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(track.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    const at = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    let next = at;
    if (e.key === "ArrowRight") next = Math.min(tabs.length - 1, at + 1);
    else if (e.key === "ArrowLeft") next = Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    else return;
    e.preventDefault();
    tabs[next].focus({ preventScroll: true });
    reveal(tabs[next]);
  }

  return (
    <div className="relative min-w-0">
      <div
        ref={track}
        role="tablist"
        aria-label="Filter users by role"
        onScroll={measure}
        onKeyDown={onKeyDown}
        // Mouse: press and drag the line sideways (a drag never counts as a click on a pill)
        onPointerDown={(e) => {
          const el = track.current;
          if (e.pointerType !== "mouse" || e.button !== 0 || !el || el.scrollWidth - el.clientWidth <= 2) return;
          drag.current = { x: e.clientX, left: el.scrollLeft, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const el = track.current;
          if (!d || !el) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) < 6) return;
          if (!d.moved) {
            d.moved = true;
            el.setPointerCapture(e.pointerId);
          }
          el.scrollLeft = d.left - dx;
        }}
        onPointerUp={() => {
          if (!drag.current?.moved) drag.current = null;
          else setTimeout(() => (drag.current = null), 0);
        }}
        onPointerCancel={() => (drag.current = null)}
        onClickCapture={(e) => {
          if (drag.current?.moved) {
            e.preventDefault();
            e.stopPropagation();
          }
          drag.current = null;
        }}
        className="relative -mx-3 -my-1.5 flex min-w-0 gap-2 overflow-x-auto px-3 py-1.5 scrollbar-none select-none sm:mx-0 sm:my-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:py-0"
      >
        {roles.map((tabRole) => {
          const selected = value === tabRole;
          // The tapped tab is the chosen one at once; its list (usually fetched on hover) fades in below
          const warm = () => onWarm?.(tabRole);
          return (
            <button
              key={tabRole}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onPointerEnter={warm}
              onPointerDown={warm}
              onFocus={warm}
              onClick={() => onChange(tabRole)}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-[background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-orange-500/25 ${
                selected
                  ? "border border-transparent bg-gradient-to-b bg-origin-border from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_20px_-12px_rgba(207,62,37,0.7)]"
                  : "border border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40 hover:text-orange-600"
              }`}
            >
              {ROLE_TAB_LABEL[tabRole] ?? `${tabRole.charAt(0)}${tabRole.slice(1).toLowerCase().replace(/_/g, " ")}s`}
            </button>
          );
        })}
      </div>

      {/* Arrow buttons at the ends: only with a mouse / trackpad and only when more is hidden that way */}
      {more.left && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show earlier types"
          onClick={() => page(-1)}
          className="absolute -left-1 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-800 bg-white/95 text-zinc-200 shadow-[0_6px_16px_-6px_rgba(0,0,0,0.25)] backdrop-blur transition-colors hover:border-orange-500/40 hover:text-orange-600 [@media(pointer:fine)]:flex"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {more.right && (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show more types"
          onClick={() => page(1)}
          className="absolute -right-1 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-800 bg-white/95 text-zinc-200 shadow-[0_6px_16px_-6px_rgba(0,0,0,0.25)] backdrop-blur transition-colors hover:border-orange-500/40 hover:text-orange-600 [@media(pointer:fine)]:flex"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
