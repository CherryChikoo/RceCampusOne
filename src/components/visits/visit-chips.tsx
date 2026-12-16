"use client";

/**
 * Small chips about a visitor's meeting, shared by the Visitors Book and the registers:
 * who they came to meet, whether the exit code is needed / locked, and Reception.
 * (Security sees only whether a code is needed, never the code.)
 */
import { CheckCircle2, ConciergeBell, KeyRound, Lock, Users } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { hostNameLabel } from "@/lib/visits/host-label";
import type { Fact } from "@/components/registers/record-layout";
import { formatTime } from "@/lib/utils";

export type MeetingInfo = {
  hostName: string;
  /** The meeting is still open (the visitor is inside) */
  open: boolean;
  /** Older passes (no code): the host pressed Meeting completed */
  met?: boolean;
  needsCode: boolean;
  locked: boolean;
  receptionOutcome?: string | null;
  receptionAt?: string | Date | null;
};

const OUTCOME_LABEL: Record<string, string> = {
  MET_OTHER_STAFF: "Met another staff member",
  FACULTY_BUSY: "Faculty busy – message left",
  FACULTY_AWAY: "Faculty not in college",
  NOT_MET: "Didn't meet anyone – closed by Reception",
  OTHER: "Other",
};

/** Reception's outcome in words (translated by the caller) */
export function receptionOutcomeLabel(outcome: string | null | undefined): string {
  return (outcome && OUTCOME_LABEL[outcome]) || "Other";
}

export function MeetingChips({ meeting }: { meeting: MeetingInfo }) {
  const t = useT();
  const attended = !!meeting.receptionAt;
  return (
    <span className="flex max-w-full flex-wrap items-center gap-1.5 text-sm font-semibold">
      {meeting.open && meeting.needsCode ? (
        meeting.locked ? (
          <span className="inline-flex max-w-full items-start gap-1.5 rounded-full bg-red-600 px-3 py-1 text-white">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{`${t("Code locked")} · ${t("Meeting: {name}", { name: hostNameLabel(meeting.hostName, t) })}`}</span>
          </span>
        ) : (
          <span className="inline-flex max-w-full items-start gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-amber-800">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{`${t("Exit code needed")} · ${t("Meeting: {name}", { name: hostNameLabel(meeting.hostName, t) })}`}</span>
          </span>
        )
      ) : (
        <span className="inline-flex max-w-full items-start gap-1.5 text-zinc-200">
          <Users className="mt-0.5 h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
          <span className="min-w-0 break-words">{t("Meeting: {name}", { name: hostNameLabel(meeting.hostName, t) })}</span>
        </span>
      )}
      {meeting.open && !meeting.needsCode && meeting.met && (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t("Meeting completed")}
        </span>
      )}
      {attended && (
        <span className="inline-flex max-w-full items-start gap-1.5 rounded-full bg-teal-100 px-3 py-1 text-teal-800">
          <ConciergeBell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{`${t("Attended at Reception")} · ${t(receptionOutcomeLabel(meeting.receptionOutcome))}`}</span>
        </span>
      )}
    </span>
  );
}

type Translate = (s: string, v?: Record<string, string | number>) => string;

type PassFacts = {
  hostName: string;
  status: string;
  exitMethod?: string | null;
  needsCode?: boolean;
  locked?: boolean;
  overrideReason?: string | null;
  exitedByName?: string | null;
  receptionOutcome?: string | null;
  receptionNote?: string | null;
  receptionByName?: string | null;
  receptionAt?: string | Date | null;
};

/** "Meeting (faculty / staff)" line of a visitor's details: who, and how the exit stands / went */
export function meetingFact(t: Translate, p: PassFacts | null | undefined): Fact {
  const label = t("Meeting (faculty / staff)");
  if (!p?.hostName) return { label, value: null };
  let text: string;
  let good = false;
  if (p.status === "EXITED") {
    if (p.exitMethod === "OVERRIDE") text = t("Let out without the code by {name}: {reason}", { name: p.exitedByName ?? "—", reason: p.overrideReason ?? "—" });
    else if (p.exitMethod === "NO_CONFIRMATION") text = t("Left without host confirmation");
    else {
      text = p.exitMethod === "CODE" ? t("Left with the exit code") : t("Meeting completed");
      good = true;
    }
  } else if (p.needsCode) text = p.locked ? t("Code locked") : t("Exit code needed");
  else if (p.status === "MET") {
    text = t("Meeting completed");
    good = true;
  } else text = t("Meeting not marked completed");
  return { label, value: `${hostNameLabel(p.hostName, t)} · ${text}`, wide: true, tone: good ? "good" : "warn" };
}

/** "Attended at Reception" line (only when Reception recorded something) */
export function receptionFact(t: Translate, p: PassFacts | null | undefined): Fact {
  const label = t("Attended at Reception");
  if (!p?.receptionAt) return { label, value: null };
  const who = p.receptionByName ? `${p.receptionByName} · ` : "";
  const note = p.receptionNote ? ` — ${p.receptionNote}` : "";
  return { label, value: `${who}${formatTime(p.receptionAt)}: ${t(receptionOutcomeLabel(p.receptionOutcome))}${note}`, wide: true };
}
