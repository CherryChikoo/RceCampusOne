"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, CheckCircle2, ClipboardList, Timer, Undo2, DoorOpen, Home, Loader2, LogIn, LogOut, Phone, PhoneOff, QrCode, UserPlus, UserRound, XCircle } from "lucide-react";
import { StatusBadge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { useT } from "@/components/providers/language-provider";
import { formatDateTime } from "@/lib/utils";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { facultyWindowText, halfDayText } from "@/lib/passes/faculty-window";
import { overstayTitle } from "@/lib/passes/overstay-rule";
import type { getPassFullDetails } from "@/server/actions/pass-details";
import { callGate } from "@/lib/gate-call";
import { studyLabel } from "@/lib/students/study";
import { ZoomablePhoto } from "@/components/ui/zoomable-photo";
import { isNoExpiry } from "@/lib/passes/no-expiry";

type Details = Exclude<Awaited<ReturnType<typeof getPassFullDetails>>, { error: string }>;

const PERSON_TYPE: Record<string, string> = { DAY_SCHOLAR: "Day scholar", HOSTELLER: "Hosteller" };
const HOSTEL: Record<string, string> = { BOYS: "Boys hostel", LADIES: "Ladies hostel" };

// Passes opened in the last minute show instantly when opened again
const cache = new Map<string, { at: number; data: Details }>();
const CACHE_MS = 60_000;
// Requests already on their way (a press starts one; the popup reuses it)
const inFlight = new Map<string, Promise<any>>();

/**
 * A kept copy counts only while it is under a minute old AND still says what the
 * tapped row says (status, mentor step): once a pass is approved, rejected, used
 * at the gate or decided by the mentor, the pop-up loads it again.
 */
function freshCopy(permissionId: string, preview?: any): Details | null {
  const hit = cache.get(permissionId);
  if (!hit || Date.now() - hit.at >= CACHE_MS) return null;
  const p: any = hit.data.pass;
  if (preview?.status && p?.status !== preview.status) return null;
  if (preview?.mentorStatus && p?.mentor?.status && p.mentor.status !== preview.mentorStatus) return null;
  return hit.data;
}

/** Drop the kept copy (after this login decides the pass) */
export function forgetPassDetails(permissionId: string | null | undefined) {
  if (permissionId) cache.delete(permissionId);
}

function load(permissionId: string, preview?: any): Promise<any> {
  const hit = freshCopy(permissionId, preview);
  if (hit) return Promise.resolve(hit);
  if (cache.has(permissionId)) cache.delete(permissionId);
  let p = inFlight.get(permissionId);
  if (!p) {
    p = callGate("getPassFullDetails", [permissionId], 20_000)
      .then((res: any) => {
        if (!res?.error) cache.set(permissionId, { at: Date.now(), data: res });
        return res;
      })
      .finally(() => inFlight.delete(permissionId));
    inFlight.set(permissionId, p);
  }
  return p;
}

/** Start loading a pass as soon as a row is pressed (before the tap ends). */
export function prefetchPassDetails(permissionId: string | null | undefined) {
  if (permissionId) load(permissionId).catch(() => {});
}

/**
 * Everything about one pass — used in every login's "Permission Details"
 * popup, for student and faculty passes alike. The row that was tapped
 * (`preview`) shows its name, ID, status and purpose at once while the rest
 * loads.
 */
export function PassFullDetails({ permissionId, preview }: { permissionId: string; preview?: any }) {
  const t = useT();
  const [data, setData] = useState<Details | null>(() => freshCopy(permissionId, preview));
  const [error, setError] = useState<string | null>(null);

  const reload = () => {
    cache.delete(permissionId);
    load(permissionId)
      .then((res: any) => (res?.error ? setError(res.error) : setData(res)))
      .catch(() => setError("Could not load the pass details."));
  };

  useEffect(() => {
    if (freshCopy(permissionId, preview)) return;
    let alive = true;
    load(permissionId, preview)
      .then((res: any) => {
        if (!alive) return;
        if (res?.error) setError(res.error);
        else setData(res);
      })
      .catch(() => alive && setError("Could not load the pass details."));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new status on the row loads it again
  }, [permissionId, preview?.status, preview?.mentorStatus]);

  if (error)
    return (
      <div className="space-y-3">
        <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{t(error)}</p>
        {/* Try again: clears the message and loads the details once more */}
        <Button
          variant="outline"
          className="w-full"
          onClick={() => {
            setError(null);
            reload();
          }}
        >
          {t("Try again")}
        </Button>
      </div>
    );
  if (!data) {
    // What the tapped row already knows, at once; the rest fills in
    const person = preview?.student ?? preview?.faculty ?? null;
    const name = person?.profile?.name ?? preview?.name ?? null;
    const idCode = preview?.student?.studentRoll ?? preview?.faculty?.employeeId ?? null;
    const purpose = preview?.purpose ?? preview?.permission?.purpose ?? null;
    return (
      <div className="space-y-5">
        {(name || purpose) && (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {name && <p className="text-lg font-semibold text-zinc-100 break-words">{name}</p>}
              {idCode && <p className="mt-0.5 font-mono text-sm text-zinc-400">{idCode}</p>}
              {purpose && <p className="mt-2 text-sm text-zinc-300">{purpose}</p>}
            </div>
            {preview?.status && <StatusBadge status={preview.status} pass={preview} />}
          </div>
        )}
        <div className="space-y-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3 w-24 animate-pulse rounded bg-zinc-800/60" />
              <div className="h-12 animate-pulse rounded-2xl bg-zinc-950" />
            </div>
          ))}
        </div>
        <p className="flex items-center justify-center gap-2 text-xs text-zinc-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("Loading…")}
        </p>
      </div>
    );
  }

  const { pass: p, person, movements } = data;
  const dt = (v?: string | null) => (v ? formatDateTime(v) : null);
  const day = (v?: string | null) =>
    v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
  const yes = (v: boolean | null | undefined) => (v === true ? t("Yes") : v === false ? t("No") : null);
  const dates = p.endDate && day(p.endDate) !== day(p.exitDate) ? `${day(p.exitDate)} – ${day(p.endDate)}` : day(p.exitDate);

  // The real times at the gate (first exit, then the first entry after it), beside the planned ones
  const firstExit = movements.find((m) => m.type === "EXIT" && m.at) ?? null;
  const exitMs = firstExit?.at ? new Date(firstExit.at).getTime() : 0;
  const backIn = firstExit ? movements.find((m) => m.type === "ENTRY" && !!m.at && new Date(m.at).getTime() > exitMs) ?? null : null;
  const firstEntry = !firstExit ? movements.find((m) => m.type === "ENTRY" && m.at) ?? null : null;
  const clock = (v: string | null | undefined) => !v ? "—" : new Date(v).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  const lateBy = (actual?: string | null, planned?: string | null) => {
    if (!actual || !planned) return null;
    const mins = Math.round((new Date(actual).getTime() - new Date(planned).getTime()) / 60_000);
    if (Math.abs(mins) < 1) return t("on time");
    const abs = Math.abs(mins);
    const text = abs >= 60 ? `${Math.floor(abs / 60)} h ${abs % 60 ? `${abs % 60} min` : ""}`.trim() : `${abs} min`;
    return mins > 0 ? t("{t} late", { t: text }) : t("{t} early", { t: text });
  };

  // Which gate scans this pass has (older answers without it: worked out from what is known)
  const trip: "ENTRY" | "EXIT" | "BOTH" = p.trip ?? (p.type === "ENTRY" ? "ENTRY" : p.expectedReturn ? "BOTH" : "EXIT");
  const tripLabel = trip === "ENTRY" ? t("Entry only") : trip === "EXIT" ? t("Exit only") : t("Exit and entry");

  return (
    <div className="space-y-4">
      {/* Summary: who, status, purpose and the times that matter */}
      <div className="rounded-3xl border border-orange-500/15 bg-white p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xl font-semibold leading-snug text-zinc-100 break-words">{person?.name ?? "—"}</p>
            {/* Roll / employee ID as a clear chip, with the department beside it */}
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {person?.idCode && (
                <span className="rounded-lg bg-orange-500/10 px-2.5 py-1 text-sm font-semibold tracking-wide text-orange-700 tabular-nums">{person.idCode}</span>
              )}
              {person?.department && <span className="text-sm font-medium text-zinc-400">{person.department}</span>}
              {/* Exit only / Entry only / Exit and entry */}
              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-zinc-300 ring-1 ring-inset ring-zinc-800">
                {trip !== "ENTRY" && <LogOut className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />}
                {trip !== "EXIT" && <LogIn className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />}
                {tripLabel}
              </span>
            </div>
          </div>
          <StatusBadge status={p.status} pass={p} />
        </div>
        {p.purpose && (
          <div className="mt-3 rounded-2xl bg-zinc-950 px-3.5 py-2.5">
            <p className="text-xs font-medium text-zinc-500">{t("Purpose")}</p>
            <p className="mt-0.5 text-[15px] font-medium text-zinc-100 break-words">{p.purpose}</p>
          </div>
        )}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {trip !== "ENTRY" && (
          <TimeTile
            tone="exit"
            label={t("Exit")}
            planned={p.expectedExit ? `${t("Planned")} ${clock(p.expectedExit)}` : null}
            actual={firstExit ? clock(firstExit.at) : null}
            note={firstExit ? lateBy(firstExit.at, p.expectedExit) : t("Not scanned yet")}
          />
          )}
          {/* Back in: only on a pass that comes back on the same QR (or a return was really scanned) */}
          {(trip === "BOTH" || backIn) && (firstExit || p.expectedReturn) && !firstEntry && (
            <TimeTile
              tone="entry"
              label={t("Back in")}
              planned={p.expectedReturn ? `${t("Planned")} ${clock(p.expectedReturn)}` : null}
              actual={backIn ? clock(backIn.at) : null}
              note={backIn ? lateBy(backIn.at, p.expectedReturn) : firstExit ? t("Not back yet") : null}
            />
          )}
          {(firstEntry || trip === "ENTRY") && (
            <TimeTile tone="entry" label={t("Entry")} planned={null} actual={firstEntry ? clock(firstEntry.at) : null} note={firstEntry ? null : t("Not scanned yet")} />
          )}
        </div>
      </div>

      {/* Person */}
      {person && (
        <Section title={person.kind === "STUDENT" ? t("Student") : t("Faculty")} icon={<UserRound />}>
          <Grid
            items={
              person.kind === "STUDENT"
                ? [
                    [t("Department"), person.department],
                    [t("Year"), [studyLabel(person.year, person.semester, t) || null, person.section && `${t("Sec")} ${person.section}`].filter(Boolean).join(" · ")],
                    [t("Type"), t(PERSON_TYPE[person.studentType] ?? person.studentType)],
                    [t("Hostel"), person.hostelType ? [t(HOSTEL[person.hostelType] ?? person.hostelType), person.hostelBlock, person.roomNumber && `${t("Room")} ${person.roomNumber}`].filter(Boolean).join(" · ") : null],
                    [t("Phone"), person.phone],
                    [t("Email"), person.email],
                    [t("Faculty mentor"), person.mentor],
                    [t("Warden"), person.warden],
                  ]
                : [
                    [t("Department"), person.department],
                    [t("Designation"), person.designation],
                    [t("Phone"), person.phone],
                    [t("Email"), person.email],
                  ]
            }
          />
        </Section>
      )}

      {/* Request */}
      <Section title={t("Request")} icon={<ClipboardList />}>
        <Grid
          items={[
            [t("Pass type"), p.requestType ? passTypeText(p, t) : p.passKind === "HOSTEL" ? t("Hostel pass") : p.type === "ENTRY" ? t("Entry pass") : p.endDate ? t("Outing pass") : t("Exit pass")],
            [t("Purpose"), p.purpose],
            [t("Destination"), p.destination],
            [t("Pass dates"), dates],
            // Only what adds something: days when there are some; exit / return times when no time window says it already
            [t("Number of days"), p.numberOfDays ? String(p.numberOfDays) : null],
            [t("Time window"), facultyWindowText(p)],
            [t("Expected exit"), facultyWindowText(p) ? null : dt(p.expectedExit)],
            [t("Expected return"), facultyWindowText(p) ? null : dt(p.expectedReturn)],
            [t("Remarks"), p.remarks],
            [t("Requested on"), dt(p.requestedAt)],
            [
              t("This month"),
              p.monthUsage && !p.viewerIsHolder
                ? `${t("1-Hour")}: ${p.monthUsage.permissions} · ${t("Half-Day CL")}: ${p.monthUsage.halfDays} · ${t("Full-Day CL")}: ${p.monthUsage.fullDays ?? 0} · ${t("Multi-Day CL")}: ${p.monthUsage.multiDays ?? 0} · ${t("OD")}: ${p.monthUsage.ods ?? 0}`
                : null,
            ],
          ]}
        />
        {(p.otherOpen?.length ?? 0) > 0 && (
          <div className="mt-3 space-y-1.5 border-t border-zinc-800/60 pt-3">
            <p className="text-[13px] text-zinc-500">{t("Their other open passes")}</p>
            {p.otherOpen!.map((o: any) => (
              <p key={o.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-200">
                <span className="font-semibold">{t(facultyRequestTypeLabel(o.requestType) || "Pass")}</span>
                <span className="text-zinc-400">{facultyWindowText(o) ?? (o.exitDate ? formatDateTime(o.exitDate).split(",")[0] : "")}</span>
                <StatusBadge status={o.status} by="faculty" />
              </p>
            ))}
          </div>
        )}
        {p.overstay && <OverstayBlock id={p.id} o={p.overstay} canUndo={!!p.canUndoOverstay} onDone={reload} />}
        {/* Phone numbers: the student's emergency contact and the parents' (from the student's record) */}
        {(p.contactNumber || (p.parents?.length ?? 0) > 0) && (
          <div className="mt-2 space-y-2 border-t border-zinc-800/60 pt-3">
            <p className="text-[13px] text-zinc-500">{t("Phone numbers")}</p>
            <div className="flex flex-wrap gap-2">
              {p.contactNumber && <CallChip label={t("Emergency contact")} phone={p.contactNumber} tone="red" />}
              {(p.parents ?? []).map((x: { label: string; name: string | null; phone: string }, i: number) => (
                <CallChip key={`${x.phone}-${i}`} label={t(x.label)} name={x.name} phone={x.phone} tone={x.label === "Father" ? "blue" : x.label === "Mother" ? "pink" : "teal"} />
              ))}
            </div>
          </div>
        )}
      </Section>

      {/* Approval */}
      <Section title={t("Approval")} icon={<BadgeCheck />}>
        {/* Raised by staff for the holder (Raise a pass): who, why, and no phone */}
        {p.raisedBy && (
          <div className="mb-3 flex items-start gap-3 rounded-2xl border border-violet-500/25 bg-violet-50 px-3.5 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white">
              {p.raisedBy.noPhone ? <PhoneOff className="h-4 w-4" aria-hidden="true" /> : <UserPlus className="h-4 w-4" aria-hidden="true" />}
            </span>
            <span className="min-w-0 text-sm">
              <span className="block font-semibold text-violet-900">{t("Raised by {name} ({role})", { name: p.raisedBy.name, role: t(p.raisedBy.role) })}</span>
              <span className="block text-zinc-600">
                {t(p.raisedBy.reason)}
                {p.raisedBy.note ? ` · ${p.raisedBy.note}` : ""}
              </span>
              {p.raisedBy.noPhone && <span className="mt-0.5 block font-semibold text-violet-800">{person?.kind === "FACULTY" ? t("No phone — the gate finds it by employee ID") : t("No phone — the gate finds it by roll number")}</span>}
              {p.raisedBy.at && <span className="block text-xs text-zinc-500">{dt(p.raisedBy.at)}</span>}
            </span>
          </div>
        )}
        {p.mentor && (p.mentor.status === "APPROVED" || p.mentor.status === "REJECTED" || p.mentor.status === "NO_MENTOR" || p.status === "PENDING") && (
          <p className={`mb-2 flex items-start gap-2.5 text-sm ${p.mentor.status === "APPROVED" ? "text-zinc-200" : "text-zinc-400"}`}>
            {p.mentor.status === "APPROVED" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
            ) : (
              <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            )}
            <span>
              {p.mentor.status === "APPROVED"
                ? `${t("Mentor approved")}${p.mentor.name ? ` — ${p.mentor.name}` : ""}`
                : p.mentor.status === "REJECTED"
                ? `${t("Rejected by the mentor")}${p.mentor.name ? ` — ${p.mentor.name}` : ""}`
                : p.mentor.status === "WAITING"
                ? `${t("Waiting for the mentor")}${p.mentor.name ? ` — ${p.mentor.name}` : ""}`
                : t("No mentor assigned")}
              {p.mentor.status === "APPROVED" && p.mentor.parentsInformedAt && (
                <span className="block text-xs text-zinc-500">{t("Parents informed")} · {dt(p.mentor.parentsInformedAt)}</span>
              )}
            </span>
          </p>
        )}
        {p.shortNotice && (
          <p className="mb-2 inline-block rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-400">{t("Short notice")}</p>
        )}
        {p.approvedBy.length > 0 ? (
          <ul className="space-y-2">
            {p.approvedBy.map((a, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <span className="text-sm text-zinc-200">
                  <span className="font-medium">{a.name || t(a.role)}</span>
                  {a.name && <span className="text-zinc-500"> · {t(a.role)}</span>}
                  {a.at && <span className="block text-xs text-zinc-500">{dt(a.at)}</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : p.rejectedAt || p.rejectionReason ? (
          <p className="flex items-start gap-2.5 text-sm text-red-400">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {t("Rejected")} {p.rejectedAt && <span className="text-zinc-500">· {dt(p.rejectedAt)}</span>}
              {p.rejectionReason && <span className="block text-zinc-300">{t("Reason")}: {p.rejectionReason}</span>}
            </span>
          </p>
        ) : (
          <p className="text-sm text-zinc-500">{p.cancelledAt
            ? `${t("Cancelled")} · ${dt(p.cancelledAt)}`
            : p.status === "EXPIRED"
            ? t("Expired before it was approved")
            : t("Not approved yet")}</p>
        )}
        {p.approvalMode === "BOTH" && <p className="mt-2 text-xs text-zinc-500">{t("Needs both HOD and Dean approval")}</p>}
        {p.approvalMode === "EMERGENCY" && (
          <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[13px] font-semibold text-red-700 ring-1 ring-inset ring-red-200">{t("Emergency pass")} · {t("No approval needed · HOD, Dean and Principal informed")}</p>
        )}
        {p.approvalNote && !(p.raisedBy && p.approvalNote.startsWith("Raised by")) && <p className="mt-2 text-sm text-zinc-300">{t("Note")}: {p.approvalNote}</p>}
      </Section>

      {/* Hostel outing */}
      {(p.guardianName || p.parentInformed != null || p.videoCallNumber || p.hostelInchargeDetails || p.wardenDetails || p.wardenScannedAt) && (
        <Section title={t("Outing details")} icon={<Home />}>
          <Grid
            items={[
              [t("Informed to parent / guardian"), yes(p.parentInformed)],
              [t("Video call made to"), p.videoCallNumber],
              [t("Parent / Guardian"), p.guardianName],
              [t("Relation"), p.guardianRelation],
              [t("Hostel in-charge"), p.hostelInchargeDetails],
              [t("Warden"), p.wardenDetails],
              [t("Scanned by warden"), dt(p.wardenScannedAt)],
            ]}
          />
        </Section>
      )}

      {/* Gate scans */}
      <Section title={t("Gate scans")} icon={<DoorOpen />}>
        {movements.length === 0 ? (
          <p className="text-sm text-zinc-500">{t("No gate scans recorded yet.")}</p>
        ) : (
          <ul className="space-y-3">
            {movements.map((m) => (
              <li key={m.id} className="flex items-start gap-3 rounded-2xl bg-zinc-950 p-3">
                {m.photoUrl ? (
                   
                  <ZoomablePhoto src={m.photoUrl} alt={m.type === "EXIT" ? t("Exit") : t("Entry")} className="h-20 w-20 shrink-0 rounded-xl border border-zinc-800 object-cover" />
                ) : (
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${m.type === "EXIT" ? "bg-sky-500/10 text-sky-500" : "bg-emerald-500/10 text-emerald-500"}`}>
                    {m.type === "EXIT" ? <LogOut className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
                  </span>
                )}
                <div className="min-w-0 text-sm">
                  <p className={`font-semibold ${m.type === "EXIT" ? "text-sky-500" : "text-emerald-500"}`}>{m.type === "EXIT" ? t("Exit") : t("Entry")}</p>
                  <p className="tabular-nums text-zinc-200">{dt(m.at)}</p>
                  <p className="text-xs text-zinc-500">
                    {[m.gate, m.guard && `${t("by")} ${m.guard}${m.guardEmployeeId ? ` (${m.guardEmployeeId})` : ""}`].filter(Boolean).join(" · ")}
                  </p>
                  {m.notes && <p className="mt-1 text-xs text-zinc-400">{t("Note")}: {m.notes}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* QR */}
      {p.qr && (
        <Section title={t("QR pass")} icon={<QrCode />}>
          <Grid
            items={[
              // One line for the QR's state, one for how long it is good
              [
                t("Status"),
                `${p.qr.active ? t("Active") : t("Inactive")} · ${p.qr.usedForEntry && p.qr.usedForExit ? t("Used for exit and entry") : p.qr.usedForExit ? t("Used for exit") : p.qr.usedForEntry ? t("Used for entry") : t("Not used yet")}`,
              ],
              [t("Valid until"), p.approvalMode === "EMERGENCY" || isNoExpiry(p.qr.expiresAt) ? t("No time limit") : p.qr.active ? dt(p.qr.expiresAt) : null],
            ]}
          />
        </Section>
      )}
    </div>
  );
}

/** One block of the pass: its own card, with an icon and a clear heading. */
/** "Half-Day CL · Morning (was a 1-Hour Permission)" / "1-Hour Permission · counted as 2 hours" */
function passTypeText(p: any, t: (s: string, v?: Record<string, string>) => string): string {
  const o = p.overstay && !p.overstay.undone ? p.overstay : null;
  if (o?.outcome === "FULL_DAY") return [t("Full-Day CL"), t("was a Half-Day CL")].join(" · ");
  if (o?.outcome === "HALF_DAY") {
    const session = o.session === "MORNING" ? t("Morning") : o.session === "AFTERNOON" ? t("Afternoon") : null;
    return [t("Half-Day CL"), session, t("was a 1-Hour Permission")].filter(Boolean).join(" · ");
  }
  const base = t(facultyRequestTypeLabel(p.requestType)) + (halfDayText(p, t) ? ` · ${halfDayText(p, t)}` : "");
  return o?.outcome === "TWO_HOURS" ? `${base} · ${t("counted as 2 hours")}` : base;
}

/** A 1-Hour Permission that ran over: what it became, why — and Undo for their HOD / the approver */
function OverstayBlock({ id, o, canUndo, onDone }: { id: string; o: any; canUndo: boolean; onDone: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const undone = !!o.undone;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res: any = await callGate("undoOverstay", [id, why], 20_000);
      if (res?.error) setErr(res.error);
      else onDone();
    } catch (e: any) {
      setErr(e?.message || "Could not undo. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`mt-3 rounded-2xl border px-3.5 py-3 ${undone ? "border-zinc-800/60 bg-zinc-950" : "border-amber-500/30 bg-amber-50"}`}>
      <div className="flex items-start gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white ${undone ? "bg-zinc-500" : "bg-amber-500"}`}>
          <Timer className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 text-sm">
          <span className={`block font-semibold ${undone ? "text-zinc-400 line-through" : "text-amber-900"}`}>{t(overstayTitle(o))}</span>
          {o.outcome === "TWO_HOURS" && !undone && <span className="mt-1 inline-flex rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800">{t("Counts as 2 passes")}</span>}
          <span className="mt-1 block break-words text-zinc-600">{o.reason}</span>
          {undone && (
            <span className="mt-1 block font-semibold text-zinc-300">
              {t("Undone by {name}", { name: o.undone.by || "HOD" })}
              {o.undone.reason ? ` · ${o.undone.reason}` : ""}
            </span>
          )}
        </span>
      </div>
      {canUndo && !undone && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 inline-flex h-11 items-center gap-2 rounded-full border border-amber-500/40 bg-white px-4 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-100"
        >
          <Undo2 className="h-4 w-4" aria-hidden="true" />
          {t("Undo")}
        </button>
      )}
      {canUndo && !undone && open && (
        <div className="mt-3 space-y-2">
          <label className="block text-[13px] font-semibold text-zinc-300" htmlFor={`undo-${id}`}>
            {t("Why undo? (e.g. scanned late, college work)")}
          </label>
          <textarea
            id={`undo-${id}`}
            value={why}
            onChange={(e) => setWhy(e.target.value.slice(0, 300))}
            rows={2}
            className="w-full resize-none rounded-2xl border border-zinc-800/60 bg-white px-3.5 py-2.5 text-[15px] text-zinc-100 outline-none focus:border-orange-500"
          />
          {err && <p role="alert" className="text-sm font-semibold text-red-600">{t(err)}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="h-11 flex-1 rounded-full border border-zinc-800/60 bg-white px-4 text-sm font-semibold text-zinc-300">
              {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={busy || why.trim().length < 3}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FF7A5C] to-[#FF634A] px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Undo2 className="h-4 w-4" aria-hidden="true" />}
              {t("Undo")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-2xl border border-zinc-800/80 bg-white px-4 py-3.5 [contain:content]">
      <h3 className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
        <span className="icon-tile flex h-7 w-7 items-center justify-center rounded-lg [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Label / value pairs; empty values are left out. */
/** Each kind of number in its own colour: emergency red, father blue, mother pink, guardian teal */
const CALL_TONES = {
  red: { chip: "border-red-500/45 bg-red-50 hover:bg-red-100/70", dot: "from-red-500 to-red-600", num: "text-red-700" },
  blue: { chip: "border-sky-500/45 bg-sky-50 hover:bg-sky-100/70", dot: "from-sky-500 to-blue-600", num: "text-blue-700" },
  pink: { chip: "border-pink-500/40 bg-pink-50 hover:bg-pink-100/70", dot: "from-pink-500 to-rose-600", num: "text-rose-700" },
  teal: { chip: "border-teal-500/45 bg-teal-50 hover:bg-teal-100/70", dot: "from-teal-500 to-emerald-600", num: "text-teal-700" },
} as const;

/** A phone number to tap and call: who it is, then the number */
function CallChip({ label, name, phone, tone }: { label: string; name?: string | null; phone: string; tone: keyof typeof CALL_TONES }) {
  const c = CALL_TONES[tone];
  return (
    <a
      href={`tel:${phone}`}
      title={name ? `${label} · ${name}` : label}
      className={`inline-flex min-h-10 max-w-full items-center gap-2 rounded-full border-[1.5px] py-1 pl-1 pr-3.5 text-sm font-semibold text-zinc-100 shadow-[0_6px_14px_-12px_rgba(16,24,40,0.5)] transition-colors ${c.chip}`}
    >
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] ${c.dot}`}>
        <Phone className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 break-words">{label}</span>
      <span className={`tabular-nums ${c.num}`}>{phone}</span>
    </a>
  );
}

function Grid({ items }: { items: [string, string | null | undefined | false][] }) {
  const shown = items.filter(([, v]) => v !== null && v !== undefined && v !== false && String(v).trim() !== "");
  if (shown.length === 0) return null;
  return (
    <dl className="divide-y divide-zinc-800/60">
      {shown.map(([k, v]) => (
        <div key={k} className="flex min-w-0 items-baseline justify-between gap-4 py-2">
          <dt className="shrink-0 text-[13px] text-zinc-500">{k}</dt>
          <dd className="min-w-0 break-words text-right text-sm font-medium text-zinc-100">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Planned vs actual time at the gate (exit / back in) */
function TimeTile({ tone, label, planned, actual, note }: { tone: "exit" | "entry"; label: string; planned: string | null; actual: string | null; note: string | null }) {
  const exit = tone === "exit";
  return (
    <div className={`rounded-2xl px-3.5 py-3 ${exit ? "bg-sky-500/[0.07]" : "bg-emerald-500/[0.07]"}`}>
      <p className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${exit ? "text-sky-700" : "text-emerald-700"}`}>
        {exit ? <LogOut className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-100">{actual ?? "—"}</p>
      <p className="mt-0.5 text-xs text-zinc-500">{[planned, note].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
