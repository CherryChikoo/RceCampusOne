import { flushSync } from "react-dom";

/**
 * Removes an element smoothly without making the page work hard on every frame:
 * 1. the element fades / slides out (opacity + transform only: done by the GPU);
 * 2. it is removed at once, and everything that was below it glides up into the
 *    free space (again transform only), instead of the page jumping.
 * Animating height (the old way) re-lays out the whole page each frame, which
 * stutters on phones under the frosted cards.
 */
export function collapseAway(
  el: HTMLElement | null,
  remove: () => void,
  opts: { out?: Keyframe; outMs?: number; skipOut?: boolean } = {}
) {
  if (!el || typeof window === "undefined" || typeof el.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    remove();
    return;
  }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    // What sits below (siblings first; if none, the parent's, a few levels up)
    let followers: HTMLElement[] = [];
    let level: HTMLElement | null = el;
    for (let i = 0; i < 4 && level && !followers.length; i++) {
      let n = level.nextElementSibling;
      while (n) {
        if (n instanceof HTMLElement && n.getClientRects().length) followers.push(n);
        n = n.nextElementSibling;
      }
      level = level.parentElement;
    }
    followers = followers.slice(0, 40);
    const before = followers.map((f) => f.getBoundingClientRect().top);
    flushSync(remove);
    followers.forEach((f, i) => {
      if (!f.isConnected) return;
      const shift = before[i] - f.getBoundingClientRect().top;
      if (Math.abs(shift) < 1) return;
      f.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], {
        duration: 240,
        easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
      });
    });
  };
  if (opts.skipOut) return finish();
  const out = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-6px) scale(0.98)", ...opts.out }], {
    duration: opts.outMs ?? 170,
    easing: "ease-in",
    fill: "forwards",
  });
  out.onfinish = finish;
  // Never left half-gone (e.g. a background tab pauses animations)
  window.setTimeout(finish, (opts.outMs ?? 170) + 400);
}
