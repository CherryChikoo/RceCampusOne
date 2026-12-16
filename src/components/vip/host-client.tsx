"use client";

/**
 * VIP guests — the host's page (Directors, Deans, Admin, and staff Admin allowed).
 * Add a guest before the visit or after the meeting (date, time, how long); Security sees
 * them at once in the VIP register. Mark the guest as left when they go; cancel a visit
 * that has not started. Admin also chooses who else can add VIP guests.
 */
import { useEffect, useState } from "react";
import { AlertCircle, BadgeCheck, Ban, Building2, CalendarClock, Car, CheckCircle2, ChevronRight, CircleDot, DoorOpen, Clock, Crown, LogOut, MessageSquareText, Minus, Pencil, Phone, Plus, Target, UserPlus, UserRound, Users, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { PagerBar } from "@/components/ui/pager-bar";
import { Modal } from "@/components/ui/primitives";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SearchBox } from "@/components/ui/search-box";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { Time12Input } from "@/components/ui/time-field";
import { ThemedSelect } from "@/components/ui/themed-select";
import { useDebounced } from "@/hooks/use-paged-list";
import { forgetGateData, peekGateData, prefetchGateData, seedGateData, useGateData } from "@/lib/gate-cache";
import { dt } from "@/components/ui/data-table";
import { callGate } from "@/lib/gate-call";
import { istDateString } from "@/lib/time/ist";
import { cn } from "@/lib/utils";
import { VIP_DURATIONS, VIP_MAX_MINUTES, durationLabel, vipEndsAt, vipRef, vipStatus, type VipGuest, type VipGuestInput, type VipStage } from "@/lib/vip/shared";
import type { VipAccessPerson } from "@/server/actions/vip";
import { useMinuteNow, vipRange, vipTime, vipWhen } from "./time";

type ListResult = { error: string } | { success: true; guests: VipGuest[]; total: number; page: number; pageSize: number };
type Done = { error: string; field?: string } | { success: true; guest?: VipGuest };

const LABEL = "field-label mb-1.5 flex items-center gap-2 text-[13px] font-semibold text-zinc-300";
/** Premium field: soft inset well, white with a coral ring when typing (room on the left for its icon) */
const FIELD =
  "h-12 w-full rounded-xl border border-zinc-800 bg-[#faf8f6] pl-11 pr-3.5 text-[15px] text-zinc-100 shadow-[inset_0_1px_2px_rgba(16,24,40,0.05)] outline-none transition-[background-color,border-color,box-shadow] focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10";

function OptionalTag() {
  const t = useT();
  return <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-medium text-zinc-500">{t("optional")}</span>;
}

/** A labelled field with its icon inside the box (an icon, never hint text) */
function Field({ id, label, icon, optional, wide, error, children }: { id: string; label: string; icon: React.ReactNode; optional?: boolean; wide?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <div className={cn(wide && "sm:col-span-2")}>
      <label htmlFor={id} className={cn(LABEL, error && "text-red-700")}>
        {label}
        {optional && <OptionalTag />}
      </label>
      <div className={cn("group relative", error && "rounded-xl [&_input]:border-red-500! [&_input]:bg-red-50! [&_input]:ring-4 [&_input]:ring-red-500/15")}>
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 transition-colors group-focus-within:text-orange-500">{icon}</span>
        {children}
      </div>
      {error && <FieldError text={error} />}
    </div>
  );
}

/** What to fix, right under the box it is about */
function FieldError({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-2 flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold leading-snug text-red-700 ring-1 ring-inset ring-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {text}
    </p>
  );
}

/** One part of the form: a white card with a small icon heading */
function FormCard({ id, icon, title, gold, optional, error, children }: { id?: string; icon: React.ReactNode; title: string; gold?: boolean; optional?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-4 rounded-2xl p-4 sm:p-5",
        error && "outline-2 outline-offset-2 outline-red-500",
        gold ? "bg-gradient-to-br from-[#fdf9f1] via-[#f8eedb] to-[#f1e1c1] ring-1 ring-inset ring-[#d6b97a]/70" : "border border-zinc-800/70 bg-white shadow-card"
      )}
    >
      <h3 className={cn("mb-4 flex items-center gap-2.5 text-[15px] font-semibold", gold ? "text-[#6e4f12]" : "text-zinc-100")}>
        <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", gold ? "bg-gradient-to-b from-[#e6c46e] to-[#b8862e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]" : "bg-orange-500/10 text-orange-500")}>{icon}</span>
        {title}
        {optional && <OptionalTag />}
      </h3>
      {error && (
        <div className="mb-4">
          <FieldError text={error} />
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

/** The gold crown badge used for VIP on the portal */
function CrownBadge({ className }: { className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-[#9a6b00] ring-1 ring-inset ring-[#d9b45a]/50", className)}>
      <Crown className="h-1/2 w-1/2" strokeWidth={1.8} />
    </span>
  );
}

export function HostStatusChip({ g, now }: { g: VipGuest; now: number }) {
  const t = useT();
  const s = vipStatus(g, now);
  const [label, cls] =
    s === "INSIDE"
      ? [t("Inside"), "bg-[#f6e7bd] text-[#7a5600]"]
      : s === "OVERTIME"
      ? [t("Over time"), "bg-red-50 text-red-600 ring-1 ring-inset ring-red-200"]
      : s === "EXPECTED"
      ? [t("Expected"), "bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200"]
      : s === "LEFT"
      ? [`${t("Left")} ${vipTime(g.leftAt!)}`, "bg-zinc-950 text-zinc-400"]
      : [t("Cancelled"), "bg-zinc-950 text-zinc-500 line-through"];
  return <span className={cn("inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold whitespace-nowrap", cls)}>{label}</span>;
}

function Fact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-zinc-400">
      <span className="shrink-0 text-[#b08a2e]">{icon}</span>
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

function GuestCard({
  g,
  now,
  onEdit,
  onLeft,
  onCancel,
}: {
  g: VipGuest;
  now: number;
  onEdit?: () => void;
  onLeft?: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const s = vipStatus(g, now);
  const open = s !== "LEFT" && s !== "CANCELLED";
  // Only what was filled, as small premium tiles (the big-row layout is for Security's screens)
  const tiles: { key: string; icon: React.ReactNode; label: string; value: React.ReactNode; wide?: boolean }[] = [
    { key: "ref", icon: <Crown className="h-3.5 w-3.5" />, label: t("Ref. no."), value: <span className="tracking-wide text-[#8a5d00]">{vipRef(g.ref)}</span> },
    { key: "people", icon: <Users className="h-3.5 w-3.5" />, label: t("Number of people"), value: `${g.people} ${t(g.people === 1 ? "person" : "people")}` },
    ...(g.phone
      ? [{ key: "phone", icon: <Phone className="h-3.5 w-3.5" />, label: t("Mobile"), value: <a href={`tel:${g.phone}`} className="text-sky-700 hover:underline">{g.phone}</a> }]
      : []),
    ...(g.vehicleNo ? [{ key: "car", icon: <Car className="h-3.5 w-3.5" />, label: t("Vehicle number"), value: g.vehicleNo }] : []),
    { key: "purpose", icon: <Target className="h-3.5 w-3.5" />, label: t("Purpose of visit"), value: g.purpose, wide: true },
    ...(g.notes ? [{ key: "notes", icon: <MessageSquareText className="h-3.5 w-3.5" />, label: t("Notes for Security"), value: g.notes, wide: true }] : []),
  ];
  return (
    <div className="space-y-4">
      {/* Who: the crown, the name and where they stand now */}
      <div className="flex items-center gap-3.5 rounded-2xl bg-gradient-to-r from-[#f6ead2] to-[#fdf9f1] p-3.5 ring-1 ring-inset ring-[#d6b97a]/70">
        <CrownBadge className="h-12 w-12 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-lg font-semibold leading-snug text-zinc-100">{g.guestName}</p>
          {(g.designation || g.organisation) && <p className="break-words text-sm text-[#6e4f12]">{[g.designation, g.organisation].filter(Boolean).join(" · ")}</p>}
        </div>
        <HostStatusChip g={g} now={now} />
      </div>

      {/* When: the main fact, in its own card */}
      <div className="flex items-center gap-3.5 rounded-2xl border border-zinc-800/70 bg-white p-4 shadow-card">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-[#e6c46e] to-[#b8862e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]">
          <CalendarClock className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">{t("When")}</p>
          <p className="mt-0.5 break-words text-[15px] font-semibold leading-snug text-zinc-100">{vipRange(g.visitAt, vipEndsAt(g), t)}</p>
        </div>
        <span className="shrink-0 rounded-full bg-[#f6ead2] px-3 py-1 text-xs font-semibold text-[#6e4f12] ring-1 ring-inset ring-[#d6b97a]/70">{t(durationLabel(g.durationMin))}</span>
      </div>

      {/* The rest: two tiles a row, long text full width */}
      <dl className="grid grid-cols-2 gap-2.5 sm:gap-3">
        {tiles.map((x) => (
          <div key={x.key} className={cn("min-w-0 rounded-2xl border border-zinc-800/70 bg-white px-4 py-3 shadow-card", x.wide && "col-span-2")}>
            <dt className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 [&>svg]:text-[#b8862e]">
              {x.icon}
              {x.label}
            </dt>
            <dd className="mt-1 break-words text-[15px] font-semibold leading-snug text-zinc-100">{x.value}</dd>
          </div>
        ))}
      </dl>

      {(g.leftAt || g.cancelledAt) && (
        <p className={cn("flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold ring-1 ring-inset", g.leftAt ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200")}>
          {g.leftAt ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <Ban className="h-4 w-4 shrink-0" />}
          {g.leftAt ? `${t("Left at")} · ${vipWhen(g.leftAt, t)}` : `${t("Cancelled at")} · ${vipWhen(g.cancelledAt!, t)}`}
        </p>
      )}
      {open && (onLeft || onEdit || onCancel) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-900 pt-4">
          {s !== "EXPECTED" && onLeft && (
            <Button onClick={onLeft} className="h-11 flex-1 sm:flex-none">
              <LogOut className="h-4 w-4" />
              {t("Mark guest left")}
            </Button>
          )}
          {onEdit && (
            <Button variant="outline" onClick={onEdit} className="h-11 flex-1 sm:flex-none">
              <Pencil className="h-4 w-4" />
              {t("Edit")}
            </Button>
          )}
          {s === "EXPECTED" && onCancel && (
            <Button variant="ghost" onClick={onCancel} className="h-11 flex-1 sm:flex-none text-red-600 hover:bg-red-50 hover:text-red-700">
              <Ban className="h-4 w-4" />
              {t("Cancel visit")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The guests as a table (tablets and up) or tappable rows (phones); a tap opens the details */
function GuestTable({ guests, now, onOpen }: { guests: VipGuest[]; now: number; onOpen: (g: VipGuest) => void }) {
  const t = useT();
  return (
    <Card className="overflow-hidden">
      <div className={cn(dt.wrap, "hidden md:block")}>
        <table className={dt.table}>
          <thead>
            <tr>
              <th className={dt.th}>{t("Guest")}</th>
              <th className={dt.th}>{t("When")}</th>
              <th className={dt.th}>{t("Purpose")}</th>
              <th className={dt.th}>{t("People")}</th>
              <th className={dt.th}>{t("Status")}</th>
              <th className={dt.thRight}>
                <span className="sr-only">{t("Open")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {guests.map((g) => (
              <tr key={g.id} className={dt.trClickable} onClick={() => onOpen(g)}>
                <td className={dt.td}>
                  <div className="flex min-w-0 items-center gap-3">
                    <CrownBadge className="h-9 w-9 shrink-0 rounded-xl" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-zinc-100">{g.guestName}</p>
                      <p className="truncate text-[13px] text-zinc-500">
                        <span className="font-semibold text-[#9a6b00]">{vipRef(g.ref)}</span>
                        {[g.designation, g.organisation].filter(Boolean).length > 0 && <> · {[g.designation, g.organisation].filter(Boolean).join(" · ")}</>}
                      </p>
                    </div>
                  </div>
                </td>
                <td className={dt.td}>
                  <p className="whitespace-nowrap text-sm text-zinc-100">{vipRange(g.visitAt, vipEndsAt(g), t)}</p>
                  <p className="text-[13px] text-zinc-500">{t(durationLabel(g.durationMin))}</p>
                </td>
                <td className={cn(dt.td, "max-w-[16rem]")}>
                  <p className="truncate">{g.purpose}</p>
                </td>
                <td className={cn(dt.td, "tabular-nums")}>{g.people}</td>
                <td className={dt.td}>
                  <HostStatusChip g={g} now={now} />
                </td>
                <td className={dt.tdActions}>
                  <ChevronRight className="ml-auto h-4 w-4 text-zinc-500" aria-hidden="true" />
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
              <CrownBadge className="h-10 w-10 shrink-0 rounded-xl" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 truncate text-[15px] font-semibold text-zinc-100">{g.guestName}</span>
                  <HostStatusChip g={g} now={now} />
                </span>
                <span className="mt-0.5 block text-[13px] text-zinc-500">{vipRange(g.visitAt, vipEndsAt(g), t)}</span>
                <span className="block truncate text-[13px] text-zinc-500">{g.purpose}</span>
              </span>
              <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** A white card in the shape of a guest card, with soft shimmer lines (visible on the grey page) */
function GuestCardSkeleton() {
  const bar = "animate-pulse rounded-full bg-zinc-950";
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <div className="h-12 w-12 shrink-0 animate-pulse rounded-2xl bg-[#f6ecd2]" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className={cn(bar, "h-3 w-16")} />
            <div className={cn(bar, "h-6 w-20")} />
          </div>
          <div className={cn(bar, "h-5 w-3/5")} />
          <div className={cn(bar, "h-3.5 w-2/5")} />
          <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-2">
            <div className={cn(bar, "h-3.5 w-4/5")} />
            <div className={cn(bar, "h-3.5 w-1/3")} />
            <div className={cn(bar, "h-3.5 w-2/3")} />
          </div>
        </div>
      </div>
    </Card>
  );
}

// ── The add / edit form ─────────────────────────────────────────────────

/** IST date + time → instant (ms) */
const istMs = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);
/** The day after an IST "YYYY-MM-DD" */
const dayAfter = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? istDateString(new Date(istMs(date, "12:00") + 86_400_000)) : "");

const istHm = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date(iso));

function nowHm(): string {
  const ist = new Date(Date.now() + 330 * 60_000);
  const mins = Math.floor((ist.getUTCHours() * 60 + ist.getUTCMinutes()) / 5) * 5;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/** Date and time (IST) a while from now, to the 5 minutes: { date, time } */
function istIn(minutes: number): { date: string; time: string } {
  const at = new Date(Date.now() + minutes * 60_000);
  const ist = new Date(at.getTime() + 330 * 60_000);
  const mins = Math.ceil((ist.getUTCHours() * 60 + ist.getUTCMinutes()) / 5) * 5;
  if (mins >= 1440) return istIn(minutes + 5);
  return { date: istDateString(at), time: `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}` };
}

function blank(): VipGuestInput {
  return { guestName: "", designation: "", organisation: "", phone: "", people: 1, purpose: "", vehicleNo: "", notes: "", date: istDateString(), time: nowHm(), durationMin: 60, stage: "INSIDE" };
}

function fromGuest(g: VipGuest): VipGuestInput {
  return {
    guestName: g.guestName,
    designation: g.designation,
    organisation: g.organisation ?? "",
    phone: g.phone ?? "",
    people: g.people,
    purpose: g.purpose,
    vehicleNo: g.vehicleNo ?? "",
    notes: g.notes ?? "",
    date: istDateString(new Date(g.visitAt)),
    time: istHm(g.visitAt),
    durationMin: g.durationMin,
    stage: new Date(g.visitAt).getTime() > Date.now() ? "COMING" : "INSIDE",
  };
}

function GuestForm({ editing, open, onClose, onSaved }: { editing: VipGuest | null; open: boolean; onClose: () => void; onSaved: (msg: string, guest?: VipGuest) => void }) {
  const t = useT();
  const [f, setF] = useState<VipGuestInput>(blank);
  // How the length is chosen: a quick button, Custom (hours + minutes) or Multiple days (last day + leaving time)
  const [mode, setMode] = useState<"PRESET" | "CUSTOM" | "DAYS">("PRESET");
  const [until, setUntil] = useState({ date: "", time: "17:00" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The box the problem is in: jumped to, highlighted, the message under it
  const [bad, setBad] = useState<{ field: string; text: string } | null>(null);
  const [seen, setSeen] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  // Each time the form opens: fresh, or this guest's details
  if (seen.open !== open || seen.id !== (editing?.id ?? null)) {
    setSeen({ open, id: editing?.id ?? null });
    if (open) {
      const start = editing ? fromGuest(editing) : blank();
      setF(start);
      const preset = (VIP_DURATIONS as readonly number[]).includes(start.durationMin);
      setMode(start.durationMin >= 1440 ? "DAYS" : preset ? "PRESET" : "CUSTOM");
      if (editing && start.durationMin >= 1440) {
        const end = new Date(vipEndsAt(editing)).toISOString();
        setUntil({ date: istDateString(new Date(end)), time: istHm(end) });
      } else setUntil({ date: dayAfter(start.date), time: "17:00" });
      setError(null);
      setBad(null);
    }
  }
  const set = <K extends keyof VipGuestInput>(k: K, v: VipGuestInput[K]) => {
    setF((cur) => ({ ...cur, [k]: v }));
    setBad(null);
  };
  const errorAt = (field: string) => (bad?.field === field ? bad.text : undefined);
  // A problem found: scroll its box into the middle of the screen and put the cursor in it
  useEffect(() => {
    if (!bad) return;
    const el = document.getElementById(bad.field);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.focus({ preventScroll: true });
  }, [bad]);
  /** Status chosen: the time follows it (coming = later today, came / met = now) */
  const pickStage = (stage: VipStage) => {
    const later = `${f.date} ${f.time}` > `${istDateString()} ${nowHm()}`;
    setF((cur) => {
      if (stage === "COMING" && !later) return { ...cur, stage, ...istIn(60) };
      if (stage !== "COMING" && later) return { ...cur, stage, date: istDateString(), time: nowHm() };
      return { ...cur, stage };
    });
  };
  const custom = mode === "CUSTOM";
  // Multiple days: minutes from the start to the leaving time on the last day
  const daysMin = Math.round((istMs(until.date, until.time) - istMs(f.date, f.time)) / 60_000);
  const daysOk = Number.isFinite(daysMin) && daysMin >= 1440 && daysMin <= VIP_MAX_MINUTES;
  const hours = Math.floor(f.durationMin / 60);
  const mins = f.durationMin % 60;

  const save = async () => {
    // A quick second tap / Enter while saving would add the guest twice
    if (busy) return;
    setError(null);
    setBad(null);
    // Quick checks here first, so the box with the problem is shown at once
    const digits = (f.phone || "").replace(/\D/g, "");
    const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
    const first =
      f.guestName.trim().length < 2
        ? { field: "vip-name", text: t("Enter the guest's name.") }
        : f.designation.trim().length < 2
          ? { field: "vip-desig", text: t("Enter the guest's designation.") }
          : digits && local.length !== 10
            ? { field: "vip-phone", text: t("Enter a 10-digit mobile number, or leave it empty.") }
            : f.purpose.trim().length < 2
              ? { field: "vip-purpose", text: t("Enter the purpose of the visit.") }
              : mode === "DAYS" && !daysOk
                ? { field: "vip-card-when", text: t("For Multiple days, the last day must be at least one day after the start (up to 30 days).") }
                : null;
    if (first) {
      setBad(first);
      return;
    }
    setBusy(true);
    try {
      const data = mode === "DAYS" ? { ...f, durationMin: daysMin } : f;
      // Up to 30 s (a slow first save still finishes); pressing Save again never adds the guest twice (the server checks)
      const res = (await callGate("saveVipGuest", editing ? [data, editing.id] : [data], 30_000)) as Done;
      if ("error" in res) {
        if (res.field) setBad({ field: res.field, text: t(res.error) });
        else setError(t(res.error));
      } else onSaved(editing ? t("Changes saved. Security sees them now.") : t("VIP guest added. Security sees the details now."), res.guest);
    } catch {
      setError(t("No answer yet. Press Save again: the guest is never added twice."));
    } finally {
      setBusy(false);
    }
  };

  const minDate = istDateString(new Date(Date.now() - 7 * 86_400_000));
  const maxDate = istDateString(new Date(Date.now() + 90 * 86_400_000));

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={editing ? t("Edit VIP guest") : t("Add VIP guest")} className="max-w-2xl" scrollTopKey={error ?? ""} frosted>
      <form
        // Our own checks show the message under the box (not the browser's small bubble)
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-4"
      >
        <div className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#f6ead2] to-[#fdf9f1] px-4 py-3 ring-1 ring-inset ring-[#d6b97a]/70">
          <CrownBadge className="h-10 w-10 rounded-xl" />
          <p className="text-sm leading-snug text-[#6e4f12]">{t("Every guard sees these details at once, so they know who your guest is.")}</p>
        </div>

        {error && <Banner tone="error" onClose={() => setError(null)}>{error}</Banner>}

        <FormCard icon={<UserRound className="h-4 w-4" />} title={t("Guest")}>
          <Field id="vip-name" label={t("Guest name")} icon={<UserRound className="h-[18px] w-[18px]" />} wide error={errorAt("vip-name")}>
            <input id="vip-name" required maxLength={80} value={f.guestName} onChange={(e) => set("guestName", e.target.value)} className={FIELD} autoComplete="off" />
          </Field>
          <Field id="vip-desig" label={t("Designation")} icon={<BadgeCheck className="h-[18px] w-[18px]" />} error={errorAt("vip-desig")}>
            <input id="vip-desig" required maxLength={80} value={f.designation} onChange={(e) => set("designation", e.target.value)} className={FIELD} autoComplete="off" />
          </Field>
          <Field id="vip-org" label={t("Organisation")} optional icon={<Building2 className="h-[18px] w-[18px]" />}>
            <input id="vip-org" maxLength={100} value={f.organisation} onChange={(e) => set("organisation", e.target.value)} className={FIELD} autoComplete="off" />
          </Field>
          <Field id="vip-phone" label={t("Mobile")} optional icon={<Phone className="h-[18px] w-[18px]" />} wide error={errorAt("vip-phone")}>
            <input id="vip-phone" inputMode="tel" maxLength={17} value={f.phone} onChange={(e) => set("phone", e.target.value)} className={FIELD} autoComplete="off" />
          </Field>
        </FormCard>

        <FormCard id="vip-card-visit" icon={<Target className="h-4 w-4" />} title={t("Visit")} error={errorAt("vip-card-visit")}>
          <Field id="vip-purpose" label={t("Purpose of visit")} icon={<Target className="h-[18px] w-[18px]" />} wide error={errorAt("vip-purpose")}>
            <input id="vip-purpose" required maxLength={200} value={f.purpose} onChange={(e) => set("purpose", e.target.value)} className={FIELD} autoComplete="off" />
          </Field>
          <div>
            <span className={LABEL}>{t("Number of people")}</span>
            <div className="flex h-12 items-center justify-between rounded-xl border border-zinc-800 bg-[#faf8f6] p-1 shadow-[inset_0_1px_2px_rgba(16,24,40,0.05)]">
              <button
                type="button"
                aria-label={t("Fewer")}
                disabled={f.people <= 1}
                onClick={() => set("people", Math.max(1, f.people - 1))}
                className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-zinc-200 shadow-card transition-colors hover:text-orange-600 disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="flex items-center gap-1.5 text-lg font-semibold tabular-nums text-zinc-100">
                <Users className="h-4 w-4 text-zinc-500" />
                {f.people}
              </span>
              <button
                type="button"
                aria-label={t("More")}
                disabled={f.people >= 50}
                onClick={() => set("people", Math.min(50, f.people + 1))}
                className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-zinc-200 shadow-card transition-colors hover:text-orange-600 disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <Field id="vip-vehicle" label={t("Vehicle number")} optional icon={<Car className="h-[18px] w-[18px]" />}>
            <input id="vip-vehicle" maxLength={20} value={f.vehicleNo} onChange={(e) => set("vehicleNo", e.target.value.toUpperCase())} className={cn(FIELD, "uppercase")} autoComplete="off" />
          </Field>
        </FormCard>

        <FormCard id="vip-card-status" icon={<CircleDot className="h-4 w-4" />} title={t("Status")} error={errorAt("vip-card-status")}>
          <div className="sm:col-span-2">
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "COMING", label: t("Coming"), sub: t("Expected later"), icon: <CalendarClock className="h-5 w-5" /> },
                  { id: "INSIDE", label: t("Came"), sub: t("Here now"), icon: <DoorOpen className="h-5 w-5" /> },
                  { id: "MET", label: t("Met"), sub: t("Gone out"), icon: <CheckCircle2 className="h-5 w-5" /> },
                ] as const
              ).map((o) => {
                const on = f.stage === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickStage(o.id)}
                    className={cn(
                      "flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center transition-[background-color,color,box-shadow]",
                      on
                        ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.8)]"
                        : "bg-[#faf8f6] text-zinc-300 ring-1 ring-inset ring-zinc-800 hover:text-orange-600 hover:ring-orange-500/40"
                    )}
                  >
                    {o.icon}
                    <span className="text-sm font-semibold leading-tight">{o.label}</span>
                    <span className={cn("text-[11px] leading-tight", on ? "text-white/85" : "text-zinc-500")}>{o.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </FormCard>

        <FormCard id="vip-card-when" icon={<Clock className="h-4 w-4" />} title={t("When and how long")} gold error={errorAt("vip-card-when")}>
          <div>
            <span className={LABEL}>{t("Date")}</span>
            <DateField value={f.date} min={minDate} max={maxDate} onChange={(e) => set("date", e.target.value)} aria-label={t("Date")} />
          </div>
          <div>
            <span className={LABEL}>{t("Time")}</span>
            <Time12Input value={f.time} onChange={(v) => set("time", v)} required />
          </div>
          <div className="sm:col-span-2">
            <span className={LABEL}>{t("Duration")}</span>
            <div className="flex flex-wrap gap-2">
              {[...VIP_DURATIONS.map((d) => ({ id: String(d), label: t(durationLabel(d)), on: mode === "PRESET" && f.durationMin === d, pick: () => { setMode("PRESET"); set("durationMin", d); } })),
                { id: "custom", label: t("Custom"), on: custom, pick: () => { setMode("CUSTOM"); if (f.durationMin > 720) set("durationMin", 60); } },
                { id: "days", label: t("Multiple days"), on: mode === "DAYS", pick: () => { setMode("DAYS"); if (!until.date || until.date <= f.date) setUntil((u) => ({ ...u, date: dayAfter(f.date) })); } }].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={o.on}
                  onClick={o.pick}
                  className={cn(
                    "h-11 min-w-[5.5rem] flex-1 rounded-xl px-3 text-sm font-semibold whitespace-nowrap transition-[background-color,color,box-shadow] sm:flex-none",
                    o.on
                      ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.8)]"
                      : "bg-white text-zinc-300 ring-1 ring-inset ring-[#dcc590] hover:text-orange-600"
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {custom && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <ThemedSelect aria-label={t("Hours")} value={String(hours)} onChange={(e) => set("durationMin", Math.min(720, Math.max(15, Number(e.target.value) * 60 + mins)))} className="h-12 w-32 rounded-xl border border-zinc-800 bg-white pl-3.5 pr-8 text-[15px] text-zinc-100">
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={String(h)}>{h} {t("hr")}</option>
                  ))}
                </ThemedSelect>
                <ThemedSelect aria-label={t("Minutes")} value={String(mins)} onChange={(e) => set("durationMin", Math.min(720, Math.max(15, hours * 60 + Number(e.target.value))))} className="h-12 w-32 rounded-xl border border-zinc-800 bg-white pl-3.5 pr-8 text-[15px] text-zinc-100">
                  {[0, 15, 30, 45].map((m) => (
                    <option key={m} value={String(m)}>{m} {t("min")}</option>
                  ))}
                </ThemedSelect>
                <span className="text-sm font-medium text-[#6e4f12]">= {t(durationLabel(f.durationMin))}</span>
              </div>
            )}
            {mode === "DAYS" && (
              <div className="mt-3 grid grid-cols-1 gap-4 rounded-xl bg-white/70 p-3.5 ring-1 ring-inset ring-[#dcc590] sm:grid-cols-2">
                <div>
                  <span className={LABEL}>{t("Last day")}</span>
                  <DateField value={until.date} min={dayAfter(f.date)} max={maxDate} onChange={(e) => setUntil((u) => ({ ...u, date: e.target.value }))} aria-label={t("Last day")} />
                </div>
                <div>
                  <span className={LABEL}>{t("Leaves at")}</span>
                  <Time12Input value={until.time} onChange={(v) => setUntil((u) => ({ ...u, time: v }))} required />
                </div>
                <p className={cn("text-sm font-medium sm:col-span-2", daysOk ? "text-[#6e4f12]" : "text-red-600")}>
                  {daysOk ? `= ${t(durationLabel(daysMin))}` : t("The last day must be at least one day after the start (up to 30 days).")}
                </p>
              </div>
            )}
          </div>
        </FormCard>

        <FormCard icon={<MessageSquareText className="h-4 w-4" />} title={t("Notes for Security")} optional>
          <div className="sm:col-span-2">
            <textarea
              id="vip-notes"
              aria-label={t("Notes for Security")}
              rows={3}
              maxLength={300}
              value={f.notes}
              onChange={(e) => set("notes", e.target.value)}
              className={cn(FIELD, "h-auto min-h-[5.5rem] resize-none py-3 pl-3.5 leading-relaxed")}
            />
            <p className="mt-1 text-right text-xs tabular-nums text-zinc-500">{(f.notes ?? "").length}/300</p>
          </div>
        </FormCard>

        {/* Stays at the bottom of the pop-up while scrolling */}
        <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-col-reverse gap-2 border-t border-zinc-800 bg-[#f7f4f1] px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:flex-row sm:justify-end sm:px-6">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy} className="h-12">
            {t("Close")}
          </Button>
          <Button type="submit" loading={busy} className="h-12 sm:min-w-48">
            <Crown className="h-4 w-4" />
            {editing ? t("Save changes") : f.stage === "MET" ? t("Save visit") : t("Add VIP guest")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ── Admin: who else can add VIP guests ──────────────────────────────────

function AccessCard() {
  const t = useT();
  const list = useGateData<{ error: string } | { success: true; people: VipAccessPerson[] }>("vip-access-list", () => callGate("getVipAccessList", [], 15_000) as never, []);
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const found = useGateData<{ error: string } | { success: true; people: VipAccessPerson[] }>(
    needle.trim() ? `vip-candidates|${needle.trim()}` : null,
    () => callGate("searchVipCandidates", [needle.trim()], 15_000) as never,
    []
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const people = list.data && "success" in list.data ? list.data.people : [];
  const options = found.data && "success" in found.data ? found.data.people : [];

  const change = async (id: string, on: boolean) => {
    setBusy(id);
    setError(null);
    try {
      const res = (await callGate("setVipAccess", [id, on], 15_000)) as Done;
      if ("error" in res) setError(res.error);
      else {
        if (on) setQ("");
        await Promise.all([list.reload(), found.reload()]);
      }
    } catch {
      setError(t("Could not save. Check the connection and try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="overflow-hidden p-0">
      {/* Gold header, like the VIP details */}
      <div className="flex items-center gap-3 border-b border-[#ecdcae] bg-gradient-to-r from-[#fdf6e3] to-white px-4 py-4 sm:px-6">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-[#f0d27a] to-[#b8902f] text-[#1d1606] shadow-sm">
          <UserPlus className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold text-zinc-100">{t("Who can add VIP guests")}</p>
          <p className="text-sm text-zinc-500">{t("Directors, Deans and Admin always can. Allow other staff here.")}</p>
        </div>
      </div>
      {error && <Banner tone="error" onClose={() => setError(null)} className="mx-4 mt-4 sm:mx-6">{error}</Banner>}
      <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-2 lg:gap-8">
        {/* Left: find staff and allow them */}
        <section className="min-w-0 space-y-3">
          <p className="text-sm font-semibold uppercase tracking-[0.08em] text-zinc-500">{t("Allow staff")}</p>
          <SearchBox value={q} onChange={setQ} placeholder={t("Search staff by name or email…")} />
          {needle.trim() ? (
            <ul className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border border-zinc-800 bg-white">
              {found.loading && !options.length ? (
                <li className="px-4 py-3 text-sm text-zinc-500">{t("Searching…")}</li>
              ) : options.length === 0 ? (
                <li className="px-4 py-3 text-sm text-zinc-500">{t("No staff found")}</li>
              ) : (
                options.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-sm font-semibold text-orange-600">(p.name || "?").replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").charAt(0).toUpperCase()</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                      <span className="block truncate text-xs text-zinc-500">{p.title}</span>
                    </span>
                    <Button size="sm" loading={busy === p.id} onClick={() => void change(p.id, true)} className="h-9">
                      <Plus className="h-3.5 w-3.5" />
                      {t("Allow")}
                    </Button>
                  </li>
                ))
              )}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-zinc-700 px-4 py-6 text-center text-sm text-zinc-500">{t("Type a name or email to find staff.")}</p>
          )}
        </section>

        {/* Right: who can add now */}
        <section className="min-w-0 space-y-5">
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-[0.08em] text-zinc-500">{t("Always allowed")}</p>
            <div className="grid grid-cols-3 gap-2">
              {[t("Directors"), t("Deans"), t("Admin")].map((r) => (
                <span key={r} className="flex min-w-0 flex-col items-center gap-1 rounded-2xl border border-[#ecdcae] bg-[#fdf8ea] px-2 py-3 text-center">
                  <Crown className="h-5 w-5 text-[#b08a2e]" />
                  <span className="w-full truncate text-sm font-semibold text-zinc-100">{r}</span>
                </span>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.08em] text-zinc-500">
              {t("Allowed by Admin")}
              <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-xs tabular-nums normal-case tracking-normal text-zinc-300">{people.length}</span>
            </p>
            {people.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-zinc-700 px-4 py-6 text-center text-sm text-zinc-500">
                {list.loading ? t("Loading…") : t("No other staff allowed yet. Search to allow someone.")}
              </p>
            ) : (
              <ul className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border border-zinc-800 bg-white">
                {people.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#fbf1d6] to-[#f1dfae] text-sm font-semibold text-[#7a5600]">(p.name || "?").replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").charAt(0).toUpperCase()</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                      {p.title && <span className="block truncate text-xs text-zinc-500">{p.title}</span>}
                    </span>
                    <Button size="sm" variant="outline" loading={busy === p.id} onClick={() => void change(p.id, false)} className="h-9 text-red-600 hover:text-red-700">
                      <X className="h-3.5 w-3.5" />
                      {t("Remove")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </Card>
  );
}

// ── The page ────────────────────────────────────────────────────────────

export function VipHostPage({ manage, canAdd = true }: { manage: boolean; canAdd?: boolean }) {
  const t = useT();
  const now = useMinuteNow();
  const [tab, setTab] = useState<"OPEN" | "HISTORY" | "ACCESS">("OPEN");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useGateData<ListResult>(
    tab === "ACCESS" ? null : `vip-mine|${tab}|${page}`,
    () => callGate("getMyVipGuests", [tab === "HISTORY" ? "HISTORY" : "OPEN", page], 15_000) as Promise<ListResult>,
    [], { keepPrevious: true }
  );
  const res = data && "success" in data ? data : null;
  // A page emptied by a change (its last guest closed): back to the first page
  if (res && res.guests.length === 0 && res.total > 0 && page > 1) setPage(1);
  const problem = error ?? (data && "error" in data ? data.error : null);
  // The other list loads in the background, so switching tabs is instant
  useEffect(() => {
    prefetchGateData("vip-mine|HISTORY|1", () => callGate("getMyVipGuests", ["HISTORY", 1], 15_000), []);
    prefetchGateData("vip-mine|OPEN|1", () => callGate("getMyVipGuests", ["OPEN", 1], 15_000), []);
  }, []);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<VipGuest | null>(null);
  const [ask, setAsk] = useState<{ g: VipGuest; kind: "left" | "cancel" } | null>(null);
  // The guest whose details are open (a tap on a row)
  const [shown, setShown] = useState<VipGuest | null>(null);
  const [note, setNote] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!note || note.tone !== "success") return;
    const id = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(id);
  }, [note]);

  const close = async (g: VipGuest, kind: "left" | "cancel") => {
    try {
      const res = (await callGate(kind === "left" ? "markVipLeft" : "cancelVipGuest", [g.id], 15_000)) as Done;
      if ("error" in res) setNote({ tone: "error", text: res.error });
      else {
        setNote({ tone: "success", text: kind === "left" ? `${g.guestName} ${t("marked as left.")}` : t("Visit cancelled.") });
        forgetGateData("vip-mine|");
      }
    } catch {
      setNote({ tone: "error", text: t("Could not save. Check the connection and try again.") });
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-10">
      {/* Phones: title, then a full-width button; tablets and up: the button sits at the right */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-4 sm:flex-1 sm:items-center">
          <CrownBadge className="h-12 w-12 sm:h-14 sm:w-14" />
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-2xl font-light leading-tight tracking-tight text-zinc-100 sm:text-3xl">{t("VIP guests")}</h1>
            <p className="max-w-xl text-sm leading-relaxed text-zinc-400">{t("Security lets your guest in at once. Add their details, and mark them out when they leave.")}</p>
          </div>
        </div>
        {canAdd && (
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="h-11 w-full shrink-0 sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            {t("Add VIP guest")}
          </Button>
        )}
      </div>

      {note && (
        <Banner tone={note.tone} onClose={() => setNote(null)}>
          {note.text}
        </Banner>
      )}

      <SlideTabs
        label={t("VIP guests")}
        value={tab}
        onChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        options={[
          { id: "OPEN", label: t("Current") },
          { id: "HISTORY", label: t("History") },
          // Admin only: who else can add VIP guests
          ...(manage ? [{ id: "ACCESS" as const, label: t("Access") }] : []),
        ]}
        className="w-full max-w-lg"
      />

      {tab === "ACCESS" ? (
        <AccessCard />
      ) : loading && !res ? (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2" aria-busy="true" aria-label={t("Loading")}>
          {[0, 1].map((i) => (
            <GuestCardSkeleton key={i} />
          ))}
        </div>
      ) : problem && !res ? (
        <Card className="p-6 text-center">
          <p className="text-sm text-zinc-400">{problem}</p>
          <Button variant="outline" onClick={() => void reload()} className="mt-3 h-11">
            {t("Try again")}
          </Button>
        </Card>
      ) : res && res.guests.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-12 text-center animate-in fade-in-0 duration-300">
          <CrownBadge className="h-14 w-14" />
          <p className="mt-4 text-lg font-semibold text-zinc-100">{tab === "OPEN" ? t("No VIP guests now") : t("No past VIP guests")}</p>
          <p className="mt-1 max-w-sm text-sm text-zinc-400">
            {tab === "OPEN" ? t("When a VIP guest comes to meet you, add them here so Security knows who they are.") : t("Guests you marked as left, and cancelled visits, appear here.")}
          </p>
        </Card>
      ) : res ? (
        <div className={cn("space-y-3 transition-opacity animate-in fade-in-0 duration-300", loading && "opacity-60")}>
          <GuestTable guests={res.guests} now={now} onOpen={setShown} />
          {res.total > res.pageSize && <PagerBar page={res.page} pageSize={res.pageSize} total={res.total} onPageChange={setPage} itemLabel={t("guests")} />}
        </div>
      ) : null}

      <GuestForm
        open={formOpen}
        editing={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(msg, guest) => {
          setFormOpen(false);
          setNote({ tone: "success", text: msg });
          // The saved guest shows in the list at once (no waiting for a second load)
          const openList = tab === "OPEN" && page === 1 && res ? res : peekGateData<ListResult>("vip-mine|OPEN|1") ?? null;
          const openOk = openList && "success" in openList ? openList : null;
          forgetGateData("vip-mine|");
          if (openOk && guest) {
            const others = openOk.guests.filter((x) => x.id !== guest.id);
            const isNew = others.length === openOk.guests.length;
            const keep = !guest.leftAt && !guest.cancelledAt;
            const size = openOk.pageSize || 20;
            const guests = (keep ? [...others, guest] : others).sort((x, y) => x.visitAt.localeCompare(y.visitAt)).slice(0, size);
            const total = openOk.total + (keep && isNew ? 1 : 0) - (!keep && !isNew ? 1 : 0);
            // Page 1 shown at once; when a row from page 2 would be needed to fill it, it is checked again quietly
            seedGateData("vip-mine|OPEN|1", { ...openOk, guests, total }, guests.length >= Math.min(size, total) ? Date.now() : 0);
          }
          setTab("OPEN");
          setPage(1);
          if (shown && guest && shown.id === guest.id) setShown(guest.leftAt || guest.cancelledAt ? null : guest);
        }}
      />
      {/* A guest's full details, with what can be done next */}
      <Modal open={!!shown} onClose={() => setShown(null)} title={shown ? shown.guestName : ""} className="max-w-xl" frosted>
        {shown && (
          <GuestCard
            g={shown}
            now={now}
            onEdit={() => {
              setEditing(shown);
              setFormOpen(true);
            }}
            onLeft={() => {
              setAsk({ g: shown, kind: "left" });
              setShown(null);
            }}
            onCancel={() => {
              setAsk({ g: shown, kind: "cancel" });
              setShown(null);
            }}
          />
        )}
      </Modal>
      <ConfirmDialog
        open={!!ask}
        onClose={() => setAsk(null)}
        title={ask?.kind === "left" ? t("Mark guest as left?") : t("Cancel this visit?")}
        description={ask ? (ask.kind === "left" ? `${ask.g.guestName} · ${t("Security will see them as gone out.")}` : `${ask.g.guestName} · ${vipWhen(ask.g.visitAt)}`) : ""}
        confirmText={ask?.kind === "left" ? t("Mark left") : t("Cancel visit")}
        cancelText={t("Back")}
        variant={ask?.kind === "cancel" ? "danger" : "info"}
        onConfirm={() => {
          if (ask) void close(ask.g, ask.kind);
          setAsk(null);
        }}
      />
    </div>
  );
}
