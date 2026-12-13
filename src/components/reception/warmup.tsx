"use client";

/**
 * Reception only (mounted once by app/reception/layout.tsx), like Security's GateWarmup:
 * - keeps the live connection open, so cached sections are told when visitors change;
 * - once per app open, when the browser is idle, loads what each section opens with
 *   (Faculty visitors, Attended today, Today's visitors, Faculty page 1), so the first tap on a
 *   section shows it at once. No repeated requests: later loads only when something changed.
 */
import { useEffect } from "react";
import { useLiveTopics } from "@/lib/realtime/live";
import { prefetchGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";

/** Live topics of the Reception visitor screens (the same lists the screens use) */
export const RECEPTION_LIVE = ["reception", "visitors", "reg:ADMISSION"];

let warmed = false;

export function ReceptionWarmup() {
  useLiveTopics(RECEPTION_LIVE, () => {});

  useEffect(() => {
    if (warmed) return;
    const run = () => {
      if (warmed) return;
      warmed = true;
      prefetchGateData("reception-inside|", () => callGate("getReceptionInside", [""], 15_000), RECEPTION_LIVE);
      prefetchGateData("reception-attended|", () => callGate("getReceptionAttended", [""], 15_000), RECEPTION_LIVE);
      prefetchGateData("reception-visitors|", () => callGate("getReceptionVisitorsToday", [""], 15_000), RECEPTION_LIVE);
      prefetchGateData("reception-faculty||1|ALL||ALL", () => callGate("getReceptionFaculty", ["", 1, "ALL", "", "ALL"], 15_000), []);
    };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(run, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(run, 300);
    return () => clearTimeout(id);
  }, []);

  return null;
}
