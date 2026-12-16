"use client";

/**
 * Reception: visitors still inside who came to meet someone (attend → outcome + note → exit code),
 * and the list of visitors Reception attended on a day.
 */
import { useState } from "react";
import { CheckCircle2, ClipboardCheck, DoorOpen, KeyRound, Loader2, UserRound } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { hostNameLabel } from "@/lib/visits/host-label";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Modal, StatCard } from "@/components/ui/primitives";
import { SearchBox } from "@/components/ui/search-box";
import { DateField } from "@/components/ui/date-field";
import { useDebounced } from "@/hooks/use-paged-list";
import { forgetGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import { cn } from "@/lib/utils";
import type { ReceptionVisit } from "@/server/actions/reception";
import { RECEPTION_LIVE } from "./warmup";
import { ErrorCard, Loading, PhonePill, StatusChip, clockOf, whenOf } from "./parts";

const LIVE = RECEPTION_LIVE;

export const OUTCOMES = [
  { id: "FACULTY_BUSY", label: "Faculty busy – message left" },
  { id: "FACULTY_AWAY", label: "Faculty not in college" },
  { id: "MET_OTHER_STAFF", label: "Met another staff member" },
  { id: "NOT_MET", label: "Didn't meet anyone – close" },
  { id: "OTHER", label: "Other" },
] as const;
type OutcomeId = (typeof OUTCOMES)[number]["id"];
export const outcomeLabel = (id: string) => OUTCOMES.find((o) => o.id === id)?.label ?? id;

type InsideResult = { error: string } | { success: true; rows: ReceptionVisit[] };
type AttendedResult = { error: string } | { success: true; date: string; rows: ReceptionVisit[] };

/** The big 4-digit code */
function CodeDigits({ code, size = "lg" }: { code: string; size?: "lg" | "md" }) {
  return (
    <span className="inline-flex gap-1.5" aria-label={code.split("").join(" ")}>
      {code.split("").map((d, i) => (
        <span
          key={i}
          className={cn(
            "flex items-center justify-center rounded-xl border border-orange-500/30 bg-white font-semibold tabular-nums text-orange-600 shadow-[0_6px_16px_-10px_rgba(210,52,32,0.6)]",
            size === "lg" ? "h-16 w-14 text-4xl" : "h-11 w-9 text-2xl"
          )}
        >
          {d}
        </span>
      ))}
    </span>
  );
}

function VisitCard({ v, onAttend }: { v: ReceptionVisit; onAttend?: (v: ReceptionVisit) => void }) {
  const t = useT();
  return (
    <Card className="h-full">
      <CardContent className="space-y-3 p-4 max-sm:space-y-2.5 max-sm:px-4 max-sm:py-3.5 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-[15px] font-semibold leading-snug text-zinc-100 sm:text-lg">{v.visitorName || "—"}</p>
            {v.purpose && <p className="mt-0.5 break-words text-[13px] text-zinc-300 sm:text-base sm:text-zinc-400">{v.purpose}</p>}
          </div>
          {v.left ? (
            <StatusChip tone="calm">{t("Left")} {clockOf(v.exitedAt)}</StatusChip>
          ) : v.attended ? (
            <StatusChip tone="info">{t("Attended")}</StatusChip>
          ) : v.met ? (
            <StatusChip tone="good">{t("Meeting completed")}</StatusChip>
          ) : (
            <StatusChip tone="warn">{t("Inside")}</StatusChip>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:text-base">
          <div className="col-span-2 min-w-0">
            <dt className="text-xs font-semibold text-zinc-400 sm:text-sm">{t("Came to meet")}</dt>
            <dd className="break-words font-semibold text-zinc-100">
              {hostNameLabel(v.hostName, t)}
              {v.hostDepartment ? <span className="font-normal text-zinc-400"> · {v.hostDepartment}</span> : null}
            </dd>
            {v.deptRequest && (
              <span className="mt-1 inline-flex max-w-full items-center rounded-full bg-violet-500/10 px-2.5 py-0.5 text-xs font-semibold text-violet-800 ring-1 ring-violet-500/30">
                {v.deptRequest} · {t("Department request")}
              </span>
            )}
          </div>
          <div>
            <dt className="text-xs font-semibold text-zinc-400 sm:text-sm">{t("In")}</dt>
            <dd className="font-semibold tabular-nums text-zinc-100">{whenOf(v.inAt)}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap gap-2">
          {v.visitorPhone && <PhonePill phone={v.visitorPhone} label={t("Visitor")} />}
          {v.hostPhone && <PhonePill phone={v.hostPhone} label={t("Faculty")} />}
        </div>

        {v.attended && (
          <div className="space-y-1 rounded-2xl border border-sky-500/20 bg-sky-500/[0.06] p-3">
            <p className="text-sm font-semibold text-sky-800 sm:text-base">{t(outcomeLabel(v.attended.outcome))}</p>
            {v.attended.note && <p className="break-words text-sm text-zinc-300 sm:text-base">{v.attended.note}</p>}
            <p className="text-sm text-zinc-400">
              {v.attended.byName ? `${v.attended.byName} · ` : ""}
              {whenOf(v.attended.at)}
            </p>
          </div>
        )}

        {v.code && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-zinc-400">{t("Exit code")}</span>
            <CodeDigits code={v.code} size="md" />
          </div>
        )}

        {onAttend && !v.left && (
          v.hasCode ? (
            <Button type="button" className="h-12 w-full text-base" variant={v.attended ? "outline" : "default"} onClick={() => onAttend(v)}>
              {v.attended ? t("Change what happened") : t("Attend & show exit code")}
            </Button>
          ) : (
            <p className="text-sm text-zinc-400">{t("Old pass without an exit code: Security lets this visitor out without one.")}</p>
          )
        )}
      </CardContent>
    </Card>
  );
}

/** Attend dialog: what happened + note, then the code */
function AttendDialog({ visit, onClose, onSaved }: { visit: ReceptionVisit | null; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const [outcome, setOutcome] = useState<OutcomeId | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [forId, setForId] = useState<string | null>(null);

  // Opened (or closed): start from what was saved before (if anything); reopening the same visitor starts fresh too
  if ((visit?.id ?? null) !== forId) {
    setForId(visit?.id ?? null);
    setOutcome((visit?.attended?.outcome as OutcomeId) ?? null);
    setNote(visit?.attended?.note ?? "");
    setError(null);
    setCode(null);
    setSaving(false);
  }

  const noteNeeded = outcome === "OTHER" || outcome === "FACULTY_BUSY" || outcome === "NOT_MET";
  const noteLabel = outcome === "FACULTY_BUSY" ? t("Message for the faculty") : outcome === "NOT_MET" ? t("Remark for closing") : t("Note");

  async function save() {
    if (!visit || !outcome) {
      setError(t("Choose what happened."));
      return;
    }
    if (noteNeeded && note.trim().length < 3) {
      setError(outcome === "FACULTY_BUSY" ? t("Write the message for the faculty.") : outcome === "NOT_MET" ? t("Write a remark for closing.") : t("Write what happened."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = (await callGate("receptionAttend", [visit.id, outcome, note], 15_000)) as { success?: true; code?: string; error?: string };
      if (!res?.success || !res.code) {
        setError(res?.error ? t(res.error) : t("Could not save. Please try again."));
        return;
      }
      setCode(res.code);
      onSaved();
    } catch {
      setError(t("Could not save. Check the connection and try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={!!visit} onClose={onClose} title={code ? t("Exit code") : t("Attend visitor")} anchor="top">
      {visit && code ? (
        <div className="space-y-5 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
          <p className="text-base text-zinc-300">
            {t("Tell")} <span className="font-semibold text-zinc-100">{visit.visitorName}</span> {t("this code. Security lets them out with it.")}
          </p>
          <div className="flex justify-center">
            <CodeDigits code={code} />
          </div>
          <p className="text-sm text-zinc-400">{t("{name} is told what happened.", { name: hostNameLabel(visit.hostName, t) })}</p>
          <Button type="button" className="h-12 w-full text-base" onClick={onClose}>
            {t("Done")}
          </Button>
        </div>
      ) : visit ? (
        <div className="space-y-4">
          <div className="min-w-0 rounded-2xl bg-zinc-950 p-3">
            <p className="break-words text-lg font-semibold text-zinc-100">{visit.visitorName}</p>
            <p className="text-base text-zinc-400">
              {t("Came to meet")} <span className="font-semibold text-zinc-200">{hostNameLabel(visit.hostName, t)}</span>
            </p>
          </div>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-base font-bold text-zinc-100">
              {t("What happened?")} <span className="text-red-600">*</span>
            </legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {OUTCOMES.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={outcome === o.id}
                  onClick={() => {
                    setOutcome(o.id);
                    setError(null);
                  }}
                  className={cn(
                    "min-h-12 w-full rounded-2xl border-[1.5px] px-4 py-2.5 text-left text-base font-semibold transition-colors active:scale-[0.99]",
                    outcome === o.id ? "border-orange-500 bg-orange-500/10 text-orange-700" : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-orange-500/40"
                  )}
                >
                  {t(o.label)}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1.5">
            <span className="text-base font-bold text-zinc-100">
              {noteLabel} {noteNeeded ? <span className="text-red-600">*</span> : <span className="font-normal text-zinc-400">({t("optional")})</span>}
            </span>
            <textarea
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setError(null);
              }}
              rows={3}
              maxLength={300}
              className="w-full rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 px-4 py-3 text-base text-zinc-100 outline-none focus:border-orange-500"
            />
          </label>
          {error && (
            <p role="alert" className="text-base font-semibold text-red-600">
              {error}
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button type="button" className="order-first h-12 text-base sm:order-last" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <KeyRound className="h-5 w-5" aria-hidden="true" />}
              {t("Save & show code")}
            </Button>
            <Button type="button" variant="outline" className="h-12 text-base" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function ReceptionInside() {
  const t = useT();
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const [open, setOpen] = useState<ReceptionVisit | null>(null);
  const { data, error, loading, reload } = useGateData<InsideResult>(
    `reception-inside|${needle}`,
    () => callGate("getReceptionInside", [needle], 15_000) as Promise<InsideResult>,
    LIVE
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;
  const rows = res?.rows ?? [];
  const attended = rows.filter((r) => r.attended).length;

  return (
    <div className="space-y-4">
      {res && (
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <StatCard title={t("Inside to meet faculty")} value={rows.length} icon={<DoorOpen />} />
          <StatCard title={t("Meeting completed")} value={rows.filter((r) => r.met).length} icon={<UserRound />} />
          <StatCard title={t("Attended")} value={attended} icon={<ClipboardCheck />} />
        </div>
      )}
      <SearchBox value={q} onChange={setQ} placeholder={t("Search visitor, phone or faculty…")} />
      {loading && !res && !problem ? (
        <Loading />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<DoorOpen className="h-6 w-6" />}
            title={t(needle ? "No visitor matches your search" : "No one inside to meet a faculty member")}
            description={t(needle ? "Try another name, phone number or faculty." : "Visitors who came to meet a faculty or staff member show here while they are inside. Everyone else who came today is in Today's visitors.")}
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((v) => (
            <li key={v.id} className="min-w-0">
              <VisitCard v={v} onAttend={setOpen} />
            </li>
          ))}
        </ul>
      )}
      <AttendDialog visit={open} onClose={() => setOpen(null)} onSaved={() => {
          void reload();
          forgetGateData("reception-attended");
        }} />
    </div>
  );
}

export function ReceptionAttended() {
  const t = useT();
  const [date, setDate] = useState("");
  const { data, error, loading, reload } = useGateData<AttendedResult>(
    `reception-attended|${date}`,
    () => callGate("getReceptionAttended", [date], 15_000) as Promise<AttendedResult>,
    LIVE
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;
  const rows = res?.rows ?? [];

  return (
    <div className="space-y-4">
      {/* One row: how many were attended, and the day */}
      <div className="glass-card flex flex-col gap-3 rounded-3xl p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="icon-tile flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl">
            <ClipboardCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#b4412c]">{t("Attended")}</p>
            <p className="text-2xl font-light tabular-nums text-zinc-100">
              {res ? rows.length : "—"} <span className="text-base font-medium text-zinc-400">{rows.length === 1 ? t("visitor") : t("visitors")}</span>
            </p>
          </div>
        </div>
        <DateField aria-label={t("Day")} value={date || res?.date || ""} max={res?.date} onChange={(e) => setDate(e.target.value)} className="h-12 w-full rounded-2xl sm:w-60" />
      </div>
      {loading && !res && !problem ? (
        <Loading />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ClipboardCheck className="h-6 w-6" />}
            title={t("No visitors attended on this day")}
            description={t("When the faculty is busy or away and Reception attends the visitor, it shows here.")}
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((v) => (
            <li key={v.id} className="min-w-0">
              <VisitCard v={v} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
