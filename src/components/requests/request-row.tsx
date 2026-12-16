"use client";

import { useState } from "react";
import { BriefcaseBusiness, Check, DoorOpen, Hourglass, Loader2, LogIn, LogOut, Phone, UserCheck, UserX, XCircle, CheckCircle2 } from "lucide-react";
import { Modal, StatusBadge, Textarea } from "@/components/ui/primitives";
import { ThemedSelect } from "@/components/ui/themed-select";
import { PassFullDetails, prefetchPassDetails } from "@/components/passes/pass-full-details";
import { ShortNoticeTag } from "@/components/requests/mentor-request-card";
import { useT } from "@/components/providers/language-provider";
import { formatDate, formatDateTime, formatTime, cn } from "@/lib/utils";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { delayMinutes, formatDelay, returnDueAt, passTrip } from "@/lib/passes/return-scan";

/**
 * Pass requests, one look for every approver (HOD, Dean, Warden): a compact
 * premium row, and a pop-up with the full details and the decision at the bottom.
 */

const GRADIENT =
  "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] hover:brightness-105";

export function applicantOf(req: any) {
  const faculty = !!req.facultyId;
  return {
    faculty,
    name: (faculty ? req.faculty?.profile?.name : req.student?.profile?.name) || (faculty ? "Faculty member" : "Student"),
    id: (faculty ? req.faculty?.employeeId : req.student?.studentRoll) || null,
    dept: (faculty ? req.faculty?.department : req.student?.department) || null,
  };
}

function initials(name: string) {
  return name
    .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";
}

/** The mentor step in one small tag (student passes) */
export function MentorTag({ req }: { req: any }) {
  if (req.facultyId || !req.mentorStatus) return null;
  const name: string = req.mentor?.profile?.name || "mentor";
  const base = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset";
  if (req.mentorStatus === "WAITING" && !req.mentorUnavailable)
    return (
      <span className={cn(base, "bg-slate-50 text-slate-700 ring-slate-300/80")}>
        <Hourglass className="h-3.5 w-3.5" aria-hidden="true" /> With mentor · {name}
      </span>
    );
  if (req.mentorStatus === "WAITING")
    return (
      <span className={cn(base, "bg-amber-50 text-amber-800 ring-amber-300/70")}>
        <UserX className="h-3.5 w-3.5" aria-hidden="true" /> Mentor unavailable
      </span>
    );
  if (req.mentorStatus === "APPROVED")
    return (
      <>
        <span className={cn(base, "bg-emerald-600 text-white ring-emerald-700/30 shadow-[0_2px_6px_-2px_rgba(5,150,105,0.6)]")}>
          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" /> Mentor approved
        </span>
        {req.parentsInformedAt && (
          <span className={cn(base, "bg-emerald-50 text-emerald-800 ring-emerald-400/70")}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Parents informed
          </span>
        )}
      </>
    );
  if (req.mentorStatus === "REJECTED")
    return (
      <span className={cn(base, "bg-red-600 text-white ring-red-700/30")}>
        <UserX className="h-3.5 w-3.5" aria-hidden="true" /> Rejected by mentor
      </span>
    );
  if (req.mentorStatus === "NO_MENTOR")
    return (
      <span className={cn(base, "bg-slate-50 text-slate-700 ring-slate-300/80")}>
        <UserX className="h-3.5 w-3.5" aria-hidden="true" /> No mentor
      </span>
    );
  return null;
}

/**
 * Whether this login can approve / reject the pass right now (one rule for the
 * row checkbox, select-all and the pop-up's buttons). Not when: it is not an
 * approver login, it is a mentee waiting for the mentor's own step, it is still
 * with the student's mentor (unless the mentor cannot act), or this approver
 * already approved a "HOD + Dean" pass that now waits for the other one.
 */
export function canDecide(req: any, role: string): boolean {
  if (!req || req.status !== "PENDING" || req.mine) return false;
  if (role !== "WARDEN" && role !== "FACULTY_ADMIN" && role !== "DEAN" && role !== "DIRECTOR") return false;
  if (!req.facultyId && req.mentorStatus === "WAITING" && !req.mentorUnavailable) return false;
  if (req.approvalMode === "BOTH") {
    if (role === "DEAN" && req.deanApprovedAt) return false;
    if (role === "FACULTY_ADMIN" && req.hodApprovedAt) return false;
  }
  return true;
}

const PILL = "rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset";

/** The list as ONE white card; rows are separated by hairlines. `flat` inside a card that already exists. */
export function RequestList({ children, flat = false, className }: { children: React.ReactNode; flat?: boolean; className?: string }) {
  return <ul className={cn(flat ? "divide-y divide-zinc-800/70" : "glass-card divide-y divide-zinc-800/70 overflow-hidden rounded-3xl", className)}>{children}</ul>;
}

/** "29 Nov · 9:15 pm" for the right-hand line */
function stamp(day: string | Date | null | undefined, at?: string | Date | null) {
  const d = day ? formatDate(day as string) : "";
  return at ? `${d} · ${formatTime(at as string)}` : d;
}

/**
 * One request, two lines: who (name · ID) over why and where, and the status
 * over the date and time at the right. Tapping opens the full-details pop-up.
 */
export function RequestRow({
  req,
  onOpen,
  select,
  muted = false,
  tag,
}: {
  req: any;
  onOpen: (req: any) => void;
  /** Batch selection (pending requests the approver can decide) */
  select?: { checked: boolean; toggle: () => void };
  /** Not the approver's to decide yet (with the mentor): shown quieter */
  muted?: boolean;
  /** A small tag on the second line (e.g. "Your mentee") */
  tag?: string;
}) {
  const a = applicantOf(req);
  const entry = req.type === "ENTRY";
  return (
    <li className={cn("flex items-center transition-colors hover:bg-zinc-950/70", select?.checked && "bg-orange-500/[0.05]", muted && "opacity-70")}>
      {select && (
        <button
          type="button"
          role="checkbox"
          aria-checked={select.checked}
          aria-label={`Select ${a.name}`}
          onClick={select.toggle}
          className="flex h-14 w-10 shrink-0 items-center justify-center pl-2 sm:w-11 sm:pl-3"
        >
          <span className={cn("flex h-5 w-5 items-center justify-center rounded-[7px] transition-[background-color,box-shadow]", select.checked ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_4px_10px_-4px_rgba(210,52,32,0.7)]" : "bg-white ring-[1.5px] ring-inset ring-zinc-700")}>
            {select.checked && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />}
          </span>
        </button>
      )}
      <button
        type="button"
        onPointerDown={() => prefetchPassDetails(req.id)}
        onClick={() => onOpen(req)}
        className={cn("flex min-w-0 flex-1 items-center gap-3 py-3.5 pr-4 text-left sm:gap-4 sm:pr-5", select ? "pl-2" : "pl-4 sm:pl-5")}
      >
        <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl font-semibold", a.faculty ? "bg-[#2f5bd8]/10 text-[#2f5bd8]" : "bg-orange-500/10 text-[#d23420]")}>
          {a.faculty ? <BriefcaseBusiness className="h-[18px] w-[18px]" aria-hidden="true" /> : initials(a.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-100">
            {a.name}
            {a.id && <span className="font-medium text-zinc-400"> · {a.id}</span>}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-300">
            <span className="min-w-0 truncate">
              {req.purpose || "—"}
              {req.destination && <span className="hidden sm:inline"> · {req.destination}</span>}
            </span>
            {tag && <span className={cn(PILL, "shrink-0 bg-orange-50 text-[#b4412c] ring-orange-300/70")}>{tag}</span>}
            {facultyWindowText(req) && <span className={cn(PILL, "shrink-0 bg-orange-50 text-[#b4412c] ring-orange-300/70")}>{facultyWindowText(req)}</span>}
            <MentorTag req={req} />
            {!req.facultyId && req.shortNotice && <ShortNoticeTag />}
            {req.approvalMode === "BOTH" && req.status === "PENDING" && (
              <span className={cn(PILL, "shrink-0 bg-zinc-950 text-zinc-300 ring-zinc-300/60")}>{req.hodApprovedAt ? "HOD ✓ · Dean next" : req.deanApprovedAt ? "Dean ✓ · HOD next" : "HOD + Dean"}</span>
            )}
            {/* Still out past the planned return (the return QR keeps working). Only passes that come
                back on the same QR (a hosteller's outing, a faculty pass); a day scholar's exit pass
                ends at the gate, so it shows just Out / In. */}
            {req.status === "EXITED" && !req.qr?.usedForEntry && passTrip(req) === "BOTH" && delayMinutes(returnDueAt(req)) > 0 && (
              <span className={cn(PILL, "shrink-0 bg-amber-50 text-amber-800 ring-amber-300/70")}>Delayed · {formatDelay(delayMinutes(returnDueAt(req)))}</span>
            )}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {req.status === "PENDING" ? (
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-300/70">Pending</span>
          ) : (
            <StatusBadge status={req.status} pass={req} />
          )}
          <span className="flex items-center gap-1 text-[11px] font-medium tabular-nums text-zinc-400">
            {entry ? <LogIn className="h-3 w-3" aria-hidden="true" /> : <LogOut className="h-3 w-3" aria-hidden="true" />}
            {stamp(req.exitDate, req.expectedExit)}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A gate scan (entry or exit) in the same two-line look: who, the gate, the time and an Entry / Exit tag */
export function ScanRow({ scan, onOpen }: { scan: any; onOpen: (scan: any) => void }) {
  const t = useT();
  const faculty = !!scan.faculty;
  const who = faculty ? scan.faculty : scan.student;
  const name: string = who?.profile?.name || (faculty ? "Faculty member" : "Student");
  const id: string | null = (faculty ? scan.faculty?.employeeId : scan.student?.studentRoll) || null;
  const entry = scan.type === "ENTRY";
  return (
    <li className="transition-colors hover:bg-zinc-950/70">
      <button type="button" onClick={() => onOpen(scan)} className="flex w-full min-w-0 items-center gap-3 px-4 py-3.5 text-left sm:gap-4 sm:px-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 font-semibold text-[#d23420]">
          {faculty ? <BriefcaseBusiness className="h-[18px] w-[18px]" aria-hidden="true" /> : initials(name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-100">
            {name}
            {id && <span className="font-medium text-zinc-400"> · {id}</span>}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs font-medium text-zinc-300">
            <DoorOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{scan.gate?.name || t("Gate")}</span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset", entry ? "bg-emerald-50 text-emerald-700 ring-emerald-300/70" : "bg-orange-50 text-[#b4412c] ring-orange-300/70")}>
            {entry ? <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> : <LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
            {entry ? t("Entry") : t("Exit")}
          </span>
          <span className="text-[11px] font-medium tabular-nums text-zinc-400">{formatDateTime(scan.createdAt)}</span>
        </span>
      </button>
    </li>
  );
}

/** A gate scan in a small pop-up */
export function ScanPopup({ scan, onClose }: { scan: any | null; onClose: () => void }) {
  const t = useT();
  const faculty = !!scan?.faculty;
  const who = scan ? (faculty ? scan.faculty : scan.student) : null;
  const rows: [string, string | null | undefined][] = scan
    ? [
        [t("Type"), scan.type === "ENTRY" ? t("Entry") : t("Exit")],
        [t("Gate"), scan.gate?.name],
        [t("Time"), formatDateTime(scan.createdAt)],
        [faculty ? t("Employee ID") : t("Roll number"), faculty ? scan.faculty?.employeeId : scan.student?.studentRoll],
        [t("Department"), who?.department],
        [t("Purpose"), scan.permission?.purpose],
        [t("Destination"), scan.permission?.destination],
        [t("Notes"), scan.notes],
      ]
    : [];
  return (
    <Modal open={!!scan} onClose={onClose} title={who?.profile?.name ?? ""}>
      <dl className="divide-y divide-zinc-800/70 rounded-2xl border border-zinc-800 bg-white">
        {rows
          .filter(([, v]) => !!v)
          .map(([k, v]) => (
            <div key={k} className="flex items-start justify-between gap-4 px-4 py-3">
              <dt className="text-sm font-medium text-zinc-500">{k}</dt>
              <dd className="min-w-0 break-words text-right text-sm font-semibold text-zinc-100">{v}</dd>
            </div>
          ))}
      </dl>
    </Modal>
  );
}

/** Still placeholders the size of the rows, in the same single card (no pulsing) */
export function RequestRowsPlaceholder({ rows = 5 }: { rows?: number }) {
  return (
    <RequestList className="skeleton-in">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} aria-hidden="true" className="flex items-center gap-3 px-4 py-3.5 sm:gap-4 sm:px-5">
          <span className="h-11 w-11 shrink-0 rounded-2xl bg-zinc-950" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-1/3 rounded-full bg-zinc-950" />
            <span className="block h-3 w-1/2 rounded-full bg-zinc-950" />
          </span>
          <span className="space-y-2">
            <span className="block h-5 w-16 rounded-full bg-zinc-950" />
            <span className="ml-auto block h-3 w-20 rounded-full bg-zinc-950" />
          </span>
        </li>
      ))}
    </RequestList>
  );
}

const EXPIRY_OPTIONS = [
  ["15", "15 minutes"],
  ["30", "30 minutes"],
  ["60", "1 hour"],
  ["120", "2 hours"],
  ["240", "4 hours"],
  ["480", "8 hours"],
  ["720", "Full day"],
] as const;

/**
 * The request in a pop-up: every detail (from the pass details), then the decision.
 * `decide` is undefined when it is not the approver's to decide (shown as a note instead).
 */
type PopupProps = {
  req: any | null;
  onClose: () => void;
  decide?: { approve: (expiryMinutes: number) => void; reject: (reason: string) => void; busy?: boolean };
  /** The mentor's own decision on a mentee's pass: "Parents informed" first, then Approve or Reject */
  mentor?: { approve: () => void; reject: (reason: string) => void; busy?: boolean };
  /** Why there are no buttons (e.g. "With the mentor — Dr. X") */
  note?: string | null;
  withExpiry?: boolean;
};

export function RequestPopup(props: PopupProps) {
  const { req, onClose } = props;
  return (
    <Modal open={!!req} onClose={onClose} title={req ? applicantOf(req).name : ""} className="md:max-w-2xl" anchor="top">
      {/* One body per request: the reject box, reason, QR time and tick never carry over to the next one */}
      {req && <PopupBody key={req.id} {...props} req={req} />}
    </Modal>
  );
}

function PopupBody({ req, decide: decideProp, mentor, note, withExpiry = true }: PopupProps & { req: any }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("15");
  const [informed, setInformed] = useState(false);
  const decide = decideProp ?? (mentor ? { busy: mentor.busy, approve: () => mentor.approve(), reject: mentor.reject } : undefined);
  const parents: { label: string; name: string | null; phone: string }[] = req?.student?.parents ?? [];
  return (
        <div className="space-y-5">
          <PassFullDetails permissionId={req.id} preview={req} />

          {note && (
            <p className="flex items-center gap-2 rounded-2xl bg-zinc-950 px-4 py-3 text-[15px] font-semibold text-zinc-300">
              <Hourglass className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
              {note}
            </p>
          )}

          {decide && !rejecting && (
            <div className="sticky -bottom-4 z-10 -mx-4 -mb-4 space-y-3 rounded-b-3xl border-t border-zinc-800 bg-zinc-900 px-4 pb-4 pt-4 shadow-[0_-12px_24px_-14px_rgba(16,24,40,0.25)] sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6">
              {mentor && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {parents.length === 0 ? (
                      <span className="text-sm font-semibold text-zinc-300">No parent phone number</span>
                    ) : (
                      parents.map((p, i) => (
                        <a
                          key={`${p.phone}-${i}`}
                          href={`tel:${p.phone}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-orange-500/30 bg-white px-3 text-xs font-semibold text-zinc-100 hover:bg-orange-500/[0.06]"
                        >
                          <Phone className="h-3.5 w-3.5 text-[#d23420]" aria-hidden="true" />
                          {p.label}
                          <span className="tabular-nums">{p.phone}</span>
                        </a>
                      ))
                    )}
                  </div>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={informed}
                    onClick={() => setInformed((v) => !v)}
                    className={cn("inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors", informed ? "border-orange-500/50 bg-orange-500/10 text-[#b4412c]" : "border-zinc-700 bg-white text-zinc-300 hover:border-orange-500/40")}
                  >
                    <span className={cn("flex h-5 w-5 items-center justify-center rounded-md border-2", informed ? "border-[#d23420] bg-[#d23420] text-white" : "border-zinc-600")}>
                      {informed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </span>
                    Parents informed
                  </button>
                </div>
              )}
              {withExpiry && !mentor && !req.facultyId && (
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-300">QR valid from the planned time for</span>
                  <ThemedSelect value={expiry} onChange={(e) => setExpiry(e.target.value)} className="w-full sm:w-44" aria-label="QR valid for">
                    {EXPIRY_OPTIONS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </ThemedSelect>
                </label>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={decide.busy}
                  onClick={() => setRejecting(true)}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-red-500/30 bg-white text-[15px] font-semibold text-red-600 transition-colors hover:bg-red-500/[0.06] disabled:opacity-60"
                >
                  <XCircle className="h-5 w-5" aria-hidden="true" /> Reject
                </button>
                <button
                  type="button"
                  disabled={decide.busy || (!!mentor && !informed)}
                  onClick={() => decide.approve(Number(expiry))}
                  className={cn("inline-flex h-12 items-center justify-center gap-2 rounded-full text-[15px] font-semibold transition-[filter,transform] active:scale-[0.98] disabled:opacity-60", GRADIENT)}
                >
                  {decide.busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} Approve
                </button>
              </div>
            </div>
          )}

          {decide && rejecting && (
            <div className="space-y-3 border-t border-zinc-800 pt-4">
              <p className="text-sm font-semibold text-zinc-300">Reason for rejecting</p>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} autoFocus />
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRejecting(false)}
                  className="inline-flex h-12 items-center justify-center rounded-full border border-zinc-800 bg-white text-[15px] font-semibold text-zinc-200"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={!reason.trim() || decide.busy}
                  onClick={() => decide.reject(reason.trim())}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#f05252] to-[#c81e1e] text-[15px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] disabled:opacity-50"
                >
                  <XCircle className="h-5 w-5" aria-hidden="true" /> Reject
                </button>
              </div>
            </div>
          )}
        </div>
  );
}
