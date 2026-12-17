"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Server stamps of pages already shown in this tab */
const shown = new Set<number>();

/**
 * Pages are kept in the browser for a few minutes so going back to a section is instant.
 * A page whose details come from the server (a person's history, settings, timings) would then
 * show what it said when first opened. Opened again from that kept copy (same server stamp),
 * it shows at once and quietly reloads the details, so changes made by others (or on another
 * device) show straight away. A freshly loaded page is left alone: no second load.
 * (Compares stamps, not clocks: a phone's clock being off does not matter.)
 */
export function FreshOnReturn({ at }: { at: number }) {
  const router = useRouter();
  useEffect(() => {
    if (shown.has(at)) router.refresh();
    else shown.add(at);
  }, [at, router]);
  return null;
}

/** When the server made this page (passed to FreshOnReturn) */
export function renderedAt(): number {
  return Date.now();
}
