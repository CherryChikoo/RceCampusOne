"use client";

/** VIP screens: IST times and a clock that moves once a minute (paused while the screen is hidden). */
import { useEffect, useState } from "react";

const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const DAY_KEY = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Kolkata" });

/** "10:30 AM" */
export const vipTime = (iso: string) => TIME.format(new Date(iso)).toUpperCase();

/** "Today, 10:30 AM" · "Tomorrow, 9:00 AM" · "Yesterday, 4:15 PM" · "14 Dec, 11:00 AM" */
export function vipWhen(iso: string, t: (s: string) => string = (s) => s): string {
  const d = new Date(iso);
  const key = DAY_KEY.format(d);
  const now = Date.now();
  const label =
    key === DAY_KEY.format(now) ? "Today" : key === DAY_KEY.format(now + 86_400_000) ? "Tomorrow" : key === DAY_KEY.format(now - 86_400_000) ? "Yesterday" : DAY.format(d);
  return `${t(label)}, ${vipTime(iso)}`;
}

/** "Today, 10:00 AM – 11:00 AM", or with the end day when it ends on another day */
export function vipRange(startIso: string, endMs: number, t: (s: string) => string = (s) => s): string {
  const endIso = new Date(endMs).toISOString();
  const same = DAY_KEY.format(new Date(startIso)) === DAY_KEY.format(new Date(endMs));
  return `${vipWhen(startIso, t)} – ${same ? vipTime(endIso) : vipWhen(endIso, t)}`;
}

/** Now, moved on every minute (so "Expected" turns "Inside", "Inside" turns "Over time") */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      setNow(Date.now());
      // Next minute boundary; nothing runs while the screen is hidden
      id = setTimeout(() => !document.hidden && tick(), 60_000 - (Date.now() % 60_000) + 50);
    };
    const onShow = () => {
      if (document.hidden) return;
      clearTimeout(id);
      tick();
    };
    tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearTimeout(id);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);
  return now;
}
