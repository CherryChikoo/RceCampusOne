"use client";

/**
 * VIP register for the guards — its own charcoal-and-gold look. VIP guests are let in at once
 * (no details taken at the gate); their host adds the details and marks them out. Guards see
 * who is inside, who is expected and who left today. Updates live; nothing to fill in here.
 */
import Link from "next/link";
import { useState } from "react";
import { rememberOpenedRegister } from "@/lib/registers/last-opened";
import { CalendarClock, CalendarRange, Car, CheckCircle2, ChevronRight, Crown, FileText, LogIn, MessageSquareText, Phone, Target, UserRound, Users } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { GoBackButton } from "@/components/ui/go-back-button";
import { dt } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/primitives";
import { SearchBox } from "@/components/ui/search-box";
import { DateField } from "@/components/ui/date-field";
import { istDateString } from "@/lib/time/ist";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { matchesEveryWord } from "@/lib/search/words";
import { VIP_TOPIC, vipEndsAt, vipRef, vipStatus, type VipGuest } from "@/lib/vip/shared";
import { useMinuteNow, vipRange, vipTime } from "./time";

type Result = { error: string } | { success: true; guests: VipGuest[] };

/** One query for the Registers tile and this page (shared cache, refreshed by the live ping) */
export const VIP_REGISTER_QUERY = {
  key: "vip-register",
  fetch: () => callGate("getVipRegister", [], 15_000) as Promise<Result>,
  topics: [VIP_TOPIC],
};

function useRegister() {
  const q = useGateData<Result>(VIP_REGISTER_QUERY.key, VIP_REGISTER_QUERY.fetch, VIP_REGISTER_QUERY.topics);
  // Keeps the live connection open while shown
  useLiveTopics([VIP_TOPIC], () => {});
  const now = useMinuteNow();
  const guests = q.data && "success" in q.data ? q.data.guests : null;
  const inside = (guests ?? []).filter((g) => ["INSIDE", "OVERTIME"].includes(vipStatus(g, now)));
  const expected = (guests ?? []).filter((g) => vipStatus(g, now) === "EXPECTED");
  const done = (guests ?? []).filter((g) => ["LEFT", "CANCELLED"].includes(vipStatus(g, now)));
  return { ...q, guests, inside, expected, done, now };
}

/** "1 గం 30 నిమి" / "సగం రోజు" in Telugu, "1 hr 30 min" / "Half day" in English */
function durationText(min: number, t: (s: string) => string): string {
  if (min === 240) return t("Half day");
  if (min >= 1440) {
    const d = Math.floor(min / 1440);
    const h = Math.round((min % 1440) / 60);
    return [`${d} ${t(d === 1 ? "day" : "days")}`, h ? `${h} ${t("hr")}` : ""].filter(Boolean).join(" ");
  }
  const h = Math.floor(min / 60);
  const m = min % 60;
  return [h ? `${h} ${t("hr")}` : "", m ? `${m} ${t("min")}` : ""].filter(Boolean).join(" ");
}

// Charcoal & gold (the header band and the Registers tile)
const GOLD = "text-[#e3c46a]";
const CREAM = "text-[#f6efdc]";
const MUTED = "text-[#b3a88f]";
// Inside the register: the portal's normal light colours with a deep-gold touch
const GOLD_INK = "text-[#9a6b00]";
const GOLD_ICON = "text-[#b08a2e]";

function Chip({ g, now, dark = false }: { g: VipGuest; now: number; dark?: boolean }) {
  const t = useT();
  const s = vipStatus(g, now);
  const [label, cls] =
    s === "INSIDE"
      ? [t("Inside"), dark ? "bg-gradient-to-b from-[#f0d27a] to-[#c9a23f] text-[#1d1606] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]" : "bg-[#f6e7bd] text-[#6b4c00]"]
      : s === "OVERTIME"
      ? [t("Over time"), dark ? "bg-gradient-to-b from-red-500 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_14px_-6px_rgba(220,38,38,0.8)]" : "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200"]
      : s === "EXPECTED"
      ? [`${t("Expected")} · ${vipTime(g.visitAt)}`, dark ? "bg-sky-400/15 text-sky-100 ring-1 ring-inset ring-sky-300/50" : "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200"]
      : s === "LEFT"
      ? [`${t("Left")} · ${vipTime(g.leftAt!)}`, dark ? "bg-white/10 text-[#e6dcc2] ring-1 ring-inset ring-white/15" : "bg-zinc-950 text-zinc-400"]
      : [t("Cancelled"), dark ? "bg-white/10 text-[#b3a88f] line-through" : "bg-zinc-950 text-zinc-500 line-through"];
  return (
    <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap", cls)}>
      {dark && s === "OVERTIME" && <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-white" />}
      {label}
    </span>
  );
}

/** One detail as a small tile: a gold icon chip, the label above, the value below */
function Tile({ icon, label, children, wide }: { icon: React.ReactNode; label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn("flex min-w-0 items-start gap-3 rounded-2xl border border-[#eadfc2] bg-gradient-to-b from-white to-[#fffaf0] p-3", wide && "col-span-2")}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-[#8a5d00] ring-1 ring-inset ring-[#d9b45a]/50 [&>svg]:h-[18px] [&>svg]:w-[18px]">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-[#9a8456]">{label}</p>
        <div className="mt-0.5 text-base font-semibold leading-snug break-words text-zinc-100">{children}</div>
      </div>
    </div>
  );
}

/** First letters of the host's name for the round badge */
const initials = (name: string) =>
  name
    .replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** The guest's details (pop-up): a charcoal-and-gold pass */
function GuestCard({ g, now }: { g: VipGuest; now: number }) {
  const t = useT();
  const s = vipStatus(g, now);
  const closed = s === "LEFT" || s === "CANCELLED";
  const tone = hostTone(g.host.title || "");
  const sub = [g.designation, g.organisation].filter(Boolean).join(" · ");
  return (
    <article className="overflow-hidden rounded-[24px] border border-[#e3d3a6] bg-white shadow-[0_18px_40px_-24px_rgba(90,64,0,0.5)]">
      {/* Header band: the pass number, status and the guest */}
      <div
        className={cn(
          "relative overflow-hidden px-4 pb-4 pt-3.5 sm:px-5",
          closed ? "bg-gradient-to-br from-[#3a3732] to-[#56524a]" : "bg-gradient-to-br from-[#1f1a12] via-[#2a2317] to-[#3d3119]"
        )}
      >
        <span aria-hidden className="pointer-events-none absolute -right-12 -top-14 h-40 w-40 rounded-full bg-[#e3c46a]/20 blur-2xl" />
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#e3c46a]/70 to-transparent" />
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e3c46a]/10 px-2.5 py-1 text-xs font-bold tracking-[0.16em] text-[#e3c46a] ring-1 ring-inset ring-[#e3c46a]/40">
            <Crown className="h-3.5 w-3.5" aria-hidden="true" />
            {vipRef(g.ref)}
          </span>
          <Chip g={g} now={now} dark />
        </div>
        <p className={cn("relative mt-3 break-words text-2xl font-semibold leading-tight", closed ? "text-[#d8cfb8]" : CREAM)}>{g.guestName}</p>
        {sub && <p className={cn("relative mt-0.5 break-words text-sm", MUTED)}>{sub}</p>}
      </div>

      <div className="space-y-2.5 p-3.5 sm:p-5">
        {/* Whom they meet: the host's initials and name in the designation's colour */}
        <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-[#eadfc2] bg-gradient-to-br from-[#fffaf0] to-white p-3">
          <span
            aria-hidden
            className={cn(
              "flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_6px_14px_-8px_rgba(16,24,40,0.5)]",
              tone.avatar
            )}
          >
            {initials(g.host.name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#9a8456]">{t("Meeting")}</p>
            <p className={cn("break-words text-lg font-bold leading-snug", tone.name)}>{g.host.name}</p>
            {g.host.title && <span className={cn("mt-1 inline-flex max-w-full rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", tone.pill)}>{g.host.title}</span>}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <Tile icon={<CalendarClock />} label={t("Time")} wide>
            <span className="block">{vipRange(g.visitAt, vipEndsAt(g), t)}</span>
            <span className="mt-1 inline-flex rounded-full bg-[#f6e7bd] px-2.5 py-0.5 text-xs font-semibold text-[#6b4c00]">{durationText(g.durationMin, t)}</span>
          </Tile>
          <Tile icon={<Users />} label={t("People")} wide={!g.vehicleNo}>
            <span className="text-xl font-normal tabular-nums">{g.people}</span>
          </Tile>
          {g.vehicleNo && (
            <Tile icon={<Car />} label={t("Vehicle")}>
              <span className="uppercase tracking-wide">{g.vehicleNo}</span>
            </Tile>
          )}
          <Tile icon={<Target />} label={t("Purpose")} wide>
            {g.purpose}
          </Tile>
          {g.notes && (
            <Tile icon={<MessageSquareText />} label={t("Note from host")} wide>
              <span className="font-medium">{g.notes}</span>
            </Tile>
          )}
        </div>

        {!closed && (g.host.phone || g.phone) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {g.host.phone && (
              <a
                href={`tel:${g.host.phone}`}
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#f3d98a] to-[#c9a23f] px-5 text-base font-semibold text-[#1d1606] shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_12px_22px_-14px_rgba(154,107,0,0.9)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] sm:flex-none"
              >
                <Phone className="h-5 w-5" aria-hidden="true" />
                {t("Call host")}
              </a>
            )}
            {g.phone && (
              <a
                href={`tel:${g.phone}`}
                className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full border-[1.5px] border-[#d9b45a] bg-white px-5 text-base font-semibold text-[#7a5600] transition-[background-color,transform] hover:bg-[#fffaf0] active:scale-[0.98] sm:flex-none"
              >
                <Phone className="h-5 w-5" aria-hidden="true" />
                {t("Call guest")}
              </a>
            )}
          </div>
        )}
      </div>
    </article>
  );
}


/** The host's colour by designation: Principal / Director gold, Dean violet, HOD blue, Admin coral, others green */
function hostTone(title: string) {
  const s = title.toLowerCase();
  if (/principal|director/.test(s)) return { name: "text-[#8a5d00]", pill: "bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-[#7a5600] ring-[#d9b45a]/60", icon: "text-[#b08a2e]", avatar: "bg-gradient-to-b from-[#f3d98a] to-[#c9a23f] text-[#1d1606]" };
  if (/dean/.test(s)) return { name: "text-violet-800", pill: "bg-violet-500/10 text-violet-800 ring-violet-500/30", icon: "text-violet-600", avatar: "bg-gradient-to-b from-violet-400 to-violet-600 text-white" };
  if (/\bhod\b|head of/.test(s)) return { name: "text-sky-800", pill: "bg-sky-500/10 text-sky-800 ring-sky-500/30", icon: "text-sky-600", avatar: "bg-gradient-to-b from-sky-400 to-sky-600 text-white" };
  if (/admin/.test(s)) return { name: "text-[#b4321f]", pill: "bg-orange-500/10 text-[#b4321f] ring-orange-500/30", icon: "text-orange-600", avatar: "bg-gradient-to-b from-[#ff7a63] to-[#dc3b24] text-white" };
  return { name: "text-emerald-800", pill: "bg-emerald-500/10 text-emerald-800 ring-emerald-500/30", icon: "text-emerald-600", avatar: "bg-gradient-to-b from-emerald-400 to-emerald-600 text-white" };
}

/** Whom the guest meets: the name in the designation's colour, the designation as a matching pill */
function HostTag({ host, size = "base", stack = false }: { host: VipGuest["host"]; size?: "base" | "lg"; stack?: boolean }) {
  const tone = hostTone(host.title || "");
  if (stack) {
    // Table cell: the name on one line, the designation pill under it (never broken into pieces)
    return (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <span className={cn("inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-base font-bold", tone.name)}>
          <UserRound className={cn("h-4 w-4 shrink-0", tone.icon)} aria-hidden="true" />
          <span className="truncate">{host.name}</span>
        </span>
        {host.title && <span className={cn("inline-flex max-w-full truncate whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", tone.pill)}>{host.title}</span>}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className={cn("inline-flex min-w-0 items-center gap-1.5 font-bold", size === "lg" ? "text-lg" : "text-base", tone.name)}>
        <UserRound className={cn("h-4 w-4 shrink-0", tone.icon)} aria-hidden="true" />
        <span className="min-w-0 break-words">{host.name}</span>
      </span>
      {host.title && <span className={cn("inline-flex max-w-full rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", tone.pill)}>{host.title}</span>}
    </span>
  );
}

/** The guests as rows and columns (tablets and up) or tappable rows (phones), like the other registers */
function GuestRows({ guests, now, onOpen }: { guests: VipGuest[]; now: number; onOpen: (g: VipGuest) => void }) {
  const t = useT();
  return (
    <div className="overflow-hidden rounded-[22px] border border-zinc-800 bg-white shadow-card">
      <div className={cn(dt.wrap, "hidden md:block")}>
        <table className={dt.table}>
          <thead>
            <tr>
              <th className={dt.th}>{t("Guest")}</th>
              <th className={dt.th}>{t("Meeting")}</th>
              <th className={dt.th}>{t("Time")}</th>
              <th className={dt.th}>{t("Status")}</th>
              <th className={dt.thRight}>
                <span className="sr-only">{t("Open")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {guests.map((g) => (
              <tr key={g.id} className={dt.trClickable} onClick={() => onOpen(g)}>
                <td className={cn(dt.td, "max-w-[220px]")}>
                  <p className="truncate text-base font-semibold text-zinc-100">{g.guestName}</p>
                  <p className="truncate text-sm text-zinc-500">
                    <span className={cn("font-semibold", GOLD_INK)}>{vipRef(g.ref)}</span>
                    {g.designation ? <> · {g.designation}</> : null}
                  </p>
                </td>
                <td className={cn(dt.td, "max-w-[200px]")}>
                  <HostTag host={g.host} stack />
                </td>
                <td className={dt.td}>
                  <p className="whitespace-nowrap text-base text-zinc-100">{vipRange(g.visitAt, vipEndsAt(g), t)}</p>
                  <p className="flex items-center gap-1.5 whitespace-nowrap text-sm text-zinc-500">
                    {durationText(g.durationMin, t)}
                    <span aria-hidden="true">·</span>
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="tabular-nums">{g.people}</span>
                    <span className="sr-only">{t("People")}</span>
                  </p>
                </td>
                <td className={dt.td}>
                  <Chip g={g} now={now} />
                </td>
                <td className={dt.tdActions}>
                  <ChevronRight className="ml-auto h-5 w-5 text-zinc-500" aria-hidden="true" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={cn(dt.mobileList, "md:hidden")}>
        {guests.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => onOpen(g)} className={cn(dt.mobileRow, "w-full text-left")}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-semibold leading-snug text-zinc-100">{g.guestName}</span>
                {/* VIP no. and status side by side, the same height */}
                <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className={cn("inline-flex h-8 items-center whitespace-nowrap rounded-full bg-[#fdf6e3] px-3 text-sm font-bold ring-1 ring-inset ring-[#ecdcae]", GOLD_INK)}>{vipRef(g.ref)}</span>
                  <Chip g={g} now={now} />
                </span>
                {/* Whom they meet and when: one icon column, so both lines start at the same edge */}
                <span className="mt-2 block">
                  <HostTag host={g.host} />
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-base font-bold text-emerald-700 tabular-nums">
                  <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">{vipRange(g.visitAt, vipEndsAt(g), t)}</span>
                </span>
              </span>
              <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-zinc-500" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function VipRegister() {
  const t = useT();
  const today = useRegister();
  // A past day picked in the date box: that day's guests (loaded only then)
  const todayStr = istDateString();
  const [day, setDay] = useState(todayStr);
  const [allDates, setAllDates] = useState(false);
  const past = allDates || day < todayStr;
  const askFor = allDates ? "ALL" : day;
  const pastQ = useGateData<Result>(past ? `vip-day|${askFor}` : null, () => callGate("getVipDay", [askFor], 15_000) as Promise<Result>, [VIP_TOPIC]);
  const pastGuests = pastQ.data && "success" in pastQ.data ? pastQ.data.guests : null;
  const { inside, expected, done, now } = today;
  const guests = past ? pastGuests : today.guests;
  const loading = past ? pastQ.loading : today.loading;
  const reload = past ? pastQ.reload : today.reload;
  const error = past ? pastQ.error ?? (pastQ.data && "error" in pastQ.data ? pastQ.data.error : null) : today.error;
  const problem = error ?? null;
  // Like the other registers: Still inside (inside + expected) | All records (today), a search and a tap for details
  const [tab, setTab] = useState<"inside" | "all">("inside");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState<VipGuest | null>(null);
  const needle = q.trim().toLowerCase();
  const base = past ? guests ?? [] : tab === "inside" ? [...inside, ...expected] : [...inside, ...expected, ...done];
  const list = needle
    ? // Every word somewhere in the guest's details ("ravi kumar" finds "Kumar, Ravi")
      base.filter((g) => matchesEveryWord(q, g.guestName, g.designation, g.organisation, g.host.name, vipRef(g.ref), g.vehicleNo, g.purpose))
    : base;
  // The open details follow live changes (a host marking the guest out)
  const shownNow = shown ? (guests ?? []).find((g) => g.id === shown.id) ?? shown : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-10">
      <GoBackButton href="/security" />
      {/* Plain title, like the other Security pages */}
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-[#f0d27a] to-[#b8902f] text-[#1d1606]">
          <Crown className="h-6 w-6" strokeWidth={1.9} />
        </span>
        <h1 className="min-w-0 text-xl font-bold tracking-tight text-zinc-100 sm:text-2xl">{t("VIP guests")}</h1>
      </div>

      {/* A past day's guests, or All dates (like the other registers) */}
      <div className="flex min-w-0 items-center gap-2">
        <DateField
          aria-label={t("Date")}
          value={day}
          max={todayStr}
          disabled={allDates}
          onChange={(e) => {
            setDay(e.target.value || todayStr);
            setQ("");
          }}
          className="h-12 min-w-0 flex-1 rounded-full border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-base font-semibold text-zinc-100 [color-scheme:light] outline-none focus:border-orange-500 focus:bg-zinc-900 focus:ring-4 focus:ring-orange-500/15 disabled:opacity-60 sm:flex-none"
        />
        <button
          type="button"
          aria-pressed={allDates}
          onClick={() => {
            setAllDates((v) => !v);
            setQ("");
          }}
          className={cn(
            "inline-flex h-12 shrink-0 select-none items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-4 text-base font-semibold transition-[background-color,border-color,color,transform] active:scale-[0.98]",
            allDates ? "border-sky-600 bg-sky-600 text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.7)]" : "border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15"
          )}
        >
          {allDates ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <CalendarRange className="h-5 w-5 shrink-0" aria-hidden="true" />}
          {t("All dates")}
        </button>
      </div>

      {loading && !guests ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-3 rounded-[22px] border border-zinc-800 bg-white p-5 shadow-card">
              <div className="flex justify-between">
                <div className="h-4 w-20 animate-pulse rounded-full bg-[#f6ecd2]" />
                <div className="h-8 w-24 animate-pulse rounded-full bg-zinc-950" />
              </div>
              <div className="h-6 w-3/5 animate-pulse rounded-full bg-zinc-950" />
              <div className="h-4 w-2/5 animate-pulse rounded-full bg-zinc-950" />
              <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
                <div className="h-10 animate-pulse rounded-xl bg-zinc-950" />
                <div className="h-10 animate-pulse rounded-xl bg-zinc-950" />
              </div>
            </div>
          ))}
        </div>
      ) : problem && !guests ? (
        <div className="rounded-[22px] border border-zinc-800 bg-white p-6 text-center shadow-card">
          <p className="text-base text-zinc-400">{problem}</p>
          <button type="button" onClick={() => void reload()} className="mt-3 h-12 rounded-full border border-[#d9b45a] bg-white px-6 text-base font-semibold text-[#7a5600]">
            {t("Try again")}
          </button>
        </div>
      ) : guests ? (
        <div className="space-y-4 animate-in fade-in-0 duration-300">
          {!past && (
          <div role="tablist" className="grid grid-cols-2 gap-2 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-950 p-1.5">
            {(
              [
                { id: "inside" as const, label: t("Still inside"), n: inside.length + expected.length },
                { id: "all" as const, label: t("All records"), n: guests.length },
              ]
            ).map((x) => {
              const on = tab === x.id;
              return (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(x.id)}
                  className={cn(
                    "flex min-h-14 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-[15px] font-bold leading-tight transition-colors sm:gap-2 sm:px-2.5 sm:text-base",
                    on ? (x.id === "inside" ? "bg-amber-500 text-white shadow-sm" : "bg-sky-700 text-white shadow-sm") : x.id === "inside" ? "text-amber-800" : "text-sky-800"
                  )}
                >
                  {x.id === "inside" ? <LogIn className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" /> : <FileText className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" />}
                  <span className="min-w-0 text-center [overflow-wrap:normal]">{x.label}</span>
                  <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-white/25" : "bg-white text-zinc-500")}>{x.n}</span>
                </button>
              );
            })}
          </div>
          )}
          <SearchBox value={q} onChange={setQ} placeholder={t("Name or VIP number")} />
          {list.length ? (
            <GuestRows guests={list} now={now} onOpen={setShown} />
          ) : (
            <p className="rounded-[22px] border border-zinc-800 bg-white px-5 py-8 text-center text-base text-zinc-400 shadow-card">
              {needle ? t("Nothing matches.") : allDates ? t("No VIP guests yet.") : past ? t("No VIP guests on this day.") : tab === "inside" ? t("No VIP guests inside.") : t("No VIP guests today.")}
            </p>
          )}
        </div>
      ) : null}

      {/* A guest's full details: who, whom they meet, when, and calls */}
      <Modal open={!!shownNow} onClose={() => setShown(null)} title={t("VIP guest")} className="max-w-xl">
        {shownNow && <GuestCard g={shownNow} now={now} />}
      </Modal>
    </div>
  );
}

/** The tile at the top of Security's Registers: charcoal & gold, with today's numbers */
export function VipRegisterTile() {
  const t = useT();
  const { guests, inside, expected } = useRegister();
  const line = !guests
    ? t("Guests of the Directors, Deans and Admin")
    : inside.length || expected.length
    ? [inside.length ? t("{n} inside").replace("{n}", String(inside.length)) : "", expected.length ? t("{n} expected").replace("{n}", String(expected.length)) : ""].filter(Boolean).join(" · ")
    : t("No VIP guests now");
  return (
    <Link
      href="/security/vip"
      data-register-row="VIP"
      // Coming back: the list glows at this tile (not at the register opened before)
      onClick={() => rememberOpenedRegister("VIP")}
      className="flex items-center gap-4 rounded-[22px] border border-[#3a3428] bg-gradient-to-b from-[#24221e] to-[#171614] p-4 shadow-[0_16px_36px_-24px_rgba(0,0,0,0.7)] transition-transform active:scale-[0.99]"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#f0d27a] to-[#b8902f] text-[#1d1606]">
        <Crown className="h-6 w-6" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-lg font-semibold", CREAM)}>{t("VIP guests")}</span>
        <span className={cn("block truncate text-[15px]", inside.length ? GOLD : MUTED)}>{line}</span>
      </span>
      {inside.length > 0 && (
        <span className="flex h-9 min-w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#f0d27a] to-[#c9a23f] px-2.5 text-base font-semibold tabular-nums text-[#1d1606]">{inside.length}</span>
      )}
      <ChevronRight className="h-6 w-6 shrink-0 text-[#e3c46a]" />
    </Link>
  );
}
