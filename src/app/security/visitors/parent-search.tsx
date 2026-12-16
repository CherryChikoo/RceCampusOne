"use client";

/**
 * Student search of the Visitors form (category Parent / Guardian): type a
 * roll number or name, pick the student, then tap Father / Mother / Guardian
 * and the form fills itself from the student's saved parent details.
 */
import { useEffect, useState } from "react";
import { ChevronRight, GraduationCap, Loader2, PencilLine, RefreshCw, Search, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { callGate } from "@/lib/gate-call";
import type { StudentParents } from "@/server/actions/visit-requests";
import { yearLabel } from "@/lib/students/study";

export type ParentWho = "FATHER" | "MOTHER" | "GUARDIAN";

/** The parent's name and mobile for the chosen button (null when not saved). */
export function parentOf(s: StudentParents, who: ParentWho): { name: string; phone: string } | null {
  const [name, phone] =
    who === "FATHER" ? [s.fatherName, s.fatherPhone] : who === "MOTHER" ? [s.motherName, s.motherPhone] : [s.guardianName, s.guardianPhone];
  return name?.trim() ? { name: name.trim(), phone: phone?.trim() ?? "" } : null;
}

// ─── Answers kept for this visit to the page ─────────────────────────────────

/** Wait after the last key before asking the server. */
const DEBOUNCE_MS = 200;

/** A search of 2+ characters; the key ignores case and spaces so answers are shared. */
function searchKey(query: string): { q: string; key: string } | null {
  const q = query.trim().replace(/\s+/g, " ").slice(0, 50);
  if (q.length < 2) return null;
  return { q, key: q.toLowerCase() };
}

/**
 * Server answers by search key, so typing back is instant. Kept a few minutes
 * only (parent details edited meanwhile show up); an empty answer is never kept.
 */
const answers = new Map<string, { rows: StudentParents[]; at: number }>();
const ANSWER_MAX_AGE_MS = 5 * 60_000;

function answerFor(key: string): StudentParents[] | null {
  const a = answers.get(key);
  if (!a) return null;
  if (Date.now() - a.at > ANSWER_MAX_AGE_MS) {
    answers.delete(key);
    return null;
  }
  return a.rows;
}

function remember(key: string, rows: StudentParents[]) {
  answers.delete(key);
  if (rows.length === 0) return;
  answers.set(key, { rows, at: Date.now() });
  if (answers.size > 300) answers.delete(answers.keys().next().value as string);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

// ─── The box ─────────────────────────────────────────────────────────────────

export function ParentSearch({
  onPick,
  label,
  onTypeDetails,
}: {
  onPick: (student: StudentParents, who: ParentWho) => void;
  /** The box's heading (already translated); "Parent of a student? …" when not given */
  label?: string;
  /** "Type the details yourself" shown when nobody matches */
  onTypeDetails?: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [student, setStudent] = useState<StudentParents | null>(null);
  // The answer for the search typed: rows, or the failed state; settled = which key it belongs to
  const [state, setState] = useState<{ key: string; rows: StudentParents[] | null; failed: boolean } | null>(null);
  const [retry, setRetry] = useState(0);

  const search = searchKey(query);
  const key = search?.key ?? null;
  const q = search?.q ?? "";
  const cached = key ? answerFor(key) : null;
  // Only an answer for the search typed NOW is shown; the previous list stays until it arrives
  const current = state && state.key === key ? state : null;
  // (the list of the earlier search stays on screen while the new one loads)
  const rows = cached ?? (key ? (state?.rows ?? null) : null);
  const failed = !cached && !!current?.failed;
  const searching = !!key && !cached && !current;
  useEffect(() => {
    if (!key || answerFor(key)) return;
    let live = true;
    const timer = setTimeout(() => {
      callGate("searchStudentParents", [q], 15_000)
        .then((res: any) => {
          if (!live) return;
          if (Array.isArray(res)) {
            remember(key, res);
            setState({ key, rows: res, failed: false });
          } else {
            setState({ key, rows: null, failed: true });
          }
        })
        .catch(() => live && setState({ key, rows: null, failed: true }));
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, q, retry]);

  const clear = () => {
    setQuery("");
    setStudent(null);
    setState(null);
  };

  const studentDetails = (s: StudentParents) =>
    [s.department, s.year ? yearLabel(s.year, t) : null, s.section, s.studentType === "HOSTELLER" ? t("Hosteller") : t("Day scholar")]
      .filter(Boolean)
      .join(" · ");

  const parentButtons: { who: ParentWho; label: string }[] = [
    { who: "FATHER", label: t("Father") },
    { who: "MOTHER", label: t("Mother") },
    { who: "GUARDIAN", label: t("Guardian") },
  ];

  /** Name in bold, roll number as a chip, then department · year · section · type (wraps, never cut). */
  const studentText = (s: StudentParents) => {
    const details = studentDetails(s);
    return (
      <>
        <span className="block break-words text-base font-bold leading-snug text-zinc-100 min-[420px]:text-lg">{s.name}</span>
        <span className="mt-1 inline-block whitespace-nowrap rounded-lg border border-orange-500/40 bg-orange-500/10 px-2 py-0.5 text-sm font-bold tracking-wide text-orange-600">
          {s.roll}
        </span>
        {details && <span className="mt-1 block break-words text-sm font-medium leading-snug text-zinc-300">{details}</span>}
      </>
    );
  };

  const avatar = (s: StudentParents) => (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-orange-500/15 text-base font-bold text-orange-500 max-[419px]:hidden" aria-hidden="true">
      {initials(s.name)}
    </span>
  );

  const noMatch = !!rows && rows.length === 0 && !searching && !failed && !!current;

  return (
    <div className="space-y-3 rounded-3xl border border-orange-500/25 bg-orange-500/5 p-3 sm:p-4">
      <label htmlFor="parent-search" className="field-label flex items-center gap-1.5 text-base font-semibold text-zinc-200">
        <GraduationCap className="h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
        {label ?? t("Parent of a student? Type roll no / name")}
      </label>

      {student ? (
        /* The student picked: which parent came? */
        <div className="space-y-3 rounded-2xl border-2 border-emerald-500/50 bg-zinc-900 p-3">
          <div className="flex items-start gap-3">
            {avatar(student)}
            <div className="min-w-0 flex-1">{studentText(student)}</div>
            <button
              type="button"
              onClick={() => setStudent(null)}
              className="h-12 shrink-0 rounded-full border-2 border-zinc-700 bg-zinc-900 px-5 text-base font-semibold text-orange-500 hover:bg-zinc-950"
            >
              {t("Change")}
            </button>
          </div>
          <p className="text-sm font-semibold text-zinc-400">{t("Who came?")}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {parentButtons.map(({ who, label }) => {
              const p = parentOf(student, who);
              // Guardian: always open — the guard types whoever came
              const guardian = who === "GUARDIAN";
              return (
                <button
                  key={who}
                  type="button"
                  disabled={!p && !guardian}
                  onClick={() => {
                    onPick(student, who);
                    clear();
                  }}
                  className="flex min-h-16 flex-col items-start justify-center rounded-2xl border-2 border-zinc-800 bg-zinc-950 px-4 py-2 text-left transition-colors hover:border-orange-500/60 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="text-base font-bold text-zinc-100">{label}</span>
                  <span className="max-w-full break-words text-sm text-zinc-400">{guardian ? t("Type who came") : p ? p.name : t("Not saved")}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="relative">
            {searching ? (
              <Loader2 className="pointer-events-none absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 animate-spin text-orange-500" aria-hidden="true" />
            ) : (
              <Search className="pointer-events-none absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            )}
            <input
              id="parent-search"
              // Plain text box (not type="search") so the browser adds no second clear button
              type="text"
              inputMode="text"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              autoFocus
              aria-busy={searching}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Enter here must not save the visitor form
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              className="h-14 w-full rounded-2xl border-2 border-zinc-700 bg-zinc-900 pl-14 pr-14 text-lg text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-orange-500 focus:ring-4 focus:ring-orange-500/15"
            />
            {query && (
              <button
                type="button"
                aria-label={t("Clear")}
                title={t("Clear")}
                onClick={clear}
                className="absolute right-1.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:bg-zinc-950 hover:text-zinc-200 active:bg-zinc-800"
              >
                <X className="h-6 w-6" aria-hidden="true" />
              </button>
            )}
          </div>

          {!key && <p className="px-1 text-base font-medium text-zinc-200">{t("Type a roll number (even last digits) or any part of the name")}</p>}

          {failed && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border-2 border-red-500/50 bg-red-500/10 p-3">
              <p className="min-w-0 flex-1 text-base font-medium text-red-500">{t("Could not search. Please try again.")}</p>
              <button
                type="button"
                onClick={() => {
                  setState(null);
                  setRetry((n) => n + 1);
                }}
                className="flex h-12 items-center gap-2 rounded-2xl bg-red-600 px-5 text-base font-bold text-white active:scale-[0.98]"
              >
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
                {t("Try again")}
              </button>
            </div>
          )}

          {noMatch && (
            <div className="space-y-3 rounded-2xl border-2 border-dashed border-zinc-700 bg-zinc-900 p-4 text-center">
              <p className="break-words text-lg font-semibold text-zinc-100">
                {t("No student found for")} “{q}”
              </p>
              {onTypeDetails && (
                <button
                  type="button"
                  onClick={onTypeDetails}
                  className="flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-orange-500 px-4 text-lg font-bold text-white active:scale-[0.99]"
                >
                  <PencilLine className="h-5 w-5" aria-hidden="true" />
                  {t("Type the details yourself")}
                </button>
              )}
            </div>
          )}

          {rows && rows.length > 0 && (
            <ul className="max-h-[26rem] divide-y divide-zinc-800 overflow-y-auto overscroll-contain rounded-2xl border-2 border-zinc-800 bg-zinc-900" aria-busy={searching}>
              {rows.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setStudent(s)}
                    className="flex min-h-[4.5rem] w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-zinc-950 active:bg-orange-500/10"
                  >
                    {avatar(s)}
                    <span className="min-w-0 flex-1">{studentText(s)}</span>
                    {/* Phones: a round coral arrow (the whole row is the button), so the name gets the room */}
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white sm:hidden" aria-hidden="true">
                      <ChevronRight className="h-5 w-5" />
                    </span>
                    <span className="hidden h-11 shrink-0 items-center gap-1 rounded-full bg-orange-500 px-4 text-base font-bold text-white sm:flex">
                      {t("Select")}
                      <ChevronRight className="h-5 w-5" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
