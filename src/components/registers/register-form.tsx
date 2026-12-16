"use client";
import { ThemedSelect } from "@/components/ui/themed-select";
import { DateField } from "@/components/ui/date-field";
import { useT } from "@/components/providers/language-provider";
import { hostNameLabel } from "@/lib/visits/host-label";

import { useEffect, useRef, useState } from "react";
import { useCamera } from "@/components/ui/camera-capture";
import { HostPicker } from "@/components/visits/host-picker";
import { VisitCodeFields, visitInputReady, type VisitExitInput } from "@/components/visits/visit-code";

/** Ready to send: a 4-digit code, or (once locked, or by choice) Head Security's reason */
const visitCodeOk = (v: VisitExitInput, locked: boolean) => visitInputReady(v) && (!locked || v.visitOverride !== undefined);
import { AlertCircle, Briefcase, FileText, CalendarDays, Camera, CheckCircle2, FileX, ChevronDown, Clock, GraduationCap, History, Info, KeyRound, ImagePlus, Loader2, LogIn, LogOut, Mic, Plus, PlusCircle, RotateCcw, Save, Search, Trash2, Undo2, User, X } from "lucide-react";
import { callGate, warmGate } from "@/lib/gate-call";
import { Time12Input } from "@/components/ui/time-field";
import { DepartmentSelect } from "@/components/ui/department-select";
import { ContractorInput, CooliePicker, SirosPersonDialog, contractorItems, useSirosPeople } from "./siros-people";
import { ComboInput, useVehicleOptions, type ComboItem } from "./combo-input";
import { compressPhoto } from "@/lib/images/compress-photo";
import type { Direction, EntryRegister, FieldDef, GroupDef } from "@/lib/registers/definitions";
import { bookKeysOf, coolieListOfBook, isCoolieBook, isFieldRequired, pendingActions, yesNoWords } from "@/lib/registers/definitions";
import { workersInside } from "@/lib/registers/validate";
import { cn, formatDate, upperLatin } from "@/lib/utils";
import { QuickValueChips } from "@/components/registers/quick-values";
import { Modal } from "@/components/ui/primitives";
import type { KeyStudent } from "@/server/actions/registers";
import { useGateData } from "@/lib/gate-cache";
import { displayValue } from "./localize";
import { useSecurityLook } from "@/lib/ui/security-look";
import { ZoomablePhoto } from "@/components/ui/zoomable-photo";
import { yearLabel } from "@/lib/students/study";
import { matchesEveryWord } from "@/lib/search/words";

export type StaffOption = { id: string; name: string; employeeId: string | null };
type Values = Record<string, any>;

/**
 * What was typed in a new record, kept for this browser tab until it is saved:
 * a mistaken Back (or closing the form) loses nothing, and reopening the form
 * brings it all back. Cleared on save (clearRegisterDraft) or with "Clear form".
 */
const DRAFT_PREFIX = "gatepass:register-draft:";
const DRAFT_MAX_AGE_MS = 12 * 60 * 60_000;
type Draft = { values: Values; rows: Record<string, Values[]>; direction: Direction | null; oneWay: boolean; visitHost: string; at: number };

function readDraft(registerKey: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_PREFIX + registerKey) || "null") as Draft | null;
    return d && Date.now() - d.at < DRAFT_MAX_AGE_MS ? d : null;
  } catch {
    return null;
  }
}

/**
 * Save started (the form closes / clears at once): take the kept copy out, so a
 * new form doesn't show these details again. Put it back with restoreRegisterDraft
 * if the save fails, and the reopened form shows everything that was typed.
 */
const OPEN_PREFIX = "gatepass:register-form-open:";

/** A new-entry form was open on this register when the page went away (closed by the phone, reload) */
export function wasFormOpen(registerKey: string): boolean {
  try {
    return sessionStorage.getItem(OPEN_PREFIX + registerKey) === "1" && !!readDraft(registerKey);
  } catch {
    return false;
  }
}

export function takeRegisterDraft(registerKey: string): string | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_PREFIX + registerKey);
    sessionStorage.removeItem(DRAFT_PREFIX + registerKey);
    return raw;
  } catch {
    return null;
  }
}
export function restoreRegisterDraft(registerKey: string, raw: string | null) {
  if (!raw) return;
  try {
    sessionStorage.setItem(DRAFT_PREFIX + registerKey, raw);
  } catch {}
}

/** The record was saved: its kept copy is no longer needed */
export function clearRegisterDraft(registerKey: string) {
  try {
    sessionStorage.removeItem(DRAFT_PREFIX + registerKey);
  } catch {}
}

const filledIn = (v: unknown) => String(v ?? "").trim() !== "";

/** The last In / Out saved in this register (this tab), so the next fresh form starts on it */
const LAST_DIRECTION_PREFIX = "gatepass:register-direction:";
function readLastDirection(registerKey: string): Direction | null {
  try {
    const v = sessionStorage.getItem(LAST_DIRECTION_PREFIX + registerKey);
    return v === "IN" || v === "OUT" ? v : null;
  } catch {
    return null;
  }
}
function rememberDirection(registerKey: string, d: Direction | null | undefined) {
  if (d !== "IN" && d !== "OUT") return;
  try {
    sessionStorage.setItem(LAST_DIRECTION_PREFIX + registerKey, d);
  } catch {}
}
/** Anything typed or picked (a direction alone does not count) */
function hasTyped(values: Values, rows: Record<string, Values[]>, visitHost: string) {
  return (
    !!visitHost ||
    Object.values(values).some(filledIn) ||
    Object.values(rows).some((list) => list.some((row) => Object.values(row).some(filledIn)))
  );
}

// text-base on phones keeps iOS from zooming into the field
export const inputCls =
  "flex h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 [color-scheme:light] outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10 disabled:opacity-60";

export type PersonOption = { name: string; employeeId: string | null; designation: string | null; department: string | null };

// Faculty / staff list: shared by every picker; fetched again when over 30 s old
let peopleCache: { at: number; list: Promise<PersonOption[]> } | null = null;
function loadPeople(): Promise<PersonOption[]> {
  if (!peopleCache || Date.now() - peopleCache.at > 30_000) {
    peopleCache = {
      at: Date.now(),
      list: callGate("getRegisterPeopleOptions", [], 15_000).catch(() => {
        peopleCache = null;
        return [];
      }),
    };
  }
  return peopleCache.list;
}

const personLabel = (p: PersonOption) => (p.employeeId ? `${p.name} (${p.employeeId})` : p.name);

/**
 * Faculty / staff picker: type to search the portal's faculty, HODs, Deans and
 * Wardens and pick one, or just type a name that isn't listed.
 */
function PersonInput({
  id,
  value,
  onChange,
  onPick,
  required,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  onPick?: (p: PersonOption) => void;
  required?: boolean;
}) {
  const t = useT();
  const [people, setPeople] = useState<PersonOption[] | null>(null);
  const [open, setOpen] = useState(false);
  // The list opens downwards: scroll just enough that all of it shows above the sticky Save bar
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => listRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  useEffect(() => {
    let alive = true;
    loadPeople().then((list) => alive && setPeople(list));
    return () => {
      alive = false;
    };
  }, []);

  // A picked name shows the whole list again (to change it); typing searches
  const exact = (people ?? []).some((p) => personLabel(p) === value);
  const q = exact ? "" : value.trim().toLowerCase();
  const matches = (people ?? [])
    .filter(
      (p) =>
        matchesEveryWord(q, personLabel(p), p.department, p.designation)
    )
    // Nothing typed: everyone (scroll); typing: the best matches
    .slice(0, q ? 30 : 60);
  const inputRef = useRef<HTMLInputElement>(null);
  // The row under the finger / chosen with ↑ ↓ (Enter picks it)
  const [hi, setHi] = useState(-1);
  const pick = (p: PersonOption) => {
    onChange(personLabel(p));
    onPick?.(p);
    setOpen(false);
    setHi(-1);
  };
  // The typed letters, in orange
  const marked = (text: string) => {
    const at = q ? text.toLowerCase().indexOf(q) : -1;
    if (at < 0) return text;
    return (
      <>
        {text.slice(0, at)}
        <mark className="rounded bg-orange-500/15 px-0.5 font-bold text-orange-700">{text.slice(at, at + q.length)}</mark>
        {text.slice(at + q.length)}
      </>
    );
  };

  return (
    <div className="relative">
      <input
        ref={inputRef}
        id={id}
        value={value}
        required={required}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setHi(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && matches.length) {
            e.preventDefault();
            setOpen(true);
            setHi((h) => Math.min(h + 1, matches.length - 1));
          } else if (e.key === "ArrowUp" && matches.length) {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && hi >= 0 && matches[hi]) pick(matches[hi]);
          } else if (e.key === "Escape") setOpen(false);
        }}
        className={`${inputCls} ${value ? "pr-20" : "pr-11"}`}
      />
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center">
        {value && (
          <button
            type="button"
            aria-label={t("Clear")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange("");
              setOpen(true);
              inputRef.current?.focus();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-950 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("Show list")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setOpen((o) => !o);
            inputRef.current?.focus();
          }}
          className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-950 hover:text-zinc-200"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open && (
        <ul ref={listRef} id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto overscroll-contain rounded-2xl border border-zinc-800 bg-zinc-900 p-1 shadow-card">
          {people === null ? (
            <li className="flex items-center gap-2 px-3 py-3 text-base text-zinc-500">
              <Loader2 className="h-5 w-5 animate-spin" /> {t("Loading…")}
            </li>
          ) : matches.length === 0 ? (
            <li className="px-3 py-3 text-base font-semibold text-zinc-500">{t("Not in the list: the typed name will be saved.")}</li>
          ) : (
            matches.map((p, n) => {
              const chosen = personLabel(p) === value;
              return (
                <li key={personLabel(p)} role="option" aria-selected={chosen}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerEnter={() => setHi(n)}
                    onClick={() => pick(p)}
                    className={`flex min-h-12 w-full flex-col items-start justify-center rounded-xl px-3 py-2 text-left transition-colors sm:min-h-14 ${
                      chosen || n === hi ? "bg-orange-500/15" : "hover:bg-orange-500/10"
                    }`}
                  >
                    <span className="flex items-center gap-2 text-base font-semibold text-zinc-100 sm:text-lg">
                      {marked(p.name)}
                      {p.employeeId && <span className="text-sm font-medium text-zinc-500">({p.employeeId})</span>}
                      {chosen && <CheckCircle2 className="h-5 w-5 text-orange-500" />}
                    </span>
                    {(p.designation || p.department) && (
                      <span className="text-sm text-zinc-500">{[p.designation, p.department].filter(Boolean).join(" · ")}</span>
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Under a faculty / staff box: the person picked, in one clear green line
 * (name, designation · department); or, when the typed name is not in the
 * list, a box for their designation (saved in the field the pick would fill).
 */
function PersonPicked({
  id,
  value,
  designationKey,
  values,
  setValue,
}: {
  id: string;
  value: string;
  designationKey: string;
  values: Values;
  setValue: (key: string, v: string) => void;
}) {
  const t = useT();
  const [people, setPeople] = useState<PersonOption[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadPeople().then((list) => alive && setPeople(list));
    return () => {
      alive = false;
    };
  }, []);
  const typed = value.trim();
  if (!typed || people === null) return null;
  const picked = people.find((p) => personLabel(p) === typed);
  if (picked) {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-base font-semibold text-emerald-800">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
        <span className="min-w-0 break-words">
          {picked.name}
          {(picked.designation || picked.department) && (
            <span className="block text-sm font-medium text-emerald-700">{[picked.designation, picked.department].filter(Boolean).join(" · ")}</span>
          )}
        </span>
      </p>
    );
  }
  return (
    <div className="space-y-1.5 rounded-xl border-[1.5px] border-sky-500/40 bg-sky-500/5 p-3">
      <label htmlFor={`${id}-designation`} className="block text-base font-bold text-zinc-100">
        {t("Not in the list — their designation")}
      </label>
      <input
        id={`${id}-designation`}
        type="text"
        maxLength={100}
        autoComplete="off"
        value={String(values[designationKey] ?? "")}
        onChange={(e) => setValue(designationKey, e.target.value)}
        className={inputCls}
      />
    </div>
  );
}

// ─── Keys Book: "Key taken by" (Faculty / Staff or Student) ──────────────────

const HOLDER_TYPES = [
  { value: "Faculty / Staff", icon: Briefcase },
  { value: "Student", icon: GraduationCap },
] as const;

const isStudentValue = (v: string) => v === "Student";

/** Student searches already answered (typing back or searching again is instant) */
const keyStudentAnswers = new Map<string, KeyStudent[]>();

/**
 * A student by roll number or name: suggestions while typing (asked after a
 * short pause, answers kept), pick one. The name typed is kept when the
 * student is not in the list.
 */
function KeyStudentInput({
  id,
  value,
  picked,
  onType,
  onPick,
  required,
}: {
  id: string;
  value: string;
  /** Roll number of the picked student ("" while typing) */
  picked: string;
  onType: (v: string) => void;
  onPick: (s: KeyStudent) => void;
  required?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [, answered] = useState(0);
  // The search that could not be answered (its error shows only for it)
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const q = value.trim().replace(/\s+/g, " ");
  const byRoll = /\d/.test(q);
  const key = q.length >= (byRoll ? 2 : 3) ? (byRoll ? `r:${q.replace(/\s+/g, "").toUpperCase()}` : `n:${q.toLowerCase()}`) : null;
  const rows = key ? keyStudentAnswers.get(key) ?? null : null;
  const failed = !!key && failedKey === key;
  const searching = !!key && !picked && rows === null && !failed;
  // The row under the finger / mouse or chosen with ↑ ↓ (for this search only); Enter picks it
  const [hi, setHi] = useState<{ key: string | null; i: number }>({ key: null, i: -1 });
  const active = rows && hi.key === key ? Math.min(hi.i, rows.length - 1) : -1;
  const pick = (s: KeyStudent) => {
    onPick(s);
    setOpen(false);
  };
  // The typed part, in orange: the start of the roll number, or anywhere in the name
  const marked = (text: string, isRoll: boolean) => {
    const needle = isRoll ? q.replace(/\s+/g, "").toUpperCase() : q.toLowerCase();
    const at = isRoll ? (text.toUpperCase().startsWith(needle) ? 0 : -1) : text.toLowerCase().indexOf(needle);
    if (!needle || at < 0 || isRoll !== byRoll) return text;
    return (
      <>
        {text.slice(0, at)}
        <mark className="rounded bg-orange-500/15 px-0.5 font-bold text-orange-700">{text.slice(at, at + needle.length)}</mark>
        {text.slice(at + needle.length)}
      </>
    );
  };

  useEffect(() => {
    if (!key || picked || keyStudentAnswers.has(key)) return;
    const timer = setTimeout(() => {
      callGate("searchKeyStudents", [q], 15_000)
        .then((res: KeyStudent[]) => {
          if (Array.isArray(res)) {
            keyStudentAnswers.set(key, res);
            if (keyStudentAnswers.size > 300) keyStudentAnswers.delete(keyStudentAnswers.keys().next().value as string);
            answered((n) => n + 1);
          } else setFailedKey(key);
        })
        .catch(() => setFailedKey(key));
    }, 150);
    return () => clearTimeout(timer);
  }, [key, q, picked]);

  if (picked) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border-2 border-emerald-500/50 bg-emerald-500/10 px-4 py-3">
        <GraduationCap className="h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="break-words text-lg font-bold leading-snug text-zinc-100">{value}</p>
          <p className="break-all text-base font-semibold tabular-nums tracking-wide text-zinc-300">{picked}</p>
        </div>
        <button
          type="button"
          onClick={() => onType("")}
          className="h-11 shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-4 text-sm font-semibold text-orange-600 hover:bg-zinc-950"
        >
          {t("Change")}
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      {searching ? (
        <Loader2 className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-orange-500" aria-hidden="true" />
      ) : (
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
      )}
      <input
        id={id}
        value={value}
        required={required}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-busy={searching}
        aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          const n = rows?.length ?? 0;
          if (e.key === "ArrowDown" && n) {
            e.preventDefault();
            setOpen(true);
            setHi({ key, i: active < 0 ? 0 : Math.min(active + 1, n - 1) });
          } else if (e.key === "ArrowUp" && n) {
            e.preventDefault();
            setHi({ key, i: Math.max(active - 1, 0) });
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && rows && active >= 0) pick(rows[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        onChange={(e) => {
          const v = e.target.value;
          onType(/\d/.test(v) ? upperLatin(v) : v);
          setOpen(true);
        }}
        className={`${inputCls} pl-11`}
      />
      {open && key && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-1 shadow-card">
          {failed ? (
            <li className="px-3 py-2.5 text-sm text-red-600">{t("Could not search. Please try again.")}</li>
          ) : rows === null ? (
            <li className="flex items-center gap-2 px-3 py-2.5 text-sm text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("Searching…")}
            </li>
          ) : rows.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-zinc-500">{t("No student found. The typed name will be saved.")}</li>
          ) : (
            rows.map((s, i) => (
              <li key={s.roll} id={`${id}-opt-${i}`} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setHi({ key, i })}
                  onPointerDown={() => setHi({ key, i })}
                  onClick={() => pick(s)}
                  className={cn(
                    "flex min-h-12 w-full flex-col items-start justify-center rounded-xl px-3 py-2 text-left transition-colors",
                    i === active ? "bg-orange-500/15" : "hover:bg-orange-500/10"
                  )}
                >
                  <span className="text-base font-semibold text-zinc-100">{marked(s.name, false)}</span>
                  <span className="text-sm text-zinc-500">
                    <span className="font-bold tracking-wide text-zinc-300">{marked(s.roll, true)}</span>
                    {[s.department, s.year ? yearLabel(s.year, t) : null, s.section ? `${t("Section")} ${s.section}` : null]
                      .filter(Boolean)
                      .map((x) => ` · ${x}`)
                      .join("")}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Keys Book "Key taken by": Faculty / Staff or Student first; then the faculty
 * list (type to search) or the student search. The phone number and details
 * are added from their account when saved (no typing).
 */
export function KeyHolderInput({
  id,
  value,
  onChange,
  values,
  setValue,
  required,
  allowOther = false,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  values: Values;
  setValue: (key: string, v: string) => void;
  required?: boolean;
  /** Keys Book board: a third choice, "Other" (a typed name and an optional phone) */
  allowOther?: boolean;
}) {
  const t = useT();
  const type = String(values.holderType ?? "");
  const holderId = String(values.holderId ?? "");
  const choose = (next: string) => {
    if (next === type) return;
    setValue("holderType", next);
    setValue("holderId", "");
    setValue("phone", "");
    onChange("");
  };
  const typed = (v: string) => {
    onChange(v);
    setValue("holderId", "");
  };
  const isStudent = type === "Student";
  // Faculty are saved as "Name (Employee ID)": the card shows the name alone
  const shownName = holderId && value.endsWith(` (${holderId})`) ? value.slice(0, -(holderId.length + 3)) : value;
  const PickedIcon = isStudent ? GraduationCap : Briefcase;
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t("Faculty / Student")} className={cn("grid gap-2", allowOther ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2")}>
        {(allowOther ? [...HOLDER_TYPES, { value: "Other", icon: User }] : HOLDER_TYPES).map(({ value: v, icon: Icon }) => {
          const on = type === v;
          return (
            <button
              key={v}
              type="button"
              aria-pressed={on}
              onClick={() => choose(v)}
              className={cn(
                "flex min-h-14 min-w-0 items-center justify-center gap-1.5 rounded-2xl border-2 px-2 py-1.5 text-center text-base font-bold leading-tight outline-none transition-[background-color,border-color,color,transform] focus-visible:ring-4 focus-visible:ring-orange-500/30 active:scale-[0.98] sm:min-h-16 sm:gap-2 sm:text-lg",
                v === "Other" && "col-span-2 sm:col-span-1",
                on ? "border-orange-600 bg-orange-600 text-white shadow-sm" : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-orange-500/60"
              )}
            >
              {on ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />}
              {/* Wraps onto two lines when the words are long (Telugu), never cut off */}
              <span className="min-w-0 break-words">{t(v === "Other" ? "Other" : isStudentValue(v) ? "Student" : "Faculty / Staff")}</span>
            </button>
          );
        })}
      </div>

      {type && holderId ? (
        /* The person picked: just the name, with Change (their ID, phone and details are saved with it) */
        <div className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-emerald-500/50 bg-emerald-500/10 px-3 py-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
            <PickedIcon className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 break-words text-lg font-bold leading-snug text-zinc-100">{shownName}</p>
          <button
            type="button"
            onClick={() => typed("")}
            className="h-10 shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-4 text-sm font-semibold text-orange-600 hover:bg-zinc-950"
          >
            {t("Change")}
          </button>
        </div>
      ) : type === "Faculty / Staff" ? (
        <PersonInput
          id={id}
          value={value}
          required={required}
          onChange={typed}
          onPick={(p) => setValue("holderId", p.employeeId ?? "")}
        />
      ) : isStudent ? (
        <KeyStudentInput
          id={id}
          value={value}
          picked=""
          required={required}
          onType={typed}
          onPick={(s) => {
            onChange(s.name);
            setValue("holderId", s.roll);
          }}
        />
      ) : type === "Other" ? (
        /* Neither faculty nor student: the name typed, and the phone if known */
        <div className="space-y-2">
          <input
            id={id}
            type="text"
            value={value}
            maxLength={100}
            required={required}
            autoComplete="off"
            placeholder={t("Name")}
            aria-label={t("Name")}
            onChange={(e) => onChange(e.target.value)}
            className={inputCls}
          />
          <input
            id={`${id}-phone`}
            type="tel"
            inputMode="tel"
            value={String(values.phone ?? "")}
            maxLength={20}
            autoComplete="off"
            placeholder={t("Phone Number (optional)")}
            aria-label={t("Phone Number (optional)")}
            onChange={(e) => setValue("phone", e.target.value.replace(/[^0-9+\s-]/g, ""))}
            className={inputCls}
          />
        </div>
      ) : null}
    </div>
  );
}

const OTHER_CHOICE = "__other__";

/** Choice list plus "Other", which opens a box to type any value (e.g. Shift: A / B / C / Other). */
function ChoiceWithOther({
  id,
  options,
  value,
  onChange,
  required,
}: {
  id: string;
  options: readonly string[];
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  const t = useT();
  const [choice, setChoice] = useState(() => (value && !options.includes(value) ? OTHER_CHOICE : value));
  const [custom, setCustom] = useState(() => (value && !options.includes(value) ? value : ""));
  return (
    <div className="space-y-2">
      <ThemedSelect
        id={id}
        value={choice}
        required={required}
        onChange={(e) => {
          setChoice(e.target.value);
          onChange(e.target.value === OTHER_CHOICE ? custom.trim() : e.target.value);
        }}
        className={`${inputCls} [&>option]:bg-zinc-900`}
      >
        <option value="">{t("— Select —")}</option>
        {options.map((o) => (
          <option key={o} value={o}>{t(o)}</option>
        ))}
        <option value={OTHER_CHOICE}>{t("Other")}</option>
      </ThemedSelect>
      {choice === OTHER_CHOICE && (
        <input
          type="text"
          value={custom}
          maxLength={60}
          required={required}
          autoFocus
          aria-label={t("Type here")}
          onChange={(e) => {
            setCustom(e.target.value);
            onChange(e.target.value.trim());
          }}
          className={inputCls}
        />
      )}
    </div>
  );
}

/** Plain number box (no up / down arrows): keeps digits and one decimal point. */
/** "125000.5" → "1,25,000.5" (Indian grouping; what is being typed after the dot stays as it is) */
function groupedNumber(v: string): string {
  const raw = numericOnly(v);
  if (!raw) return "";
  const [int, dec] = raw.split(".");
  const grouped = int ? Number(int).toLocaleString("en-IN") : "0";
  return dec !== undefined ? `${grouped}.${dec}` : grouped;
}

/** Whole numbers only: digits as typed */
function numericOnly(v: string): string {
  return v.replace(/\D/g, "").slice(0, 10);
}

/** Large save button pinned to the bottom of the popup while the form scrolls. */
// Docked Save bar: a soft shadow above it so fields scrolling underneath read as
// "more above", and a gap before it so the last field is never tucked under it.
// It sticks at -bottom-4 / -bottom-6 (the popup body's padding): a sticky bar stops
// at the padding edge, so at bottom-0 a strip was left below it with fields
// scrolling through.
const stickyFooterCls =
  "sticky -bottom-4 sm:-bottom-6 z-10 -mx-4 -mb-4 sm:-mx-6 sm:-mb-6 !mt-6 space-y-2 rounded-b-3xl border-t border-zinc-800 bg-zinc-900 px-4 pt-3 pb-4 sm:px-6 sm:pb-6 shadow-[0_-12px_24px_-14px_rgba(16,24,40,0.25)]";
const saveBtnCls =
  "inline-flex w-full h-14 items-center justify-center gap-2 rounded-full text-base font-semibold text-white transition-[background-color,transform] active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100";

/** Today's date and a live clock. The server records its own time when saving. */
export function LiveDateTime() {
  const tr = useT();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    // Minutes only: a ticking seconds display changed width and made the form below jump
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  const time = now
    ? now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })
    : "—";
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3">
      {/* Fixed layout (never re-wraps): date and time side by side */}
      <div className="flex items-center gap-x-5 whitespace-nowrap">
        <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
          <CalendarDays className="h-4 w-4 text-orange-400" /> {now ? formatDate(now) : "—"}
        </span>
        <span className="flex items-center gap-2 text-base font-semibold text-zinc-100 tabular-nums">
          <Clock className="h-4 w-4 text-orange-400" /> {time}
        </span>
      </div>
    </div>
  );
}

/** Date and time on one small line ("1 Nov · 11:27 pm"). The server records its own time when saving. */
function CompactDateTime() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);
  const text = now
    ? `${now.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} · ${now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}`
    : "—";
  return (
    <p className="flex items-center gap-1.5 whitespace-nowrap text-sm font-medium text-zinc-300 tabular-nums">
      <Clock className="h-4 w-4 text-orange-400" aria-hidden="true" /> {text}
    </p>
  );
}

/** Fields the new-entry form shows (no date / time boxes, only the chosen side's reading) */
function visibleFields(def: EntryRegister, direction: Direction | null, values: Record<string, unknown> = {}): FieldDef[] {
  const m = def.movement;
  const side = m && direction ? (direction === "IN" ? m.in : m.out) : null;
  const readingKeys = new Set([m?.in.readingKey, m?.out.readingKey].filter(Boolean) as string[]);
  return def.fields.filter(
    (f) =>
      f.type !== "date" &&
      f.type !== "time" &&
      f.key !== m?.directionField &&
      (!readingKeys.has(f.key) || f.key === side?.readingKey) &&
      !f.formHidden &&
      // Shown only after its button (e.g. phone number after "No bill")
      (!f.showWhen || values[f.showWhen] === "yes") &&
      // Shown only for one choice of another box (Remarks for "Labour contract")
      (!f.showWhenIs || values[f.showWhenIs.field] === f.showWhenIs.value) &&
      // Hidden while its button is on (e.g. bill details after "No bill")
      (!f.hideWhen || values[f.hideWhen] !== "yes")
  );
}

/**
 * Required fields (and photos at the very top of the definition) show first;
 * everything else folds under "More details".
 */
function splitFields(
  def: EntryRegister,
  direction: Direction | null,
  values: Record<string, unknown> = {}
): { primary: FieldDef[]; more: FieldDef[] } {
  const all = visibleFields(def, direction, values);
  const topPhotos = new Set<string>();
  for (const f of all) {
    // A leading In / Out button pair (stock registers) sits above the photos
    if (f.type !== "photo") {
      if (topPhotos.size === 0 && f.buttons && f.type === "select") continue;
      break;
    }
    topPhotos.add(f.key);
  }
  const anyOf = new Set((def.requiredAny ?? []).flat());
  const flagKey = def.requiredUnless?.flag;
  // Car Book / Auto Book: the few shown fields are all up front
  let primary = def.highlightRequired
    ? all
    : all.filter(
        (f) =>
          def.required.includes(f.key) ||
          f.upFront ||
          !!f.showWhen ||
          def.fields.some((x) => x.showWhen === f.key) ||
          anyOf.has(f.key) ||
          topPhotos.has(f.key) ||
          f.key === flagKey
      );
  // Nothing required: show the first few so the form is not just a toggle
  if (primary.length === 0) primary = all.slice(0, 3);
  const keys = new Set(primary.map((f) => f.key));
  return { primary, more: all.filter((f) => !keys.has(f.key)) };
}


function emptyRow(g: GroupDef): Values {
  return Object.fromEntries(g.fields.filter((f) => f.type !== "time").map((f) => [f.key, ""]));
}

/** Links to saved photos, kept for this visit (each photo is asked for once) */
const storedPhotoUrls = new Map<string, Promise<string | null>>();
/** Resolved links with their expiry (links last an hour; reused for 40 min), so a thumbnail that comes back shows at once */
const resolvedPhotoUrls = new Map<string, { url: string; until: number }>();
function cachedPhotoUrl(path: string): string | null {
  const hit = resolvedPhotoUrls.get(path);
  if (!hit) return null;
  if (hit.until > Date.now()) return hit.url;
  resolvedPhotoUrls.delete(path);
  storedPhotoUrls.delete(path);
  return null;
}
function storedPhotoUrl(path: string): Promise<string | null> {
  let p = storedPhotoUrls.get(path);
  if (!p) {
    p = callGate("getRegisterPhotoUrl", [path], 15_000).then((u) => (typeof u === "string" ? u : null)).catch(() => null);
    storedPhotoUrls.set(path, p);
    // A failed link is asked for again next time
    p.then((u) => {
      if (!u) storedPhotoUrls.delete(path);
      else {
        if (resolvedPhotoUrls.size > 400) resolvedPhotoUrls.clear();
        resolvedPhotoUrls.set(path, { url: u, until: Date.now() + 40 * 60_000 });
      }
    });
  }
  return p;
}

/**
 * A photo already uploaded (e.g. an item added earlier, or a kept draft): its
 * picture, tap to see it big. Shows a small spinner while the link loads.
 */
export function StoredPhoto({ path, className, alt = "" }: { path: string; className: string; alt?: string }) {
  // A link seen before shows at once (same src string, no loader)
  const [url, setUrl] = useState<string | null>(() => cachedPhotoUrl(path));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const known = cachedPhotoUrl(path);
    if (known) {
      setUrl(known);
      return;
    }
    storedPhotoUrl(path).then((u) => {
      if (!alive) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [path]);
  if (url) return <ZoomablePhoto src={url} alt={alt} className={className} />;
  return (
    <span className={cn("flex items-center justify-center bg-zinc-950 text-zinc-500", className)}>
      {failed ? <Camera className="h-5 w-5" aria-hidden="true" /> : <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
    </span>
  );
}

/** Camera photo for a register entry: compressed in the browser, uploaded at once, the stored path is the value. */
/** Photos still uploading in the open form (Save waits for them) */
let uploadsRunning = 0;

export function PhotoInput({
  id,
  value,
  onChange,
  registerKey,
  label,
  required = false,
  dimmed = false,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  registerKey: string;
  label: string;
  required?: boolean;
  dimmed?: boolean;
}) {
  const t = useT();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const has = !!(preview || value);

  // The camera opens inside the page (Chrome never leaves the screen — see camera-capture.tsx)
  const camera = useCamera();
  async function openCamera() {
    if (busy) return;
    const r = await camera.open();
    if (r === "fallback") inputRef.current?.click();
    else if (r) await takeFile(r);
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await takeFile(file);
  }

  async function takeFile(file: File) {
    setBusy(true);
    uploadsRunning++;
    setError(null);
    try {
      const b64 = await compressPhoto(file);
      setPreview(b64);
      const res: any = await callGate("uploadRegisterPhoto", [b64, registerKey], 30_000);
      if (res.error || !res.path) {
        setError(t("Photo upload failed:") + " " + (res.error || t("unknown error")));
        setPreview(null);
        onChange("");
      } else {
        onChange(res.path);
      }
    } catch (err: any) {
      setError(t(err?.message || "Photo upload failed:"));
      setPreview(null);
      onChange("");
    }
    uploadsRunning = Math.max(0, uploadsRunning - 1);
    setBusy(false);
  }

  return (
    <div className="space-y-1.5">
      <div className={`photo-tile relative aspect-[4/3] w-full ${dimmed ? "opacity-40" : ""}`}>
        {has && !dimmed ? (
          // Taken: the photo itself — tap to see it big (Retake below opens the camera)
          <div className="h-full w-full overflow-hidden rounded-2xl border-2 border-zinc-800 bg-zinc-950 [&>button]:block [&>button]:h-full [&>button]:w-full">
            {preview ? (
              <ZoomablePhoto src={preview} alt={t(label)} className="h-full w-full object-cover" />
            ) : (
              <StoredPhoto path={value} alt={t(label)} className="h-full w-full object-cover" />
            )}
          </div>
        ) : (
          <button
            type="button"
            id={id}
            onClick={openCamera}
            disabled={busy || dimmed}
            className={`flex h-full w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border-2 border-dashed border-orange-500/50 bg-orange-500/5 text-center transition-colors hover:bg-orange-500/10 ${
              busy || dimmed ? "pointer-events-none" : "cursor-pointer"
            }`}
          >
            <Camera className="h-8 w-8 text-orange-500" />
            <span className="px-2 text-xs font-semibold leading-tight text-zinc-300">
              {dimmed ? t("No bill") : t(label)}
              {required && !dimmed && <span className="ml-0.5 text-orange-500">*</span>}
            </span>
          </button>
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-white/70">
            <Loader2 className="h-6 w-6 animate-spin text-orange-600" aria-label={t("Uploading…")} />
          </span>
        )}
        {camera.element}
        <input ref={inputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} tabIndex={-1} aria-hidden="true" />
        {has && !busy && !dimmed && (
          <>
            <button
              type="button"
              onClick={openCamera}
              className="absolute bottom-1.5 left-1.5 inline-flex h-7 items-center gap-1 rounded-full bg-orange-600 px-2.5 text-[11px] font-semibold text-white shadow-sm hover:bg-orange-700"
            >
              <Camera className="h-3 w-3" aria-hidden="true" /> {t("Retake")}
            </button>
            <button
              type="button"
              aria-label={t("Remove")}
              onClick={() => {
                setPreview(null);
                setError(null);
                onChange("");
              }}
              className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </div>
  );
}

/** A photo box value as a list (one older photo is a list of one) */
export const photoList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && p !== "") : typeof v === "string" && v ? [v] : [];

/**
 * Several camera photos of one kind (e.g. the stock photos), as one row: the
 * name and count with a big Take / Add button beside it, the photos below
 * (✕ removes one). Each photo is compressed and uploaded the moment it is taken.
 * bare: drawn as a row of the form's photo list (no card of its own).
 */
export function MultiPhotoInput({
  id,
  value,
  onChange,
  registerKey,
  label,
  max,
  required = false,
  bare = false,
  gallery = false,
}: {
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  registerKey: string;
  label: string;
  max: number;
  required?: boolean;
  bare?: boolean;
  /** Also offer "From device": pick image files already on the phone / computer (not only the camera) */
  gallery?: boolean;
}) {
  const securityLook = useSecurityLook();
  const t = useT();
  const galleryRef = useRef<HTMLInputElement>(null);
  // What was just taken, shown at once (saved paths from a kept draft show as "added")
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // The latest list (uploads finish one by one)
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  // The camera opens inside the page (Chrome never leaves the screen — see camera-capture.tsx)
  const camera = useCamera();
  const fileRef = useRef<HTMLInputElement>(null);
  async function openCamera() {
    if (latest.current.length + busy >= max) return;
    const r = await camera.open();
    if (r === "fallback") fileRef.current?.click();
    else if (r) await addFiles([r]);
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    await addFiles(picked);
  }

  async function addFiles(list: File[]) {
    const files = list.slice(0, Math.max(0, max - latest.current.length));
    if (!files.length) return;
    setError(null);
    setBusy((n) => n + files.length);
    uploadsRunning += files.length;
    for (const file of files) {
      try {
        const b64 = await compressPhoto(file);
        const res: any = await callGate("uploadRegisterPhoto", [b64, registerKey], 30_000);
        if (res.error || !res.path) {
          setError(t("Photo upload failed:") + " " + (res.error || t("unknown error")));
        } else if (latest.current.length < max) {
          setPreviews((p) => ({ ...p, [res.path]: b64 }));
          const next = [...latest.current, res.path];
          latest.current = next;
          onChange(next);
        }
      } catch (err: any) {
        setError(t(err?.message || "Photo upload failed:"));
      }
      uploadsRunning = Math.max(0, uploadsRunning - 1);
      setBusy((n) => n - 1);
    }
  }

  const full = value.length + busy >= max;
  const empty = value.length === 0 && busy === 0;
  // Office logins: the portal's premium look (Security tablets keep the big solid buttons)
  const office = !securityLook;
  return (
    <div className={cn("space-y-3", bare ? "px-3 py-3 sm:px-4" : office ? "rounded-2xl border border-zinc-800/80 bg-white p-3.5" : "rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 p-3")}>
      {/* The name and count, and the button on the same line */}
      {/* Wraps on narrow screens, so the button is never cut off */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className={cn("flex min-w-0 flex-wrap items-baseline gap-x-1.5 leading-snug text-zinc-100", office ? "text-[15px] font-semibold" : "text-base font-bold")}>
          <span className="min-w-0 break-words">{t(label)}</span>
          {required && <span className="leading-none text-orange-500" aria-hidden="true">*</span>}
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums",
              value.length ? "bg-emerald-500/15 text-emerald-700" : "bg-zinc-950 text-zinc-500"
            )}
          >
            {value.length}/{max}
          </span>
        </p>
        {!full ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
          {gallery && (
            <button
              type="button"
              onClick={() => galleryRef.current?.click()}
              className={cn(
                "inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm transition-[background-color,transform] active:scale-[0.97]",
                office
                  ? "h-10 border border-zinc-800 bg-white font-semibold text-zinc-200 hover:border-orange-500/40 hover:text-orange-600 [&>svg]:text-orange-500"
                  : "h-11 border-2 border-orange-500 bg-orange-50 font-bold text-orange-700 hover:bg-orange-100"
              )}
            >
              <ImagePlus className="h-[18px] w-[18px]" aria-hidden="true" />
              {t("From device")}
            </button>
          )}
          <button
            type="button"
            id={id}
            onClick={openCamera}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm transition-[background-color,transform] active:scale-[0.97]",
              office
                ? empty
                  ? "h-10 font-semibold bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
                  : "h-10 border border-zinc-800 bg-white font-semibold text-zinc-200 hover:border-orange-500/40 hover:text-orange-600 [&>svg]:text-orange-500"
                : empty
                ? "h-11 font-bold bg-orange-600 text-white shadow-[0_6px_14px_-8px_rgba(207,62,37,0.7)] hover:bg-orange-700"
                : "h-11 font-bold border-2 border-orange-500 bg-orange-50 text-orange-700 hover:bg-orange-100"
            )}
          >
            {empty ? <Camera className="h-[18px] w-[18px]" aria-hidden="true" /> : <Plus className="h-[18px] w-[18px]" aria-hidden="true" />}
            {t(empty ? "Take photo" : "Add photo")}
          </button>
          </div>
        ) : (
          <span className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-500/15 px-4 text-sm font-bold text-emerald-700">
            <CheckCircle2 className="h-[18px] w-[18px]" aria-hidden="true" /> {t("Done")}
          </span>
        )}
      </div>
      {/* The photos taken, as bigger thumbnails */}
      {!empty && (
        <div className="flex flex-wrap gap-3 pt-1.5 pr-1.5">
          {value.map((p, i) => (
            // Tap the photo to see it big; the red ✕ on its corner removes it
            <div key={p} className="relative h-20 w-20 sm:h-24 sm:w-24">
              {previews[p] ? (
                <ZoomablePhoto
                  src={previews[p]}
                  alt={`${t(label)} ${i + 1}`}
                  className="h-20 w-20 rounded-xl border-2 border-zinc-700 object-cover sm:h-24 sm:w-24"
                />
              ) : (
                <StoredPhoto path={p} alt={`${t(label)} ${i + 1}`} className="h-20 w-20 rounded-xl border-2 border-zinc-700 object-cover sm:h-24 sm:w-24" />
              )}
              <span className="pointer-events-none absolute bottom-1 left-1 rounded-md bg-black/65 px-1.5 text-xs font-bold tabular-nums text-white">{i + 1}</span>
              <button
                type="button"
                aria-label={`${t("Remove")} ${i + 1}`}
                onClick={() => onChange(value.filter((x) => x !== p))}
                className="absolute -right-2 -top-2 inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-red-600 text-white shadow-md hover:bg-red-700 active:scale-95"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          {Array.from({ length: busy }).map((_, i) => (
            <div key={`busy-${i}`} className="flex h-20 w-20 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 sm:h-24 sm:w-24">
              <Loader2 className="h-6 w-6 animate-spin text-orange-600" aria-label={t("Uploading…")} />
            </div>
          ))}
        </div>
      )}
      {camera.element}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} tabIndex={-1} aria-hidden="true" />
      {gallery && <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={pick} tabIndex={-1} aria-hidden="true" />}
      {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
    </div>
  );
}

function FieldInput({
  f,
  id,
  value,
  onChange,
  staff,
  required = false,
  registerKey = "",
  dimmed = false,
  onPickPerson,
  combo,
  values,
  setValue,
}: {
  f: FieldDef;
  id: string;
  value: any;
  onChange: (v: any) => void;
  staff: StaffOption[];
  required?: boolean;
  registerKey?: string;
  /** Photo tile shown as "No bill" (the bill is waived) */
  dimmed?: boolean;
  /** "person" fields: the picked faculty / staff member (to fill designation etc.) */
  onPickPerson?: (p: PersonOption) => void;
  /** Driver / car / faculty boxes (Car Book, Auto Book): the list behind the "Select" button */
  combo?: { items: ComboItem[]; loading: boolean; onPick?: (item: ComboItem) => void };
  /** The form's values and a setter for another box (the Keys Book "Key taken by" sets who and their ID) */
  values?: Values;
  setValue?: (key: string, v: string) => void;
}) {
  const t = useT();
  if (f.type === "keyHolder" && values && setValue) {
    return <KeyHolderInput id={id} value={value ?? ""} onChange={onChange} values={values} setValue={setValue} required={required} />;
  }
  // Siros contractor: type, and the matching names show (a new name is just saved)
  if (f.combo === "sirosContractor" && combo) {
    return <ContractorInput id={id} value={value ?? ""} onChange={onChange} items={combo.items} loading={combo.loading} onPick={combo.onPick} required={required} />;
  }
  if (f.combo && combo) {
    return (
      <ComboInput
        id={id}
        value={value ?? ""}
        onChange={onChange}
        onPick={combo.onPick}
        items={combo.items}
        loading={combo.loading}
        required={required}
        title={f.label}
        inputClassName={inputCls}
      />
    );
  }
  switch (f.type) {
    case "person":
      return (
        <div className="space-y-2">
          {/* Remounted on a one-tap answer, so the search box shows it */}
          <PersonInput key={f.quickValues?.includes(value ?? "") ? `q-${value}` : "typed"} id={id} value={value ?? ""} onChange={onChange} onPick={onPickPerson} required={required} />
          {f.quickValues?.length ? <QuickValueChips values={f.quickValues} value={value} onChange={onChange} /> : null}
          {/* Who was picked (clearly), or — for someone not in the list — their designation to type */}
          {f.fills?.designation && values && setValue && (
            <PersonPicked id={id} value={value ?? ""} designationKey={f.fills.designation} values={values} setValue={setValue} />
          )}
        </div>
      );
    case "department":
      return <DepartmentSelect id={id} value={value ?? ""} onChange={onChange} required={required} allowOther />;
    case "photo":
      if (f.maxPhotos) {
        return <MultiPhotoInput id={id} value={photoList(value)} onChange={onChange} registerKey={registerKey} label={f.label} max={f.maxPhotos} required={required} bare />;
      }
      return <PhotoInput id={id} value={value ?? ""} onChange={onChange} registerKey={registerKey} label={f.label} required={required} dimmed={dimmed} />;
    case "textarea":
      return (
        <textarea
          id={id}
          value={value}
          maxLength={1000}
          rows={2}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputCls} h-auto min-h-[96px] py-3 resize-none`}
        />
      );
    case "select":
    case "yesno":
    case "staff": {
      if (f.buttons && f.type === "yesno") {
        const on = value === "yes";
        return (
          <button
            id={id}
            type="button"
            onClick={() => onChange(on ? "" : "yes")}
            aria-pressed={on}
            className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 px-3 text-base font-semibold transition-colors ${
              on ? "border-orange-600 bg-orange-600 text-white shadow-sm" : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-orange-500/60"
            }`}
          >
            {on && <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />}
            {t(yesNoWords(f)[0])}
          </button>
        );
      }
      if (f.buttons && f.type === "select" && !f.allowOther) {
        return (
          <div role="group" aria-labelledby={id} className="grid grid-cols-2 gap-2">
            {(f.options ?? []).map((o) => {
              const on = value === o;
              // In / Inward green, Out / Outward blue (like the In / Out buttons); other choices coral
              const dir = /^(in|inward)$/i.test(o) ? "in" : /^(out|outward)$/i.test(o) ? "out" : null;
              const DirIcon = dir === "in" ? LogIn : LogOut;
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => onChange(o)}
                  aria-pressed={on}
                  data-big-btn=""
                  data-inout={dir ? "" : undefined}
                  className={`flex items-center justify-center rounded-2xl outline-none transition-[background-color,border-color,color,transform] focus-visible:ring-4 focus-visible:ring-orange-500/20 active:scale-[0.98] ${
                    dir ? "min-h-[76px] gap-2.5 border-2 px-3 text-xl font-bold" : "min-h-16 gap-2 border-2 px-3 text-lg font-bold"
                  } ${
                    on
                      ? dir === "in"
                        ? "border-emerald-600 bg-emerald-600 text-white shadow-[0_8px_18px_-8px_rgba(5,150,105,0.7)]"
                        : dir === "out"
                        ? "border-sky-600 bg-sky-600 text-white shadow-[0_8px_18px_-8px_rgba(2,132,199,0.7)]"
                        : "border-orange-500 bg-orange-500/15 text-orange-600"
                      : dir
                      ? (dir === "in" ? "IN" : "OUT") === "IN" ? "border-emerald-500/50 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10" : "border-sky-500/50 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10"
                      : "border-zinc-700 bg-zinc-900 text-zinc-500 hover:bg-zinc-950"
                  }`}
                >
                  {on ? (
                    <CheckCircle2 className={dir ? "h-7 w-7 shrink-0" : "h-5 w-5 shrink-0"} aria-hidden="true" />
                  ) : dir ? (
                    <DirIcon className="h-7 w-7 shrink-0" aria-hidden="true" />
                  ) : null}
                  {t(o)}
                </button>
              );
            })}
          </div>
        );
      }
      if (f.type === "select" && f.allowOther) {
        return <ChoiceWithOther id={id} options={f.options ?? []} value={value ?? ""} onChange={onChange} required={required} />;
      }
      const options =
        f.type === "yesno"
          ? yesNoWords(f).map((w, i) => ({ v: i === 0 ? "yes" : "no", l: t(w) }))
          : f.type === "staff"
          ? staff.map((s) => ({ v: s.id, l: `${s.name}${s.employeeId ? ` (${s.employeeId})` : ""}` }))
          : (f.options ?? []).map((o) => ({ v: o, l: t(o) }));
      return (
        <ThemedSelect id={id} value={value} required={required} onChange={(e) => onChange(e.target.value)} className={`${inputCls} [&>option]:bg-zinc-900`}>
          <option value="">{t("— Select —")}</option>
          {options.map((o) => (
            <option key={o.v} value={o.v}>{o.l}</option>
          ))}
        </ThemedSelect>
      );
    }
    case "number": {
      const box = (
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          // Shown grouped while typing (1,25,000); saved as a plain number
          value={groupedNumber(String(value ?? ""))}
          required={required}
          onChange={(e) => onChange(numericOnly(e.target.value))}
          className={`${inputCls} font-semibold tabular-nums ${f.label.includes("₹") ? "pl-9" : ""}`}
        />
      );
      // Money: a ₹ sign inside the box (numbers only)
      return f.label.includes("₹") ? (
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-bold text-zinc-400" aria-hidden="true">
            ₹
          </span>
          {box}
        </div>
      ) : (
        box
      );
    }
    case "phone":
      return <input id={id} type="tel" maxLength={15} value={value} required={required} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
    default:
      return <input id={id} type="text" maxLength={200} value={value} required={required} onChange={(e) => onChange(e.target.value)} className={inputCls} />;
  }
}

function FieldBlock({
  f,
  id,
  required = false,
  voice = false,
  missing = false,
  highlight = false,
  error = null,
  fieldKey,
  children,
}: {
  f: FieldDef;
  id: string;
  /** Marker the form scrolls to (default: the field key; worker rows use "group.row.field") */
  fieldKey?: string;
  /** Not filled / not valid: red border and this message under the box (the form scrolls here) */
  error?: string | null;
  required?: boolean;
  /** Filled from the guard's voice: highlighted until they check / edit it */
  voice?: boolean;
  /** Required, but not heard in what the guard said */
  missing?: boolean;
  /** Required field of a register with highlightRequired: tinted box */
  highlight?: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  const buttonOnly = f.type === "yesno" && !!f.buttons;
  const errorLine = error ? (
    <p role="alert" className="flex items-start gap-1.5 text-base font-bold leading-snug text-emerald-700">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /> {error}
    </p>
  ) : null;
  if (f.type === "photo")
    return (
      <div data-field={fieldKey ?? f.key} className={cn("min-w-0 scroll-mt-24", f.maxPhotos ? "" : "space-y-1.5")}>
        {/* A required photo not taken: the whole row / tile in green, and its Take photo button solid green */}
        <div
          className={cn(
            error &&
              (f.maxPhotos
                ? "rounded-2xl bg-emerald-50 ring-4 ring-inset ring-emerald-500 [&_label]:!border-emerald-700 [&_label]:!bg-emerald-600 [&_label]:!text-white [&_label]:ring-4 [&_label]:ring-emerald-300"
                : "rounded-2xl ring-4 ring-emerald-500 ring-offset-2 ring-offset-white [&_label]:!border-solid [&_label]:!border-emerald-500 [&_label]:!bg-emerald-50 [&_label_svg]:!text-emerald-600 [&_label_span]:!text-emerald-800")
          )}
        >
          {children}
          {/* A row of the photo list: the message inside the red row */}
          {f.maxPhotos && errorLine && <div className="px-3 pb-3 sm:px-4">{errorLine}</div>}
        </div>
        {!f.maxPhotos && errorLine}
      </div>
    );
  return (
    <div data-field={fieldKey ?? f.key} className={`space-y-1.5 min-w-0 scroll-mt-24 ${f.type === "textarea" || f.buttons || f.wide ? "sm:col-span-2" : ""}`}>
      <label htmlFor={id} className={cn("field-label flex flex-wrap items-baseline gap-1 text-sm font-medium text-zinc-200", error && "!text-emerald-700", buttonOnly && "sr-only")}>
        {/* Inside its section box the label leaves out the section's name ("Sent by — Name" → "Name") */}
        <span className="min-w-0">{f.section && f.label.startsWith(`${t(f.section)} — `) ? f.label.slice(t(f.section).length + 3) : f.label}</span>
        {required && (
          <span className="text-base leading-none font-semibold text-orange-500" aria-hidden="true">
            *
          </span>
        )}
        {voice && (
          <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600">
            <Mic className="h-3 w-3" aria-hidden="true" /> {t("Check")}
          </span>
        )}
        {missing && <span className="ml-1 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold text-red-500">{t("Not heard — fill in")}</span>}
      </label>
      <div
        className={
          error
            ? "rounded-2xl ring-[3px] ring-emerald-500 ring-offset-2 ring-offset-white [&_input]:!border-emerald-500 [&_input]:!bg-emerald-50 [&_textarea]:!border-emerald-500 [&_textarea]:!bg-emerald-50 [&_button]:!border-emerald-400 [&_button[role=combobox]]:!border-emerald-500"
            : voice
            ? "rounded-2xl ring-2 ring-amber-400/60"
            : missing
            ? "rounded-2xl ring-2 ring-red-400/60"
            : highlight && required
            ? "[&_input]:border-orange-400/40 [&_input]:bg-white"
            : undefined
        }
      >{children}</div>
      {errorLine}
    </div>
  );
}

function DirectionPicker({
  def,
  value,
  onChange,
  compact = false,
}: {
  def: EntryRegister;
  value: Direction | null;
  onChange: (d: Direction) => void;
  /** Small two-button control (the new-entry form) */
  compact?: boolean;
}) {
  const t = useT();
  const m = def.movement!;
  const choices = (["IN", "OUT"] as Direction[]).filter((d) => m.firstDirections.includes(d));
  if (compact)
    return (
      <fieldset>
        <legend className="sr-only">{t("In or Out")}</legend>
        {/* Two separate buttons (not one merged bar) */}
        <div className={`grid gap-3 ${choices.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {choices.map((d) => {
            const side = d === "IN" ? m.in : m.out;
            const active = value === d;
            const Icon = d === "IN" ? LogIn : LogOut;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onChange(d)}
                aria-pressed={active}
                data-big-btn=""
                data-inout=""
                className={`flex min-h-[76px] items-center justify-center gap-2.5 rounded-2xl border-2 px-3 text-xl font-bold leading-tight transition-[background-color,border-color,color,transform] outline-none focus-visible:ring-4 focus-visible:ring-orange-500/20 active:scale-[0.98] ${
                  // Big and coloured: In green, Out blue; the chosen one is solid
                  active
                    ? d === "IN"
                      ? "border-emerald-600 bg-emerald-600 text-white shadow-[0_8px_18px_-8px_rgba(5,150,105,0.7)]"
                      : "border-sky-600 bg-sky-600 text-white shadow-[0_8px_18px_-8px_rgba(2,132,199,0.7)]"
                    : d === "IN" ? "border-emerald-500/50 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10" : "border-sky-500/50 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10"
                }`}
              >
                {active ? (
                  <CheckCircle2 className="h-7 w-7 shrink-0" aria-hidden="true" />
                ) : (
                  <Icon className="h-7 w-7 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 text-center">{side.label}</span>
              </button>
            );
          })}
        </div>
      </fieldset>
    );
  return (
    <fieldset>
      <legend className="block text-sm font-medium text-zinc-200 mb-2">{t("In or Out")}</legend>
      <div className={`grid gap-3 ${choices.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
        {choices.map((d) => {
          const side = d === "IN" ? m.in : m.out;
          const active = value === d;
          const Icon = d === "IN" ? LogIn : LogOut;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onChange(d)}
              aria-pressed={active}
              className={`relative flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-2xl border-2 px-3 py-3 text-base font-semibold transition-[background-color,border-color,color,transform] active:scale-[0.98] ${
                active
                  ? d === "IN"
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-400"
                    : "border-sky-500 bg-sky-500/10 text-sky-400"
                  : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-950"
              }`}
            >
              {active && <CheckCircle2 className="absolute right-2.5 top-2.5 h-5 w-5" aria-hidden="true" />}
              <span
                className={`flex h-10 w-10 items-center justify-center rounded-full ${
                  active ? (d === "IN" ? "bg-emerald-500/15" : "bg-sky-500/15") : "bg-zinc-950 text-zinc-500"
                }`}
              >
                <Icon className="h-5 w-5" />
              </span>
              <span className="text-center leading-tight">{side.label}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * New record form. Every input is optional (at least one detail is needed);
 * the date and time are set by the server when it is saved.
 */
export function RegisterForm({
  def,
  staff,
  busy,
  onSubmit,
}: {
  def: EntryRegister;
  staff: StaffOption[];
  busy: boolean;
  onSubmit: (payload: { fields: Values; groups: Record<string, Values[]>; direction?: Direction; oneWay?: boolean; visitHost?: string }) => void;
}) {
  const t = useT();
  // Wake the server while the form is filled, so Save answers quickly
  useEffect(() => warmGate(), []);
  const m = def.movement;
  // What was typed here before and not saved (the form only opens on a tap, so this runs in the browser)
  const [draft] = useState(() => readDraft(def.key));
  const defaultDirection: Direction | null = m ? m.startWith ?? (m.firstDirections.length === 1 ? m.firstDirections[0] : null) : null;
  // The last one used here wins (when this register may start either way)
  const [lastDirection] = useState(() => (m && m.firstDirections.length > 1 && !m.chooseEachTime ? readLastDirection(def.key) : null));
  // Car Book: nothing chosen when the form opens
  const startDirection: Direction | null = m?.chooseEachTime ? null : lastDirection ?? defaultDirection;
  // Car Book / Auto Book: drivers, cars and faculty behind the "Select" buttons (one request, kept for the session)
  const vehicleOpts = useVehicleOptions(
    def.key,
    def.fields.some((f) => !!f.combo && f.combo !== "sirosContractor" && f.combo !== "options" && f.combo !== "suggest")
  );
  // Boxes that suggest what was typed before (e.g. Work Area, officer): one request for all of them
  const suggestKeys = def.fields.filter((f) => (f.combo === "suggest" || f.combo === "sirosContractor") && !f.formHidden).map((f) => f.key);
  const suggestions = useGateData<{
    values?: Record<string, string[]>;
    fills?: Record<string, Record<string, Record<string, string>>>;
    staff?: Record<string, { name: string; title: string }[]>;
  }>(
    suggestKeys.length ? `suggest|${def.key}|${suggestKeys.join(",")}` : null,
    () =>
      callGate("getFieldSuggestions", [def.key, suggestKeys], 15_000) as Promise<{
        values?: Record<string, string[]>;
        fills?: Record<string, Record<string, Record<string, string>>>;
        staff?: Record<string, { name: string; title: string }[]>;
      }>,
    bookKeysOf(def.key).map((k) => `reg:${k}`)
  );
  // Siros Venture labour: registered coolies and contractors (picked by name or number)
  const sirosBook = !!def.groups?.some((g) => g.picker === "sirosCoolie");
  const sirosPeople = useSirosPeople(sirosBook);
  // Details pop-up for a registered contractor / coolie (by number)
  const [sirosView, setSirosView] = useState<number | null>(null);
  const contractorNo = (name: unknown) => {
    const n = String(name ?? "").trim().toLowerCase();
    return n ? sirosPeople?.people.find((p) => p.kind === "CONTRACTOR" && p.name.trim().toLowerCase() === n)?.no ?? null : null;
  };
  const comboFor = (f: FieldDef) => {
    if (!f.combo) return undefined;
    if (f.combo === "options") {
      // A fixed list (e.g. Work Type); anything else can be typed
      return { items: (f.options ?? []).map((o) => ({ fill: o, label: t(o) })), loading: false };
    }
    if (f.combo === "suggest") {
      const first = f.suggestFirst ?? [];
      // Work Related Officer: Estate Manager, Civil Engineer, Civil Supervisor first (their designation under the name)
      const staff = suggestions.data?.staff?.[f.key] ?? [];
      const listed = [...first, ...staff.map((p) => p.name)];
      const typed = (suggestions.data?.values?.[f.key] ?? []).filter((v) => !listed.some((x) => x.toLowerCase() === v.toLowerCase()));
      // The fixed first choices in the guard's language (saved in English, like other choices); anything can still be typed
      return {
        items: [
          ...first.map((v) => ({ fill: v, label: t(v) })),
          ...staff.map((p) => ({ fill: p.name, sub: t(p.title) })),
          ...typed.map((v) => ({ fill: v })),
        ],
        loading: !suggestions.data && suggestions.loading,
        // A past name: also fill its designation / department from that earlier entry
        onPick: f.suggestFills?.length
          ? (item: ComboItem) => {
              const more = suggestions.data?.fills?.[f.key]?.[item.fill.trim().toLowerCase()];
              if (more) setValues((v) => ({ ...v, ...more }));
            }
          : undefined,
      };
    }
    if (f.combo === "sirosContractor") {
      return {
        items: contractorItems(sirosPeople, suggestions.data?.values?.[f.key] ?? []),
        loading: sirosPeople === null,
        // Picking a contractor fills their phone too (still editable)
        onPick: (item: ComboItem) => setValues((v) => ({ ...v, ...(item.extra ? { phone: item.extra } : {}) })),
      };
    }
    const o = vehicleOpts;
    const items: ComboItem[] =
      f.combo === "driver"
        ? (o?.drivers ?? []).map((d) => ({ fill: d.name, sub: d.phone ?? undefined }))
        : f.combo === "purpose"
        ? (o?.purposes ?? []).map((p) => ({ fill: p }))
        : f.combo === "carName"
        ? (o?.vehicles ?? [])
            .filter((v) => v.name)
            .map((v) => ({ fill: v.name, label: v.number ? `${v.name} · ${v.number}` : v.name, extra: v.number }))
        : f.combo === "vehicle"
        ? (o?.vehicles ?? []).map((v) => ({
            fill: v.number || v.name,
            label: v.name && v.number ? `${v.name} · ${v.number}` : v.number || v.name,
            extra: v.number ? v.name : "",
          }))
        : (o?.people ?? []).map((p) => ({ fill: p }));
    return {
      items,
      loading: o === null,
      // Picking a car / auto fills its name too; typing over it forgets the name
      onPick: f.comboFills ? (item: ComboItem) => setValues((s) => ({ ...s, ...(item.extra ? { [f.comboFills!]: item.extra } : {}) })) : undefined,
    };
  };
  // "Meeting (faculty / staff)" (registers with def.visitHost): that person gets a meeting code
  const [visitHost, setVisitHost] = useState(draft?.visitHost ?? "");
  const [direction, setDirection] = useState<Direction | null>(draft?.direction ?? startDirection);
  // "Out only" / "In only": nothing more will be recorded on this record
  const [oneWay, setOneWay] = useState(draft?.oneWay ?? false);
  // Bumped when a picked person fills other boxes, so dropdowns show the new value
  const [fillNo, setFillNo] = useState(0);
  // What each box got from the last picked person (so a new pick can replace it)
  const autoFilled = useRef<Record<string, string>>({});
  const fillTargets = new Set(def.fields.flatMap((f) => (f.fills ? Object.values(f.fills) : [])) as string[]);
  // Picked lists (Siros coolies) start empty; typed lists start with one blank row
  const emptyRows = () => Object.fromEntries((def.groups ?? []).map((g) => [g.key, g.picker ? [] : [emptyRow(g)]])) as Record<string, Values[]>;
  const [values, setValues] = useState<Values>(draft?.values ?? {});
  const [rows, setRows] = useState<Record<string, Values[]>>(() => draft?.rows ?? emptyRows());
  const securityView = useSecurityLook();
  const [localError, setLocalError] = useState<string | null>(null);
  // Boxes not filled / not valid on the last Save (red, with a message); cleared when changed
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const errorFor = (key: string): string | null => {
    const msg = fieldErrors[key];
    if (!msg) return null;
    // "Not filled" messages go away once it is filled; others (e.g. a wrong phone number) when the box is changed
    if (msg !== t("Fill this in") && msg !== t("Fill at least one of these") && msg !== t("Choose In or Out")) return msg;
    if (key === "__direction") return direction ? null : msg;
    if (key.startsWith("__group.")) return (rows[key.slice(8)] ?? []).length > 0 ? null : msg;
    const parts = key.split(".");
    if (parts.length === 3) return String(rows[parts[0]]?.[Number(parts[1])]?.[parts[2]] ?? "").trim() ? null : msg;
    const anyOf = (def.requiredAny ?? []).find((g) => g.includes(key));
    if (anyOf) return anyOf.some((k) => filledIn(values[k])) ? null : msg;
    return filledIn(values[key]) || !isFieldRequired(def, key, values, direction) ? null : msg;
  };
  const clearFieldError = (key: string) =>
    setFieldErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  // "Your unsaved details were kept." while showing a brought-back draft
  const [restored, setRestored] = useState(() => !!draft && hasTyped(draft.values, draft.rows, draft.visitHost));
  // Bumped by "Clear form" so pickers and photo boxes start empty too
  const [clearNo, setClearNo] = useState(0);
  const typedSomething = hasTyped(values, rows, visitHost);
  // "More details": closed until something inside it is filled (brought-back draft, voice)
  const [moreOpen, setMoreOpen] = useState(() =>
    !!draft && splitFields(def, draft.direction ?? startDirection).more.some((f) => filledIn(draft.values[f.key]))
  );

  // While open: marked, so a page the phone closed (low memory) reopens this form
  useEffect(() => {
    try {
      sessionStorage.setItem(OPEN_PREFIX + def.key, "1");
    } catch {}
    return () => {
      try {
        sessionStorage.removeItem(OPEN_PREFIX + def.key);
      } catch {}
    };
  }, [def.key]);

  // Keep the typed details for this tab (removed once nothing is typed)
  useEffect(() => {
    try {
      if (hasTyped(values, rows, visitHost)) {
        sessionStorage.setItem(DRAFT_PREFIX + def.key, JSON.stringify({ values, rows, direction, oneWay, visitHost, at: Date.now() }));
      } else {
        sessionStorage.removeItem(DRAFT_PREFIX + def.key);
      }
    } catch {}
  }, [def.key, values, rows, direction, oneWay, visitHost]);

  // Bumped when a list's rows are replaced, so their boxes show the new values
  const [rowsVer] = useState(0);

  // What "Clear" just removed: "Undo" brings it all back (until something new is typed)
  const [cleared, setCleared] = useState<{ values: Values; rows: Record<string, Values[]>; direction: Direction | null; oneWay: boolean; visitHost: string } | null>(null);
  const undoClear = () => {
    if (!cleared) return;
    setValues(cleared.values);
    setRows(cleared.rows);
    setDirection(cleared.direction);
    setOneWay(cleared.oneWay);
    setVisitHost(cleared.visitHost);
    setCleared(null);
    // Pickers and photo boxes show the brought-back values
    setClearNo((n) => n + 1);
  };
  const clearAll = () => {
    if (typedSomething) setCleared({ values, rows, direction, oneWay, visitHost });
    setFieldErrors({});
    setValues({});
    setRows(emptyRows());
    setDirection(startDirection);
    setOneWay(false);
    setVisitHost("");
    setLocalError(null);
    autoFilled.current = {};
    setClearNo((n) => n + 1);
    setRestored(false);
    clearRegisterDraft(def.key);
  };

  const side = m && direction ? (direction === "IN" ? m.in : m.out) : null;
  const split = splitFields(def, direction, values);
  const primary = split.primary;
  // Security: only the needed boxes (the other logins add the rest later on the record)
  const more = securityView ? [] : split.more;
  const showMore = moreOpen && more.length > 0;

  const renderField = (f: FieldDef) => (
    <FieldBlock
      key={f.key}
      f={f}
      id={`rf-${f.key}`}
      required={isFieldRequired(def, f.key, values, direction) || (!!f.showWhen && !!f.requiredWhenShown)}
      highlight={!!def.highlightRequired}
      error={errorFor(f.key)}
    >
      <FieldInput
        key={`${f.key}-${clearNo}-${fillTargets.has(f.key) ? fillNo : 0}`}
        registerKey={def.key}
        dimmed={f.type === "photo" && !!def.requiredUnless && def.requiredUnless.fields.includes(f.key) && values[def.requiredUnless.flag] === "yes"}
        f={f}
        id={`rf-${f.key}`}
        value={values[f.key] ?? ""}
        combo={comboFor(f)}
        onChange={(v) => {
          setValues((s) => ({ ...s, [f.key]: v }));
          clearFieldError(f.key);
        }}
        staff={staff}
        required={isFieldRequired(def, f.key, values, direction)}
        values={values}
        setValue={(k, v) => setValues((s) => ({ ...s, [k]: v }))}
        onPickPerson={
          f.fills
            ? (p) => {
                // Fill their designation / department. A box keeps what the guard
                // typed; one filled by an earlier pick follows the new person.
                const filled: Values = {};
                const pairs: [string | undefined, string | null][] = [
                  [f.fills?.designation, p.designation],
                  [f.fills?.department, p.department],
                ];
                for (const [target, val] of pairs) {
                  if (!target) continue;
                  const cur = String(values[target] ?? "").trim();
                  if (cur && cur !== autoFilled.current[target]) continue;
                  filled[target] = val ?? "";
                  autoFilled.current[target] = val ?? "";
                }
                setValues((s) => ({ ...s, ...filled }));
                setFillNo((n) => n + 1);
              }
            : undefined
        }
      />
      {f.combo === "sirosContractor" && contractorNo(values[f.key]) !== null && (
        <button
          type="button"
          onClick={() => setSirosView(contractorNo(values[f.key]))}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm font-semibold text-zinc-200 hover:bg-zinc-950"
        >
          <Info className="h-4 w-4" aria-hidden="true" /> {t("No.")} {contractorNo(values[f.key])} · {t("View details")}
        </button>
      )}
    </FieldBlock>
  );

  // Consecutive photo fields share one row of square tiles; the "No bill" toggle sits under the bill tile
  const renderGrid = (list: FieldDef[]) => {
    const flagKey = def.requiredUnless?.flag;
    const out: React.ReactNode[] = [];
    let i = 0;
    while (i < list.length) {
      // e.g. "Sent by" / "Given to": the boxes that belong together, in one bordered box
      const sec = list[i].section;
      if (sec) {
        const inside: FieldDef[] = [];
        while (i < list.length && list[i].section === sec) inside.push(list[i++]);
        out.push(
          <fieldset key={`section-${sec}`} className="col-span-full min-w-0 rounded-2xl border-[1.5px] border-zinc-600 px-3 pb-4 pt-1 sm:px-4">
            <legend className="px-2 text-lg font-bold text-orange-600 sm:text-xl">{t(sec)}</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{inside.map((x) => renderField(x))}</div>
          </fieldset>
        );
        continue;
      }
      const opens = def.fields.filter((x) => x.showWhen === list[i].key);
      if (opens.length > 0) {
        const toggle = list[i++];
        // The boxes it opened come right after it in the list: drawn inside the panel
        const inside: FieldDef[] = [];
        while (i < list.length && list[i].showWhen === toggle.key) inside.push(list[i++]);
        const on = values[toggle.key] === "yes";
        out.push(
          <div
            key={`group-${toggle.key}`}
            className={cn("col-span-full space-y-4", on && "rounded-2xl border-[1.5px] border-orange-500/35 bg-orange-500/5 p-3 sm:p-4")}
          >
            {renderField(toggle)}
            {inside.length > 0 && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{inside.map((x) => renderField(x))}</div>}
          </div>
        );
        continue;
      }
      if (list[i].type === "photo" && list[i].maxPhotos) {
        const kinds: FieldDef[] = [];
        while (i < list.length && list[i].type === "photo" && list[i].maxPhotos) kinds.push(list[i++]);
        out.push(
          <div key={`photo-kinds-${kinds[0].key}`} className="col-span-full divide-y divide-zinc-800 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
            {kinds.map((k) => renderField(k))}
          </div>
        );
        continue;
      }
      if (list[i].type !== "photo") {
        out.push(renderField(list[i]));
        i++;
        continue;
      }
      const run: { p: FieldDef; extra: FieldDef | null }[] = [];
      while (i < list.length && list[i].type === "photo") {
        const p = list[i++];
        let extra: FieldDef | null = null;
        if (flagKey && list[i]?.key === flagKey) extra = list[i++];
        run.push({ p, extra });
      }
      // The "No bill" toggle: one full-width line under the photo tiles
      const flag = run.find((r) => r.extra)?.extra ?? null;
      const flagOn = flag ? values[flag.key] === "yes" : false;
      out.push(
        <div key={`photos-${run[0].p.key}`} className="col-span-full space-y-2">
          {/* One photo: a full-width tile; two or more: square tiles side by side */}
          <div
            className={
              run.length === 1
                ? "grid grid-cols-1 [&_.photo-tile]:aspect-auto [&_.photo-tile]:h-36 [&_.photo-tile]:max-w-none"
                : "grid grid-cols-2 items-start gap-3"
            }
          >
            {run.map(({ p }) => (
              <div key={p.key} className="min-w-0">
                {renderField(p)}
              </div>
            ))}
          </div>
          {flag && (
            <button
              type="button"
              aria-pressed={flagOn}
              onClick={() => setValues((s) => ({ ...s, [flag.key]: s[flag.key] === "yes" ? "" : "yes" }))}
              className={`flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 px-4 text-base font-semibold transition-colors ${
                flagOn
                  ? "border-orange-600 bg-orange-600 text-white"
                  : "border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-orange-500/60"
              }`}
            >
              {flagOn ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              ) : (
                <FileX className="h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
              )}
              <span className="whitespace-nowrap">{t(flag.label)}</span>
            </button>
          )}
        </div>
      );
    }
    return out;
  };

  return (
    <form
      autoComplete="off"
      ref={formRef}
      data-look="clear"
      // The form checks the boxes itself: a problem box turns red with a message, and the form scrolls to it
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // A photo still uploading: saved with it once it is done (not without it)
        if (uploadsRunning > 0) {
          setLocalError(t("Wait — a photo is still uploading"));
          return;
        }
        const errs: Record<string, string> = {};
        if (m && !direction) errs.__direction = t("Choose In or Out");
        const shown = visibleFields(def, direction, values);
        for (const f of shown) {
          const v = values[f.key];
          if (f.type === "yesno" && !f.buttons) continue;
          if (f.type === "keyHolder" && !filledIn(values.holderType)) errs[f.key] = t("Choose Faculty / Staff or Student");
          else if ((isFieldRequired(def, f.key, values, direction) || (f.showWhen && f.requiredWhenShown)) && !filledIn(v)) errs[f.key] = t("Fill this in");
          else if (f.type === "phone" && filledIn(v) && !/^\+?[0-9]{10,15}$/.test(String(v).replace(/[\s-]/g, ""))) {
            errs[f.key] = t("Enter a valid phone number (10–15 digits)");
          }
        }
        for (const keys of def.requiredAny ?? []) {
          if (keys.every((k) => !filledIn(values[k]))) for (const k of keys) errs[k] ??= t("Fill at least one of these");
        }
        // Typed worker rows: a started row needs its required boxes
        const rowKeys: string[] = [];
        for (const g of def.groups ?? []) {
          if (g.minRows && (rows[g.key] ?? []).length < g.minRows) {
            errs[`__group.${g.key}`] = t("Add at least one {item}", { item: t(g.itemLabel).toLowerCase() });
            rowKeys.push(`__group.${g.key}`);
          }
          if (g.picker === "sirosCoolie") continue;
          (rows[g.key] ?? []).forEach((row, i) => {
            const started = g.fields.some((f) => f.type !== "time" && String(row[f.key] ?? "").trim() !== "");
            for (const f of g.fields) {
              if (f.type === "time") continue;
              const k = `${g.key}.${i}.${f.key}`;
              rowKeys.push(k);
              if (started && g.required?.includes(f.key) && !String(row[f.key] ?? "").trim()) errs[k] = t("Fill this in");
            }
          });
        }
        const topRows = rowKeys.filter((k) => (def.groups ?? []).some((g) => g.picker === "typedRows" && (k === `__group.${g.key}` || k.startsWith(`${g.key}.`))));
        const order = ["__direction", ...topRows, ...primary.map((f) => f.key), ...more.map((f) => f.key), ...rowKeys.filter((k) => !topRows.includes(k))];
        const first = order.find((k) => errs[k]);
        if (first) {
          setFieldErrors(errs);
          // Which boxes, by name (In / Out, then the boxes in the form's order)
          const names = order
            .filter((k) => errs[k])
            .map((k) => {
              if (k === "__direction") return t("In / Out");
              if (k.startsWith("__group.")) return t((def.groups ?? []).find((g) => `__group.${g.key}` === k)?.label ?? "");
              const parts = k.split(".");
              if (parts.length === 3) {
                const g = (def.groups ?? []).find((x) => x.key === parts[0]);
                const f = g?.fields.find((x) => x.key === parts[2]);
                return g && f ? `${t(g.itemLabel)} ${Number(parts[1]) + 1} — ${t(f.label)}` : "";
              }
              return t(def.fields.find((x) => x.key === k)?.label ?? "");
            })
            .filter(Boolean);
          const unique = Array.from(new Set(names));
          setLocalError(`${t("Fill in the boxes marked in green")}: ${unique.slice(0, 4).join(", ")}${unique.length > 4 ? "…" : ""}`);
          // A problem under "More details": open it first
          if (more.some((f) => errs[f.key])) setMoreOpen(true);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const box = formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`);
              box?.scrollIntoView({ block: "center", behavior: "smooth" });
              box?.querySelector<HTMLElement>('input:not([type="file"]):not([role="combobox"]), textarea')?.focus({ preventScroll: true });
            })
          );
          return;
        }
        setFieldErrors({});
        setLocalError(null);
        // The next fresh form here starts on this side too
        if (m && m.firstDirections.length > 1) rememberDirection(def.key, direction);
        onSubmit({
          fields: values,
          groups: rows,
          direction: direction ?? undefined,
          oneWay: !!m && !m.single && !m.noOneWay && oneWay,
          ...(def.visitHost && visitHost ? { visitHost } : {}),
        });
      }}
      className="space-y-5"
    >
      {/* Top: the date and time */}
      <div className="flex min-h-10 items-center">
        <div className="min-w-0 truncate">
          <CompactDateTime />
        </div>
      </div>
      {/* Under it: Clear on the left, Undo (brings back what Clear removed) on the right */}
      <div className="-mt-2 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={clearAll}
          disabled={!typedSomething}
          aria-label={t("Clear the form")}
          className="inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-red-600 px-4 text-base font-bold text-white shadow-[0_6px_14px_-8px_rgba(220,38,38,0.8)] transition-[background-color,transform,opacity] hover:bg-red-700 active:scale-[0.97] disabled:bg-zinc-950 disabled:text-zinc-500 disabled:shadow-none"
        >
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
          {t("Clear")}
        </button>
        <button
          type="button"
          onClick={undoClear}
          disabled={!cleared || typedSomething}
          aria-label={t("Undo clear")}
          className="inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-sky-600 px-4 text-base font-bold text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.8)] transition-[background-color,transform,opacity] hover:bg-sky-700 active:scale-[0.97] disabled:bg-zinc-950 disabled:text-zinc-500 disabled:shadow-none"
        >
          <Undo2 className="h-5 w-5" aria-hidden="true" />
          {t("Undo")}
        </button>
      </div>

      {restored && (
        <p className="-mt-3 flex min-w-0 items-center gap-1.5 text-base font-semibold text-emerald-700">
          <History className="h-5 w-5 shrink-0" aria-hidden="true" /> {t("Your unsaved details were kept.")}
        </p>
      )}

      {m && !m.fixedStart && (
        <div data-field="__direction" className="scroll-mt-24 space-y-1.5">
          <div className={errorFor("__direction") ? "rounded-2xl ring-[3px] ring-emerald-500 ring-offset-2 ring-offset-white" : undefined}>
            <DirectionPicker compact def={def} value={direction} onChange={(d) => { setDirection(d); setLocalError(null); clearFieldError("__direction"); }} />
          </div>
          {errorFor("__direction") && (
            <p role="alert" className="flex items-center gap-1.5 text-base font-bold text-emerald-700">
              <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> {errorFor("__direction")}
            </p>
          )}
        </div>
      )}

      {m && !m.single && !m.fixedStart && !m.noOneWay && side && (
        <fieldset>
          <legend className="sr-only">{t("Record type")}</legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-0.5">
            {[
              { value: false, label: t("{side} now, {other} later", { side: side.label, other: (direction === "IN" ? m.out : m.in).label }) },
              { value: true, label: t("{side} only", { side: side.label }) },
            ].map((o) => (
              <button
                key={String(o.value)}
                type="button"
                aria-pressed={oneWay === o.value}
                onClick={() => setOneWay(o.value)}
                className={`min-h-9 rounded-lg px-2 py-1.5 text-xs font-medium leading-tight transition-colors ${
                  oneWay === o.value ? "bg-zinc-900 text-zinc-100 shadow-card" : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {/* Notes: one full-width line */}
      {def.fixed?.filter((x) => x.note).map((x) => (
        <p key={x.label} className="flex items-start gap-2 rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-600">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-semibold">{x.label}:</span> {x.value}
          </span>
        </p>
      ))}

      {def.visitHost && direction !== "OUT" && (
        <div className="space-y-1.5">
          <label htmlFor="rf-visit-host" className="field-label flex items-center gap-1.5 text-sm font-medium text-zinc-200">
            <KeyRound className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t("Meeting (faculty / staff)")}
          </label>
          <HostPicker
            id="rf-visit-host"
            value={visitHost.startsWith("dept:") ? "" : visitHost}
            onChange={setVisitHost}
            department={visitHost.startsWith("dept:") ? visitHost.slice(5) : ""}
            onDepartmentChange={(d) => setVisitHost(d ? `dept:${d}` : "")}
          />
        </div>
      )}

      {sirosBook && <SirosPersonDialog no={sirosView} list={coolieListOfBook(def.key)} onClose={() => setSirosView(null)} renderPhoto={(v, onPhoto) => <PhotoInput id="rf-siros-edit-photo" value={v} onChange={onPhoto} registerKey={def.key} label={t("Photo")} required />} />}

      {/* College Daily Labour: the workers first */}
      {(def.groups ?? [])
        .filter((g) => g.picker === "typedRows")
        .map((g) => (
          <TypedRows
            key={g.key}
            group={g}
            rows={rows[g.key] ?? []}
            onChange={(list) => setRows((st) => ({ ...st, [g.key]: list }))}
            errorFor={errorFor}
          />
        ))}
      {primary.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{renderGrid(primary)}</div>}

      {more.length > 0 && (
        <div className="space-y-4">
          {/* A full-width button with the number of extra fields */}
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            aria-expanded={showMore}
            className="flex h-14 w-full items-center gap-3 rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-900 px-4 text-base font-semibold text-zinc-100 transition-colors hover:bg-zinc-950"
          >
            <PlusCircle className={`h-5 w-5 shrink-0 text-zinc-400 transition-transform ${showMore ? "rotate-45" : ""}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 text-left">
              {showMore ? t("Fewer details") : t("More details")} <span className="font-normal text-zinc-500 tabular-nums">({more.length})</span>
            </span>
            <ChevronDown className={`h-5 w-5 shrink-0 text-zinc-400 transition-transform ${showMore ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          {showMore && (
            // White panel with a border: the grey boxes stand out, and it reads as part of "More details"
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-zinc-700 bg-zinc-900 p-3 sm:grid-cols-2 sm:p-4">{renderGrid(more)}</div>
          )}
        </div>
      )}

      {(def.groups ?? []).map((g) => {
        if (g.picker === "sirosCoolie") {
          return (
            <CooliePicker
              key={g.key}
              rows={rows[g.key] ?? []}
              onChange={(list) => setRows((st) => ({ ...st, [g.key]: list }))}
              people={sirosPeople}
              list={coolieListOfBook(def.key)}
              renderPhoto={(v, onPhoto) => <PhotoInput id="rf-siros-new-photo" value={v} onChange={onPhoto} registerKey={def.key} label={t("Photo")} required />}
            />
          );
        }
        // Drawn at the top of the form instead
        if (g.picker === "typedRows") return null;
        if (g.picker === "itemsPopup") {
          return (
            <ItemsPopup
              key={g.key}
              group={g}
              registerKey={def.key}
              rows={rows[g.key] ?? []}
              onChange={(list) => setRows((st) => ({ ...st, [g.key]: list }))}
              error={errorFor(`__group.${g.key}`)}
            />
          );
        }
        const list = rows[g.key] ?? [];
        const atMax = g.max !== null && list.length >= g.max;
        const typed = g.fields.filter((f) => f.type !== "time");
        // A row's required details apply once anything in that row is filled
        const rowStarted = (row: Values) => typed.some((f) => String(row[f.key] ?? "").trim() !== "");
        return (
          <fieldset
            key={g.key}
            className="space-y-3 rounded-2xl border border-zinc-800 p-3 sm:p-4"
          >
            <legend className="px-1.5 text-sm font-medium text-zinc-100">
              {g.label} <span className="text-xs font-normal text-zinc-500 tabular-nums">({list.length}{g.max !== null ? ` / ${g.max}` : ""})</span>
            </legend>
            {list.map((row, i) => (
              <div key={`${rowsVer}-${clearNo}-${i}`} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-3 sm:p-4 space-y-3">
                <div className="flex min-h-10 items-center justify-between gap-2">
                  <p className="text-sm font-medium text-zinc-300">{g.itemLabel} {i + 1}</p>
                  {list.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setRows((s) => ({ ...s, [g.key]: s[g.key].filter((_, idx) => idx !== i) }))}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
                      aria-label={t("Remove {item}", { item: `${g.itemLabel} ${i + 1}` })}
                    >
                      <Trash2 className="h-[18px] w-[18px]" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {typed.map((f) => (
                    <FieldBlock
                      key={f.key}
                      f={f}
                      id={`rf-${g.key}-${i}-${f.key}`}
                      required={!!g.required?.includes(f.key)}
                      fieldKey={`${g.key}.${i}.${f.key}`}
                      error={errorFor(`${g.key}.${i}.${f.key}`)}
                    >
                      <FieldInput
                        registerKey={def.key}
                        required={!!g.required?.includes(f.key) && rowStarted(row)}
                        f={f}
                        id={`rf-${g.key}-${i}-${f.key}`}
                        value={row[f.key] ?? ""}
                        onChange={(v) => setRows((s) => ({ ...s, [g.key]: s[g.key].map((r, idx) => (idx === i ? { ...r, [f.key]: v } : r)) }))}
                        staff={staff}
                      />
                    </FieldBlock>
                  ))}
                </div>
              </div>
            ))}
            <button
              type="button"
              disabled={atMax}
              onClick={() => setRows((s) => ({ ...s, [g.key]: [...(s[g.key] ?? []), emptyRow(g)] }))}
              className="inline-flex w-full sm:w-auto h-12 sm:h-10 items-center justify-center gap-2 rounded-full border border-dashed border-zinc-700 px-5 text-sm font-medium text-zinc-200 transition-colors hover:border-orange-500/40 hover:bg-orange-500/10 hover:text-orange-400 disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <Plus className="h-4 w-4" /> {t("Add {item}", { item: g.itemLabel.toLowerCase() })}
            </button>
          </fieldset>
        );
      })}

      <div className={stickyFooterCls}>
        {localError && (
          <p role="alert" className="flex items-start gap-2.5 rounded-2xl border-2 border-emerald-500 bg-emerald-50 px-4 py-3 text-base font-bold leading-snug text-emerald-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{localError}</span>
          </p>
        )}
        <button type="submit" data-big-btn="" disabled={busy} className={`${saveBtnCls} bg-orange-600 hover:bg-orange-700 shadow-[0_6px_16px_-8px_rgba(207,62,37,0.55)]`}>
          {!busy && <Save className="h-5 w-5 sm:h-4 sm:w-4" />}
          {busy ? t("Saving…") : side ? t("Save — {side} now", { side: side.label }) : t("Save record")}
        </button>
      </div>
    </form>
  );
}

/**
 * Records what is still open on a saved record: the other side of In / Out
 * (time = now, plus its reading) and/or workers leaving now.
 */
export function MovementForm({
  def,
  current,
  visit = null,
  canOverrideVisit = false,
  busy,
  onSubmit,
}: {
  def: EntryRegister;
  current: Record<string, any>;
  /** Came to meet a faculty / staff member: going out needs the 4-digit exit code */
  visit?: { hostName: string; needsCode: boolean; locked: boolean } | null;
  canOverrideVisit?: boolean;
  busy: boolean;
  onSubmit: (payload: { markMovement: boolean; reading?: string; reason?: string; groupMarks: Record<string, number[]>; workerRemark?: string; exitCounts?: Record<string, number> } & VisitExitInput) => void;
}) {
  const t = useT();
  // Wake the server while the form is filled, so Save answers quickly
  useEffect(() => warmGate(), []);
  const pending = pendingActions(def, current);
  const [mark, setMark] = useState<boolean>(!!pending.next);
  const [reading, setReading] = useState("");
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  const [marks, setMarks] = useState<Record<string, number[]>>({});
  // Coolie books: why the ticked coolies go out now (optional)
  const [outNote, setOutNote] = useState("");
  const coolieBook = isCoolieBook(def.key);
  // Labour books: workers may go out in groups; each type starts at those still inside
  const countsGroup = def.movement?.exitCounts;
  const inside = workersInside(def, current).filter((w) => w.inside > 0);
  const [exitCounts, setExitCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(inside.map((w) => [w.type, String(w.inside)]))
  );
  const leavingNow = inside.reduce((sum, w) => sum + Math.min(w.inside, Number(exitCounts[w.type]) || 0), 0);
  const insideTotal = inside.reduce((sum, w) => sum + w.inside, 0);
  const [visitInput, setVisitInput] = useState<VisitExitInput>({ visitCode: "" });
  // Locked after wrong codes: the hidden wrong code is dropped (only Head Security's reason is left)
  const [lockSeen, setLockSeen] = useState(!!visit?.locked);
  if (!!visit?.locked !== lockSeen) {
    setLockSeen(!!visit?.locked);
    setVisitInput({ visitCode: "" });
  }

  if (!pending.any)
    return (
      <p className="flex items-center gap-2 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-400">
        <CheckCircle2 className="h-4 w-4 shrink-0" /> {t("Everything for this record has already been recorded.")}
      </p>
    );
  const next = pending.next;
  const needsCode = !!visit?.needsCode && mark && next?.direction === "OUT";

  const send = () => {
    const askReason = !!def.movement?.outReasonKey && mark && next?.direction === "OUT";
    if (askReason && !reason.trim()) {
      setReasonMissing(true);
      return;
    }
    onSubmit({
      markMovement: mark && !!next,
      reading,
      ...(askReason ? { reason: reason.trim() } : {}),
      groupMarks: marks,
      ...(coolieBook && outNote.trim() ? { workerRemark: outNote.trim() } : {}),
      ...(needsCode ? visitInput : {}),
      ...(countsGroup && next?.direction === "OUT" ? { exitCounts: Object.fromEntries(Object.entries(exitCounts).map(([k, v]) => [k, Number(v) || 0])) } : {}),
    });
  };


  return (
    <form
      autoComplete="off"
      data-look="clear"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="space-y-4"
    >
      <LiveDateTime />
      {next && (
        <div className="space-y-3">
          {/* Only when workers can also be marked out one by one: choose whether the record's own side is recorded too */}
          {pending.groups.length > 0 && (
          <label
            className={`flex min-h-[64px] cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 text-base font-semibold transition-colors ${
              mark
                ? next.direction === "OUT"
                  ? "border-sky-500 bg-sky-500/10 text-sky-400"
                  : "border-emerald-500 bg-emerald-500/10 text-emerald-400"
                : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-950"
            }`}
          >
            <input type="checkbox" checked={mark} onChange={(e) => setMark(e.target.checked)} className="accent-emerald-500 h-5 w-5 shrink-0" />
            {next.direction === "OUT" ? <LogOut className="h-5 w-5 shrink-0" /> : <LogIn className="h-5 w-5 shrink-0" />}
            <span className="min-w-0">{t("Record {side} now", { side: next.label })}</span>
          </label>
          )}
          {def.movement?.outReasonKey && next.direction === "OUT" && mark && (
            <div className="space-y-1.5">
              <label htmlFor="mv-reason" className="field-label block text-sm font-medium text-zinc-200">
                {t("Reason for going out")} <span className="text-orange-500">*</span>
              </label>
              <input
                id="mv-reason"
                type="text"
                autoComplete="off"
                autoFocus
                maxLength={200}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonMissing(false);
                }}
                className={cn(inputCls, reasonMissing && "!border-emerald-500 !bg-emerald-50")}
              />
              {reasonMissing && <p role="alert" className="text-base font-bold text-emerald-700">{t("Enter the reason for going out")}</p>}
            </div>
          )}
          {next.readingKey && mark && (
            <div className="space-y-1.5">
              <label htmlFor="mv-reading" className="field-label block text-sm font-medium text-zinc-200">
                {def.fields.find((f) => f.key === next.readingKey)?.label ?? t("Reading")}
              </label>
              <input id="mv-reading" type="text" autoComplete="off" maxLength={100} value={reading} onChange={(e) => setReading(e.target.value)} className={inputCls} />
            </div>
          )}
          {needsCode && visit && (
            <VisitCodeFields hostName={visit.hostName} canOverride={canOverrideVisit} locked={visit.locked} value={visitInput} onChange={setVisitInput} />
          )}
          {countsGroup && next.direction === "OUT" && mark && inside.length > 0 && (
            // How many are going out now (the rest can go out later, each group with its own time)
            <div className="space-y-3">
              <p className="text-lg font-bold text-zinc-100">{t("How many are going out now?")}</p>
              {/* One row per worker type: the name and how many are inside, then − count + */}
              <div className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
                {inside.map((w) => {
                  const v = Number(exitCounts[w.type]) || 0;
                  const set = (n: number) => setExitCounts((s) => ({ ...s, [w.type]: String(Math.max(0, Math.min(w.inside, n))) }));
                  return (
                    <div key={w.type} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 sm:px-4">
                      <div className="min-w-0">
                        <p className="break-words text-xl font-bold text-zinc-100">{t(w.type)}</p>
                        <span className="mt-1 inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-0.5 text-base font-bold tabular-nums text-sky-700">
                          {t("Inside: {n}", { n: w.inside })}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          aria-label={t("Less")}
                          onClick={() => set(v - 1)}
                          disabled={v <= 0}
                          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-red-600 text-2xl font-bold text-white hover:bg-red-700 disabled:bg-zinc-950 disabled:text-zinc-500"
                        >
                          −
                        </button>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          aria-label={t(w.type)}
                          value={exitCounts[w.type] ?? ""}
                          onChange={(e) => setExitCounts((s) => ({ ...s, [w.type]: e.target.value.replace(/[^0-9]/g, "") }))}
                          className={cn(inputCls, "!h-12 !w-20 shrink-0 px-1 text-center !text-2xl font-bold tabular-nums")}
                        />
                        <button
                          type="button"
                          aria-label={t("More")}
                          onClick={() => set(v + 1)}
                          disabled={v >= w.inside}
                          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-2xl font-bold text-white hover:bg-emerald-700 disabled:bg-zinc-950 disabled:text-zinc-500"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {/* In all: going out now, and who stays inside */}
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-lg font-bold tabular-nums text-white">
                  <LogOut className="h-5 w-5" aria-hidden="true" /> {t("Going out now: {n}", { n: leavingNow })}
                </span>
                {insideTotal - leavingNow > 0 && (
                  <span className="inline-flex items-center rounded-xl bg-amber-500/15 px-3 py-2 text-lg font-bold tabular-nums text-amber-800">
                    {t("Still inside after this: {n}", { n: insideTotal - leavingNow })}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {pending.groups.map(({ group, open }) => {
        const rowsData = (current[group.key] as Record<string, any>[]) ?? [];
        const selected = marks[group.key] ?? [];
        // Coolie books: ticking some coolies means only those go out; ticking ALL of them
        // (or none) marks the whole record Out — everyone has left, the contractor too
        const pick = (list: number[]) => {
          setMarks((s) => ({ ...s, [group.key]: list }));
          if (coolieBook && next) setMark(list.length === 0 || list.length === open.length);
        };
        const toggle = (i: number) => pick(selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i]);
        return (
          <div key={group.key} className="space-y-3 rounded-2xl border border-zinc-800 p-3 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-zinc-100">{t("Mark {group} out now", { group: group.label })}</p>
              <button
                type="button"
                onClick={() => pick(selected.length === open.length ? [] : open)}
                className="inline-flex h-10 shrink-0 items-center rounded-full border border-zinc-800 bg-zinc-900 px-4 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-950"
              >
                {selected.length === open.length ? t("Clear") : t("Select all")}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
              {open.map((i) => (
                <label
                  key={i}
                  className={`flex cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors ${coolieBook ? "min-h-14 text-lg font-semibold" : "min-h-12 text-sm"} ${
                    selected.includes(i)
                      ? "border-emerald-500/40 bg-emerald-500/10 text-zinc-100"
                      : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                  }`}
                >
                  <input type="checkbox" checked={selected.includes(i)} onChange={() => toggle(i)} className="accent-emerald-500 h-5 w-5 shrink-0" />
                  <span className="min-w-0 break-words">
                    {coolieBook
                      ? `${rowsData[i]?.no ? `${rowsData[i].no} · ` : ""}${rowsData[i]?.name ?? `${group.itemLabel} ${i + 1}`}`
                      : `${group.itemLabel} ${i + 1}: ${displayValue(group.fields[0], rowsData[i]?.[group.fields[0].key], t)}`}
                  </span>
                </label>
              ))}
            </div>
            {coolieBook && selected.length > 0 && (
              <label className="block space-y-1.5">
                <span className="text-base font-bold text-zinc-100">{t("Remark (optional)")}</span>
                <input
                  type="text"
                  autoComplete="off"
                  maxLength={200}
                  value={outNote}
                  onChange={(e) => setOutNote(e.target.value)}
                  className={inputCls}
                />
              </label>
            )}
          </div>
        );
      })}
      <div className={stickyFooterCls}>
        <button type="submit" data-big-btn="" disabled={busy || (needsCode && !visitCodeOk(visitInput, !!visit?.locked))} className={`${saveBtnCls} bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50`}>
          {!busy && <Save className="h-5 w-5 sm:h-4 sm:w-4" />}
          {busy ? t("Saving…") : t("Save")}
        </button>
      </div>
    </form>
  );
}

/** Close an In / Out record when the other side will never happen (e.g. "Out only"). */
export function CloseRecordForm({
  def,
  current,
  visit = null,
  canOverrideVisit = false,
  busy,
  onSubmit,
  asAdmin = false,
}: {
  def: EntryRegister;
  current: Values;
  /** Came to meet a faculty / staff member: closing (the visitor leaves) needs the 4-digit exit code too */
  visit?: { hostName: string; needsCode: boolean; locked: boolean } | null;
  canOverrideVisit?: boolean;
  busy: boolean;
  onSubmit: (payload: { close: true; note: string } & VisitExitInput) => void;
  /** Admin closing: no exit code; a visitor still in a meeting is let out too */
  asAdmin?: boolean;
}) {
  const t = useT();
  const [note, setNote] = useState("");
  const [visitInput, setVisitInput] = useState<VisitExitInput>({ visitCode: "" });
  const [lockSeen, setLockSeen] = useState(!!visit?.locked);
  if (!!visit?.locked !== lockSeen) {
    setLockSeen(!!visit?.locked);
    setVisitInput({ visitCode: "" });
  }
  const needsCode = !asAdmin && !!visit?.needsCode;
  const next = pendingActions(def, current).next;
  if (!next) return <p className="text-sm text-zinc-500">{t("This record is already complete.")}</p>;
  return (
    <form
      autoComplete="off"
      data-look="clear"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ close: true, note, ...(needsCode ? visitInput : {}) });
      }}
      className="space-y-4"
    >
      <p className="text-sm leading-relaxed text-zinc-300">
        {t("No {side} will be recorded. The record is kept as it is and marked closed.", { side: next.label })}
      </p>
      {asAdmin && (
        <p className="rounded-2xl bg-orange-50 px-4 py-3 text-sm font-medium leading-relaxed text-orange-800 ring-1 ring-inset ring-orange-200">
          {visit
            ? t("Closed by Admin. The visit with {host} also ends; no exit code is needed.", { host: hostNameLabel(visit.hostName, t) })
            : t("Closed by Admin. Security sees who closed it, with your remark.")}
        </p>
      )}
      {needsCode && visit && (
        <VisitCodeFields hostName={visit.hostName} canOverride={canOverrideVisit} locked={visit.locked} value={visitInput} onChange={setVisitInput} />
      )}
      <div className="space-y-1.5">
        <label htmlFor="close-note" className="field-label block text-sm font-medium text-zinc-200">
          {asAdmin ? t("Remark (optional)") : t("Note (optional)")}
        </label>
        <textarea
          id="close-note"
          value={note}
          maxLength={200}
          rows={2}
          onChange={(e) => setNote(e.target.value)}
          className="flex min-h-[80px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
        />
      </div>
      <div className={stickyFooterCls}>
        <button type="submit" data-big-btn="" disabled={busy || (needsCode && !visitCodeOk(visitInput, !!visit?.locked))} className={`${saveBtnCls} bg-orange-600 hover:bg-orange-700 disabled:opacity-50`}>
          {!busy && <CheckCircle2 className="h-5 w-5 sm:h-4 sm:w-4" />}
          {busy ? t("Saving…") : t("Close record")}
        </button>
      </div>
    </form>
  );
}

/** Main Admin: correct every value of a saved record, including date and times. */
export function AdminEditForm({
  def,
  current,
  staff,
  busy,
  onSubmit,
  keepsHistory = false,
}: {
  def: EntryRegister;
  current: Record<string, any>;
  staff: StaffOption[];
  busy: boolean;
  onSubmit: (payload: { fields: Values; groups: Record<string, Values[]>; direction?: Direction }) => void;
  /** Security edit: saved as a correction (the earlier values stay in the history) */
  keepsHistory?: boolean;
}) {
  const t = useT();
  const m = def.movement;
  const toText = (f: FieldDef, v: any) =>
    v === null || v === undefined ? "" : f.type === "staff" ? v.id ?? "" : f.type === "yesno" ? (v ? "yes" : "no") : String(v);
  const [direction, setDirection] = useState<Direction | null>(current.direction === "IN" || current.direction === "OUT" ? current.direction : null);
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(def.fields.map((f) => [f.key, toText(f, current[f.key])]))
  );
  const [rows, setRows] = useState<Record<string, Values[]>>(() =>
    Object.fromEntries(
      (def.groups ?? []).map((g) => {
        const list = Array.isArray(current[g.key]) ? (current[g.key] as Values[]) : [];
        return [g.key, list.map((r) => Object.fromEntries(g.fields.map((f) => [f.key, toText(f, r[f.key])])))];
      })
    )
  );

  const input = (f: FieldDef, id: string, value: any, onChange: (v: any) => void, required: boolean) =>
    f.type === "date" ? (
      <DateField id={id} value={value} onChange={(e) => onChange(e.target.value)} required={required} className={inputCls} />
    ) : f.type === "time" ? (
      <Time12Input id={id} value={value} onChange={onChange} />
    ) : (
      <FieldInput f={f} id={id} value={value} onChange={onChange} staff={staff} required={required} registerKey={def.key} />
    );

  return (
    <form
      autoComplete="off"
      data-look="clear"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ fields: values, groups: rows, direction: direction ?? undefined });
      }}
      className="space-y-5"
    >
      <p className="rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-400">
        {keepsHistory
          ? t("Your changes are saved with your name. The earlier values stay in the record history.")
          : "Saving overwrites this record. The previous values are not kept."}
      </p>
      {m && !m.single && <DirectionPicker def={{ ...def, movement: { ...m, firstDirections: ["IN", "OUT"] } }} value={direction} onChange={setDirection} />}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {def.fields
          .filter((f) => f.key !== m?.directionField)
          .map((f) => (
            <FieldBlock key={f.key} f={f} id={`ae-${f.key}`} required={def.required.includes(f.key)}>
              {input(f, `ae-${f.key}`, values[f.key] ?? "", (v) => setValues((s) => ({ ...s, [f.key]: v })), def.required.includes(f.key))}
            </FieldBlock>
          ))}
      </div>
      {(def.groups ?? []).map((g) => {
        const list = rows[g.key] ?? [];
        const atMax = g.max !== null && list.length >= g.max;
        return (
          <fieldset key={g.key} className="space-y-3 rounded-2xl border border-zinc-800 p-3 sm:p-4">
            <legend className="px-1.5 text-sm font-medium text-zinc-100">
              {g.label} <span className="text-xs font-normal text-zinc-500 tabular-nums">({list.length})</span>
            </legend>
            {list.map((row, i) => (
              <div key={i} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-3 sm:p-4 space-y-3">
                <div className="flex min-h-10 items-center justify-between gap-2">
                  <p className="text-sm font-medium text-zinc-300">{g.itemLabel} {i + 1}</p>
                  <button
                    type="button"
                    onClick={() => setRows((s) => ({ ...s, [g.key]: s[g.key].filter((_, idx) => idx !== i) }))}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-400"
                    aria-label={`Remove ${g.itemLabel.toLowerCase()} ${i + 1}`}
                  >
                    <Trash2 className="h-[18px] w-[18px]" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {g.fields.map((f) => (
                    <FieldBlock key={f.key} f={f} id={`ae-${g.key}-${i}-${f.key}`} required={!!g.required?.includes(f.key)}>
                      {input(
                        f,
                        `ae-${g.key}-${i}-${f.key}`,
                        row[f.key] ?? "",
                        (v) => setRows((s) => ({ ...s, [g.key]: s[g.key].map((r, idx) => (idx === i ? { ...r, [f.key]: v } : r)) })),
                        !!g.required?.includes(f.key)
                      )}
                    </FieldBlock>
                  ))}
                </div>
              </div>
            ))}
            <button
              type="button"
              disabled={atMax}
              onClick={() =>
                setRows((s) => ({ ...s, [g.key]: [...(s[g.key] ?? []), Object.fromEntries(g.fields.map((f) => [f.key, ""]))] }))
              }
              className="inline-flex w-full sm:w-auto h-12 sm:h-10 items-center justify-center gap-2 rounded-full border border-dashed border-zinc-700 px-5 text-sm font-medium text-zinc-200 transition-colors hover:border-orange-500/40 hover:bg-orange-500/10 hover:text-orange-400 disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <Plus className="h-4 w-4" /> Add {g.itemLabel.toLowerCase()}
            </button>
          </fieldset>
        );
      })}
      <div className={stickyFooterCls}>
        <button type="submit" data-big-btn="" disabled={busy} className={`${saveBtnCls} bg-orange-600 hover:bg-orange-700 shadow-[0_6px_16px_-8px_rgba(207,62,37,0.55)]`}>
          {!busy && <Save className="h-5 w-5 sm:h-4 sm:w-4" />}
          {busy ? t("Saving…") : t("Save changes")}
        </button>
      </div>
    </form>
  );
}

/**
 * Workers by type (College Daily Labour) as counters: every type (Peddamestri,
 * Chinnamestri, Cooli) is always listed with − / + and its count (the number can
 * also be typed). A name box shows under a type once its count is above 0.
 * Stored as one row per type that has workers; the total is counted automatically.
 */
export function TypedRows({
  group,
  rows,
  onChange,
  errorFor,
}: {
  group: GroupDef;
  rows: Values[];
  onChange: (rows: Values[]) => void;
  errorFor: (key: string) => string | null;
}) {
  const t = useT();
  const types = group.fields.find((f) => f.type === "select")?.options ?? [];
  const total = rows.reduce((n, r) => n + (Number(r.count) > 0 ? Number(r.count) : 0), 0);
  const listError = errorFor(`__group.${group.key}`);
  const rowOf = (type: string) => rows.findIndex((r) => r.workerType === type);
  // Set a type's count: 0 removes its row; a new count adds one (rows kept in the types' order)
  const setCount = (type: string, count: string) => {
    const n = count === "" ? "" : String(Math.min(999, Math.max(0, Number(count) || 0)));
    const i = rowOf(type);
    if (n === "0") return onChange(rows.filter((r) => r.workerType !== type));
    if (i >= 0) return onChange(rows.map((r, idx) => (idx === i ? { ...r, count: n } : r)));
    const next = [...rows, { workerType: type, name: "", count: n }];
    onChange(types.flatMap((ty) => next.filter((r) => r.workerType === ty)));
  };
  const setName = (type: string, name: string) => onChange(rows.map((r) => (r.workerType === type ? { ...r, name } : r)));
  // Big, solid − and + (red / green), easy to hit and to read
  const stepBtn =
    "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-2xl font-bold leading-none text-white transition-[background-color,transform] active:scale-95 disabled:bg-zinc-950 disabled:text-zinc-500";
  return (
    <fieldset data-field={`__group.${group.key}`} className="scroll-mt-24 space-y-2">
      <legend className="flex w-full items-center justify-between gap-3 pb-2">
        <span className="text-lg font-bold text-zinc-100 sm:text-xl">
          {t(group.label)} <span className="text-orange-500">*</span>
        </span>
        <span
          className={`rounded-full px-3.5 py-1.5 text-base font-bold tabular-nums ${total > 0 ? "bg-orange-600 text-white" : "border-[1.5px] border-zinc-700 bg-zinc-950 text-zinc-200"}`}
        >
          {t("Total")}: {total}
        </span>
      </legend>
      <div className="divide-y divide-zinc-800 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
        {types.map((type) => {
          const i = rowOf(type);
          const row = i >= 0 ? rows[i] : null;
          const count = row ? row.count ?? "" : "0";
          const n = Number(count) || 0;
          const countErr = i >= 0 ? errorFor(`${group.key}.${i}.count`) : null;
          return (
            <div
              key={type}
              data-field={i >= 0 ? `${group.key}.${i}.count` : undefined}
              className={`scroll-mt-24 space-y-2 px-3 py-2.5 first:rounded-t-2xl last:rounded-b-2xl sm:px-4 ${n > 0 ? "bg-emerald-500/10" : ""}`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-words text-lg font-bold text-zinc-100">{t(type)}</span>
                <button
                  type="button"
                  aria-label={`${t(type)} −1`}
                  disabled={n <= 0}
                  onClick={() => setCount(type, String(n - 1))}
                  className={`${stepBtn} bg-red-600 hover:bg-red-700`}
                >
                  −
                </button>
                <input
                  aria-label={`${t(type)} — ${t("Count")}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={count}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setCount(type, e.target.value.replace(/[^0-9]/g, ""))}
                  className={`${inputCls} !h-12 !w-20 shrink-0 px-1 text-center !text-2xl font-bold tabular-nums ${countErr ? "!border-emerald-500 !bg-emerald-50" : ""}`}
                />
                <button
                  type="button"
                  aria-label={`${t(type)} +1`}
                  onClick={() => setCount(type, String(n + 1))}
                  className={`${stepBtn} bg-emerald-600 hover:bg-emerald-700`}
                >
                  +
                </button>
              </div>
              {row && (
                <input
                  aria-label={`${t(type)} — ${t("Name")}`}
                  type="text"
                  maxLength={100}
                  value={row.name ?? ""}
                  onChange={(e) => setName(type, e.target.value)}
                  className={inputCls}
                />
              )}
              {countErr && (
                <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-red-600">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {countErr}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {listError && (
        <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-red-600">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {listError}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Items added through a pop-up (Returnable book): the added items as a list (✕ to remove);
 * "+ Add item" opens Item details and a photo (optional) with "Add" (stays open, cleared)
 * and "Done".
 */
function ItemsPopup({
  group,
  registerKey,
  rows,
  onChange,
  error,
}: {
  group: GroupDef;
  registerKey: string;
  rows: Values[];
  onChange: (rows: Values[]) => void;
  error: string | null;
}) {
  const t = useT();
  const items = rows.filter((r) => String(r.description ?? "").trim() !== "");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Values>({ description: "", photo: [] });
  const maxPhotos = group.fields.find((f) => f.key === "photo")?.maxPhotos ?? 4;
  const [missing, setMissing] = useState(false);
  const [addedNo, setAddedNo] = useState(0);
  const full = group.max !== null && items.length >= group.max;
  const add = (close: boolean) => {
    const typed = String(draft.description ?? "").trim();
    // "Done" with nothing typed just closes
    if (!typed && close && items.length > 0 && photoList(draft.photo).length === 0) return setOpen(false);
    if (!typed) return setMissing(true);
    onChange([...items, { description: typed, photo: photoList(draft.photo) }]);
    setDraft({ description: "", photo: [] });
    setMissing(false);
    setAddedNo((n) => n + 1);
    if (close || (group.max !== null && items.length + 1 >= group.max)) setOpen(false);
  };
  const box = "flex h-12 w-full rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-base text-zinc-100 outline-none focus:border-orange-500 focus:bg-zinc-900";
  return (
    <fieldset data-field={`__group.${group.key}`} className="scroll-mt-24 space-y-2">
      <legend className="flex w-full items-center justify-between gap-3 pb-2">
        <span className="field-label text-sm font-medium text-zinc-200">
          {t(group.label)} <span className="text-orange-500">*</span>
        </span>
        <span className="rounded-full border border-zinc-700 bg-zinc-950 px-3 py-1 text-sm font-bold tabular-nums text-zinc-100">{items.length}</span>
      </legend>
      {items.length > 0 && (
        <ul className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
          {items.map((it, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-2.5">
              <span className="flex h-9 min-w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-950 text-sm font-bold tabular-nums text-zinc-300">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-base font-semibold text-zinc-100">{it.description}</span>
                {photoList(it.photo).length > 0 && (
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {photoList(it.photo).map((p, n) => (
                      <StoredPhoto key={p} path={p} alt={`${it.description} ${n + 1}`} className="h-14 w-14 rounded-lg border border-zinc-700 object-cover" />
                    ))}
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => onChange(items.filter((_, idx) => idx !== i))}
                aria-label={t("Remove")}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-red-500/10 hover:text-red-500"
              >
                <X className="h-5 w-5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-red-600">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {error}
        </p>
      )}
      <button
        type="button"
        disabled={full}
        onClick={() => {
          setMissing(false);
          setOpen(true);
        }}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-[1.5px] border-orange-500/40 bg-orange-500/10 text-base font-semibold text-orange-600 hover:bg-orange-500/15 disabled:opacity-40"
      >
        <Plus className="h-5 w-5" /> {t("Add item")}
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={t("Add item")} className="max-w-lg">
        <div className="space-y-4">
          {addedNo > 0 && (
            <p role="status" className="flex items-center gap-2 rounded-2xl bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> {t("{n} items added", { n: items.length })}
            </p>
          )}
          <label className="block space-y-1.5">
            <span className="text-base font-bold text-zinc-100">
              {t("Item Details")} <span className="text-orange-500">*</span>
            </span>
            <input
              key={addedNo}
              autoFocus
              value={draft.description ?? ""}
              maxLength={200}
              autoComplete="off"
              onChange={(e) => {
                setDraft((d) => ({ ...d, description: e.target.value }));
                setMissing(false);
              }}
              className={`${box} ${missing ? "!border-emerald-500 !bg-emerald-50" : ""}`}
            />
            {missing && <span className="block text-base font-bold text-emerald-700">{t("Fill this in")}</span>}
          </label>
          {/* Photos of the item: optional, several */}
          <MultiPhotoInput
            key={`photo-${addedNo}`}
            id="rf-item-photo"
            value={photoList(draft.photo)}
            onChange={(v) => setDraft((d) => ({ ...d, photo: v }))}
            registerKey={registerKey}
            label="Item photos"
            max={maxPhotos}
          />
          {/* Add: saves this item and clears the boxes for the next one. Done: saves it (if typed) and closes */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => add(false)}
              className="flex h-14 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border-2 border-emerald-600 bg-emerald-500/10 text-lg font-bold text-emerald-700 hover:bg-emerald-500/15"
            >
              <Plus className="h-5 w-5 shrink-0" /> {t("Add")}
            </button>
            <button
              type="button"
              onClick={() => add(true)}
              className="flex h-14 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-orange-600 text-lg font-bold text-white hover:bg-orange-700"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" /> {t("Done")}
            </button>
          </div>
        </div>
      </Modal>
    </fieldset>
  );
}
