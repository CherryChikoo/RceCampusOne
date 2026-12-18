"use client";

/**
 * Coolie books: the coolie rows (record view and the Coolie payments list), the
 * action forms and the bar for the coolies ticked in a record. Per coolie:
 * Out (a break), In (came back), Final Out (left for the day) and, for the Civil
 * Engineer, Paid. Office logins get the clean white look; Security's tablet keeps
 * the bigger, bolder one (big).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BadgeCheck, CheckCircle2, Loader2, LogIn, LogOut, Power, Wallet, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { BILL_PAY_MODES } from "@/lib/registers/definitions";
import { cn } from "@/lib/utils";
import { registerMessage } from "./localize";

export type CoolieForm = "out" | "in" | "final" | "pay" | "amount" | null;
export type CoolieKind = Exclude<CoolieForm, null>;

/** Whole numbers only: digits as typed, nothing else */
export const digitsOnly = (v: string) => v.replace(/\D/g, "").slice(0, 9);

const GRADIENT = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)]";
/** One colour per action, solid (Security): Out for a break = amber, back In = green, Final Out for the day = rose */
const OUT_BTN = "bg-amber-700 text-white shadow-sm hover:bg-amber-800";
const IN_BTN = "bg-emerald-700 text-white shadow-sm hover:bg-emerald-800";
const FINAL_BTN = "bg-rose-700 text-white shadow-sm hover:bg-rose-800";
const OUTLINE = "border border-zinc-700 bg-white text-zinc-200 hover:bg-zinc-950";
const BOX = "field-box flex h-12 w-full rounded-2xl border-[1.5px] border-zinc-300 bg-zinc-50 px-4 text-base text-zinc-100 outline-none";

/** "14:05" → "2:05 PM" */
export function clock12(v: string | null | undefined): string {
  const m = typeof v === "string" ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  if (!m) return v ?? "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`;
}

export type CoolieRowInfo = {
  no: string | null;
  name: string;
  gender?: string | null;
  /** A small line under the name (contractor, book…) */
  sub?: string | null;
  inTime: string | null;
  outTime: string | null;
  final: boolean;
  trips: { in: string | null; out: string | null }[];
  outRemark?: string | null;
  outBy?: string | null;
  paid: { amount: number | null; title: string; remark?: string | null; by?: string } | null;
};

/** "In 9:46 AM → Out 10:30 AM · In 11:00 AM" */
function TripLine({ r, big }: { r: CoolieRowInfo; big: boolean }) {
  const t = useT();
  const parts = [
    ...r.trips.map((x) => ({ i: x.in, o: x.out })),
    { i: r.inTime, o: r.outTime },
  ].filter((x) => x.i || x.o);
  if (parts.length === 0) return null;
  // Each trip on one line: "In 1:49 AM → Out —" (short: more coolies fit on the screen)
  const cell = (label: string, time: string | null, tone: string) => (
    <span className={cn("inline-flex items-baseline gap-1.5 whitespace-nowrap leading-none", big ? "px-3 py-1.5" : "px-2.5 py-1.5")}>
      <span className={cn("font-semibold uppercase tracking-wide", tone, big ? "text-xs" : "text-[11px]")}>{label}</span>
      <span className={cn("whitespace-nowrap font-bold tabular-nums", time ? "text-zinc-100" : "text-zinc-400", big ? "text-base" : "text-sm")}>{time ? clock12(time) : "—"}</span>
    </span>
  );
  return (
    <span className="flex flex-wrap items-center gap-2">
      {parts.map((p, k) => (
        <span key={k} className="inline-flex items-center overflow-hidden rounded-lg border border-zinc-800 bg-white">
          {cell(t("In"), p.i, "text-orange-600")}
          <span className="w-px bg-zinc-800" aria-hidden="true" />
          {cell(t("Out"), p.o, "text-slate-500")}
        </span>
      ))}
    </span>
  );
}

export function StatusPill({ r, big = false }: { r: Pick<CoolieRowInfo, "outTime" | "final">; big?: boolean }) {
  const t = useT();
  const size = big ? "px-3 py-1.5 text-base" : "px-2.5 py-1 text-[13px]";
  if (r.final)
    return big ? (
      <span className={cn("inline-flex items-center whitespace-nowrap rounded-full bg-slate-700 font-semibold text-white", size)}>{t("Left for the day")}</span>
    ) : (
      <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-rose-600 font-semibold text-white shadow-[0_4px_10px_-6px_rgba(225,29,72,0.8)]", size)}>
        <Power className="h-3.5 w-3.5" aria-hidden="true" />
        {t("Left for the day")}
      </span>
    );
  if (r.outTime) return <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-slate-500/10 font-semibold text-slate-700", size)}>{t("Out")}</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 font-semibold text-amber-800", size)}>
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
      </span>
      {t("Inside")}
    </span>
  );
}

export function PaidPill({ paid, big = false }: { paid: NonNullable<CoolieRowInfo["paid"]>; big?: boolean }) {
  const t = useT();
  return (
    <span
      title={paid.title}
      className={cn("inline-flex items-center gap-1 rounded-full bg-orange-500/10 font-semibold tabular-nums text-orange-700", big ? "px-3 py-1.5 text-base" : "px-2.5 py-1 text-xs")}
    >
      <BadgeCheck className={big ? "h-5 w-5" : "h-3.5 w-3.5"} aria-hidden="true" /> {t("Paid")}
      {paid.amount !== null && ` ₹${paid.amount}`}
    </span>
  );
}

type RowAction = { onClick: () => void };

/** One coolie, as a clean row: number, name, trips, status and the buttons that apply */
export function CoolieRowCard({
  r,
  big = false,
  open = true,
  tick,
  onOpen,
  onPointerDown,
  actions,
  extra,
  children,
}: {
  r: CoolieRowInfo;
  /** Security's tablet look */
  big?: boolean;
  /** The entry is not closed yet (Out / In / Final Out only then) */
  open?: boolean;
  tick?: { checked: boolean; toggle: () => void };
  onOpen?: () => void;
  onPointerDown?: () => void;
  actions: { out?: RowAction; in?: RowAction; final?: RowAction; pay?: RowAction; amount?: RowAction };
  /** Shown after the pills (e.g. the list's own chevron) */
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  const btn = cn("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-semibold transition-transform active:scale-[0.97]", big ? "h-11 px-4 text-base" : "h-10 px-3.5 text-sm");
  const icon = big ? "h-5 w-5" : "h-4 w-4";
  const note = [r.outRemark, r.outBy].filter(Boolean).join(" · ");
  const hasActions = (open && !!(actions.out || actions.in || actions.final)) || (!!actions.pay && !r.paid) || (!!actions.amount && !!r.paid);
  if (!big) return <OfficeRow r={r} open={open} tick={tick} onOpen={onOpen} onPointerDown={onPointerDown} actions={actions} extra={extra} note={note} hasActions={hasActions}>{children}</OfficeRow>;
  return (
    <li className={cn("bg-white", big ? "px-4 py-3" : "px-3 py-2.5 sm:px-4")}>
      {/* Who: tick, number, name and book — the date and the way into the record on the right */}
      <div className="flex items-center gap-3">
        {tick && (
          // A 44 px tap area around the box
          <label className="-mx-1.5 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              aria-label={`${t("Select")} — ${r.name}`}
              checked={tick.checked}
              onChange={tick.toggle}
              className="h-6 w-6 shrink-0 accent-orange-600"
            />
          </label>
        )}
        <div
          onPointerDown={onPointerDown}
          onClick={onOpen}
          className={cn("flex min-w-0 flex-1 items-center gap-3", onOpen && "cursor-pointer")}
        >
          <span className={cn("icon-tile flex shrink-0 items-center justify-center rounded-xl px-1.5 font-bold tabular-nums", big ? "h-10 min-w-10 text-base" : "h-9 min-w-9 text-sm")}>
            {r.no ?? "–"}
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn("block break-words font-semibold leading-snug text-zinc-100", big ? "text-lg" : "text-base")}>
              {r.name}
              {r.gender && <span className={cn("ml-2 font-medium text-zinc-500", big ? "text-base" : "text-[13px]")}>{t(r.gender)}</span>}
            </span>
            {r.sub && <span className={cn("mt-0.5 block break-words text-zinc-500", big ? "text-base" : "text-[13px]")}>{r.sub}</span>}
            {/* Phones: the status under the name, so the name keeps the full width */}
            <span className="mt-1.5 flex sm:hidden">
              <StatusPill r={r} big={big} />
            </span>
          </span>
        </div>
        <span className="hidden shrink-0 sm:flex">
          <StatusPill r={r} big={big} />
        </span>
        {extra && <div className="flex shrink-0 items-center gap-2">{extra}</div>}
      </div>

      {/* Second line: times and paid, then the buttons that apply */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <TripLine r={r} big={big} />
          {r.paid && <PaidPill paid={r.paid} big={big} />}
        </div>
        {hasActions && (
          <div className="flex flex-wrap items-center gap-2">
            {open && actions.out && (
              <button type="button" onClick={(e) => { e.stopPropagation(); actions.out!.onClick(); }} className={cn(btn, OUT_BTN)}>
                <LogOut className={icon} aria-hidden="true" /> {t("Mark Out")}
              </button>
            )}
            {open && actions.in && (
              <button type="button" onClick={(e) => { e.stopPropagation(); actions.in!.onClick(); }} className={cn(btn, IN_BTN)}>
                <LogIn className={icon} aria-hidden="true" /> {t("Mark In")}
              </button>
            )}
            {open && actions.final && (
              <button type="button" onClick={(e) => { e.stopPropagation(); actions.final!.onClick(); }} className={cn(btn, FINAL_BTN)}>
                <Power className={icon} aria-hidden="true" /> {t("Final Out")}
              </button>
            )}
            {actions.pay && !r.paid && (
              <button type="button" onClick={(e) => { e.stopPropagation(); actions.pay!.onClick(); }} className={cn(btn, GRADIENT)}>
                <Wallet className={icon} aria-hidden="true" /> {t("Mark paid")}
              </button>
            )}
          </div>
        )}
      </div>
      {(note || r.paid?.remark) && (
        <div className={cn("mt-2 space-y-0.5 px-1 text-zinc-500", big ? "text-base" : "text-[13px]")}>
          {note && (
            <p className="break-words">
              <span className="font-semibold">{t("Out")}:</span> {note}
            </p>
          )}
          {r.paid?.remark && (
            <p className="break-words">
              <span className="font-semibold">{t("Paid")}:</span> {r.paid.remark}
              {r.paid.by && <span> · {r.paid.by}</span>}
            </p>
          )}
        </div>
      )}
      {children}
    </li>
  );
}

/** Small soft buttons (office look): one tone per action; 44 px tall on touch screens, smaller with a mouse */
const SOFT = "inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold ring-1 ring-inset transition-[background-color,transform] active:scale-[0.97] [@media(pointer:fine)]:h-9";
const SOFT_OUT = "bg-amber-50 text-amber-800 ring-amber-500/35 hover:bg-amber-100";
const SOFT_IN = "bg-emerald-50 text-emerald-800 ring-emerald-500/35 hover:bg-emerald-100";
const SOFT_FINAL = "bg-rose-50 text-rose-700 ring-rose-500/30 hover:bg-rose-100";
const SOFT_PAY = "bg-orange-50 text-orange-700 ring-orange-500/40 hover:bg-orange-100";

/**
 * Office look (Civil Engineer / Estate Manager): one calm row per coolie.
 * Laptops: tick · number · name · times · status · paid / buttons on one line.
 * Phones and tablets: name and status on top, times and buttons under them.
 */
/** Phones: In, Out and Status side by side — small label on top, the value big under it */
function FactStrip({ r }: { r: CoolieRowInfo }) {
  const t = useT();
  const label = "block text-[11px] font-semibold uppercase tracking-wide";
  const time = (v: string | null) => (
    <span className={cn("mt-0.5 block whitespace-nowrap text-sm font-bold tabular-nums min-[400px]:text-[15px]", v ? "text-zinc-100" : "text-zinc-500")}>{v ? clock12(v) : "—"}</span>
  );
  const status = r.final
    ? { text: t("Left"), cls: "text-rose-700", dot: "bg-rose-600", box: "bg-rose-50" }
    : r.outTime
      ? { text: t("Out"), cls: "text-slate-700", dot: "bg-slate-500", box: "bg-white" }
      : { text: t("Inside"), cls: "text-amber-800", dot: "bg-amber-500", box: "bg-amber-50" };
  return (
    <div className="grid grid-cols-[1fr_1fr_1.3fr] divide-x divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800 bg-white">
      <span className="min-w-0 px-2 py-2 min-[400px]:px-2.5">
        <span className={cn(label, "text-emerald-700")}>{t("In")}</span>
        {time(r.inTime)}
      </span>
      <span className="min-w-0 px-2 py-2 min-[400px]:px-2.5">
        <span className={cn(label, "text-sky-700")}>{t("Out")}</span>
        {time(r.outTime)}
      </span>
      <span className={cn("min-w-0 px-2.5 py-2", status.box)}>
        <span className={cn(label, "text-zinc-500")}>{t("Status")}</span>
        <span className={cn("mt-0.5 flex items-center gap-1.5 text-[13px] font-bold leading-tight", status.cls)}>
          {r.final ? <Power className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <span className={cn("h-2 w-2 shrink-0 rounded-full", status.dot)} aria-hidden="true" />}
          <span className="min-w-0 truncate whitespace-nowrap">{status.text}</span>
        </span>
      </span>
    </div>
  );
}

function OfficeRow({
  r,
  open,
  tick,
  onOpen,
  onPointerDown,
  actions,
  extra,
  note,
  hasActions,
  children,
}: {
  r: CoolieRowInfo;
  open: boolean;
  tick?: { checked: boolean; toggle: () => void };
  onOpen?: () => void;
  onPointerDown?: () => void;
  actions: { out?: RowAction; in?: RowAction; final?: RowAction; pay?: RowAction; amount?: RowAction };
  extra?: ReactNode;
  note: string;
  hasActions: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const buttons = hasActions && (
    <>
      {open && actions.out && (
        <button type="button" onClick={stop(actions.out.onClick)} className={cn(SOFT, SOFT_OUT)}>
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> {t("Mark Out")}
        </button>
      )}
      {open && actions.in && (
        <button type="button" onClick={stop(actions.in.onClick)} className={cn(SOFT, SOFT_IN)}>
          <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> {t("Mark In")}
        </button>
      )}
      {open && actions.final && (
        <button type="button" onClick={stop(actions.final.onClick)} className={cn(SOFT, SOFT_FINAL)}>
          <Power className="h-3.5 w-3.5" aria-hidden="true" /> {t("Final Out")}
        </button>
      )}
      {actions.pay && !r.paid && (
        <button type="button" onClick={stop(actions.pay.onClick)} className={cn(SOFT, SOFT_PAY)}>
          <Wallet className="h-3.5 w-3.5" aria-hidden="true" /> {t("Mark paid")}
        </button>
      )}
      {/* Paid without an amount (e.g. Mark all paid): add it; with one: change it */}
      {actions.amount && r.paid && (
        <button type="button" onClick={stop(actions.amount.onClick)} className={cn(SOFT, r.paid.amount === null ? SOFT_PAY : "bg-white text-zinc-300 ring-zinc-700 hover:bg-zinc-950")}>
          <Wallet className="h-3.5 w-3.5" aria-hidden="true" /> {r.paid.amount === null ? t("Add amount") : t("Change amount")}
        </button>
      )}
    </>
  );
  return (
    <li className={cn("px-3 py-3 transition-colors sm:px-4", tick?.checked ? "bg-orange-50/80" : "bg-white")}>
      <div className="flex items-center gap-2.5 sm:gap-3">
        {tick && (
          // A 44 px tap area around the box
          <label className="-mx-1.5 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" aria-label={`${t("Select")} — ${r.name}`} checked={tick.checked} onChange={tick.toggle} className="h-5 w-5 shrink-0 accent-orange-600" />
          </label>
        )}
        <div onPointerDown={onPointerDown} onClick={onOpen} className={cn("flex min-w-0 flex-1 items-center gap-3", onOpen && "cursor-pointer")}>
          <span className="icon-tile flex h-9 min-w-9 shrink-0 items-center justify-center rounded-xl px-1.5 text-sm font-bold tabular-nums">{r.no ?? "–"}</span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[15px] font-semibold leading-snug text-zinc-100">{r.name}</span>
            {(r.gender || r.sub) && (
              <span className="mt-0.5 block break-words text-[13px] text-zinc-500">{[r.gender ? t(r.gender) : "", r.sub ?? ""].filter(Boolean).join(" · ")}</span>
            )}
          </span>
        </div>
        {/* Laptops: everything on this one line */}
        <span className="hidden shrink-0 lg:flex">
          <TripLine r={r} big={false} />
        </span>
        <span className="hidden shrink-0 lg:flex">
          <StatusPill r={r} />
        </span>
        {(r.paid || hasActions) && (
          <span className="hidden shrink-0 items-center gap-2 lg:flex">
            {r.paid && <PaidPill paid={r.paid} />}
            {buttons}
          </span>
        )}
        {extra && <div className="flex shrink-0 items-center gap-2">{extra}</div>}
      </div>
      {/* Phones and tablets: In | Out | Status as three clear labelled boxes, then paid and the buttons */}
      <div className="mt-2.5 lg:hidden">
        <FactStrip r={r} />
        {r.trips.length > 0 && (
          <p className="mt-1.5 px-1 text-[13px] text-zinc-500 tabular-nums">
            {t("Earlier")}: {r.trips.map((x) => `${x.in ? clock12(x.in) : "—"} → ${x.out ? clock12(x.out) : "—"}`).join(", ")}
          </p>
        )}
        {(r.paid || hasActions) && (
          <div className="mt-2 flex flex-wrap items-center gap-2 [&>button]:flex-1">
            {r.paid && <PaidPill paid={r.paid} />}
            {buttons}
          </div>
        )}
      </div>
      {(note || r.paid?.remark) && (
        <div className="mt-2 space-y-0.5 px-1 text-[13px] text-zinc-500">
          {note && (
            <p className="break-words">
              <span className="font-semibold">{t("Out")}:</span> {note}
            </p>
          )}
          {r.paid?.remark && (
            <p className="break-words">
              <span className="font-semibold">{t("Paid")}:</span> {r.paid.remark}
              {r.paid.by && <span> · {r.paid.by}</span>}
            </p>
          )}
        </div>
      )}
      {children}
    </li>
  );
}

const TITLES: Record<CoolieKind, string> = { out: "Mark Out", in: "Mark In", final: "Final Out", pay: "Mark paid", amount: "Save amount" };

/**
 * The form for one action on one or more coolies: remark (and for payments the
 * amount, whole rupees, and how it was paid). Returns an error message or null.
 */
export function CoolieActionForm({
  kind,
  count,
  big = false,
  remarkRequired = false,
  onSubmit,
  onCancel,
}: {
  kind: CoolieKind;
  count: number;
  big?: boolean;
  /** A remark is a must (an estate login's Out for a break) */
  remarkRequired?: boolean;
  onSubmit: (input: { amount: string; mode: string; remark: string }) => Promise<string | null>;
  onCancel: () => void;
}) {
  const t = useT();
  // Opening it brings it into view with a smooth glide (in a pop-up it may open below the fold)
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => boxRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    return () => cancelAnimationFrame(id);
  }, []);
  const [remark, setRemark] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<string>(BILL_PAY_MODES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = "text-sm font-semibold text-zinc-100";
  const must = kind === "out" && remarkRequired;
  const submit = async () => {
    if (must && !remark.trim()) return setError("Remark: enter why they go out now");
    if (kind === "amount" && !(Number(amount) > 0)) return setError("Amount: enter a valid amount");
    setBusy(true);
    setError(null);
    const err = await onSubmit({ amount, mode, remark: remark.trim() });
    setBusy(false);
    if (err) setError(err);
  };
  const Icon = kind === "pay" || kind === "amount" ? CheckCircle2 : kind === "in" ? LogIn : kind === "final" ? Power : LogOut;
  return (
    <div ref={boxRef} className="scroll-mb-6 space-y-4">
      {(kind === "pay" || kind === "amount") && (
        <>
          <label className="block space-y-1.5">
            <span className={label}>
              {count > 1 ? t("Amount each (₹)") : t("Amount (₹)")}{" "}
              {kind === "amount" ? <span className="text-orange-500">*</span> : <span className="font-medium text-zinc-500">({t("optional")})</span>}
            </span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(digitsOnly(e.target.value))}
              className={cn(BOX, "tabular-nums", big && "h-14 text-lg")}
            />
          </label>
          {Number(amount) > 0 && count > 1 && (
            <p className="text-sm font-semibold text-orange-700">{t("Total ₹{amount}", { amount: Number(amount) * count })}</p>
          )}
          {kind === "pay" && (
          <div className="space-y-1.5">
            <span className={label}>{t("Mode")}</span>
            <div role="radiogroup" aria-label={t("Mode")} className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3">
              {BILL_PAY_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={cn(
                    "whitespace-nowrap rounded-xl px-3 font-semibold transition-colors",
                    big ? "h-12 text-base" : "h-11 text-[15px]",
                    mode === m ? GRADIENT : "border border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40 hover:text-orange-700"
                  )}
                >
                  {t(m)}
                </button>
              ))}
            </div>
          </div>
          )}
        </>
      )}
      <label className="block space-y-1.5">
        <span className={label}>
          {t("Remark")} {must ? <span className="text-orange-500">*</span> : <span className="font-medium text-zinc-500">({t("optional")})</span>}
        </span>
        <textarea
          value={remark}
          rows={2}
          maxLength={kind === "pay" ? 300 : 200}
          placeholder={kind === "out" ? t("Why do they go out now?") : undefined}
          onChange={(e) => setRemark(e.target.value)}
          className={cn(BOX, "h-auto min-h-[72px] resize-none py-3", big && "text-lg")}
        />
      </label>
      {error && (
        <p role="alert" className="rounded-2xl border border-red-500/30 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
          {registerMessage(t, error)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={onCancel} className={cn("rounded-full font-semibold disabled:opacity-60", OUTLINE, big ? "h-14 text-lg" : "h-12 text-base")}>
          {t("Cancel")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className={cn("flex items-center justify-center gap-2 rounded-full font-semibold disabled:opacity-60", GRADIENT, big ? "h-14 text-lg" : "h-12 text-base")}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Icon className="h-5 w-5" aria-hidden="true" />} {t(TITLES[kind])}
        </button>
      </div>
    </div>
  );
}

export type CoolieHandler = (input: { amount: string; mode: string; remark: string }) => Promise<string | null>;

/** The bar under a record's coolies: what can be done to the ticked ones */
export function CoolieBar({
  picked,
  form,
  setForm,
  can,
  on,
  remarkRequired,
  big = false,
  onClear,
}: {
  /** Row numbers ticked */
  picked: number[];
  form: CoolieForm;
  setForm: (f: CoolieForm) => void;
  /** Every ticked coolie fits the action (and this login may do it) */
  can: Record<CoolieKind, boolean>;
  on: Partial<Record<CoolieKind, CoolieHandler>>;
  remarkRequired?: boolean;
  big?: boolean;
  onClear: () => void;
}) {
  const t = useT();
  if (picked.length === 0) return null;
  const btn = cn("flex items-center justify-center gap-2 rounded-full font-semibold active:scale-[0.98]", big ? "h-14 text-lg" : "h-12 text-[15px]");
  const any = (["out", "in", "final", "pay", "amount"] as CoolieKind[]).some((k) => on[k] && can[k]);
  const run = (k: CoolieKind): CoolieHandler => async (input) => {
    const err = await on[k]!(input);
    if (!err) {
      setForm(null);
      onClear();
    }
    return err;
  };
  return (
    <section
      className={cn(
        "space-y-3 rounded-3xl bg-white p-4 shadow-card",
        big ? "border-[1.5px] border-orange-500/60" : "border border-orange-500/30",
        // Office look: stays in view at the bottom while scrolling the coolies (not with a form open: it may be taller than the screen above a phone keyboard)
        !big && form === null && "sticky bottom-0 z-20 shadow-[0_-12px_32px_-16px_rgba(16,24,40,0.35)]"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn("font-semibold text-zinc-100", big ? "text-lg" : "text-base")}>{t("{n} selected", { n: picked.length })}</p>
        <button
          type="button"
          onClick={() => {
            setForm(null);
            onClear();
          }}
          className="inline-flex h-11 items-center gap-1 px-2 text-[15px] font-semibold text-zinc-500 hover:text-zinc-100"
        >
          <X className="h-4 w-4" aria-hidden="true" /> {t("Clear")}
        </button>
      </div>

      {form === null && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {on.out && can.out && (
            <button type="button" onClick={() => setForm("out")} className={cn(btn, OUT_BTN)}>
              <LogOut className="h-5 w-5" aria-hidden="true" /> {t("Mark selected Out")}
            </button>
          )}
          {on.in && can.in && (
            <button type="button" onClick={() => setForm("in")} className={cn(btn, IN_BTN)}>
              <LogIn className="h-5 w-5" aria-hidden="true" /> {t("Mark selected In")}
            </button>
          )}
          {on.final && can.final && (
            <button type="button" onClick={() => setForm("final")} className={cn(btn, FINAL_BTN)}>
              <Power className="h-5 w-5" aria-hidden="true" /> {t("Final Out selected")}
            </button>
          )}
          {on.pay && can.pay && (
            <button type="button" onClick={() => setForm("pay")} className={cn(btn, GRADIENT)}>
              <Wallet className="h-5 w-5" aria-hidden="true" /> {t("Mark selected paid")}
            </button>
          )}
          {on.amount && can.amount && (
            <button type="button" onClick={() => setForm("amount")} className={cn(btn, GRADIENT)}>
              <Wallet className="h-5 w-5" aria-hidden="true" /> {t("Add / change amount")}
            </button>
          )}
          {!any && <p className="text-sm font-medium text-zinc-500 sm:col-span-2">{t("Nothing can be done for this mix of coolies (some are already out or paid).")}</p>}
        </div>
      )}

      {form !== null && on[form] && (
        <CoolieActionForm key={form} kind={form} count={picked.length} big={big} remarkRequired={remarkRequired} onSubmit={run(form)} onCancel={() => setForm(null)} />
      )}
    </section>
  );
}
