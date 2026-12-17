"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, BedDouble, Briefcase, CalendarClock, Check, CheckCircle2, FileText, Hourglass, Loader2, LogIn, LogOut, PhoneOff, Search, Send, ShieldCheck, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/banner";
import { Modal, Textarea } from "@/components/ui/primitives";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { Time12Input } from "@/components/ui/time-field";
import { useT } from "@/components/providers/language-provider";
import { useDebounced } from "@/hooks/use-paged-list";
import { istDateString } from "@/lib/time/ist";
import { nextIstTime } from "@/lib/time/parse-time";
import { cn } from "@/lib/utils";
import { RAISE_REASONS, type RaiseReason } from "@/lib/passes/raise-reasons";
import { raiseFacultyPass, raiseStudentPass, searchRaiseTargets, type RaiseTarget } from "@/server/actions/raise-pass";

/** Logins that can raise a pass for a student (the server checks whom) */
export const RAISE_ROLES = ["FACULTY", "FACULTY_ADMIN", "WARDEN", "DEAN", "DIRECTOR"];

const LABEL = "mb-1.5 block text-[14px] font-semibold text-zinc-200";
const REASONS = Object.keys(RAISE_REASONS) as RaiseReason[];

/** "+ Raise a pass" on the Passes screen, and its popup: Who → the pass → done */
export function RaisePassButton({ role, onDone, className }: { role: string; onDone: (text: string) => void; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!RAISE_ROLES.includes(role)) return null;
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} variant="ghost" className={cn("h-11 shrink-0 bg-gradient-to-b from-[#34446e] to-[#1d2747] px-5 text-sm font-semibold text-white ring-1 ring-inset ring-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_22px_-12px_rgba(29,39,71,0.85)] hover:bg-transparent hover:text-white hover:brightness-110 focus-visible:ring-[#34446e]", className)}>
        <UserPlus className="h-4 w-4 text-[#ffb4a6]" aria-hidden="true" /> {t("Raise a pass")}
      </Button>
      {open && (
        <RaisePassModal
          role={role}
          onClose={() => setOpen(false)}
          onDone={(text) => {
            setOpen(false);
            onDone(text);
          }}
        />
      )}
    </>
  );
}

function RaisePassModal({ role, onClose, onDone }: { role: string; onClose: () => void; onDone: (text: string) => void }) {
  const t = useT();
  const [student, setStudent] = useState<RaiseTarget | null>(null);
  return (
    <Modal open onClose={onClose} title={t("Raise a pass")} frosted anchor="top" scrollTopKey={student?.id ?? "who"} className="sm:max-w-xl">
      {student?.kind === "FACULTY" ? (
        <FacultyPassStep person={student} onBack={() => setStudent(null)} onDone={onDone} />
      ) : student ? (
        <PassStep role={role} student={student} onBack={() => setStudent(null)} onDone={onDone} />
      ) : (
        <WhoStep role={role} onPick={setStudent} />
      )}
    </Modal>
  );
}

// ─── Step 1: who ────────────────────────────────────────────────────────────

function WhoStep({ role, onPick }: { role: string; onPick: (s: RaiseTarget) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 250);
  const [state, setState] = useState<{ q: string; results: RaiseTarget[]; error: string | null } | null>(null);
  const loading = dq.length >= 2 && state?.q !== dq;

  useEffect(() => {
    if (dq.length < 2) return;
    let live = true;
    void searchRaiseTargets(dq).then((r) => {
      if (!live) return;
      setState("error" in r ? { q: dq, results: [], error: r.error } : { q: dq, results: r.results, error: null });
    });
    return () => {
      live = false;
    };
  }, [dq]);

  const reach =
    role === "WARDEN"
      ? t("Your hostellers")
      : role === "DEAN" || role === "DIRECTOR"
        ? t("Your mentees, and faculty whose passes you approve")
        : role === "FACULTY_ADMIN"
          ? t("Students and faculty of your department, and your mentees")
          : t("Your mentees and students of your department");
  // While the next search runs, the last results stay (faded): the list never empties and refills on each key
  const results = dq.length >= 2 && state ? state.results : [];

  return (
    <div className="space-y-4">
      <p className="text-[14px] font-medium text-zinc-400">{role === "FACULTY" || role === "WARDEN" ? t("Find the student by name or roll number.") : t("Find them by name, roll number or employee ID.")} · {reach}</p>
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={t("Name or roll number")}
          autoComplete="off"
          spellCheck={false}
          className="h-12 w-full rounded-full border border-zinc-800 bg-white pl-11 pr-11 text-base font-medium text-zinc-100 outline-none transition-colors focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
        />
        {loading && <Loader2 className="absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-orange-500" aria-hidden="true" />}
      </div>

      {state?.error && state.q === dq && <Banner tone="error">{t(state.error)}</Banner>}

      {dq.length >= 2 && !loading && results.length === 0 && !state?.error && (
        <div className="animate-fade-in flex flex-col items-center gap-2 rounded-3xl border border-zinc-800 bg-white px-5 py-8 text-center">
          <Users className="h-6 w-6 text-orange-500" aria-hidden="true" />
          <p className="text-[15px] font-semibold text-zinc-100">{t("Nobody found")}</p>
          <p className="text-sm text-zinc-400">{t("Only people you can raise a pass for are shown.")}</p>
        </div>
      )}

      {results.length > 0 && (
        <ul className={cn("space-y-2.5 transition-opacity duration-200", loading && "opacity-60")} aria-busy={loading}>
          {results.map((s) => {
            const busy = s.active;
            return (
              <li key={s.kind + s.id}>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => onPick(s)}
                  className="flex w-full items-center gap-3 rounded-3xl border border-orange-500/15 bg-white px-3.5 py-3 text-left shadow-card transition-[border-color,transform] hover:border-orange-500/40 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-70 disabled:active:scale-100"
                >
                  <Avatar name={s.name} url={s.photoUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-zinc-100">{s.name}</span>
                    <span className="block truncate text-[13px] font-medium text-zinc-400">
                      {s.kind === "FACULTY"
                        ? [s.roll, s.department, s.designation].filter(Boolean).join(" · ")
                        : [s.roll, s.department, s.year ? `${t("Year")} ${s.year}${s.section ? `-${s.section}` : ""}` : ""].filter(Boolean).join(" · ")}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {s.kind === "FACULTY" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[12px] font-semibold text-indigo-700">
                          <Briefcase className="h-3 w-3" aria-hidden="true" /> {t("Faculty")}
                        </span>
                      )}
                      {s.hosteller && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[12px] font-semibold text-sky-700">
                          <BedDouble className="h-3 w-3" aria-hidden="true" /> {t("Hosteller")}
                        </span>
                      )}
                      {busy && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[12px] font-semibold text-amber-700">
                          <Hourglass className="h-3 w-3" aria-hidden="true" />
                          {busy === "PENDING" ? t("Pass waiting") : busy === "APPROVED" ? t("Has an approved pass") : t("Out on a pass")}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** "No phone with them": the guard finds the pass by roll number / employee ID */
/** A part of the form: white card, icon tile + title (like the apply forms) */
function FormSection({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-3xl border border-orange-500/10 bg-white/90 p-4 shadow-card sm:p-5">
      <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-zinc-100">
        <span className="icon-tile flex h-8 w-8 shrink-0 items-center justify-center rounded-xl [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
          {icon}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Parents informed: required (it stands for the mentor step) — a card you tap, like the switch above */
function ParentsCheck({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-required="true"
      onClick={onToggle}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border-[1.5px] p-3.5 text-left transition-[background-color,border-color]",
        on ? "border-emerald-500/50 bg-emerald-50" : "border-zinc-800 bg-white hover:border-emerald-500/40"
      )}
    >
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors", on ? "bg-emerald-600 text-white" : "bg-emerald-500/10 text-emerald-700")}>
        <Users className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-zinc-100">
          {t("Parents informed")} <span className="text-[#d23420]">*</span>
        </span>
        <span className="block text-[13px] font-medium leading-snug text-zinc-500">{t("Tell the parents before you raise it")}</span>
      </span>
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-[1.5px] transition-[background-color,border-color]",
          on ? "border-emerald-600 bg-emerald-600 text-white" : "border-zinc-700 bg-white text-transparent"
        )}
        aria-hidden="true"
      >
        <Check className="h-4 w-4" strokeWidth={3} />
      </span>
    </button>
  );
}

function NoPhoneSwitch({ on, onToggle, hint }: { on: boolean; onToggle: () => void; hint: string }) {
  const t = useT();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border-[1.5px] p-3.5 text-left transition-[background-color,border-color]",
        on ? "border-violet-500/50 bg-violet-50" : "border-zinc-800 bg-white hover:border-violet-500/40"
      )}
    >
      <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", on ? "bg-violet-600 text-white" : "bg-violet-500/10 text-violet-600")}>
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-zinc-100">{t("No phone with them")}</span>
        <span className="block text-[13px] font-medium leading-snug text-zinc-500">{hint}</span>
      </span>
      <span className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", on ? "bg-violet-600" : "bg-zinc-700")} aria-hidden="true">
        <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[left]", on ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}

function Avatar({ name, url }: { name: string; url: string | null }) {
  return url ? (
    <img src={url} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-2xl object-cover" />
  ) : (
    <span className="icon-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-base font-semibold" aria-hidden="true">
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

// ─── Step 2: the pass ───────────────────────────────────────────────────────

function PassStep({ role, student, onBack, onDone }: { role: string; student: RaiseTarget; onBack: () => void; onDone: (text: string) => void }) {
  const t = useT();
  const today = istDateString();
  const [type, setType] = useState<"EXIT" | "ENTRY">("EXIT");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState(() => nextIstTime(15));
  const [backTime, setBackTime] = useState("");
  const [backDate, setBackDate] = useState(today);
  const [purpose, setPurpose] = useState("");
  const [destination, setDestination] = useState("");
  const [reason, setReason] = useState<RaiseReason | null>(role === "FACULTY_ADMIN" || role === "WARDEN" ? null : "MENTOR_AWAY");
  const [note, setNote] = useState("");
  const [noPhone, setNoPhone] = useState(false);
  const [parents, setParents] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const approveNow = student.outcome === "APPROVE";
  const goesTo = student.outcome === "TO_WARDEN" ? t("the Warden") : t("the HOD");
  const ready =
    !!date && !!time && purpose.trim().length >= 5 && !!reason && (reason !== "OTHER" || !!note.trim()) && parents && (!student.hosteller || (!!backDate && !!backTime));

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.set("studentId", student.id);
    fd.set("type", student.hosteller ? "EXIT" : type);
    fd.set("exitDate", date);
    fd.set("expectedExit", time);
    if (!student.hosteller && type === "EXIT" && backTime) fd.set("expectedReturn", backTime);
    if (student.hosteller) {
      fd.set("backDate", backDate);
      fd.set("backTime", backTime);
    }
    fd.set("purpose", purpose.trim());
    fd.set("destination", destination.trim());
    fd.set("reason", reason!);
    fd.set("note", note.trim());
    if (noPhone) fd.set("noPhone", "1");
    fd.set("parentsInformed", "1");
    const r = await raiseStudentPass(fd).catch(() => ({ error: "Couldn't raise the pass. Please try again." }));
    setBusy(false);
    if ("error" in r && r.error) {
      setError(r.error);
      return;
    }
    if ("success" in r && r.success) {
      onDone(
        r.approved
          ? noPhone
            ? t("Pass approved for {name}. No phone: the gate finds it by roll number {roll}.", { name: student.name, roll: student.roll })
            : t("Pass approved for {name}. The QR is on their phone.", { name: student.name })
          : t("Pass raised for {name} and sent to {who}.", { name: student.name, who: r.sentTo ?? goesTo })
      );
    }
  }

  return (
    <div className="space-y-5">
      {/* Who it is for, with a way back */}
      <div className="flex items-center gap-3 rounded-3xl border border-orange-500/15 bg-white px-3.5 py-3 shadow-card">
        <Avatar name={student.name} url={student.photoUrl} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-zinc-100">{student.name}</span>
          <span className="block truncate text-[13px] font-medium text-zinc-400">{[student.roll, student.department, student.hosteller ? t("Hosteller") : t("Day scholar")].filter(Boolean).join(" · ")}</span>
          {student.mentors.length > 0 && <span className="block truncate text-[12px] text-zinc-500">{t("Mentor")}: {student.mentors.join(", ")}</span>}
        </span>
        <button type="button" onClick={onBack} disabled={busy} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-[#d23420] hover:bg-orange-500/10">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Change")}
        </button>
      </div>

      {/* What will happen */}
      <div className={cn("flex items-start gap-3 rounded-2xl px-4 py-3", approveNow ? "bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500/25" : "bg-sky-50 text-sky-900 ring-1 ring-sky-500/25")}>
        {approveNow ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" /> : <Send className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" aria-hidden="true" />}
        <p className="text-[14px] font-semibold leading-snug">
          {approveNow
            ? t("You approve it: the pass is ready at once.")
            : t("Your tick counts as the mentor step. The pass then goes to {who} ({name}) to approve.", { who: goesTo, name: student.approverName ?? "—" })}
        </p>
      </div>

      <FormSection icon={<CalendarClock />} title={t("When")}>
      {/* Going out / coming in (hostellers: going out on an outing) */}
      {!student.hosteller && (
        <div role="radiogroup" aria-label={t("Pass type")} className="grid grid-cols-2 gap-2.5">
          {(["EXIT", "ENTRY"] as const).map((v) => {
            const on = type === v;
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setType(v)}
                className={cn(
                  "flex h-14 items-center justify-center gap-2 rounded-2xl border-[1.5px] text-[15px] font-semibold transition-[background-color,border-color,color]",
                  on ? "border-[#d23420] bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_10px_22px_-14px_rgba(210,52,32,0.85)]" : "border-[#cdc2b8] bg-white text-zinc-100 hover:border-[#ffb4a6]"
                )}
              >
                {v === "EXIT" ? <LogOut className="h-4 w-4" aria-hidden="true" /> : <LogIn className="h-4 w-4" aria-hidden="true" />}
                {v === "EXIT" ? t("Going out") : t("Coming in")}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="raise-date" className={LABEL}>{t("Date")} *</label>
          <DateField id="raise-date" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="h-12 w-full rounded-2xl! text-[15px] font-semibold" />
        </div>
        <div className="min-w-0">
          <label htmlFor="raise-time" className={LABEL}>{type === "ENTRY" && !student.hosteller ? t("Coming in at") : t("Going out at")} *</label>
          <Time12Input id="raise-time" value={time} onChange={setTime} required />
        </div>
        {student.hosteller ? (
          <>
            <div className="min-w-0">
              <label htmlFor="raise-back-date" className={LABEL}>{t("Back on")} *</label>
              <DateField id="raise-back-date" value={backDate} min={date || today} onChange={(e) => setBackDate(e.target.value)} className="h-12 w-full rounded-2xl! text-[15px] font-semibold" />
            </div>
            <div className="min-w-0">
              <label htmlFor="raise-back-time" className={LABEL}>{t("Back by")} *</label>
              <Time12Input id="raise-back-time" value={backTime} onChange={setBackTime} required />
            </div>
          </>
        ) : (
          type === "EXIT" && (
            <div className="min-w-0 sm:col-span-2">
              <label htmlFor="raise-back-time" className={LABEL}>{t("Back by")}</label>
              <Time12Input id="raise-back-time" value={backTime} onChange={setBackTime} />
              <p className="mt-1 text-[13px] text-zinc-500">{t("Leave empty if they are not coming back today.")}</p>
            </div>
          )
        )}
      </div>

      </FormSection>

      <FormSection icon={<FileText />} title={t("Why")}>
      <div>
        <label htmlFor="raise-purpose" className={LABEL}>{t("Purpose")} *</label>
        <Textarea id="raise-purpose" rows={2} maxLength={500} value={purpose} onChange={(e) => setPurpose(e.target.value)} className="min-h-20 rounded-2xl px-4 py-3 text-[15px] font-medium" />
      </div>
      {(type === "EXIT" || student.hosteller) && (
        <div>
          <label htmlFor="raise-destination" className={LABEL}>{t("Going to")}</label>
          <Input id="raise-destination" maxLength={200} value={destination} onChange={(e) => setDestination(e.target.value)} className="h-12 rounded-2xl text-[15px] font-medium" />
        </div>
      )}

      {/* Why it is raised for them */}
      <fieldset className="min-w-0">
        <legend className={LABEL}>{t("Why are you raising it?")} *</legend>
        <div className="grid grid-cols-2 gap-2">
          {REASONS.map((r) => {
            const on = reason === r;
            return (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setReason(r);
                  if (r === "NO_PHONE") setNoPhone(true);
                }}
                className={cn(
                  "min-h-12 rounded-2xl border-[1.5px] px-3 py-2 text-[14px] font-semibold leading-snug transition-[background-color,border-color,color]",
                  on ? "border-[#d23420] bg-orange-500/10 text-[#b4412c]" : "border-[#cdc2b8] bg-white text-zinc-200 hover:border-[#ffb4a6]"
                )}
              >
                {t(RAISE_REASONS[r])}
              </button>
            );
          })}
        </div>
        {reason === "OTHER" && (
          <Textarea aria-label={t("Reason")} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className="animate-fade-in mt-2.5 min-h-16 rounded-2xl px-4 py-3 text-[15px] font-medium" />
        )}
      </fieldset>

      </FormSection>

      <FormSection icon={<ShieldCheck />} title={t("Before you raise it")}>
        {/* No phone: the gate finds the pass by roll number */}
        <NoPhoneSwitch on={noPhone} onToggle={() => setNoPhone((v) => !v)} hint={`${t("The guard finds the pass by roll number")} (${student.roll})`} />
        {/* Parents informed: required (it is the mentor step) */}
        <ParentsCheck on={parents} onToggle={() => setParents((v) => !v)} />
      </FormSection>

      {error && (
        <Banner tone="error" onClose={() => setError(null)}>
          {t(error)}
        </Banner>
      )}

      <Button type="button" size="lg" onClick={() => void submit()} disabled={!ready || busy} className="h-14 w-full text-base font-semibold">
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("Raising…")}
          </>
        ) : approveNow ? (
          <>
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Approve & make QR")}</span>
          </>
        ) : (
          <>
            <Send className="h-4 w-4 shrink-0" aria-hidden="true" /> <span className="truncate">{student.outcome === "TO_WARDEN" ? t("Send to Warden") : t("Send to HOD")}</span>
          </>
        )}
      </Button>
    </div>
  );
}

// ─── Step 2 for a faculty member (HOD / Dean / Principal: approved at once) ──

type FacultyType = "ONE_HOUR" | "HALF_DAY_CL" | "FULL_DAY_CL" | "MULTI_DAY_CL" | "OD";
const FACULTY_TYPES: { id: FacultyType; label: string }[] = [
  { id: "ONE_HOUR", label: "1-Hour Permission" },
  { id: "HALF_DAY_CL", label: "Half-Day CL" },
  { id: "FULL_DAY_CL", label: "Full-Day CL" },
  { id: "MULTI_DAY_CL", label: "Several days CL" },
  { id: "OD", label: "On Duty (OD)" },
];
const FACULTY_REASONS = REASONS.filter((r) => r !== "MENTOR_AWAY");

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "flex min-h-12 items-center justify-center gap-2 rounded-2xl border-[1.5px] px-3 py-2 text-[14px] font-semibold leading-snug transition-[background-color,border-color,color]",
        on ? "border-[#d23420] bg-orange-500/10 text-[#b4412c]" : "border-[#cdc2b8] bg-white text-zinc-200 hover:border-[#ffb4a6]"
      )}
    >
      {children}
    </button>
  );
}

function FacultyPassStep({ person, onBack, onDone }: { person: RaiseTarget; onBack: () => void; onDone: (text: string) => void }) {
  const t = useT();
  const today = istDateString();
  const [kind, setKind] = useState<FacultyType>("ONE_HOUR");
  const [dir, setDir] = useState<"EXIT" | "ENTRY">("EXIT");
  const [session, setSession] = useState<"MORNING" | "AFTERNOON">("AFTERNOON");
  const [date, setDate] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [time, setTime] = useState(() => nextIstTime(15));
  const [endTime, setEndTime] = useState("");
  const [whereNow, setWhereNow] = useState<"" | "IN_COLLEGE" | "AWAY">("");
  const [reasonText, setReasonText] = useState("");
  const [note, setNote] = useState("");
  const [why, setWhy] = useState<RaiseReason>("IN_PERSON");
  const [whyNote, setWhyNote] = useState("");
  const [noPhone, setNoPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCl = kind === "FULL_DAY_CL" || kind === "MULTI_DAY_CL";
  const askWhere = isCl && date === today;
  const ready =
    !!date &&
    reasonText.trim().length >= 3 &&
    (why !== "OTHER" || !!whyNote.trim()) &&
    (kind !== "ONE_HOUR" || !!time) &&
    (kind !== "OD" || (!!time && !!endTime)) &&
    (kind !== "MULTI_DAY_CL" || (!!endDate && endDate > date)) &&
    (!askWhere || !!whereNow);

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.set("facultyId", person.id);
    fd.set("requestType", kind);
    // Half day: Morning off = coming in later (entry), Afternoon off = leaving early (exit)
    fd.set("type", kind === "HALF_DAY_CL" ? (session === "MORNING" ? "ENTRY" : "EXIT") : isCl ? "EXIT" : dir);
    fd.set("startDate", date);
    if (kind === "MULTI_DAY_CL" || kind === "OD") fd.set("endDate", endDate);
    if (kind === "ONE_HOUR" || kind === "OD") fd.set("startTime", time);
    if (kind === "OD") fd.set("endTime", endTime);
    if (kind === "HALF_DAY_CL") fd.set("session", session);
    if (askWhere) fd.set("whereNow", whereNow);
    fd.set("reason", reasonText.trim());
    fd.set("note", note.trim());
    fd.set("raiseReason", why);
    fd.set("raiseNote", whyNote.trim());
    if (noPhone) fd.set("noPhone", "1");
    const r = await raiseFacultyPass(fd).catch(() => ({ error: "Couldn't raise the pass. Please try again." }));
    setBusy(false);
    if ("error" in r && r.error) {
      setError(r.error);
      return;
    }
    onDone(
      noPhone
        ? t("Pass approved for {name}. No phone: the gate finds it by employee ID {id}.", { name: person.name, id: person.roll })
        : t("Pass approved for {name}. The QR is on their phone.", { name: person.name })
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-3xl border border-orange-500/15 bg-white px-3.5 py-3 shadow-card">
        <Avatar name={person.name} url={person.photoUrl} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-zinc-100">{person.name}</span>
          <span className="block truncate text-[13px] font-medium text-zinc-400">{[person.roll, person.department, person.designation].filter(Boolean).join(" · ")}</span>
        </span>
        <button type="button" onClick={onBack} disabled={busy} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-[#d23420] hover:bg-orange-500/10">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Change")}
        </button>
      </div>

      <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-emerald-900 ring-1 ring-emerald-500/25">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
        <p className="text-[14px] font-semibold leading-snug">{t("You approve it: the pass is ready at once.")}</p>
      </div>

      <FormSection icon={<CalendarClock />} title={t("Pass and time")}>
      <fieldset className="min-w-0">
        <legend className={LABEL}>{t("Request type")} *</legend>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {FACULTY_TYPES.map((x) => (
            <Chip key={x.id} on={kind === x.id} onClick={() => setKind(x.id)}>
              {t(x.label)}
            </Chip>
          ))}
        </div>
      </fieldset>

      {(kind === "ONE_HOUR" || kind === "OD") && (
        <div role="radiogroup" aria-label={t("Going out or coming in late?")} className="grid grid-cols-2 gap-2">
          <Chip on={dir === "EXIT"} onClick={() => setDir("EXIT")}>
            <LogOut className="h-4 w-4" aria-hidden="true" /> {t("Going out")}
          </Chip>
          <Chip on={dir === "ENTRY"} onClick={() => setDir("ENTRY")}>
            <LogIn className="h-4 w-4" aria-hidden="true" /> {t("Coming in late")}
          </Chip>
        </div>
      )}
      {kind === "HALF_DAY_CL" && (
        <div role="radiogroup" aria-label={t("Session")} className="grid grid-cols-2 gap-2">
          <Chip on={session === "MORNING"} onClick={() => setSession("MORNING")}>{t("Morning off")}</Chip>
          <Chip on={session === "AFTERNOON"} onClick={() => setSession("AFTERNOON")}>{t("Afternoon off")}</Chip>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="rf-date" className={LABEL}>{kind === "MULTI_DAY_CL" || kind === "OD" ? t("Start Date") : t("Date")} *</label>
          <DateField id="rf-date" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="h-12 w-full rounded-2xl! text-[15px] font-semibold" />
        </div>
        {(kind === "MULTI_DAY_CL" || kind === "OD") && (
          <div className="min-w-0">
            <label htmlFor="rf-end" className={LABEL}>{t("End Date")}{kind === "MULTI_DAY_CL" ? " *" : ""}</label>
            <DateField id="rf-end" value={endDate} min={date || today} onChange={(e) => setEndDate(e.target.value)} className="h-12 w-full rounded-2xl! text-[15px] font-semibold" />
          </div>
        )}
        {(kind === "ONE_HOUR" || kind === "OD") && (
          <div className="min-w-0">
            <label htmlFor="rf-time" className={LABEL}>{kind === "OD" ? t("Start time") : dir === "EXIT" ? t("Going out at") : t("Will arrive at")} *</label>
            <Time12Input id="rf-time" value={time} onChange={setTime} required />
          </div>
        )}
        {kind === "OD" && (
          <div className="min-w-0">
            <label htmlFor="rf-endtime" className={LABEL}>{dir === "ENTRY" ? t("Coming in at") : t("End time")} *</label>
            <Time12Input id="rf-endtime" value={endTime} onChange={setEndTime} required />
          </div>
        )}
      </div>

      {askWhere && (
        <fieldset className="min-w-0">
          <legend className={LABEL}>{t("Where are they now?")} *</legend>
          <div role="radiogroup" className="grid grid-cols-2 gap-2">
            <Chip on={whereNow === "IN_COLLEGE"} onClick={() => setWhereNow("IN_COLLEGE")}>{t("In college")}</Chip>
            <Chip on={whereNow === "AWAY"} onClick={() => setWhereNow("AWAY")}>{t("Not in college")}</Chip>
          </div>
        </fieldset>
      )}

      </FormSection>

      <FormSection icon={<FileText />} title={t("Why")}>
      <div>
        <label htmlFor="rf-reason" className={LABEL}>{t("Reason")} *</label>
        <Textarea id="rf-reason" rows={2} maxLength={500} value={reasonText} onChange={(e) => setReasonText(e.target.value)} className="min-h-20 rounded-2xl px-4 py-3 text-[15px] font-medium" />
      </div>
      <div>
        <label htmlFor="rf-note" className={LABEL}>{t("Note")}</label>
        <Input id="rf-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="h-12 rounded-2xl text-[15px] font-medium" />
      </div>

      <fieldset className="min-w-0">
        <legend className={LABEL}>{t("Why are you raising it?")} *</legend>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {FACULTY_REASONS.map((r) => (
            <Chip
              key={r}
              on={why === r}
              onClick={() => {
                setWhy(r);
                if (r === "NO_PHONE") setNoPhone(true);
              }}
            >
              {t(RAISE_REASONS[r])}
            </Chip>
          ))}
        </div>
        {why === "OTHER" && (
          <Textarea aria-label={t("Reason")} rows={2} maxLength={300} value={whyNote} onChange={(e) => setWhyNote(e.target.value)} className="animate-fade-in mt-2.5 min-h-16 rounded-2xl px-4 py-3 text-[15px] font-medium" />
        )}
      </fieldset>

      </FormSection>

      <FormSection icon={<ShieldCheck />} title={t("Before you raise it")}>
        <NoPhoneSwitch on={noPhone} onToggle={() => setNoPhone((v) => !v)} hint={`${t("The guard finds the pass by employee ID")} (${person.roll || "—"})`} />
      </FormSection>

      {error && (
        <Banner tone="error" onClose={() => setError(null)}>
          {t(error)}
        </Banner>
      )}

      <Button type="button" size="lg" onClick={() => void submit()} disabled={!ready || busy} className="h-14 w-full text-base font-semibold">
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("Raising…")}
          </>
        ) : (
          <>
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Approve & make QR")}</span>
          </>
        )}
      </Button>
    </div>
  );
}
