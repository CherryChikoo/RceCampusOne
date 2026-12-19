"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

/**
 * Wide tables, every login, mouse + keyboard screens: sideways scrolling made easy.
 * - Round ‹ › buttons on the table's left / right edge (only where there is more to see)
 * - A scroll bar pinned to the bottom of the screen while the table's own bar is below it
 *   (a long list used to hide its only sideways bar at the very end); the mouse wheel over it scrolls sideways
 * - Press and drag the table left / right (a click that did not move still opens the row)
 * Phones and tablets keep their natural swipe (nothing here runs on touch screens).
 */

type Box = {
  left: number;
  width: number;
  mid: number;
  atStart: boolean;
  atEnd: boolean;
  scrollWidth: number;
  showBar: boolean;
};

const MARK = "data-scroll-assist";
const INTERACTIVE = "input, textarea, select, button, a, label, summary, [contenteditable], [role='button'], [role='switch'], [role='checkbox'], [draggable='true']";

/** The sideways-scrolling box around a table under this element, if it really overflows */
function wideTableOf(start: EventTarget | null): HTMLElement | null {
  let el = start instanceof Element ? (start as HTMLElement) : null;
  for (; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 2) {
      const ox = getComputedStyle(el).overflowX;
      if ((ox === "auto" || ox === "scroll") && el.querySelector("table")) return el;
    }
  }
  return null;
}

const inAssist = (t: EventTarget | null) => t instanceof Element && !!t.closest(`[${MARK}]`);

export function TableScrollAssist() {
  const [enabled, setEnabled] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const activeRef = useRef<HTMLElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const frame = useRef(0);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncing = useRef(false);

  // Only mouse / trackpad screens
  useEffect(() => {
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const set = () => setEnabled(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);

  const measure = useCallback(() => {
    frame.current = 0;
    const el = activeRef.current;
    if (!el || !el.isConnected || el.scrollWidth <= el.clientWidth + 2) {
      setBox(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, vh);
    if (bottom - top < 48) {
      setBox(null);
      return;
    }
    const next: Box = {
      left: r.left + el.clientLeft,
      width: el.clientWidth,
      mid: (top + bottom) / 2,
      atStart: el.scrollLeft <= 1,
      atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
      scrollWidth: el.scrollWidth,
      // The table's own bar is off the bottom of the screen
      showBar: r.bottom > vh + 2 && r.top < vh - 80,
    };
    setBox((b) =>
      b && b.left === next.left && b.width === next.width && b.mid === next.mid && b.atStart === next.atStart && b.atEnd === next.atEnd && b.scrollWidth === next.scrollWidth && b.showBar === next.showBar
        ? b
        : next,
    );
    const bar = barRef.current;
    if (bar && Math.abs(bar.scrollLeft - el.scrollLeft) > 1) {
      syncing.current = true;
      bar.scrollLeft = el.scrollLeft;
    }
  }, []);

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(measure);
  }, [measure]);

  const activate = useCallback(
    (el: HTMLElement | null) => {
      if (leaveTimer.current) {
        clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
      }
      if (activeRef.current === el) return;
      activeRef.current?.removeEventListener("scroll", schedule);
      activeRef.current = el;
      el?.addEventListener("scroll", schedule, { passive: true });
      schedule();
    },
    [schedule],
  );

  // Which table the mouse is over
  useEffect(() => {
    if (!enabled) return;
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      if (inAssist(e.target)) {
        if (leaveTimer.current) clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
        return;
      }
      // Still inside the table already helped: no layout reads at all
      const cur = activeRef.current;
      if (cur && e.target instanceof Node && cur.contains(e.target)) {
        if (leaveTimer.current) clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
        return;
      }
      const el = wideTableOf(e.target);
      if (el) activate(el);
      else if (activeRef.current && !leaveTimer.current) leaveTimer.current = setTimeout(() => activate(null), 250);
    };
    const onMove = () => activeRef.current && schedule();
    document.addEventListener("pointerover", onOver, { passive: true });
    window.addEventListener("scroll", onMove, { passive: true, capture: true });
    window.addEventListener("resize", onMove, { passive: true });
    return () => {
      document.removeEventListener("pointerover", onOver);
      window.removeEventListener("scroll", onMove, { capture: true });
      window.removeEventListener("resize", onMove);
      activate(null);
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [enabled, activate, schedule]);

  // Press and drag a table sideways
  useEffect(() => {
    if (!enabled) return;
    let drag: { el: HTMLElement; x: number; y: number; start: number; moved: boolean; id: number } | null = null;
    const end = () => {
      if (!drag) return;
      if (drag.moved) {
        document.documentElement.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
        // The click that ends a drag does not open the row under it
        const stop = (ev: MouseEvent) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        window.addEventListener("click", stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
      }
      drag = null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || t.closest(INTERACTIVE) || inAssist(t)) return;
      const el = wideTableOf(t);
      if (!el) return;
      drag = { el, x: e.clientX, y: e.clientY, start: el.scrollLeft, moved: false, id: e.pointerId };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
        drag.moved = true;
        window.getSelection()?.removeAllRanges();
        document.documentElement.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      drag.el.scrollLeft = drag.start - dx;
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", end);
      document.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      end();
    };
  }, [enabled]);

  // The wheel over the pinned bar scrolls the table sideways
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const onWheel = (e: WheelEvent) => {
      const el = activeRef.current;
      if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    bar.addEventListener("wheel", onWheel, { passive: false });
    return () => bar.removeEventListener("wheel", onWheel);
  }, [box?.showBar]);

  if (!enabled || !box) return null;

  const step = (dir: 1 | -1) => {
    const el = activeRef.current;
    if (el) el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.7), behavior: "smooth" });
  };
  const arrow =
    "fixed z-40 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-700 bg-white/90 text-zinc-200 shadow-[0_8px_22px_-10px_rgba(16,24,40,0.45)] backdrop-blur-md transition-[color,background-color,transform] hover:bg-white hover:text-orange-600 active:scale-95";

  return (
    <>
      {!box.atStart && (
        <button type="button" {...{ [MARK]: "" }} onClick={() => step(-1)} aria-label="Scroll left" title="Scroll left" className={arrow} style={{ left: box.left + 10, top: box.mid }}>
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
      {!box.atEnd && (
        <button type="button" {...{ [MARK]: "" }} onClick={() => step(1)} aria-label="Scroll right" title="Scroll right" className={arrow} style={{ left: box.left + box.width - 54, top: box.mid }}>
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
      {box.showBar && (
        <div
          {...{ [MARK]: "" }}
          ref={barRef}
          aria-hidden="true"
          onScroll={(e) => {
            if (syncing.current) {
              syncing.current = false;
              return;
            }
            const el = activeRef.current;
            if (el) el.scrollLeft = e.currentTarget.scrollLeft;
          }}
          className="fixed bottom-2 z-40 overflow-x-auto overflow-y-hidden rounded-full border border-zinc-800 bg-white/85 py-1 shadow-[0_6px_18px_-10px_rgba(16,24,40,0.45)] backdrop-blur-md [scrollbar-color:rgba(255,99,74,0.8)_transparent]"
          style={{ left: box.left, width: box.width }}
        >
          <div style={{ width: box.scrollWidth, height: 1 }} />
        </div>
      )}
    </>
  );
}
