"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Delete, Loader2, Lock, ShieldAlert, Users, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { hardNavigate } from "@/stores/app-store";
import { resetActivity } from "@/lib/signed-out";
import { timeoutSignal } from "@/lib/timeout-signal";
import { currentShift } from "@/lib/gate-shifts";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/ui/icon-badge";

type Card = { id: string; name: string; rank: string; avatar: string | null };
type CardsData = { gate: string; shift: string; planned: boolean; onDuty: Card[]; all: Card[] };

const PAGE = "relative min-h-[100dvh] bg-[#f2f2f3] px-4 py-6 sm:px-8 sm:py-8";
const CORAL = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_22px_-12px_rgba(207,62,37,0.75)]";

/** Any other browser: no names, no PIN pad */
export function GateNotSetUp() {
  const t = useT();
  return (
    <div className={cn(PAGE, "flex items-center justify-center")}>
      <div className="w-full max-w-md rounded-[28px] border border-[#ececee] bg-white p-8 text-center shadow-[0_24px_60px_-28px_rgba(16,24,40,0.18)]">
        <IconBadge size="xl" className="mx-auto">
          <ShieldAlert className="h-8 w-8" />
        </IconBadge>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-100">{t("This tablet is not set up for the gate")}</h1>
        <Link href="/login?email=1" className={cn("mt-7 flex h-14 w-full items-center justify-center rounded-2xl text-lg font-medium", CORAL)}>
          {t("Sign in")}
        </Link>
      </div>
    </div>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function Face({ card, size }: { card: Card; size: string }) {
  return card.avatar ? (
    <img src={card.avatar} alt="" className={cn("block shrink-0 rounded-full object-cover ring-4 ring-white shadow-[0_8px_18px_-10px_rgba(207,62,37,0.6)]", size)} />
  ) : (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full text-2xl font-semibold ring-4 ring-white", CORAL, size)} aria-hidden="true">
      {initials(card.name)}
    </span>
  );
}

export function GateLogin({ gate, initial = null }: { gate: string; initial?: CardsData | null }) {
  const t = useT();
  // The cards come with the page: shown at once (fetched again only when the shift changes or after a failure)
  const [data, setData] = useState<CardsData | null>(initial);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<Card | null>(null);
  const [now, setNow] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/gate-login/cards", { credentials: "include", cache: "no-store", signal: timeoutSignal(15_000) });
      if (res.status === 403) {
        window.location.reload();
        return;
      }
      if (!res.ok) throw new Error("load");
      setData((await res.json()) as CardsData);
    } catch {
      setFailed(true);
    }
  }, []);

  // One request on opening; the clock is local (no polling). When the shift changes, the cards load again once.
  useEffect(() => {
    if (!initial) void load();
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, [load, initial]);
  const shiftNow = now ? currentShift(now).shift : null;
  useEffect(() => {
    if (data && shiftNow && data.shift !== shiftNow) void load();
  }, [shiftNow, data, load]);

  const cards = data ? (showAll ? data.all : data.onDuty) : [];
  const time = now ? now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "";
  const canShowAll = !!data && data.planned && data.all.length > data.onDuty.length;

  return (
    <div className={PAGE}>
      <div className="mx-auto max-w-5xl">
        <header className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <Image src="/brand/logo-full.webp" alt="" width={900} height={192} priority sizes="240px" className="h-auto w-48 sm:w-60" />
            <h1 className="mt-4 truncate text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">{gate}</h1>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-3xl font-light tabular-nums text-zinc-100 sm:text-4xl">{time}</p>
            {(shiftNow ?? data?.shift) && (
              <span className={cn("mt-2 inline-flex h-10 items-center rounded-full px-5 text-base font-semibold", CORAL)}>
                {t("Shift")} {shiftNow ?? data?.shift}
              </span>
            )}
          </div>
        </header>

        <h2 className="mt-8 text-xl font-medium text-zinc-100 sm:text-2xl">{t("Tap your name")}</h2>

        {failed ? (
          <div className="mt-5 rounded-3xl border border-[#ececee] bg-white p-8 text-center">
            <p className="text-lg font-medium text-zinc-100">{t("Could not load. Check the connection and try again.")}</p>
            <button type="button" onClick={() => void load()} className={cn("mt-5 h-14 rounded-2xl px-10 text-lg font-medium", CORAL)}>
              {t("Try again")}
            </button>
          </div>
        ) : !data ? (
          <div className="mt-16 flex justify-center">
            <Loader2 className="h-10 w-10 animate-spin text-orange-500" aria-label={t("Loading…")} />
          </div>
        ) : cards.length === 0 ? (
          <p className="mt-10 text-center text-lg text-zinc-400">{t("No guards found for this gate")}</p>
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
            {cards.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setPicked(c)}
                className="flex min-h-[176px] flex-col items-center justify-center gap-3 rounded-[28px] border border-[#ececee] bg-white p-4 text-center shadow-[0_18px_40px_-26px_rgba(16,24,40,0.25)] transition-transform active:scale-[0.97] hover:border-orange-500/40"
              >
                <Face card={c} size="h-20 w-20" />
                <span className="w-full truncate text-lg font-semibold text-zinc-100">{c.name}</span>
                <span className="rounded-full bg-orange-500/10 px-3 py-1 text-sm font-semibold text-orange-600">{c.rank}</span>
              </button>
            ))}
          </div>
        )}

        {canShowAll && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-6 flex h-14 w-full items-center justify-center gap-2 rounded-2xl border border-orange-500/25 bg-white text-lg font-medium text-orange-600 sm:w-auto sm:px-8"
          >
            <Users className="h-5 w-5" />
            {showAll ? t("Show only this shift") : t("Show all guards")}
          </button>
        )}

        {/* Admin / Head Security on this tablet: the normal sign-in */}
        <div className="mt-10 flex justify-center">
          <Link href="/login?email=1" className="inline-flex h-12 items-center rounded-full px-6 text-base font-medium text-zinc-400 underline-offset-4 hover:text-orange-600 hover:underline">
            {t("Sign in with email")}
          </Link>
        </div>
      </div>

      {picked && <PinSheet card={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

function PinSheet({ card, onClose }: { card: Card; onClose: () => void }) {
  const t = useT();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [locked, setLocked] = useState(false);
  const busyRef = useRef(false);
  const pinRef = useRef("");
  const update = useCallback((v: string) => {
    pinRef.current = v;
    setPin(v);
  }, []);

  const submit = useCallback(
    async (value: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setMessage(null);
      try {
        const res = await fetch("/api/gate-login/signin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          cache: "no-store",
          body: JSON.stringify({ staffId: card.id, pin: value }),
          signal: timeoutSignal(25_000),
        });
        const body = (await res.json().catch(() => null)) as { redirectUrl?: string; error?: string; lockedMinutes?: number; paused?: boolean } | null;
        if (body?.redirectUrl) {
          resetActivity();
          hardNavigate(body.redirectUrl);
          return; // stays busy until the page is replaced
        }
        if (res.status === 403) {
          window.location.reload();
          return;
        }
        if (typeof body?.lockedMinutes === "number") {
          setLocked(true);
          setMessage(t(body.paused ? "This tablet is paused. Try again in {n} minutes" : "Locked. Try again in {n} minutes", { n: body.lockedMinutes }));
        } else if (body?.error === "No PIN set") {
          setMessage(t("No PIN is set yet. Ask Head Security"));
        } else if (res.status === 401) {
          setMessage(t("Wrong PIN"));
        } else {
          setMessage(t("Could not sign in. Check your connection and try again."));
        }
        setShake((n) => n + 1);
        update("");
      } catch {
        setMessage(t("Could not sign in. Check your connection and try again."));
        update("");
      }
      busyRef.current = false;
      setBusy(false);
    },
    [card.id, t, update]
  );

  const press = useCallback(
    (d: string) => {
      if (busyRef.current || locked) return;
      if (pinRef.current.length >= 4) return;
      setMessage(null);
      const next = pinRef.current + d;
      update(next);
      if (next.length === 4) setTimeout(() => void submit(next), 120);
    },
    [locked, submit, update]
  );

  // Keyboard (desktop): digits, Backspace, Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") {
        if (!busyRef.current) update(pinRef.current.slice(0, -1));
      }
      else if (e.key === "Escape" && !busyRef.current) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, onClose, update]);

  const key = "flex h-16 items-center justify-center rounded-2xl border border-[#ececee] bg-white text-2xl font-medium text-zinc-100 transition-transform active:scale-95 active:bg-orange-500/10 disabled:opacity-50 sm:h-[72px]";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={card.name}>
      <style>{`@keyframes gp-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-12px)}40%{transform:translateX(12px)}60%{transform:translateX(-8px)}80%{transform:translateX(8px)}}`}</style>
      <div className="w-full max-w-sm rounded-t-[32px] bg-[#f7f7f8] px-5 pb-6 pt-4 shadow-2xl sm:rounded-[32px] sm:pb-7">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Face card={card} size="h-14 w-14 text-lg" />
            <p className="truncate text-xl font-semibold text-zinc-100">{card.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t("Close")}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white text-zinc-300 disabled:opacity-50"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <div key={shake} className="mt-6 flex justify-center gap-5" style={shake ? { animation: "gp-shake 0.4s" } : undefined} aria-label={t("PIN")}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={cn("h-5 w-5 rounded-full border-2 transition-colors", i < pin.length ? "border-[#d23420] bg-[#ff634a]" : "border-zinc-600 bg-transparent")} />
          ))}
        </div>
        <p role="status" className={cn("mt-4 flex min-h-7 items-center justify-center gap-2 text-center text-base font-semibold", message ? "text-red-600" : "text-transparent")}>
          {locked && <Lock className="h-4 w-4 shrink-0" />}
          {busy ? <Loader2 className="h-5 w-5 animate-spin text-orange-500" /> : (message ?? " ")}
        </p>

        <div className="mt-3 grid grid-cols-3 gap-3">
          {KEYS.map((d) => (
            <button key={d} type="button" className={key} disabled={busy || locked} onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <button type="button" className={cn(key, "text-base")} disabled={busy} onClick={() => { update(""); setMessage(null); }}>
            {t("Clear")}
          </button>
          <button type="button" className={key} disabled={busy || locked} onClick={() => press("0")}>
            0
          </button>
          <button type="button" className={key} disabled={busy} onClick={() => update(pinRef.current.slice(0, -1))} aria-label={t("Back")}>
            <Delete className="h-6 w-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
