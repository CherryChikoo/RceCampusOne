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
export function glideToListTop(): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  const el = document.querySelector<HTMLElement>("[data-list-top]");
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
