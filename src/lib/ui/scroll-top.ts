/**
 * Scrolls the page back to the top. Inside the portal the page scrolls in the
 * layout's own scroll area (marked data-page-scroll), not the window — so
 * window.scrollTo alone does nothing there.
 */
export function scrollPageToTop() {
  if (typeof document === "undefined") return;
  const area = document.querySelector<HTMLElement>("[data-page-scroll]");
  area?.scrollTo({ top: 0 });
  window.scrollTo({ top: 0 });
}

/**
 * Before a page change: the page glides smoothly up to the list's top (marked data-list-top,
 * else the page top), just under the floating top bar. Resolves when the glide has finished,
 * so the new rows appear only once the reader is at the top of the list.
 */
export function glideToListTop(anchor?: HTMLElement | null): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  const el = listFor(anchor);
  const area = pageArea();
  const scroller: HTMLElement | Window = area ?? window;
  const now = area ? area.scrollTop : window.scrollY;
  let top = 0;
  if (el && area) {
    const bar = parseFloat(getComputedStyle(area).getPropertyValue("--bar-top")) || 76;
    top = el.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - bar - 12;
  } else if (el) {
    top = window.scrollY + el.getBoundingClientRect().top - 88;
  }
  top = Math.max(0, top);
  // Already there (or the list top is further down): change at once
  if (Math.abs(now - top) < 6 || top > now) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      scroller.removeEventListener("scrollend", finish);
      resolve();
    };
    scroller.addEventListener("scrollend", finish, { once: true });
    // Browsers without "scrollend": a long glide is over well within this
    setTimeout(finish, 700);
    scroller.scrollTo({ top, behavior: "smooth" });
  });
}

/**
 * The list a pager belongs to: a marked list top near the pager, else the rows just before it,
 * else any marked list on the page, else the block that holds the pager and its rows.
 */
function listFor(anchor?: HTMLElement | null): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const host = anchor?.parentElement ?? null;
  return (
    host?.querySelector<HTMLElement>("[data-list-top]") ??
    listBefore(anchor) ??
    document.querySelector<HTMLElement>("[data-list-top]") ??
    host
  );
}

const EASE = "cubic-bezier(0.22, 0.61, 0.36, 1)";
/** Lists being held right now (a second page tap while one is loading replaces the hold) */
const holds = new WeakMap<HTMLElement, () => void>();

/**
 * Page change without a jump. Right before the new page is asked for, the list keeps its
 * current height (so nothing below it jumps while it loads or shows a shorter placeholder).
 * When the new rows have arrived (the list stopped changing and is no longer marked busy), the
 * rows fade in and the list glides to its new height instead of snapping. Gives up after 8 s.
 */
export function holdListForSwap(anchor?: HTMLElement | null) {
  const el = listFor(anchor);
  if (!el || typeof MutationObserver === "undefined") return;
  holds.get(el)?.();
  const start = el.offsetHeight;
  el.style.minHeight = `${start}px`;
  let settle: ReturnType<typeof setTimeout> | null = null;
  const busy = () => el.getAttribute("aria-busy") === "true" || !!el.querySelector('[aria-busy="true"]');
  const stop = () => {
    observer.disconnect();
    if (settle) clearTimeout(settle);
    clearTimeout(giveUp);
    holds.delete(el);
    el.style.minHeight = "";
  };
  const finish = () => {
    // A loading placeholder came in, not the rows: keep waiting
    if (busy()) return;
    stop();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const end = el.offsetHeight;
    el.animate([{ opacity: 0.35, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: EASE });
    if (Math.abs(end - start) > 8) {
      el.animate([{ height: `${start}px`, overflow: "hidden" }, { height: `${end}px`, overflow: "hidden" }], { duration: 280, easing: EASE });
    }
  };
  const observer = new MutationObserver((records) => {
    if (!records.some((r) => r.type === "childList" || r.type === "characterData" || r.attributeName === "aria-busy")) return;
    if (settle) clearTimeout(settle);
    settle = setTimeout(finish, 90);
  });
  observer.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-busy"] });
  const giveUp = setTimeout(stop, 8000);
  holds.set(el, stop);
}

/** The rows shown just before a pager: its nearest visible earlier sibling (a phone-only or desktop-only copy that is hidden is skipped) */
function listBefore(anchor?: HTMLElement | null): HTMLElement | null {
  let el = anchor?.previousElementSibling as HTMLElement | null;
  while (el && el.getClientRects().length === 0) el = el.previousElementSibling as HTMLElement | null;
  return el;
}

/** The portal's page scroll area (or the window) */
function pageArea() {
  return typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-page-scroll]");
}

/**
 * Phones / tablets: a search box tapped further down the page moves up to the top of the page
 * area once the keyboard is out, so the results show between the box and the keyboard
 * (no scrolling by hand to see them).
 */
export function liftToTop(el: HTMLElement) {
  if (typeof window === "undefined" || !window.matchMedia("(pointer: coarse)").matches) return;
  setTimeout(() => {
    if (document.activeElement !== el || el.closest("[role=dialog], [role=alertdialog]")) return;
    const area = pageArea();
    if (area && area.contains(el)) {
      // Stop just under the floating top bar (it covers the top of the page area)
      const bar = parseFloat(getComputedStyle(area).getPropertyValue("--bar-top")) || 76;
      const top = el.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - bar - 12;
      area.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    } else {
      // Pages that scroll the window (students): under their fixed top bar too
      const top = window.scrollY + el.getBoundingClientRect().top - 88;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    }
  }, 300);
}

/** Where the page is scrolled now, and a function that puts it back there */
export function rememberScroll(): () => void {
  const area = pageArea();
  const top = area ? area.scrollTop : typeof window === "undefined" ? 0 : window.scrollY;
  return () => {
    const a = pageArea();
    if (a) a.scrollTop = top;
    else window.scrollTo({ top });
  };
}

/**
 * After a filter tap (All dates, a new date): if the records start low on the screen, the page
 * glides down a little so they come into view (never a jump, never upwards).
 */
export function revealBelow(el: HTMLElement | null) {
  if (!el || typeof window === "undefined") return;
  setTimeout(() => {
    const area = pageArea();

    const viewTop = area ? area.getBoundingClientRect().top : 0;
    const viewH = area ? area.clientHeight : window.innerHeight;
    const below = el.getBoundingClientRect().bottom - viewTop;
    // Records already start in the top half: leave the page alone
    if (below < viewH * 0.45) return;
    const by = Math.min(below - viewH * 0.25, viewH * 0.5);
    if (by <= 8) return;
    (area ?? window).scrollBy({ top: by, behavior: "smooth" });

  }, 80);
}
