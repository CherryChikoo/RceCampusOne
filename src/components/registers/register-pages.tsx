"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useT } from "@/components/providers/language-provider";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  ArrowLeftRight,
  LogIn,
  BedDouble,
  BedSingle,
  Briefcase,
  Car,
  CarTaxiFront,
  ChevronRight,
  CalendarClock,
  Truck,
  ClipboardCheck,
  ClipboardList,
  FileText,
  ContactRound,
  FileSignature,
  HardHat,
  House,
  KeyRound,
  NotebookPen,
  Package,
  PackageOpen,
  Plus,
  QrCode,
  School,
  Search,
  Shovel,
  ShieldCheck,
  Undo2,
  UsersRound,
  GraduationCap,
  type LucideIcon, History, EyeOff, X, ArrowLeft } from "lucide-react";
import { BackButton } from "@/components/ui/back-button";
import { GoBackButton } from "@/components/ui/go-back-button";
import { REGISTERS, REGISTER_BY_KEY, SECURITY_EDITABLE_REGISTERS, bookKeysOf, canEstateAct, isEntryRegister, isMergedKey, mergedDef, mergedKeyOfBook, type RegisterDef, type RegisterKey } from "@/lib/registers/definitions";
import { slugForKey } from "@/lib/registers/custom";
import { useGateData } from "@/lib/gate-cache";
import { REGISTER_COUNTS_QUERY } from "@/lib/gate-queries";
import { EntryRegisterView } from "./entry-register-view";
import { hasInsideChoice, startsWithOut } from "@/lib/registers/inside-choice";
import { prefetchEntryList } from "./entry-list-cache";
import { useLiveTopics } from "@/lib/realtime/live";
import dynamic from "next/dynamic";
import { EmptyState, Modal } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";
import { AddGuardTile } from "./add-guard";
import { CoolieListTile } from "./coolie-list";
import { LAST_OPENED_KEY, rememberOpenedRegister } from "@/lib/registers/last-opened";
import { setRegisterSecurityHidden } from "@/server/actions/register-visibility";
import { QuickEntryModal } from "./quick-entry";
import type { CheckInRegister } from "@/components/visits/arrival-alert";
import { warmCheckInQr } from "@/components/visits/checkin-qr-cache";
import { CheckInQrFrame, CheckInQrPlaceholder } from "@/components/visits/checkin-qr-frame";
import { AttendanceSheetView } from "./attendance-sheet";
import { SecurityDutyView, prefetchSecurityDuty } from "./security-duty";
import { GuardPinBook } from "./guard-pin-book";
import { CarBoard } from "./car-board";
import { AddKeyModal, KeyBoard } from "./key-board";
import { localizeRegister } from "./localize";
import { FacultyBookView, prefetchBookView,
  StudentBookView, HomeOutingSummaryView, HostelOutingView, VisitorsBookView } from "./derived-views";
import { rememberSecurityTab } from "@/lib/security-tab";
import { matchesEveryWord } from "@/lib/search/words";

export type RegisterViewer = "SECURITY" | "ADMIN" | "SECURITY_SUPERVISOR" | "GUARD_SUPERVISOR" | "ESTATE_MANAGER";

const BASE: Record<RegisterViewer, string> = {
  SECURITY: "/security",
  ADMIN: "/admin",
  SECURITY_SUPERVISOR: "/supervisor",
  GUARD_SUPERVISOR: "/supervisor",
  ESTATE_MANAGER: "/estate",
};

/** One recognisable icon per register (the list is long; icons make it scannable). */
/** Pass books (then Car Book and Auto Book) shown first on the registers list (lower = earlier); everything else keeps its order */
/** The registers list in sections, so guards find a register by what it is for */
const REGISTER_GROUPS: { title: string; keys: string[] }[] = [
  { title: "Passes", keys: ["BOYS_HOSTEL_OUTING", "LADIES_HOSTEL_OUTING", "FACULTY_BOOK", "STUDENT_BOOK", "HOME_OUTING_SUMMARY"] },
  { title: "Visitors", keys: ["VISITORS", "ADMISSION"] },
  { title: "Vehicles", keys: ["CAR_BOOK", "AUTO_IN_OUT", "WORK_VEHICLES", "AUTO_BOOK"] },
  { title: "Stock & materials", keys: ["SIROS_STOCK", "COLLEGE_STOCK", "RETURNABLE"] },
  { title: "Labour", keys: ["DAILY_LABOUR", "LABOUR_CONTRACT", "SIROS_DAILY_LABOUR", "COLLEGE_COOLIE", "SIROS_LABOUR_CONTRACT", "COOLI_BOOK"] },
  { title: "Daily & keys", keys: ["COLLEGE_DAILY", "KEYS"] },
  { title: "Staff", keys: ["SECURITY_DAILY", "SECURITY_ATTENDANCE", "GUARD_PINS"] },
];
/** Each section's own colour (tile icon, border and heading) */
const GROUP_TONE: Record<string, { icon: string; border: string; text: string; dot: string }> = {
  Passes: { icon: "bg-sky-500/15 text-sky-700", border: "border-sky-500/25", text: "text-sky-700", dot: "bg-sky-500" },
  Visitors: { icon: "bg-emerald-500/15 text-emerald-700", border: "border-emerald-500/25", text: "text-emerald-700", dot: "bg-emerald-500" },
  Vehicles: { icon: "bg-purple-500/15 text-purple-700", border: "border-purple-500/25", text: "text-purple-700", dot: "bg-purple-500" },
  "Stock & materials": { icon: "bg-amber-500/15 text-amber-700", border: "border-amber-500/25", text: "text-amber-700", dot: "bg-amber-500" },
  Labour: { icon: "bg-orange-500/15 text-orange-600", border: "border-orange-500/25", text: "text-orange-600", dot: "bg-orange-500" },
  "Daily & keys": { icon: "bg-cyan-500/15 text-cyan-700", border: "border-cyan-500/25", text: "text-cyan-700", dot: "bg-cyan-500" },
  Staff: { icon: "bg-blue-500/15 text-blue-700", border: "border-blue-500/25", text: "text-blue-700", dot: "bg-blue-500" },
};
const OTHER_TONE = { icon: "bg-zinc-950 text-zinc-300", border: "border-zinc-700", text: "text-zinc-400", dot: "bg-zinc-400" };

/** Registers in no section above (e.g. created in the portal) */
const OTHER_GROUP = "Other registers";

const PASS_BOOK_ORDER = ["BOYS_HOSTEL_OUTING", "LADIES_HOSTEL_OUTING", "FACULTY_BOOK", "STUDENT_BOOK", "CAR_BOOK", "AUTO_IN_OUT"];
const passBookRank = (key: string) => {
  const i = PASS_BOOK_ORDER.indexOf(key);
  return i < 0 ? PASS_BOOK_ORDER.length : i;
};

export const REGISTER_ICON: Record<RegisterKey, LucideIcon> = {
  FACULTY_BOOK: Briefcase,
  VISITORS: ContactRound,
  STUDENT_BOOK: GraduationCap,
  ADMISSION: School,
  CAR_BOOK: Car,
  AUTO_BOOK: CarTaxiFront,
  DAILY_LABOUR: HardHat,
  LABOUR_CONTRACT: FileSignature,
  SIROS_STOCK: Package,
  COLLEGE_STOCK: PackageOpen,
  SIROS_LABOUR_CONTRACT: UsersRound,
  SIROS_DAILY_LABOUR: HardHat,
  COLLEGE_COOLIE: Shovel,
  COOLI_BOOK: Shovel,
  COLLEGE_DAILY: NotebookPen,
  BOYS_HOSTEL_OUTING: BedDouble,
  LADIES_HOSTEL_OUTING: BedSingle,
  SECURITY_DAILY: ShieldCheck,
  SECURITY_ATTENDANCE: ClipboardCheck,
  GUARD_PINS: KeyRound,
  HOME_OUTING_SUMMARY: House,
  AUTO_IN_OUT: ArrowLeftRight,
  WORK_VEHICLES: Truck,
  KEYS: KeyRound,
  RETURNABLE: Undo2,
  VEHICLE_FLEET: Car,
  KEY_LIST: KeyRound,
};


/** Every login sees each pair of coolie / stock books as one tile (see MERGED_VIEWS): the first book of a pair becomes the tile */
function mergeTiles(list: RegisterDef[]): RegisterDef[] {
  const out: RegisterDef[] = [];
  const done = new Set<string>();
  for (const r of list) {
    const view = mergedKeyOfBook(r.key);
    if (!view) out.push(r);
    else if (!done.has(view)) {
      done.add(view);
      out.push(mergedDef(view));
    }
  }
  return out;
}

/** Old books Security never sees (records kept for the other logins) */
const SECURITY_RETIRED = ["AUTO_BOOK", "SIROS_LABOUR_CONTRACT", "COOLI_BOOK", "VEHICLE_FLEET", "KEY_LIST"];
/** Old books with no records (checked Dec 19): no login lists them, so every login sees the same books as Security.
 *  KEY_LIST still holds old records, so Admin / supervisors keep its tile. */
const RETIRED_EMPTY = ["AUTO_BOOK", "SIROS_LABOUR_CONTRACT", "COOLI_BOOK", "VEHICLE_FLEET"];

const TILE_ICON: Record<string, LucideIcon> = { ...REGISTER_ICON, COOLIES: HardHat, STOCK: Package, LABOUR: HardHat };

/** Create & manage registers (the builder): loaded when its panel is first opened (or the button touched) */
const loadRegisterBuilder = () => import("./register-builder");
const RegisterManager = dynamic(() => loadRegisterBuilder().then((m) => m.RegisterManager), {
  ssr: false,
  loading: () => <p className="py-6 text-center text-sm text-zinc-500">Loading…</p>,
});

/** Show QR (QR code library + visitor review): loaded only when a QR button is
 *  touched, so the registers list itself stays light. Meanwhile the pop-up shows
 *  the QR's own frame with a QR-shaped placeholder (nothing moves when it loads). */
const loadCheckInQrScreen = () => import("@/components/visits/checkin-qr-screen");
const CheckInQrScreen = dynamic(() => loadCheckInQrScreen().then((m) => m.CheckInQrScreen), {
  ssr: false,
  loading: () => (
    <CheckInQrFrame inModal>
      <CheckInQrPlaceholder />
    </CheckInQrFrame>
  ),
});

/** A QR button was touched: its code, the QR (only if none is kept) and the drawing code start loading */
function warmQr(register: CheckInRegister) {
  void loadCheckInQrScreen().catch(() => {});
  warmCheckInQr(register);
}

const LAST_OPENED_MAX_AGE_MS = 6 * 60 * 60_000;

/** Security sees these two as one "Hostel" tile (Boys / Ladies chosen inside) */
const HOSTEL_KEYS = ["BOYS_HOSTEL_OUTING", "LADIES_HOSTEL_OUTING"] as const;


export function RegistersHub({
  viewer,
  hidden = [],
  creatable = [],
  registers,
  extraRegisters,
  canBuild = false,
  only,
  footer,
  lead,
  securityHidden = [],
}: {
  viewer: RegisterViewer;
  hidden?: string[];
  /** Registers this user may add to: they get a "+" that opens the form right here */
  creatable?: string[];
  /** Built-in + portal-created registers (from the server); defaults to the built-in ones */
  registers?: RegisterDef[];
  /** Only the registers made in the portal (the built-in ones are already in the app): a much smaller page */
  extraRegisters?: RegisterDef[];
  /** Main Admin / Security Supervisor: show "Create & manage registers" */
  canBuild?: boolean;
  /** Security's other bottom tabs (Daily labours, Passes, Siros): just these books, under this title */
  only?: { title: string; keys: string[] };
  /** Extra tiles after the books (e.g. Gate Logs on the Passes tab) */
  footer?: React.ReactNode;
  /** A tile before the books (Security: the VIP guests register) */
  lead?: React.ReactNode;
  /** Registers switched off for Security (Admin / Supervisor see them marked "Disabled for Security") */
  securityHidden?: string[];
}) {
  const t = useT();
  const router = useRouter();
  const base = BASE[viewer];
  const isSecurity = viewer === "SECURITY";
  const allRegisters = registers ?? [...REGISTERS, ...(extraRegisters ?? [])];
  // Today's counts: the last ones show at once; fetched again only when a register
  // changed (live) — the gate cache (src/lib/gate-cache.ts) keeps them between visits.
  // The live listener keeps the connection up while this list is open.
  const countsData = useGateData<Record<string, number>>(REGISTER_COUNTS_QUERY.key, REGISTER_COUNTS_QUERY.fetch, REGISTER_COUNTS_QUERY.topics);
  const counts = countsData.data ?? {};
  // A merged tile (Coolie Book, Gate Stock Register) adds up its two books
  const todayOf = (key: string) => bookKeysOf(key).reduce((sum, k) => sum + (counts[k] ?? 0), 0);
  const openOf = (key: string) => bookKeysOf(key).reduce((sum, k) => sum + (counts[`open:${k}`] ?? 0), 0);
  useLiveTopics(["reg:"], () => {});
  // Security: this tab is where Go Back returns from a book
  useEffect(() => {
    if (isSecurity) rememberSecurityTab(window.location.pathname);
  }, [isSecurity]);

  const [query, setQuery] = useState("");
  // Create & manage registers: opens right here (no separate page); Security on / off per register
  const [managing, setManaging] = useState(false);
  // "Security access": the on / off switches take the place of the register cards (same page)
  // Kept in the address (?view=access): a reload stays here, and Back returns to the register cards
  const hubParams = useSearchParams();
  const [accessView, setAccessView] = useState(() => canBuild && hubParams.get("view") === "access");
  const showAccessView = (on: boolean) => {
    setAccessView(on);
    try {
      const url = on ? `${window.location.pathname}?view=access` : window.location.pathname;
      if (on) window.history.pushState(window.history.state, "", url);
      else window.history.replaceState(window.history.state, "", url);
    } catch {}
  };
  useEffect(() => {
    if (!canBuild) return;
    const onPop = () => setAccessView(new URLSearchParams(window.location.search).get("view") === "access");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [canBuild]);
  const [offForSecurity, setOffForSecurity] = useState<string[]>(securityHidden);
  const [visBusy, setVisBusy] = useState<string | null>(null);
  const [visError, setVisError] = useState<string | null>(null);
  /** One switch = one tile as Security sees it: a merged tile switches both of its books together */
  const setSecurityAccess = async (key: string, visible: boolean) => {
    const books = bookKeysOf(key);
    setVisBusy(key);
    setVisError(null);
    const before = offForSecurity;
    setOffForSecurity((cur) => (visible ? cur.filter((k) => !books.includes(k)) : [...cur, ...books.filter((b) => !cur.includes(b))]));
    try {
      for (const book of books) {
        const res = await setRegisterSecurityHidden(book, !visible);
        if ("error" in res) {
          setOffForSecurity(before);
          setVisError(t(res.error));
          break;
        }
        setOffForSecurity(res.hidden);
      }
    } catch {
      setOffForSecurity(before);
      setVisError(t("Could not save. Please try again."));
    }
    setVisBusy(null);
  };
  const [quickKey, setQuickKey] = useState<string | null>(null);
  // Visitors Book / Admission Book: the check-in QR shown as a pop-up right on the list
  const [qrKey, setQrKey] = useState<CheckInRegister | null>(null);
  // Security: one "Hostel" tile; tapping it asks Boys or Ladies
  const [hostelPick, setHostelPick] = useState(false);
  // An In / Out book with someone not marked Out yet: "Still inside" or "All records"
  const [insideChoice, setInsideChoice] = useState<{ href: string; name: string; open: number; out: boolean } | null>(null);
  /** Opening a register: asks first when someone is still inside (Security); otherwise opens it */
  const openRegister = (e: React.MouseEvent, key: string, href: string, name: string) => {
    rememberOpenedRegister(key);
    if (!isSecurity) return;
    // An In / Out book with someone still inside asks first: "Still inside" or "All records";
    // nobody inside → it opens straight to its records
    const open = openOf(key);
    if (open <= 0) return;
    const def = isMergedKey(key) ? mergedDef(key) : REGISTER_BY_KEY[key as RegisterKey];
    if (!def || !isEntryRegister(def) || !hasInsideChoice(def) || def.key === "CAR_BOOK" || def.key === "AUTO_IN_OUT" || def.key === "KEYS") return;
    e.preventDefault();
    setInsideChoice({ href, name, open, out: startsWithOut(def) });
  };

  // Back from a register: the list opens where that register is (not at the top),
  // and its row glows for a moment so the guard sees where they were
  useEffect(() => {
    let saved: { key?: string; at?: number } | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(LAST_OPENED_KEY) || "null");
    } catch {}
    if (!saved?.key || !saved.at || Date.now() - saved.at > LAST_OPENED_MAX_AGE_MS) return;
    const row = document.querySelector<HTMLElement>(`[data-register-row="${CSS.escape(saved.key)}"]`);
    if (!row) return;
    // After the router's own scroll on arrival
    const frame = requestAnimationFrame(() => row.scrollIntoView({ block: "center" }));
    // A soft pulse: the tile lifts a little and an orange glow spreads out and fades (twice)
    row.classList.add("animate-return");
    const timer = setTimeout(() => row.classList.remove("animate-return"), 1700);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, []);

  // The pass books come first (hostel outings, faculty, students), then the rest in their usual order
  const visible = allRegisters
    .filter((r) => !hidden.includes(r.key) && (!only || only.keys.includes(r.key)))
    .map((r, i) => ({ r, i }))
    .sort((a, b) => passBookRank(a.r.key) - passBookRank(b.r.key) || a.i - b.i)
    .map(({ r }) => r);
  const q = query.trim().toLowerCase();
  // Merged books (Coolie Book, Gate Stock Register) are one tile for every login, as Security sees them
  const tiles = mergeTiles(visible.filter((r) => !RETIRED_EMPTY.includes(r.key)));
  // Security access switches: exactly the tiles Security sees (merged books as one; retired books left out)
  const securityTiles = mergeTiles(visible.filter((r) => !SECURITY_RETIRED.includes(r.key)));
  const list = q
    ? tiles.filter((r) => matchesEveryWord(q, r.title, t(r.title), r.description, t(r.description)))
    : tiles;

  return (
    <div className={isSecurity ? "mx-auto max-w-3xl space-y-5" : "mx-auto max-w-7xl space-y-5"}>
      {/* Phones: the title on its own line, the buttons in a row under it (side by side they squeezed the title to one letter per line) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {!isSecurity && <BackButton href={base} label={t("Back to Dashboard")} />}
          <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100 flex flex-wrap items-center gap-2">
            {t(only ? only.title : isSecurity ? "Registers" : "Security Registers")}
          </h1>
        </div>
        {canBuild && (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center sm:justify-end">
            {/* Which registers Security sees: its own view, right here */}
            <button
              type="button"
              onClick={() => showAccessView(!accessView)}
              aria-pressed={accessView}
              className={cn(
                "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold leading-tight shadow-card transition-[background-color,border-color,color,transform] active:scale-[0.98]",
                accessView ? "border-orange-500/40 bg-orange-50 text-orange-700" : "border-zinc-800 bg-white text-zinc-100 hover:border-orange-500/40"
              )}
            >
              {accessView ? <ArrowLeft className="h-4 w-4 shrink-0" /> : <EyeOff className="h-4 w-4 shrink-0 text-orange-500" />}
              <span className="min-w-0 text-center">
                {accessView ? t("All registers") : (
                  <>
                    <span className="sm:hidden">{t("Show / hide")}</span>
                    <span className="hidden sm:inline">{t("Show / hide for Security")}</span>
                  </>
                )}
              </span>
            </button>
            {/* Make a new register or change one: a pop-up */}
            <button
              type="button"
              onPointerEnter={() => void loadRegisterBuilder()}
              onPointerDown={() => void loadRegisterBuilder()}
              onClick={() => setManaging(true)}
              className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 py-2 text-sm font-semibold leading-tight text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(207,62,37,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">{t("Create & manage registers")}</span>
              <span className="sm:hidden">{t("Registers")}</span>
            </button>
          </div>
        )}
      </div>

      {lead && !accessView ? lead : null}

      {/* Security access: the switches, in place of the register cards */}
      {canBuild && accessView && (
        <div className="space-y-5 animate-in fade-in-0 slide-in-from-top-1 duration-200">
          {(() => {
            const hiddenCount = securityTiles.filter((r) => bookKeysOf(r.key).some((k) => offForSecurity.includes(k))).length;
            const known = new Set(REGISTER_GROUPS.flatMap((g) => g.keys));
            const groups = [...REGISTER_GROUPS, { title: OTHER_GROUP, keys: [] as string[] }];
            return (
              <section className="space-y-5">
                {/* What this page does, and where things stand */}
                <div className="flex flex-col gap-3 rounded-3xl border border-zinc-800/80 bg-white p-4 shadow-card sm:flex-row sm:items-center sm:p-5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_8px_16px_-10px_rgba(210,52,32,0.75)]">
                    <EyeOff className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold text-zinc-100">{t("Which registers Security can see")}</p>
                    <p className="mt-0.5 text-sm text-zinc-500">
                      {t("Turn a register off and Security will not see it. You and the other logins still see it, marked Disabled for Security. Records are kept.")}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "w-fit shrink-0 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                      hiddenCount ? "bg-zinc-950 text-zinc-300 ring-zinc-800" : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                    )}
                  >
                    {hiddenCount ? t("{n} hidden from Security", { n: hiddenCount }) : t("All visible to Security")}
                  </span>
                </div>
                {visError && (
                  <p role="alert" data-keep className="w-fit max-w-full rounded-2xl border border-red-500/20 bg-white px-4 py-2.5 text-sm font-semibold text-red-600 shadow-[0_12px_28px_-18px_rgba(217,45,32,0.45)]">
                    {visError}
                  </p>
                )}
                {groups.map((group) => {
                  const rows = securityTiles.filter((r) =>
                    group.title === OTHER_GROUP ? !bookKeysOf(r.key).some((k) => known.has(k)) : bookKeysOf(r.key).some((k) => group.keys.includes(k))
                  );
                  if (rows.length === 0) return null;
                  const tone = GROUP_TONE[group.title] ?? OTHER_TONE;
                  return (
                    <div key={group.title} className="space-y-2.5">
                      <h2 className={cn("flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wider", tone.text)}>
                        <span className={cn("h-2 w-2 rounded-full", tone.dot)} aria-hidden="true" />
                        {t(group.title)}
                      </h2>
                      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {rows.map((r) => {
                          const Icon = TILE_ICON[r.key] ?? ClipboardList;
                          const on = !bookKeysOf(r.key).some((k) => offForSecurity.includes(k));
                          return (
                            <li key={r.key} className={cn("flex items-center gap-3 rounded-2xl border bg-white px-3.5 py-2.5 shadow-card transition-colors", on ? "border-zinc-800/80" : "border-dashed border-zinc-700")}>
                              <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", on ? tone.icon : "bg-zinc-950 text-zinc-500")}>
                                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className={cn("block truncate text-sm font-semibold", on ? "text-zinc-100" : "text-zinc-500")}>{t(r.title)}</span>
                                <span className={cn("block text-[11px] font-medium", on ? "text-emerald-600" : "text-zinc-500")}>
                                  {on ? t("Security sees it") : t("Hidden from Security")}
                                </span>
                              </span>
                              <Switch on={on} onChange={(v) => void setSecurityAccess(r.key, v)} disabled={visBusy === r.key} label={`${t("Security can see it")} — ${t(r.title)}`} />
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </section>
            );
          })()}
        </div>
      )}

      {canBuild && (
        <Modal open={managing} onClose={() => setManaging(false)} title={t("Create & manage registers")} anchor="top" className="max-w-3xl">
          {managing && <RegisterManager base={base} inline />}
        </Modal>
      )}

      {/* Find a register quickly */}
      {!only && !accessView && (
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Search registers…")}
          aria-label={t("Search registers…")}
          className="h-12 w-full rounded-full border border-zinc-800 bg-zinc-900 pl-11 pr-4 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
        />
      </div>

      )}

      {!accessView && list.length === 0 && (
        <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900 shadow-card">
          <EmptyState icon={<Search />} title={t("No register matches your search.")} description={t("Check the spelling or try another word.")} />
        </div>
      )}
      {!accessView && (only
        ? // One tab = one list of its books (coloured like their usual group, no group heading)
          [{ title: REGISTER_GROUPS.find((g) => g.keys.includes(only.keys[0]))?.title ?? OTHER_GROUP, keys: only.keys }]
        : // Security: the Staff books (only Head Security has them) come first
          [...(isSecurity ? [...REGISTER_GROUPS.filter((g) => g.title === "Staff"), ...REGISTER_GROUPS.filter((g) => g.title !== "Staff")] : REGISTER_GROUPS), { title: OTHER_GROUP, keys: [] as string[] }]
      ).map((group) => {
        const known = new Set(REGISTER_GROUPS.flatMap((g) => g.keys));
        const inGroup = (key: string) => bookKeysOf(key).some((k) => group.keys.includes(k));
        const rows = list.filter((r) => (group.title === OTHER_GROUP ? !bookKeysOf(r.key).some((k) => known.has(k)) : inGroup(r.key)));
        if (rows.length === 0) return null;
        return (
      <section
        key={group.title}
        // Head Security: their Staff books (duty, passwords, attendance, add guard) sit in their own framed box
        className={cn("space-y-2.5", isSecurity && group.title === "Staff" && "rounded-3xl border-2 border-dashed border-blue-600 p-3 sm:p-4")}
      >
        {only ? null : isSecurity ? (
          <h2 className={cn("flex items-center gap-2 px-1 text-sm font-bold uppercase tracking-wide", (GROUP_TONE[group.title] ?? OTHER_TONE).text)}>
            <span className={cn("h-2.5 w-2.5 rounded-full", (GROUP_TONE[group.title] ?? OTHER_TONE).dot)} aria-hidden="true" />
            {t(group.title)}
          </h2>
        ) : (
          <h2 className={cn("flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wider", (GROUP_TONE[group.title] ?? OTHER_TONE).text)}>
            <span className={cn("h-2 w-2 rounded-full", (GROUP_TONE[group.title] ?? OTHER_TONE).dot)} aria-hidden="true" />
            {t(group.title)}
            <span className="font-medium normal-case tracking-normal text-zinc-500">· {rows.length}</span>
          </h2>
        )}
      <ul
        className={
          isSecurity
            ? "grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4"
            : "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
        }
      >
        {rows.map((r) => {
          const Icon = TILE_ICON[r.key] ?? ClipboardList;
          // Security: the Visitors Book is the Visitors screen itself (its 4 buttons; no second visitors screen)
          const href = isSecurity && r.key === "VISITORS" ? "/security/visitors" : `${base}/registers/${slugForKey(r.key)}`;
          const n = todayOf(r.key);
          // Visitors Book / Admission Book: a QR button shows the check-in QR here (visitors fill the form on their phone)
          const checkInQr = isSecurity && (r.key === "VISITORS" || (r.key === "ADMISSION" && creatable.includes(r.key)));
          // "+": entry registers open their form here
          // Attendance opens its monthly sheet instead of a form
          const quickAdd = isEntryRegister(r) && bookKeysOf(r.key).some((k) => creatable.includes(k)) && !["SECURITY_ATTENDANCE", "SECURITY_DAILY", "GUARD_PINS"].includes(r.key);
          // On touch: the register's page and its list start loading while the tap completes
          const prefetch = () => {
            router.prefetch(href);
            if (isEntryRegister(r) && !["SECURITY_ATTENDANCE", "SECURITY_DAILY", "GUARD_PINS"].includes(r.key)) prefetchEntryList(r.key);
            if (r.key === "SECURITY_DAILY") prefetchSecurityDuty();
            // Pass books (Faculty, Students, Visitors, Hostel): their records start loading now too
            prefetchBookView(r.key);
          };
          const tone = GROUP_TONE[group.title] ?? OTHER_TONE;
          const tileName = r.key === "VISITORS" ? t("Visitors Book") : t(r.title);
          const bothHostels = isSecurity && rows.some((x) => x.key === "BOYS_HOSTEL_OUTING") && rows.some((x) => x.key === "LADIES_HOSTEL_OUTING");
          if (bothHostels && r.key === "LADIES_HOSTEL_OUTING") return null;
          if (bothHostels && r.key === "BOYS_HOSTEL_OUTING") {
            const total = (counts.BOYS_HOSTEL_OUTING ?? 0) + (counts.LADIES_HOSTEL_OUTING ?? 0);
            return (
              <li key="HOSTEL" data-register-row="HOSTEL" className="relative min-w-0 rounded-3xl transition-colors duration-700 [contain:layout]">
                <button
                  type="button"
                  onPointerDown={() => {
                    // Both books start loading while the tap completes
                    for (const k of HOSTEL_KEYS) {
                      router.prefetch(`${base}/registers/${slugForKey(k)}`);
                      // The hostel books are pass books (not entry lists): their own first screen
                      prefetchBookView(k);
                    }
                  }}
                  onClick={() => setHostelPick(true)}
                  className={cn(
                    "flex h-full min-h-[8.5rem] w-full flex-col gap-2 rounded-3xl border-[1.5px] bg-zinc-900 p-3.5 text-left shadow-card transition-[background-color,transform] hover:bg-zinc-950 active:scale-[0.98]",
                    tone.border
                  )}
                >
                  <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", tone.icon)}>
                    <BedDouble className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span className="text-balance break-words text-base font-bold leading-snug text-zinc-100 [hyphens:manual] sm:text-lg">{t("Hostel Student Outing Book")}</span>
                  {total > 0 && (
                    <span className="mt-auto inline-flex h-8 w-fit items-center rounded-full bg-sky-600 px-3 text-sm font-bold leading-none tabular-nums text-white shadow-sm">
                      {t("{n} today", { n: total })}
                    </span>
                  )}
                </button>
              </li>
            );
          }
          if (isSecurity) {
            const action = checkInQr ? (
              <button
                type="button"
                onPointerDown={() => warmQr(r.key as CheckInRegister)}
                onFocus={() => warmQr(r.key as CheckInRegister)}
                onClick={() => setQrKey(r.key as CheckInRegister)}
                aria-label={`${t("Show QR")} — ${tileName}`}
                className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-orange-600 text-white shadow-[0_4px_10px_-6px_rgba(207,62,37,0.6)] transition-[background-color,transform] hover:bg-orange-700 active:scale-95"
              >
                <QrCode className="h-5 w-5" />
              </button>
            ) : quickAdd ? (
              <button
                type="button"
                onClick={() => setQuickKey(r.key)}
                aria-label={`${t("New entry")} — ${tileName}`}
                className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-orange-600 text-white shadow-[0_4px_10px_-6px_rgba(207,62,37,0.6)] transition-[background-color,transform] hover:bg-orange-700 active:scale-95"
              >
                <Plus className="h-5 w-5" />
              </button>
            ) : null;
            return (
              <li key={r.key} data-register-row={r.key} className="relative min-w-0 rounded-3xl transition-colors duration-700 [contain:layout]">
                <Link
                  href={href}
                  // Fully preloaded while on screen (live site): a tap opens the register without the loading screen.
                  // Light: these pages do no database work of their own (kept lookups), and are reused for 5 minutes.
                  prefetch={true}
                  onPointerDown={prefetch}
                  onFocus={prefetch}
                  onClick={(e) => openRegister(e, r.key, href, tileName)}
                  className={cn(
                    "flex h-full min-h-[8.5rem] flex-col gap-2 rounded-3xl border-[1.5px] bg-zinc-900 p-3.5 shadow-card transition-[background-color,transform] hover:bg-zinc-950 active:scale-[0.98]",
                    tone.border
                  )}
                >
                  <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", tone.icon)}>
                    <Icon className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <span
                    className={cn(
                      "text-balance break-words font-bold leading-snug text-zinc-100 [hyphens:manual]",
                      // One size for every card (the title uses the card's full width)
                      "text-base sm:text-lg"
                    )}
                  >
                    {tileName.replace(/-/g, "‑")}
                  </span>
                  {(n > 0 || openOf(r.key) > 0) && (
                    <span className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                      {openOf(r.key) > 0 && (
                        <span className="inline-flex h-8 w-fit items-center rounded-full bg-amber-500 px-3 text-sm font-bold leading-none tabular-nums text-white shadow-sm">
                          {t(isEntryRegister(r) && startsWithOut(r) ? "{n} out" : "{n} inside", { n: openOf(r.key) })}
                        </span>
                      )}
                      {n > 0 && (
                        <span className="inline-flex h-8 w-fit items-center rounded-full bg-sky-600 px-3 text-sm font-bold leading-none tabular-nums text-white shadow-sm">
                          {t("{n} today", { n })}
                        </span>
                      )}
                    </span>
                  )}
                </Link>
                {action}
              </li>
            );
          }
          // Other logins: one white card per register (the whole card opens it; QR / + sit in its corner)
          const openNow = openOf(r.key);
          const action = checkInQr || quickAdd;
          return (
            <li key={r.key} data-register-row={r.key} className="relative min-w-0 rounded-3xl transition-colors duration-700">
              <Link
                href={href}
                // The page is loaded in the background while the card is on screen, so a tap opens it at
                // once (light: the page itself only checks access); the records start loading on touch
                prefetch={true}
                onPointerDown={prefetch}
                onFocus={prefetch}
                onClick={(e) => openRegister(e, r.key, href, t(r.title))}
                className="group flex h-full flex-col gap-2.5 rounded-3xl border border-zinc-800/80 bg-white p-4 shadow-card transition-[transform,border-color] duration-200 hover:-translate-y-0.5 hover:border-orange-500/30 hover:shadow-[0_18px_34px_-24px_rgba(207,62,37,0.55)] active:translate-y-0 active:scale-[0.99] sm:p-5"
              >
                {/* Top line: icon, name, and the arrow (or room for the QR / + button) */}
                <span className="flex items-center gap-3">
                  <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ring-inset ring-white/60", tone.icon)}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold leading-snug text-zinc-100">{t(r.title)}</span>
                    {bookKeysOf(r.key).some((k) => offForSecurity.includes(k)) && (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold text-zinc-400 ring-1 ring-inset ring-zinc-800">
                        <EyeOff className="h-3 w-3" aria-hidden="true" />
                        {t("Disabled for Security")}
                      </span>
                    )}
                  </span>
                  {action ? (
                    <span className="h-10 w-10 shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-zinc-500 transition-[background-color,color,transform] duration-200 group-hover:translate-x-0.5 group-hover:bg-orange-50 group-hover:text-orange-600" aria-hidden="true">
                      <ChevronRight className="h-4 w-4" />
                    </span>
                  )}
                </span>
                {/* What it is: full width under the name */}
                <span className="line-clamp-2 text-[13px] leading-relaxed text-zinc-500">{t(r.description)}</span>
                {(n > 0 || openNow > 0) && (
                  <span className="mt-auto flex flex-wrap gap-1.5 pt-0.5">
                    {openNow > 0 && (
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800 ring-1 ring-inset ring-amber-300/70">
                        {t(isEntryRegister(r) && startsWithOut(r) ? "{n} out" : "{n} inside", { n: openNow })}
                      </span>
                    )}
                    {n > 0 && (
                      <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-sky-700 ring-1 ring-inset ring-sky-300/70">
                        {t("{n} today", { n })}
                      </span>
                    )}
                  </span>
                )}
              </Link>
              {checkInQr ? (
                <button
                  type="button"
                  // The QR screen's code and the QR start loading while the tap completes
                  onPointerDown={() => warmQr(r.key as CheckInRegister)}
                  onFocus={() => warmQr(r.key as CheckInRegister)}
                  onClick={() => setQrKey(r.key as CheckInRegister)}
                  aria-label={`${t("Show QR")} — ${t(r.title)}`}
                  className="absolute right-4 top-[18px] flex h-10 w-10 sm:right-5 sm:top-[22px] items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.75)] transition-transform active:scale-95"
                >
                  <QrCode className="h-[18px] w-[18px]" />
                </button>
              ) : quickAdd ? (
                <button
                  type="button"
                  onClick={() => setQuickKey(r.key)}
                  aria-label={`${t("New entry")} — ${t(r.title)}`}
                  className="absolute right-4 top-[18px] flex h-10 w-10 sm:right-5 sm:top-[22px] items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.75)] transition-transform active:scale-95"
                >
                  <Plus className="h-[18px] w-[18px]" />
                </button>
              ) : null}
            </li>
          );
        })}
        {/* Head Security (the only guard who sees the Security Passwords book): add a new guard and their login */}
        {isSecurity && group.title === "Staff" && !hidden.includes("GUARD_PINS") && <AddGuardTile />}
        {/* Labour: the coolie list (edit details, mark Not working) */}
        {isSecurity && group.title === "Labour" && <CoolieListTile />}
      </ul>
      </section>
        );
      })}
      {footer}

      <Modal open={!!insideChoice} onClose={() => setInsideChoice(null)} title={insideChoice?.name ?? ""} className="max-w-md">
        {insideChoice && (
          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() => {
                const href = insideChoice.href;
                setInsideChoice(null);
                router.push(`${href}?view=inside`);
              }}
              className="flex min-h-[5.5rem] items-center gap-4 rounded-3xl border-2 border-amber-500 bg-amber-500/15 px-5 text-left shadow-card transition-transform active:scale-[0.98]"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white">
                <LogIn className="h-6 w-6" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 text-xl font-bold leading-tight text-amber-800">{t(insideChoice.out ? "Not back yet" : "Still inside")}</span>
              <span className="rounded-full bg-amber-600 px-3 py-1 text-lg font-bold tabular-nums text-white">{insideChoice.open}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const href = insideChoice.href;
                setInsideChoice(null);
                router.push(href);
              }}
              className="flex min-h-[5.5rem] items-center gap-4 rounded-3xl border-2 border-zinc-600 bg-zinc-900 px-5 text-left shadow-card transition-transform active:scale-[0.98]"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-600">
                <FileText className="h-6 w-6" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 text-xl font-bold text-zinc-100">{t("All records")}</span>
            </button>
          </div>
        )}
      </Modal>

      <Modal open={hostelPick} onClose={() => setHostelPick(false)} title={t("Choose the hostel")} className="max-w-md">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {HOSTEL_KEYS.map((k) => {
            const boys = k === "BOYS_HOSTEL_OUTING";
            const n = counts[k] ?? 0;
            const Bed = boys ? BedDouble : BedSingle;
            return (
              <Link
                key={k}
                href={`${base}/registers/${slugForKey(k)}`}
                prefetch={true}
                onClick={() => {
                  rememberOpenedRegister("HOSTEL");
                  setHostelPick(false);
                }}
                className={cn(
                  "flex min-h-[7.5rem] flex-col items-center justify-center gap-2 rounded-3xl border-2 p-4 text-center shadow-card transition-transform active:scale-[0.98]",
                  boys ? "border-sky-500/50 bg-sky-500/10 text-sky-700" : "border-pink-500/50 bg-pink-500/10 text-pink-700"
                )}
              >
                <Bed className="h-9 w-9" aria-hidden="true" />
                <span className="text-xl font-bold">{t(boys ? "Boys Hostel" : "Ladies Hostel")}</span>
                {n > 0 && <span className="text-sm font-semibold tabular-nums">{t("{n} today", { n })}</span>}
              </Link>
            );
          })}
        </div>
      </Modal>

      {/* Keys Book: "+" registers a new key (the board does the Out / In) */}
      {quickKey === "KEYS" && <AddKeyModal onClose={() => setQuickKey(null)} onSaved={() => void countsData.reload()} />}
      {quickKey && quickKey !== "KEYS" && (
        <QuickEntryModal
          registerKey={quickKey}
          def={tiles.find((r) => r.key === quickKey) ?? allRegisters.find((r) => r.key === quickKey)}
          onClose={() => setQuickKey(null)}
          onSaved={() => void countsData.reload()}
        />
      )}

      {qrKey && (
        <Modal
          open
          onClose={() => setQrKey(null)}
          // Short, so it fits beside "Go Back" on a phone (also in Telugu)
          title={`${t(qrKey === "VISITORS" ? "Visitors" : "Admission")} QR`}
          className="max-w-xl"
        >
          <CheckInQrScreen key={qrKey} register={qrKey} inModal />
        </Modal>
      )}
    </div>
  );
}

export function RegisterPage({
  registerKey,
  viewer,
  canCreate,
  register,
  estateRole,
}: {
  registerKey: string;
  viewer: RegisterViewer;
  /** The estate login's own role (Civil Engineer marks coolies paid; Estate Manager does not) */
  estateRole?: string;
  /** May add entries (decided on the server, e.g. attendance = Head Security / Admin) */
  canCreate: boolean;
  /** The definition when it isn't built in (portal-created registers) */
  register?: RegisterDef;
}) {
  const t = useT();
  // Estate logins act only on their own books (the Estate Manager only views Work vehicles and the Siros books)
  const estateActs = viewer === "ESTATE_MANAGER" && canEstateAct(estateRole ?? "", registerKey);
  // Display copy in the reader's language (saved values and validation stay on the original)
  const def = useMemo(
    () => localizeRegister(register ?? REGISTER_BY_KEY[registerKey as RegisterKey], t),
    [register, registerKey, t]
  );
  const base = BASE[viewer];
  const isSecurity = viewer === "SECURITY";
  // Car Book / Auto Book (Security): the vehicle cards only; the records open with a button
  const boardBook = def.key === "CAR_BOOK" || def.key === "AUTO_IN_OUT" || def.key === "KEYS";
  // Car / Auto Book: the vehicle cards first; the records open from the button at the top (every login).
  // Other books show their records straight away.
  const [showRecords, setShowRecords] = useState(!boardBook);
  // "Still inside" (opened from the Registers list pop-up): only the records not marked Out yet
  const params = useSearchParams();
  const canInside = isEntryRegister(def) && hasInsideChoice(def) && !boardBook;
  // The tab shown: switched here at once (only the address is updated, no page load)
  const [insideTab, setInsideTab] = useState(() => params.get("view") === "inside");
  const insideView = canInside && insideTab;
  // The tab lights up at once; the list under it follows after the taps settle (fast taps no longer rebuild it each time)
  const listInside = useDeferredValue(insideView);
  const showTab = (inside: boolean) => {
    setInsideTab(inside);
    try {
      window.history.replaceState(window.history.state, "", inside ? "?view=inside" : window.location.pathname);
    } catch {}
  };
  // (An empty Still inside list just says so: switching away by itself made the tabs flash)

  let body: React.ReactNode;
  if (def.key === "SECURITY_DAILY") {
    // Duty plan for the coming days (Head Security)
    body = <SecurityDutyView />;
  } else if (def.key === "GUARD_PINS") {
    body = <GuardPinBook canSignOut={viewer === "GUARD_SUPERVISOR"} />;
  } else if (def.key === "SECURITY_ATTENDANCE") {
    // Monthly sheet like the paper register (marks + day remarks)
    body = <AttendanceSheetView />;
  } else if (isEntryRegister(def)) {
    body = (
      <>
        {/* Car Book / Auto Book: "View records" at the top, then the vehicles with one-tap Mark Out / Mark In */}
        {/* Other logins: the same button at the top, in the portal's premium look; the records open right under it */}
        {boardBook && !isSecurity && (
          <button
            type="button"
            onClick={() => setShowRecords((v) => !v)}
            aria-expanded={showRecords}
            className={cn(
              "flex h-12 w-full items-center justify-center gap-2.5 rounded-2xl text-[15px] font-semibold transition-[filter,transform,background-color] active:scale-[0.99] sm:w-auto sm:px-6",
              showRecords
                ? "border border-orange-500/25 bg-white text-orange-600 shadow-card hover:bg-orange-50"
                : "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(207,62,37,0.7)] hover:brightness-105"
            )}
          >
            <History className="h-5 w-5" aria-hidden="true" />
            {showRecords ? t("Hide previous records") : t("Show previous records")}
          </button>
        )}
        {boardBook && !isSecurity && showRecords && (
          <EntryRegisterView
            def={def}
            canCreate={canCreate}
            canAdminEdit={viewer === "ADMIN"}
            canEdit={false}
            canVerify={estateActs}
            canAddDetails={viewer !== "ESTATE_MANAGER"}
            canEstateEdit={estateActs}
            canCoolieOut={estateActs || viewer === "ADMIN"}
            canCooliePay={(estateActs && (estateRole === "CIVIL_ENGINEER" || estateRole === "CIVIL_SUPERVISOR")) || viewer === "ADMIN"}
            insideOnly={false}
          />
        )}
        {boardBook && isSecurity && (
          <button
            type="button"
            onClick={() => setShowRecords((v) => !v)}
            aria-expanded={showRecords}
            className={cn(
              "flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl border-2 text-lg font-bold shadow-card active:scale-[0.99] sm:h-16 sm:text-xl",
              // Hide records: solid blue (not the orange View records)
              showRecords ? "border-sky-700 bg-sky-700 text-white hover:bg-sky-800" : "border-orange-500 bg-orange-50 text-orange-700 hover:bg-orange-100"
            )}
          >
            <FileText className="h-6 w-6" aria-hidden="true" />
            {showRecords ? t("Hide records") : t("View records")}
          </button>
        )}
        {boardBook && !(isSecurity && showRecords) &&
          (def.key === "KEYS" ? <KeyBoard canAct={canCreate && isSecurity} /> : <CarBoard registerKey={def.key as "CAR_BOOK" | "AUTO_IN_OUT"} canAct={canCreate && isSecurity} />)}
        {/* Still inside / All records: two tabs (Security) */}
        {canInside && isSecurity && (
          <div role="tablist" className="grid grid-cols-2 gap-2 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-950 p-1.5">
            {([
              { inside: true, label: t(isEntryRegister(def) && startsWithOut(def) ? "Not back yet" : "Still inside") },
              { inside: false, label: t("All records") },
            ] as const).map((tab) => {
              const on = insideView === tab.inside;
              return (
                <button
                  key={String(tab.inside)}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => {
                    if (on) return;
                    showTab(tab.inside);
                  }}
                  className={cn(
                    "flex min-h-14 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-center text-[15px] font-bold leading-tight transition-colors sm:gap-2 sm:px-2.5 sm:text-base",
                    // Still inside = amber · All records = blue (a colour of its own)
                    on ? (tab.inside ? "bg-amber-500 text-white shadow-sm" : "bg-sky-700 text-white shadow-sm") : tab.inside ? "text-amber-800 hover:bg-zinc-900" : "text-sky-800 hover:bg-zinc-900"
                  )}
                >
                  {tab.inside ? <LogIn className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" /> : <FileText className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" />}
                  <span className="min-w-0 [overflow-wrap:normal]">{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}
        {(!boardBook || (isSecurity && showRecords)) && (
        <EntryRegisterView
          key={listInside ? "inside" : "all"}
          def={def}
          canCreate={canCreate}
          canAdminEdit={viewer === "ADMIN"}
          canEdit={isSecurity && SECURITY_EDITABLE_REGISTERS.includes(def.key)}
          canVerify={estateActs}
          canAddDetails={viewer !== "SECURITY" && viewer !== "ESTATE_MANAGER"}
          canEstateEdit={estateActs}
          canCoolieOut={estateActs || viewer === "ADMIN"}
          canCooliePay={(estateActs && (estateRole === "CIVIL_ENGINEER" || estateRole === "CIVIL_SUPERVISOR")) || viewer === "ADMIN"}
          insideOnly={listInside}
          estateRole={viewer === "ESTATE_MANAGER" ? estateRole : undefined}
        />
        )}
      </>
    );
  } else if (def.key === "FACULTY_BOOK") {
    body = <FacultyBookView canMarkIn={isSecurity} />;
  } else if (def.key === "STUDENT_BOOK") {
    body = <StudentBookView />;
  } else if (def.key === "VISITORS") {
    body = <VisitorsBookView canRegister={isSecurity} canAdminEdit={viewer === "ADMIN"} />;
  } else if (def.key === "BOYS_HOSTEL_OUTING") {
    body = <HostelOutingView hostel="BOYS" />;
  } else if (def.key === "LADIES_HOSTEL_OUTING") {
    body = <HostelOutingView hostel="LADIES" />;
  }

  const header = (
    <div>
      {isSecurity ? <GoBackButton className="mb-3" /> : <BackButton href={viewer === "ESTATE_MANAGER" ? base : `${base}/registers`} label={t("All registers")} />}
      <h1 className={isSecurity ? "text-xl sm:text-2xl font-bold tracking-tight text-zinc-100" : "text-2xl sm:text-3xl font-light tracking-tight text-zinc-100"}>
        {def.title}
      </h1>
    </div>
  );
  // Home outing passbook: two buttons (Information / Counts); its screens have their own "←" heading
  if (!body) return <HomeOutingSummaryView header={header} title={def.title} />;

  return (
    // Duty plan: centred with its heading on wide screens (two columns from lg)
    <div className={def.key === "SECURITY_DAILY" ? "mx-auto w-full max-w-[1100px] space-y-5" : "space-y-5"}>
      {header}
      {body}
    </div>
  );
}

/**
 * One record of a book as a pop-up, opened right where the person is (Bills, Coolie payments):
 * the same record view and actions as inside the book, without leaving the screen.
 */
export function RecordPopup({
  registerKey,
  id,
  date,
  estateRole,
  onClose,
}: {
  registerKey: string;
  id: string;
  date: string;
  estateRole?: string;
  onClose: () => void;
}) {
  const def = REGISTER_BY_KEY[registerKey as RegisterKey];
  if (!def || !isEntryRegister(def)) return null;
  // View-only for books the login does not act on (Estate Manager: Work vehicles, Siros books)
  const acts = canEstateAct(estateRole ?? "", registerKey);
  return (
    <EntryRegisterView
      key={id}
      def={def}
      canCreate={false}
      canVerify={acts}
      canEstateEdit={acts}
      canCoolieOut={acts}
      canCooliePay={acts && (estateRole === "CIVIL_ENGINEER" || estateRole === "CIVIL_SUPERVISOR")}
      single={{ id, date, onClose }}
    />
  );
}
