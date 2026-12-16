"use client";

/**
 * Siros Venture labour form pieces: the coolies of an entry picked from the
 * registered ones (by name or number, like adding security to a shift), and
 * registering a new coolie / contractor with a photo (they get a number).
 */
import { useRef, useState, startTransition } from "react";
import { usePathname } from "next/navigation";
import { ZoomablePhoto } from "@/components/ui/zoomable-photo";
import { Ban, Camera, Check, Info, Loader2, Pencil, Plus, RotateCcw, Search, UserPlus, Users, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Modal } from "@/components/ui/primitives";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { actionErrorMessage } from "@/lib/deployment";
import { cn, formatDate } from "@/lib/utils";
import { nameMatches } from "@/lib/i18n/translit";
import { addSirosPerson, setSirosPersonWorking, updateSirosPerson, type NotWorkingMark, type SirosPerson } from "@/server/actions/siros-people";
import { coolieKey } from "@/lib/registers/inside-key";
import type { CoolieList } from "@/lib/registers/definitions";

type Values = Record<string, string>;
const PEOPLE_KEY = "siros-people";
// The people list changes only when someone registers; "who is inside" when an entry is saved / marked Out
const LIVE = ["reg:SIROS_PERSON"];
const INSIDE_LIVE = ["reg:SIROS_DAILY_LABOUR", "reg:COLLEGE_COOLIE"];
export type SirosPeopleData = { people: SirosPerson[]; inside: { coolies: string[]; contractors: string[] } };

/** Everyone registered (shared by every box of the form; refreshed when someone registers). */
export function useSirosPeople(enabled: boolean): SirosPeopleData | null {
  const { data } = useGateData<{ people?: SirosPerson[] }>(
    enabled ? PEOPLE_KEY : null,
    () => callGate("listSirosPeople", [], 15_000) as Promise<{ people?: SirosPerson[] }>,
    LIVE
  );
  // Small and separate: a save elsewhere refreshes only this
  const inside = useGateData<{ inside?: SirosPeopleData["inside"] }>(
    enabled ? "siros-inside" : null,
    () => callGate("getSirosInside", [], 15_000) as Promise<{ inside?: SirosPeopleData["inside"] }>,
    INSIDE_LIVE
  );
  return data?.people ? { people: data.people, inside: inside.data?.inside ?? { coolies: [], contractors: [] } } : null;
}

/** "12 · Ramu" style label (the number is what the person tells the guard) */
const tag = (p: { no: number | string; name: string }) => `${p.no} · ${p.name}`;

export function NoBadge({ no }: { no: number | string }) {
  return (
    <span className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 px-2 text-sm font-bold tabular-nums text-orange-600">
      {no}
    </span>
  );
}

/**
 * The entry's coolies: the list with ✕, the count, and "+ Add coolie". The
 * pop-up starts with an empty search box: typing a name or number shows the
 * matching coolies (tap = added, the box clears for the next one); nobody
 * matching → "+ New coolie" registers them (photo, gender) and adds them.
 */
export function CooliePicker({
  rows,
  onChange,
  people,
  list,
  renderPhoto,
}: {
  rows: Values[];
  onChange: (rows: Values[]) => void;
  people: SirosPeopleData | null;
  /** This book's own numbered list (searched first; the other list is offered below) */
  list: CoolieList;
  /** The photo box of the new-coolie form */
  renderPhoto: (value: string, onChange: (v: string) => void) => React.ReactNode;
}) {
  const t = useT();
  // Add / Remove show at once from this list; the form behind is updated right after (in a transition),
  // so a tap never waits for the whole entry form to redraw
  const [localRows, setLocalRows] = useState<Values[] | null>(null);
  const [seenRows, setSeenRows] = useState(rows);
  if (rows !== seenRows) {
    setSeenRows(rows);
    setLocalRows(null);
  }
  const added = (localRows ?? rows).filter((r) => (r.name ?? "").trim() !== "");
  const commit = (next: Values[]) => {
    setLocalRows(next);
    startTransition(() => onChange(next));
  };
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const allCoolies = (people?.people ?? []).filter((p) => p.kind === "COOLIE");
  const coolies = allCoolies.filter((p) => p.list === list);
  // A row without a list belongs to this book's own list
  const rowList = (r: Values): CoolieList => (r.list === "COLLEGE" ? "COLLEGE" : r.list === "SIROS" ? "SIROS" : list);
  // On another entry (in either book) not yet marked Out: can't be added until then
  const isInside = (p: SirosPerson) => !!people?.inside.coolies.includes(coolieKey(p.list, p.no));
  const isAdded = (p: SirosPerson) => added.some((r) => r.no === String(p.no) && rowList(r) === p.list);
  // English or Telugu typing finds the name in either script ("ramana" finds "N. రమణ")
  const matches = (p: SirosPerson) => String(p.no).startsWith(q) || nameMatches(p.name, q) || (!!p.nameEnglish && nameMatches(p.nameEnglish, q));
  // Nothing typed: every coolie of this list by number; typing narrows the list
  const shown = q ? coolies.filter(matches).slice(0, 30) : [...coolies].sort((a, b) => Number(a.no) - Number(b.no));
  const exact = q !== "" && coolies.some((p) => p.name.trim().toLowerCase() === q || String(p.no) === q);
  const canAddNew = q !== "" && !/^\d+$/.test(q) && !exact;
  const [viewNo, setViewNo] = useState<{ no: number; list: CoolieList } | null>(null);
  const add = (p: SirosPerson) => {
    commit([...added, { no: String(p.no), name: p.name, gender: p.gender ?? "", list: p.list }]);
    // Searching: ready for the next name (only then: on a tablet the keyboard would pop up every time)
    if (q) {
      setQuery("");
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };
  const remove = (r: Values) => commit(added.filter((x) => x !== r));
  const removeNo = (p: SirosPerson) => commit(added.filter((x) => !(x.no === String(p.no) && rowList(x) === p.list)));

  const renderRow = (p: SirosPerson) => {
      const on = isAdded(p);
      const off = !on && !!p.notWorking;
      const away = !on && !off && isInside(p);
      return (
        <li key={p.id} className={cn("flex min-h-16 items-center gap-3 px-3 py-2", on && "bg-emerald-50")}>
          <NoBadge no={p.no} />
          <span className="min-w-0 flex-1">
            <span className="block break-words text-lg font-semibold text-zinc-100">{p.name}</span>
            {away && (
              <span className="mt-1 inline-block rounded-full bg-amber-500/15 px-2.5 py-0.5 text-sm font-semibold text-amber-700">
                {t("Inside — mark Out first")}
              </span>
            )}
            {off && (
              <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2.5 py-0.5 text-sm font-semibold text-red-700">
                <Ban className="h-3.5 w-3.5" aria-hidden="true" /> {t("Not working")}
              </span>
            )}
          </span>
          {on ? (
            <button
              type="button"
              onClick={() => removeNo(p)}
              className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-white px-3.5 text-base font-bold text-emerald-700 transition-colors hover:bg-emerald-50 active:scale-[0.98]"
            >
              <Check className="h-5 w-5" aria-hidden="true" /> {t("Added")}
            </button>
          ) : away || off ? null : (
            <button
              type="button"
              onClick={() => add(p)}
              className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 text-base font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.75)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
            >
              <Plus className="h-5 w-5" aria-hidden="true" /> {t("Add")}
            </button>
          )}
          <button
            type="button"
            onPointerDown={() => prefetchSirosPerson(p.no, p.list)}
            onClick={() => setViewNo({ no: p.no, list: p.list })}
            aria-label={`${t("Details")} — ${p.name}`}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white transition-colors hover:bg-sky-700"
          >
            <Info className="h-6 w-6" />
          </button>
        </li>
      );
    };

  return (
    <fieldset className="overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
      <legend className="sr-only">{t("Coolies")}</legend>
      <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3">
        <p className="flex items-center gap-2 text-lg font-bold text-zinc-100">
          <Users className="h-5 w-5 text-orange-600" aria-hidden="true" /> {t("Coolies")}
        </p>
        <span
          className={cn(
            "rounded-full px-3 py-1 text-base font-bold tabular-nums",
            added.length ? "bg-emerald-600 text-white" : "border-[1.5px] border-zinc-700 bg-zinc-950 text-zinc-300"
          )}
        >
          {added.length}
        </span>
      </div>
      {added.length > 0 && (
        // 50+ coolies stay neat: small tiles, two or three per row, scrolling inside the card
        <div className="max-h-80 overflow-y-auto overscroll-contain px-3 pb-1">
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {added.map((r) => (
              <li key={`${rowList(r)}${r.no || r.name}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 py-1.5 pl-1.5 pr-1.5">
                {/* Tap for the coolie's full details */}
                <button
                  type="button"
                  onPointerDown={() => prefetchSirosPerson(r.no, rowList(r))}
                  onClick={() => r.no && setViewNo({ no: Number(r.no), list: rowList(r) })}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
                >
                  <NoBadge no={r.no || "—"} />
                  <span className="min-w-0 flex-1 truncate text-base font-semibold text-zinc-100">{r.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={`${t("Remove")} — ${r.name}`}
                  onClick={() => remove(r)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-600 text-white transition-colors hover:bg-red-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Not like the Save button: an outlined button inside the card */}
      <div className={cn("p-3", added.length > 0 && "border-t border-zinc-800")}>
        <button
          type="button"
          onClick={() => {
            setQuery("");
            setOpen(true);
          }}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-orange-500 bg-orange-50 text-lg font-bold text-orange-700 transition-[background-color,transform] hover:bg-orange-100 active:scale-[0.99]"
        >
          <UserPlus className="h-5 w-5" aria-hidden="true" /> {t("Add coolie")}
        </button>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={t("Add coolie")} className="max-w-lg">
        <div className="space-y-4">
          {/* Added to this entry: a clear list, each with a big red Remove */}
          <section className="overflow-hidden rounded-2xl border-2 border-emerald-600/40 bg-emerald-50">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <p className="flex items-center gap-2 text-lg font-bold text-emerald-800">
                <Check className="h-5 w-5" aria-hidden="true" /> {t("Added")}
              </p>
              <span className="rounded-full bg-emerald-600 px-3 py-0.5 text-lg font-bold tabular-nums text-white">{added.length}</span>
            </div>
            {added.length > 0 && (
              <ul className="grid max-h-[18dvh] grid-cols-1 gap-1.5 overflow-y-auto overscroll-contain border-t border-emerald-600/20 bg-white p-2 sm:grid-cols-2">
                {[...added].reverse().map((r) => (
                  <li key={`${rowList(r)}${r.no || r.name}`} className="flex min-h-12 items-center gap-2 rounded-xl border border-emerald-600/25 bg-emerald-50/60 py-1 pl-1.5 pr-1">
                    <NoBadge no={r.no || "—"} />
                    <span className="min-w-0 flex-1 truncate text-base font-semibold text-zinc-100">{r.name}</span>
                    <button
                      type="button"
                      onClick={() => remove(r)}
                      aria-label={`${t("Remove")} — ${r.name}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-600 text-white transition-colors hover:bg-red-700 active:scale-95"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <label className="block space-y-1.5">
            <span className="text-lg font-bold text-zinc-100">{t("Name or number")}</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                inputMode="search"
                autoComplete="off"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  // Enter: the only match is added
                  const free = shown.filter((p) => !isAdded(p) && !isInside(p));
                  if (free.length === 1) add(free[0]);
                }}
                className="h-14 w-full rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-950 pl-12 pr-4 text-lg text-zinc-100 outline-none focus:border-orange-500 focus:bg-zinc-900 focus:ring-4 focus:ring-orange-500/15"
              />
            </span>
          </label>

          {/* Every coolie (or the matches): Add / Remove right on the row, Details beside it */}
          <div className="h-[32dvh] min-h-52 overflow-y-auto overscroll-contain rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
            <ul className="divide-y divide-zinc-800/70">
              {people === null ? (
                <li className="flex items-center justify-center gap-2 px-4 py-5 text-base text-zinc-500">
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> {t("Loading…")}
                </li>
              ) : shown.length === 0 && q !== "" ? (
                <li className="px-4 py-4 text-center text-base font-semibold text-zinc-400">{t("No coolie with this name or number.")}</li>
              ) : (
                <>
                  {shown.map(renderRow)}
                </>
              )}
              {/* Not registered yet: register this name now (photo, gender) */}
              {canAddNew && people !== null && (
                <li className="p-2">
                  <button
                    type="button"
                    onClick={() => setNewName(query.trim())}
                    className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 px-4 py-2 text-center text-lg font-bold text-white hover:bg-orange-700"
                  >
                    <UserPlus className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{t("New coolie: {name}", { name: query.trim() })}</span>
                  </button>
                </li>
              )}
            </ul>
          </div>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white shadow-card transition-[background-color,transform] hover:bg-emerald-700 active:scale-[0.98]"
          >
            <Check className="h-5 w-5" /> {t("Done")} {added.length > 0 && `· ${added.length}`}
          </button>
        </div>
      </Modal>
      <NewSirosPersonDialog
        kind={newName !== null ? "COOLIE" : null}
        list={list}
        initialName={newName ?? ""}
        renderPhoto={renderPhoto}
        onClose={() => setNewName(null)}
        onRegistered={(p) => {
          add(p);
        }}
      />
      <SirosPersonDialog no={viewNo?.no ?? null} list={viewNo?.list ?? list} onClose={() => setViewNo(null)} renderPhoto={renderPhoto} />
    </fieldset>
  );
}

/**
 * Registering a coolie / contractor for the first time: photo, name, and gender
 * (coolie) or phone (contractor). Saved at once; the number is shown big so
 * the guard can tell the person.
 */
export function NewSirosPersonDialog({
  kind,
  list = "SIROS",
  initialName = "",
  renderPhoto,
  onClose,
  onRegistered,
}: {
  /** Open for this kind; null = closed */
  kind: "COOLIE" | "CONTRACTOR" | null;
  /** The coolie list the new coolie joins (contractors are always the one list) */
  list?: CoolieList;
  initialName?: string;
  renderPhoto: (value: string, onChange: (v: string) => void) => React.ReactNode;
  onClose: () => void;
  onRegistered: (p: SirosPerson) => void;
}) {
  const t = useT();
  const [photo, setPhoto] = useState("");
  const [name, setName] = useState(initialName);
  const [gender, setGender] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SirosPerson | null>(null);
  // A fresh form each time it opens (with the typed name)
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const key = kind ? `${kind}|${initialName}` : null;
  if (key !== openedFor) {
    setOpenedFor(key);
    if (key) {
      setPhoto("");
      setName(initialName);
      setGender("");
      setPhone("");
      setError(null);
      setDone(null);
    }
  }

  const save = async () => {
    if (!kind || busy) return;
    setBusy(true);
    setError(null);
    const res: any = await addSirosPerson({ kind, name, gender, phone, photoUrl: photo, list }).catch((e) => ({
      error: actionErrorMessage(e, "Could not save. Please try again."),
    }));
    setBusy(false);
    if (res?.error) return setError(t(res.error));
    setDone(res.person);
    onRegistered(res.person);
  };

  const inputCls =
    "h-14 w-full rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-lg text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15";

  return (
    <Modal open={!!kind} onClose={() => !busy && onClose()} title={kind === "CONTRACTOR" ? t("New contractor") : t("New coolie")} className="max-w-lg">
      {done ? (
        <div className="space-y-4 text-center">
          <p className="text-base font-semibold text-zinc-400">{t("Registered. Tell them their number:")}</p>
          <p className="text-6xl font-bold tabular-nums text-orange-600">{done.no}</p>
          <p className="text-xl font-bold text-zinc-100">{done.name}</p>
          <button
            type="button"
            onClick={onClose}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white hover:bg-emerald-700"
          >
            <Check className="h-5 w-5" /> {t("Done")}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Photo first (once, when they register) */}
          {/* The photo is needed: highlighted in green when Register was tapped without it */}
          <div
            className={cn(
              "flex justify-center [&>*]:w-full [&>*]:max-w-[220px]",
              error && !photo && "rounded-2xl p-1 ring-4 ring-emerald-500 [&_label]:!border-solid [&_label]:!border-emerald-500 [&_label]:!bg-emerald-50"
            )}
          >
            {renderPhoto(photo, setPhoto)}
          </div>
          <label className="block space-y-1.5">
            <span className="text-base font-bold text-zinc-100">
              {t("Name")} <span className="text-orange-500">*</span>
            </span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" className={inputCls} />
          </label>
          {kind === "COOLIE" ? (
            <fieldset className="space-y-1.5">
              <legend className="text-base font-bold text-zinc-100">
                {t("Gender")} <span className="text-orange-500">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {["Male", "Female"].map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={gender === g}
                    onClick={() => setGender(g)}
                    className={cn(
                      "h-14 rounded-2xl border-2 text-lg font-bold transition-colors",
                      gender === g ? "border-orange-600 bg-orange-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
                    )}
                  >
                    {t(g)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : (
            <label className="block space-y-1.5">
              <span className="text-base font-bold text-zinc-100">{t("Phone Number")}</span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" maxLength={15} autoComplete="off" className={inputCls} />
            </label>
          )}
          {error && <p role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold text-red-700">{error}</p>}
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 text-lg font-bold text-white hover:bg-orange-700 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />} {busy ? t("Saving…") : t("Register and get number")}
          </button>
        </div>
      )}
    </Modal>
  );
}

/**
 * Contractor box: type, and the matching contractors show under the box
 * (registered ones with their number, then names typed in earlier entries).
 * A name not in the list is simply saved ("New contractor") and suggested
 * from then on: no registering needed.
 */
export function ContractorInput({
  id,
  value,
  onChange,
  items,
  loading,
  onPick,
  required,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  items: { fill: string; label?: string; extra?: string; alt?: string }[];
  loading: boolean;
  onPick?: (item: { fill: string; label?: string; extra?: string }) => void;
  required?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const q = value.trim().toLowerCase();
  const matches = (q ? items.filter((i) => nameMatches(i.label ?? i.fill, q) || (!!i.alt && nameMatches(i.alt, q))) : items).slice(0, 8);
  const known = q !== "" && items.some((i) => i.fill.trim().toLowerCase() === q);
  const pick = (i: { fill: string; label?: string; extra?: string }) => {
    onChange(i.fill);
    onPick?.(i);
    setOpen(false);
    setHi(-1);
  };
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
        <input
          id={id}
          value={value}
          required={required}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          onFocus={() => setOpen(true)}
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
          className="flex h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 pl-12 pr-4 text-base text-zinc-100 outline-none transition-colors focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
        />
        {open && (loading || matches.length > 0) && (
          <ul id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-1 shadow-card">
            {loading ? (
              <li className="flex items-center gap-2 px-3 py-3 text-base text-zinc-500">
                <Loader2 className="h-5 w-5 animate-spin" /> {t("Loading…")}
              </li>
            ) : (
              matches.map((i, n) => (
                <li key={`${i.fill}|${n}`} role="option" aria-selected={n === hi}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerEnter={() => setHi(n)}
                    onClick={() => pick(i)}
                    className={cn(
                      "flex min-h-12 w-full items-center rounded-xl px-3 py-2 text-left text-base font-semibold text-zinc-100 sm:min-h-14 sm:text-lg",
                      n === hi ? "bg-orange-500/15" : "hover:bg-orange-500/10"
                    )}
                  >
                    {i.label ?? i.fill}
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
      {/* A name typed for the first time: saved with this entry and suggested next time.
          Shown once the guard has finished typing (list closed), so nothing jumps while typing */}
      {!open && q !== "" && !known && !loading && (
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-sm font-bold text-sky-700">
          <UserPlus className="h-4 w-4" aria-hidden="true" /> {t("New contractor — saved for next time")}
        </span>
      )}
    </div>
  );
}

/** Contractor box items: "7 · Ravi Constructions" (fills the name; the phone comes along) */
export function contractorItems(data: SirosPeopleData | null, typedBefore: string[] = []) {
  // Contractors still inside on an entry not marked Out are left out of the list
  const inside = new Set(data?.inside.contractors ?? []);
  const registered = (data?.people ?? [])
    .filter((p) => p.kind === "CONTRACTOR" && !inside.has(p.name.trim().toLowerCase()))
    .map((p) => ({ fill: p.name, label: tag(p), extra: p.phone ?? "", alt: p.nameEnglish ?? "" }));
  // Then names typed in earlier entries (not registered, not inside now)
  const known = new Set((data?.people ?? []).map((p) => p.name.trim().toLowerCase()));
  const typed = typedBefore
    .filter((n) => !known.has(n.trim().toLowerCase()) && !inside.has(n.trim().toLowerCase()))
    .map((n) => ({ fill: n }));
  return [...registered, ...typed];
}

type PersonDetails = {
  no: number;
  kind: "COOLIE" | "CONTRACTOR";
  name: string;
  gender: string | null;
  phone: string | null;
  photo: string | null;
  registeredAt: string;
  registeredBy: string;
  inside: boolean;
  notWorking?: NotWorkingMark | null;
};

const personKey = (no: number, list: CoolieList) => `siros-person|${list}|${no}`;
const loadPerson = (no: number, list: CoolieList) => () =>
  callGate("getSirosPersonDetails", [no, list], 15_000) as Promise<{ person?: PersonDetails; error?: string }>;
/** Start loading a person's photo / registration before the details open (on touch). */
export function prefetchSirosPerson(no: number | string | null | undefined, list: CoolieList = "SIROS") {
  const n = Number(no);
  if (n > 0) prefetchGateData(personKey(n, list), loadPerson(n, list), LIVE);
}

/**
 * Full details of one coolie / contractor (by number). Name, number, gender / phone
 * and "inside now" show at once (from the list already on the phone); the photo and
 * "registered on / by" load in the background.
 */
export function SirosPersonDialog({
  no,
  list = "SIROS",
  onClose,
  renderPhoto,
}: {
  no: number | null;
  list?: CoolieList;
  onClose: () => void;
  /** Gives the Edit button its photo picker (PhotoInput lives in register-form.tsx); without it the window is read-only */
  renderPhoto?: (value: string, onChange: (v: string) => void) => React.ReactNode;
}) {
  const t = useT();
  // Only Security and Admin screens can edit (the server checks too)
  const path = usePathname() ?? "";
  const canEdit = !!renderPhoto && (path.startsWith("/security") || path.startsWith("/admin"));
  const [editing, setEditing] = useState(false);
  const [eName, setEName] = useState("");
  const [eGender, setEGender] = useState("");
  const [ePhone, setEPhone] = useState("");
  const [ePhoto, setEPhoto] = useState("");
  const [pickPhoto, setPickPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Not working: the reason box opens first (optional reason), then Confirm
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  // Security and Admin screens can mark Not working / working again (the server checks too)
  const canMark = path.startsWith("/security") || path.startsWith("/admin");
  // Always starts in view mode for the person opened
  const [shownNo, setShownNo] = useState<number | null>(null);
  if (no !== shownNo) {
    setShownNo(no);
    setEditing(false);
    setEditError(null);
    setNotice(null);
    setAsking(false);
    setReason("");
  }
  const everyone = useSirosPeople(no !== null);
  const known = no !== null ? everyone?.people.find((x) => x.no === no && x.list === list) ?? null : null;
  const { data, error, loading, reload } = useGateData<{ person?: PersonDetails; error?: string }>(
    no ? personKey(no, list) : null,
    no ? loadPerson(no, list) : () => Promise.resolve({}),
    LIVE
  );
  const full = data?.person;
  const base = full ?? known;
  const inside =
    base && everyone
      ? base.kind === "COOLIE"
        ? everyone.inside.coolies.includes(coolieKey(list, base.no))
        : everyone.inside.contractors.includes(base.name.trim().toLowerCase())
      : !!full?.inside;
  const startEdit = () => {
    if (!base) return;
    setEName(base.name);
    setEGender(base.gender ?? "");
    setEPhone(base.phone ?? "");
    setEPhoto("");
    setPickPhoto(false);
    setEditError(null);
    setNotice(null);
    setEditing(true);
  };
  const saveEdit = async () => {
    if (!base || !no || busy) return;
    const body: Parameters<typeof updateSirosPerson>[0] = { no, list };
    if (eName.trim().replace(/\s+/g, " ") !== base.name) body.name = eName;
    if (base.kind === "COOLIE" && eGender !== (base.gender ?? "")) body.gender = eGender;
    if (base.kind === "CONTRACTOR" && ePhone.replace(/[\s-]/g, "") !== (base.phone ?? "")) body.phone = ePhone;
    if (ePhoto) body.photoUrl = ePhoto;
    if (Object.keys(body).length === 2) return setEditError(t("Nothing has changed."));
    setBusy(true);
    setEditError(null);
    const res: any = await updateSirosPerson(body).catch((e) => ({ error: actionErrorMessage(e, "Could not save. Please try again.") }));
    if (res?.error) {
      setBusy(false);
      return setEditError(t(res.error));
    }
    await reload();
    setBusy(false);
    setEditing(false);
    setNotice(t("Details saved"));
  };
  const notWorking = full ? !!full.notWorking : !!known?.notWorking;
  const setWorking = async (working: boolean) => {
    if (!no || busy) return;
    setBusy(true);
    setEditError(null);
    const res: any = await setSirosPersonWorking({ no, working, reason: working ? undefined : reason }).catch((e) => ({
      error: actionErrorMessage(e, "Could not save. Please try again."),
    }));
    if (res?.error) {
      setBusy(false);
      return setEditError(t(res.error));
    }
    await reload();
    setBusy(false);
    setAsking(false);
    setReason("");
    setNotice(t(working ? "Marked working again" : "Marked not working"));
  };
  const editInputCls =
    "h-14 w-full rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-lg text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15";
  const row = (label: string, value: React.ReactNode) => (
    <div className="space-y-0.5 px-4 py-3 min-[420px]:grid min-[420px]:grid-cols-[minmax(0,8rem)_minmax(0,1fr)] min-[420px]:items-baseline min-[420px]:gap-3 min-[420px]:space-y-0">
      <dt className="text-base font-semibold text-zinc-300">{label}</dt>
      <dd className="min-w-0 break-words text-lg font-bold text-zinc-100">{value}</dd>
    </div>
  );
  const waiting = <span className="inline-block h-4 w-28 animate-pulse rounded bg-zinc-800" aria-hidden="true" />;
  return (
    <Modal open={!!no} onClose={() => !busy && onClose()} title={base ? (base.kind === "CONTRACTOR" ? t("Contractor") : t("Coolie")) : t("Details")} className="max-w-md">
      {!base ? (
        <p className="flex items-center justify-center gap-2 py-10 text-base text-zinc-500">
          {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
          {loading ? t("Loading…") : t(error ?? data?.error ?? "Not found")}
        </p>
      ) : editing ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3">
            {pickPhoto ? (
              <div className="flex w-full justify-center [&>*]:w-full [&>*]:max-w-[220px]">{renderPhoto?.(ePhoto, setEPhoto)}</div>
            ) : (
              <>
                {full?.photo ? (
                  <ZoomablePhoto src={full.photo} alt={base.name} className="aspect-square w-36 rounded-3xl object-cover shadow-card" />
                ) : (
                  <span className="flex aspect-square w-36 items-center justify-center rounded-3xl bg-zinc-950 text-4xl font-bold text-zinc-400">{base.name.charAt(0).toUpperCase()}</span>
                )}
                <button
                  type="button"
                  onClick={() => setPickPhoto(true)}
                  className="flex h-12 items-center justify-center gap-2 rounded-2xl border-2 border-zinc-700 bg-zinc-900 px-5 text-base font-bold text-zinc-100 hover:bg-zinc-800"
                >
                  <Camera className="h-5 w-5" aria-hidden="true" /> {t("Change photo")}
                </button>
              </>
            )}
          </div>
          <label className="block space-y-1.5">
            <span className="text-base font-bold text-zinc-100">
              {t("Name")} <span className="text-orange-500">*</span>
            </span>
            <input value={eName} onChange={(e) => setEName(e.target.value)} maxLength={100} autoComplete="off" className={editInputCls} />
          </label>
          {base.kind === "COOLIE" ? (
            <fieldset className="space-y-1.5">
              <legend className="text-base font-bold text-zinc-100">{t("Gender")}</legend>
              <div className="grid grid-cols-2 gap-2">
                {["Male", "Female"].map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={eGender === g}
                    onClick={() => setEGender(g)}
                    className={cn(
                      "h-14 rounded-2xl border-2 text-lg font-bold transition-colors",
                      eGender === g ? "border-orange-600 bg-orange-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
                    )}
                  >
                    {t(g)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : (
            <label className="block space-y-1.5">
              <span className="text-base font-bold text-zinc-100">{t("Phone Number")}</span>
              <input value={ePhone} onChange={(e) => setEPhone(e.target.value)} type="tel" inputMode="tel" maxLength={15} autoComplete="off" className={editInputCls} />
            </label>
          )}
          {editError && <p role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold text-red-700">{editError}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => !busy && setEditing(false)}
              disabled={busy}
              className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#26272d] text-lg font-bold text-white hover:bg-black disabled:opacity-60"
            >
              <X className="h-5 w-5" aria-hidden="true" /> {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={saveEdit}
              disabled={busy}
              className="flex h-14 items-center justify-center gap-2 rounded-2xl bg-orange-600 text-lg font-bold text-white hover:bg-orange-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />} {busy ? t("Saving…") : t("Save")}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {notice && (
            <p role="status" className="flex items-center justify-center gap-2 rounded-2xl border-2 border-emerald-500 bg-emerald-50 px-4 py-3 text-base font-bold text-emerald-800">
              <Check className="h-5 w-5" aria-hidden="true" /> {notice}
            </p>
          )}
          <div className="flex flex-col items-center gap-3 text-center">
            {full?.photo ? (
              <ZoomablePhoto src={full.photo} alt={base.name} className="aspect-square w-44 rounded-3xl object-cover shadow-card" />
            ) : (
              <span className={cn("flex aspect-square w-44 items-center justify-center rounded-3xl bg-zinc-950 text-5xl font-bold text-zinc-400", !full && "animate-pulse")}>
                {base.name.charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <p className="text-2xl font-bold text-zinc-100">{base.name}</p>
              <p className="mt-1 inline-flex items-center gap-2">
                <span className="rounded-xl bg-orange-500/10 px-3 py-1 text-lg font-bold tabular-nums text-orange-600">
                  {t("No.")} {base.no}
                </span>
                {notWorking ? (
                  <span className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1 text-sm font-bold text-white">
                    <Ban className="h-4 w-4" aria-hidden="true" /> {t("Not working")}
                  </span>
                ) : (
                  <span className={cn("rounded-xl px-3 py-1 text-sm font-bold", inside ? "bg-emerald-500/15 text-emerald-700" : "bg-zinc-950 text-zinc-400")}>
                    {inside ? t("Inside now") : t("Not inside")}
                  </span>
                )}
              </p>
            </div>
          </div>
          <dl className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900">
            {row(t("Type"), base.kind === "CONTRACTOR" ? t("Contractor") : t("Coolie"))}
            {base.gender && row(t("Gender"), t(base.gender))}
            {base.phone && row(t("Phone Number"), base.phone)}
            {row(t("Registered on"), full ? formatDate(full.registeredAt) : waiting)}
            {row(t("Registered by"), full ? full.registeredBy || "—" : waiting)}
          </dl>
          {full?.notWorking && (
            <div className="rounded-2xl border-2 border-red-300 bg-red-50 px-4 py-3">
              <p className="flex items-center gap-2 text-base font-bold text-red-700">
                <Ban className="h-5 w-5 shrink-0" aria-hidden="true" /> {t("Not working since {date}", { date: formatDate(full.notWorking.at) })}
              </p>
              <p className="mt-1 text-sm text-red-700/80">{t("Marked by {name}", { name: full.notWorking.by })}</p>
              {full.notWorking.reason && <p className="mt-1 break-words text-base text-zinc-100">{full.notWorking.reason}</p>}
            </div>
          )}
          {editError && !editing && <p role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold text-red-700">{editError}</p>}
          {canMark && base.kind === "COOLIE" && (
            notWorking ? (
              <button
                type="button"
                onClick={() => setWorking(true)}
                disabled={busy || !full}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white transition-colors hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <RotateCcw className="h-5 w-5" aria-hidden="true" />} {t("Mark working again")}
              </button>
            ) : asking ? (
              <div className="space-y-2 rounded-2xl border-2 border-red-300 bg-red-50 p-3">
                <label htmlFor="siros-not-working" className="block text-base font-bold text-zinc-100">
                  {t("Reason (optional)")}
                </label>
                <textarea
                  id="siros-not-working"
                  rows={2}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="flex min-h-[72px] w-full rounded-2xl border-2 border-zinc-700 bg-white px-4 py-3 text-base text-zinc-100 outline-none focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => !busy && setAsking(false)}
                    disabled={busy}
                    className="flex h-12 items-center justify-center gap-2 rounded-2xl border-2 border-zinc-600 bg-white text-base font-bold text-zinc-100 disabled:opacity-60"
                  >
                    <X className="h-5 w-5" aria-hidden="true" /> {t("Cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorking(false)}
                    disabled={busy}
                    className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-red-600 text-base font-bold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Ban className="h-5 w-5" aria-hidden="true" />} {t("Not working")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setNotice(null);
                  setAsking(true);
                }}
                disabled={!full}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-red-600 bg-white text-lg font-bold text-red-700 transition-colors hover:bg-red-50 active:scale-[0.98] disabled:opacity-60"
              >
                <Ban className="h-5 w-5" aria-hidden="true" /> {t("Mark not working")}
              </button>
            )
          )}
          {canEdit && (
            <button
              type="button"
              onClick={startEdit}
              disabled={!full}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 text-lg font-bold text-white transition-colors hover:bg-orange-700 active:scale-[0.98] disabled:opacity-60"
            >
              <Pencil className="h-5 w-5" aria-hidden="true" /> {t("Edit")}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#26272d] text-lg font-bold text-white transition-colors hover:bg-black active:scale-[0.98]"
          >
            <X className="h-5 w-5" aria-hidden="true" /> {t("Close")}
          </button>
        </div>
      )}
    </Modal>
  );
}
