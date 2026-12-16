"use client";
import { Banner } from "@/components/ui/banner";
import { useSecurityLook } from "@/lib/ui/security-look";
import { ThemedSelect } from "@/components/ui/themed-select";
import { ZoomablePhoto } from "@/components/ui/zoomable-photo";
import { DateField } from "@/components/ui/date-field";
import { LoadingPill } from "@/components/ui/loading-pill";
import { useT } from "@/components/providers/language-provider";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { RegisteredBy } from "@/components/visits/registered-by";
import { BarChart3, CalendarRange, CheckCircle2, ChevronRight, FileText, Info, Loader2, LogIn, PencilLine, Phone, Plus, Trash2, UserPlus } from "lucide-react";
import { adminDeleteVisitor, adminUpdateVisitor } from "@/server/actions/outsiders";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Modal, StatusBadge } from "@/components/ui/primitives";
import { Card } from "@/components/ui/card";
import { dt, PersonCell } from "@/components/ui/data-table";
import { PagerBar } from "@/components/ui/pager-bar";
import { cn } from "@/lib/utils";
import { actionErrorMessage } from "@/lib/deployment";
import { istDateString } from "@/lib/time/ist";
import {
  addOutingNote,
} from "@/server/actions/registers";
import { formatDay, formatInstant, newClientToken } from "./format";
import { formatTime } from "@/lib/utils";
import { RegisterToolbar, useRegisterFilters } from "./toolbar";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { formatDelay } from "@/lib/passes/return-scan";
import { FactList, InOutCard, RecordHeader } from "./record-layout";
import { callGate } from "@/lib/gate-call";
import { HUB_PAGE_TOP, HubScreenHeader, HubTiles, useHubView } from "@/components/visits/hub-tiles";
import { studyLabel, yearLabel } from "@/lib/students/study";

type Move = { at: string; gate: string | null; guard: string | null; guardEmployeeId: string | null } | null;

function MoveCell({ m }: { m: Move }) {
  if (!m) return <span className="text-zinc-600">—</span>;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {formatInstant(m.at)}
      <span className="block text-[11px] text-zinc-500">
        {[m.gate, m.guard].filter(Boolean).join(" • ")}
      </span>
    </span>
  );
}

// Live-update topics (src/lib/realtime/notify.ts)
const LIVE_GATE = ["gate"];
const LIVE_VISITORS = ["visitors"];

/**
 * Loads `name` data for `key` (the filters), through the gate cache: a copy
 * seen before shows at once and is fetched again only when it changed
 * (src/lib/gate-cache.ts). `live`: topics that, when changed on the server,
 * reload quietly (the current data stays on screen until the new data
 * arrives). `reload` fetches again now.
 */
/**
 * Start loading a pass book's first screen (today, page 1) the moment its card is touched, so the
 * records arrive together with the page instead of after it. Same keys as the views below use.
 */
export function prefetchBookView(registerKey: string) {
  const today = istDateString();
  const first = `${today}||1`;
  if (registerKey === "FACULTY_BOOK")
    prefetchGateData(`faculty-book|${first}`, () => callGate("getFacultyBook", [{ date: today, q: "", page: 1 }]), LIVE_GATE);
  else if (registerKey === "STUDENT_BOOK")
    prefetchGateData(`student-book|${first}`, () => callGate("getStudentBook", [{ date: today, q: "", page: 1 }]), LIVE_GATE);
  else if (registerKey === "VISITORS")
    prefetchGateData(`visitors-book|${first}`, () => callGate("getVisitorsBook", [{ date: today, q: "", page: 1 }]), LIVE_VISITORS);
  else if (registerKey === "BOYS_HOSTEL_OUTING" || registerKey === "LADIES_HOSTEL_OUTING") {
    const hostel = registerKey === "BOYS_HOSTEL_OUTING" ? "BOYS" : "LADIES";
    prefetchGateData(`hostel-book|${hostel}|${first}`, () => callGate("getHostelOutingBook", [{ hostel, date: today, q: "", page: 1 }]), LIVE_GATE);
  }
}

function useLoader<T>(name: string, fetcher: () => Promise<any>, key: string, live: string[] = []) {
  const { data, error, loading, reload } = useGateData<any>(`${name}|${key}`, fetcher, live);
  // Another date / filter: the list shown until now stays (faded by `loading`) until the new one arrives,
  // so there is no empty flash between the two
  const [kept, setKept] = useState<T | null>(null);
  if (data && data !== kept) setKept(data as T);
  // A failed load for the new date / filter: the old list is not shown under the error as if it were this one
  return { data: ((data ?? (error ? null : kept)) ?? null) as T | null, error, loading, reload };
}

/** Card around a register list: stacked rows on phones + a table from `sm` (children render both). */
function Shell({
  loading,
  error,
  empty,
  children,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  empty: boolean;
  children: React.ReactNode;
  onRetry?: () => void;
}) {
  const t = useT();
  return (
    <>
      <LoadingPill active={loading} />
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          <span>{t(error)}</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="h-10 rounded-full bg-red-500/10 px-4 text-sm font-semibold text-red-500 hover:bg-red-500/20">
              {t("Try again")}
            </button>
          )}
        </div>
      )}
      <Card className={cn("overflow-hidden transition-opacity", loading && "opacity-60")}>
        {children}
        {empty && (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-950 text-zinc-500">
              <FileText className="h-5 w-5" />
            </span>
            <p className="text-sm text-zinc-500">{t("No records for this selection.")}</p>
          </div>
        )}
      </Card>
    </>
  );
}

/** Phone row: the tappable part of a stacked row (opens the details). */
const mobileRowBtn =
  "flex w-full min-h-[72px] items-start gap-3 px-3 py-3 sm:px-4 sm:py-3.5 text-left transition-colors hover:bg-zinc-950/70 active:bg-zinc-950";
/** Avatar tile with the first letter of the name. */
function Initial({ name }: { name?: string | null }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-base font-semibold text-orange-400 max-[419px]:hidden">
      {(name || "?").replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").charAt(0).toUpperCase() || "?"}
    </span>
  );
}
const chipCls = "inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap";
const markInBtnCls =
  "inline-flex items-center justify-center gap-2 rounded-full bg-emerald-600 font-semibold text-white transition-[background-color,transform] hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50";
const dtLabel = "text-[11px] font-medium uppercase tracking-wider text-zinc-500";
/** Phone / tablet rows: a small grey label before each value. */
function RowPairs({ pairs }: { pairs: [string, ReactNode][] }) {
  const shown = pairs.filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false);
  if (shown.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-base">
      {shown.map(([label, value]) => (
        <span key={label} className="min-w-0 break-words">
          <span className="text-sm text-zinc-500">{label}</span> <span className="font-semibold text-zinc-200">{value}</span>
        </span>
      ))}
    </span>
  );
}
/** Out (blue) / In (green) time chip for the phone / tablet rows. */
function TimeChip({ kind, time }: { kind: "out" | "in"; time: string }) {
  const t = useT();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-sm font-bold tabular-nums",
        kind === "out" ? "bg-sky-500/15 text-sky-700" : "bg-emerald-500/15 text-emerald-700"
      )}
    >
      {kind === "out" ? t("Out") : t("In")} {time}
    </span>
  );
}
const rowTitle = "min-w-0 break-words text-lg font-bold leading-snug text-zinc-100";

// ─── Form 1 — Faculty Book ────────────────────────────────────

/**
 * Late return on a pass: "Delayed return · 2 h" while still out past the planned
 * return, or "Returned 2 h late" once back. Nothing when on time. (The return
 * QR keeps working; this only marks the delay.)
 */
function DelayBadge({ delay, className }: { delay?: { minutes: number; returned: boolean } | null; className?: string }) {
  const t = useT();
  if (!delay) return null;
  return (
    <span className={cn("inline-flex w-fit items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600 whitespace-nowrap", className)}>
      {delay.returned
        ? t("Returned {time} late", { time: formatDelay(delay.minutes) })
        : t("Delayed return · {time}", { time: formatDelay(delay.minutes) })}
    </span>
  );
}

export function FacultyBookView({ canMarkIn }: { canMarkIn: boolean }) {
  const t = useT();
  const f = useRegisterFilters();
  const { data, error, loading, reload } = useLoader<any>(
    "faculty-book",
    () => callGate("getFacultyBook", [{ date: f.dateParam, q: f.q, page: f.page }]),
    `${f.dateParam}|${f.q}|${f.page}`,
    LIVE_GATE
  );
  const [selected, setSelected] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function markIn(id: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res: any = await callGate("markFacultyReturn", [id]);
      setMsg(res?.error ?? t("Return marked."));
      if (!res?.error) {
        setSelected(null);
        reload();
      }
    } catch (err) {
      setMsg(actionErrorMessage(err, t("Could not mark the return.")));
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <RegisterToolbar filters={f} searchPlaceholder="Name or employee ID" />
      {msg && <Banner tone={msg === t("Return marked.") ? "success" : "error"} onClose={() => setMsg(null)}>{msg}</Banner>}
      <Shell loading={loading} error={error} onRetry={reload} empty={!!data && data.rows.length === 0}>
        {/* Phones */}
        {data?.rows.length > 0 && (
          <ul className={cn(dt.mobileList, "xl:hidden")}>
            {data.rows.map((r: any) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r)} className={mobileRowBtn}>
                  <Initial name={r.facultyName} />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="flex items-start justify-between gap-2 min-w-0">
                      <span className={rowTitle}>{r.facultyName}</span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className={cn(chipCls, "shrink-0 bg-orange-500/10 text-orange-400")}>{t(r.requestType)}</span>
                        {r.overstay && <span className={cn(chipCls, "shrink-0 bg-amber-500/15 text-amber-800")}>{r.overstay === "TWO_HOURS" ? t("2 hours · counts as 2") : t("Was 1 hour")}</span>}
                      </span>
                    </span>
                    <RowPairs
                      pairs={[
                        [t("Designation"), r.designation],
                        [t("Department"), r.department],
                        [t("Start Date"), formatDay(r.startDate)],
                        [t("End Date"), formatDay(r.endDate) !== formatDay(r.startDate) ? formatDay(r.endDate) : null],
                      ]}
                    />
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {r.actualOut && <TimeChip kind="out" time={formatTime(r.actualOut.at)} />}
                      {r.actualIn && <TimeChip kind="in" time={formatTime(r.actualIn.at)} />}
                      <DelayBadge delay={r.delay} className="text-sm" />
                    </span>
                  </span>
                  <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                </button>
                {!r.actualIn && canMarkIn && r.canMarkIn && (
                  <div className="px-4 pb-3.5 -mt-1">
                    <button onClick={() => markIn(r.id)} disabled={busy} className={cn(markInBtnCls, "h-12 w-full text-base")}>
                      <LogIn className="h-5 w-5" /> {t("Mark In")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* Larger screens */}
        {data?.rows.length > 0 && (
          <div className={cn(dt.wrap, "hidden xl:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  {["Request Date", "Faculty Name", "Designation", "Department", "Request Type", "Start Date", "End Date", "Actual Out-Time", "Actual In-Time"].map((h) => (
                    <th key={h} className={dt.th}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id} onClick={() => setSelected(r)} className={dt.trClickable}>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.requestDate)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}><PersonCell name={r.facultyName || "—"} /></td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.designation || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.department || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>
                      <span className={cn(chipCls, "bg-orange-500/10 text-orange-400")}>{t(r.requestType)}</span>
                      {r.overstay && <span className={cn(chipCls, "ml-1.5 bg-amber-500/15 text-amber-800")}>{r.overstay === "TWO_HOURS" ? t("2 hours · counts as 2") : t("Was 1 hour")}</span>}
                    </td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.startDate)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.endDate)}</td>
                    <td className={dt.td}><MoveCell m={r.actualOut} /></td>
                    <td className={dt.td}>
                      {r.actualIn ? (
                        <MoveCell m={r.actualIn} />
                      ) : canMarkIn && r.canMarkIn ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            markIn(r.id);
                          }}
                          disabled={busy}
                          className={cn(markInBtnCls, "h-10 px-4 text-sm whitespace-nowrap")}
                        >
                          <LogIn className="h-4 w-4" /> {t("Mark In")}
                        </button>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                      <DelayBadge delay={r.delay} className="mt-1 flex" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>
      {data && <PagerBar page={f.page} pageSize={data.pageSize} total={data.total} onPageChange={f.setPage} itemLabel={t("records")} />}

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t("Faculty pass")} className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80" frosted>
        {selected && (
          <div className="space-y-5">
            <RecordHeader
              title={selected.facultyName || "—"}
              subtitle={[selected.employeeId, selected.designation, selected.department].filter(Boolean).join(" · ") || null}
              status={<StatusBadge status={selected.status} by="faculty" />}
            />
            {/* The trip: out at the gate, back in */}
            <InOutCard
              sides={[
                {
                  label: t("Out"),
                  time: selected.actualOut ? formatInstant(selected.actualOut.at) : null,
                  detail: selected.actualOut?.gate || selected.actualOut?.guard ? [selected.actualOut.gate, selected.actualOut.guard].filter(Boolean).join(" • ") : null,
                  pending: t("Not out yet"),
                  direction: "OUT",
                },
                {
                  label: t("In"),
                  time: selected.actualIn ? formatInstant(selected.actualIn.at) : null,
                  detail: selected.actualIn?.gate || selected.actualIn?.guard ? [selected.actualIn.gate, selected.actualIn.guard].filter(Boolean).join(" • ") : null,
                  pending: selected.actualOut ? t("Not back yet") : "—",
                  direction: "IN",
                },
              ]}
              footer={selected.delay ? <DelayBadge delay={selected.delay} /> : undefined}
            />
            <FactList
              title={t("Pass")}
              facts={[
                { label: t("Request Type"), value: t(selected.requestType), tone: "pill" },
                {
                  label: t("Dates"),
                  value:
                    formatDay(selected.endDate) !== formatDay(selected.startDate)
                      ? `${formatDay(selected.startDate)} – ${formatDay(selected.endDate)}`
                      : formatDay(selected.startDate),
                  tone: "key",
                },
                // Hour permissions have no days: the row is left out instead of showing 0
                ...(selected.numberOfDays ? [{ label: t("Number of Days"), value: selected.numberOfDays }] : []),
                { label: t("Approved"), value: selected.approvedAt ? `${formatInstant(selected.approvedAt)} • ${selected.approvedBy}` : null, tone: "good" },
                { label: t("Request Date"), value: formatInstant(selected.requestDate) },
                { label: t("Reason"), value: selected.reason, wide: true, tone: "key" },
                { label: t("Note"), value: selected.note, wide: true },
              ]}
            />
            <GatePhotos permissionId={selected.id} />
            {canMarkIn && selected.canMarkIn && (
              <div className="border-t border-zinc-800 pt-4">
                <button onClick={() => markIn(selected.id)} disabled={busy} className={cn(markInBtnCls, "h-14 sm:h-11 w-full sm:w-auto px-6 text-base sm:text-sm")}>
                  <LogIn className="h-5 w-5 sm:h-4 sm:w-4" /> {t("Mark In now")}
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ─── Students Book & Pass ──────────────────────────────────────

export function StudentBookView() {
  const t = useT();
  const f = useRegisterFilters();
  const { data, error, loading, reload } = useLoader<any>(
    "student-book",
    () => callGate("getStudentBook", [{ date: f.dateParam, q: f.q, page: f.page }]),
    `${f.dateParam}|${f.q}|${f.page}`,
    LIVE_GATE
  );
  const [selected, setSelected] = useState<any | null>(null);
  const passChip = (r: any) => (
    <span className={cn(chipCls, r.passType === "Entry pass" ? "bg-emerald-500/10 text-emerald-600" : "bg-sky-500/10 text-sky-500")}>{t(r.passType)}</span>
  );

  return (
    <div className="space-y-4">
      <RegisterToolbar filters={f} searchPlaceholder="Name or roll number" />
      <Shell loading={loading} error={error} onRetry={reload} empty={!!data && data.rows.length === 0}>
        {/* Phones */}
        {data?.rows.length > 0 && (
          <ul className={cn(dt.mobileList, "xl:hidden")}>
            {data.rows.map((r: any) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r)} className={mobileRowBtn}>
                  <Initial name={r.studentName} />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="flex items-start justify-between gap-2 min-w-0">
                      <span className={rowTitle}>{r.studentName}</span>
                      <span className="shrink-0">{passChip(r)}</span>
                    </span>
                    <RowPairs
                      pairs={[
                        [t("Roll Number"), r.roll],
                        [t("Department"), r.department],
                        [t("Year"), r.year],
                        [t("Date"), formatDay(r.date)],
                      ]}
                    />
                    {(r.actualOut || r.actualIn) && (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {r.actualOut && <TimeChip kind="out" time={formatTime(r.actualOut.at)} />}
                        {r.actualIn && <TimeChip kind="in" time={formatTime(r.actualIn.at)} />}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Larger screens */}
        {data?.rows.length > 0 && (
          <div className={cn(dt.wrap, "hidden xl:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  {["Request Date", "Student Name", "Roll Number", "Department", "Pass", "Date", "Actual Out-Time", "Actual In-Time"].map((h) => (
                    <th key={h} className={dt.th}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id} onClick={() => setSelected(r)} className={dt.trClickable}>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.requestDate)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}><PersonCell name={r.studentName || "—"} /></td>
                    <td className={cn(dt.td, "whitespace-nowrap font-mono")}>{r.roll || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.department || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{passChip(r)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.date)}</td>
                    <td className={dt.td}><MoveCell m={r.actualOut} /></td>
                    <td className={dt.td}><MoveCell m={r.actualIn} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>
      {data && <PagerBar page={f.page} pageSize={data.pageSize} total={data.total} onPageChange={f.setPage} itemLabel={t("records")} />}

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t("Student pass")} className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80" frosted>
        {selected && (
          <div className="space-y-5">
            <RecordHeader
              title={selected.studentName || "—"}
              subtitle={[selected.roll, selected.department, selected.year ? yearLabel(selected.year, t) : null, selected.section].filter(Boolean).join(" · ") || null}
              status={<StatusBadge status={selected.status} pass={selected} />}
            />
            <InOutCard
              sides={[
                {
                  label: t("Out"),
                  time: selected.actualOut ? formatInstant(selected.actualOut.at) : null,
                  detail: selected.actualOut?.gate || selected.actualOut?.guard ? [selected.actualOut.gate, selected.actualOut.guard].filter(Boolean).join(" • ") : null,
                  pending: selected.passType === "Entry pass" ? "—" : t("Not out yet"),
                  direction: "OUT",
                },
                {
                  label: t("In"),
                  time: selected.actualIn ? formatInstant(selected.actualIn.at) : null,
                  detail: selected.actualIn?.gate || selected.actualIn?.guard ? [selected.actualIn.gate, selected.actualIn.guard].filter(Boolean).join(" • ") : null,
                  pending: selected.passType === "Entry pass" ? t("Not in yet") : "—",
                  direction: "IN",
                },
              ]}
            />
            <FactList
              title={t("Pass")}
              facts={[
                { label: t("Pass"), value: t(selected.passType), tone: "pill" },
                { label: t("Date"), value: formatDay(selected.date) },
                { label: t("Planned time"), value: selected.plannedTime ? formatInstant(selected.plannedTime) : null, tone: "key" },
                { label: t("Approved"), value: selected.approvedAt ? `${formatInstant(selected.approvedAt)} • ${selected.approvedBy}` : null, tone: "good" },
                { label: t("Purpose"), value: selected.purpose, wide: true, tone: "key" },
                { label: t("Destination"), value: selected.destination },
                { label: t("Mobile"), value: selected.phone },
                { label: t("Request Date"), value: formatInstant(selected.requestDate) },
              ]}
            />
            <GatePhotos permissionId={selected.id} />
          </div>
        )}
      </Modal>
    </div>
  );
}

// ─── Form 2 — Visitors Book ───────────────────────────────────

export function VisitorsBookView({ canRegister, canAdminEdit = false }: { canRegister: boolean; /** Main Admin: edit / delete any visitor */ canAdminEdit?: boolean }) {
  const t = useT();
  const f = useRegisterFilters();
  const { data, error, loading, reload } = useLoader<any>(
    "visitors-book",
    () => callGate("getVisitorsBook", [{ date: f.dateParam, q: f.q, page: f.page }]),
    `${f.dateParam}|${f.q}|${f.page}`,
    LIVE_VISITORS
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsNonce, setDetailsNonce] = useState(0);
  const insideChip = <span className={cn(chipCls, "bg-amber-500/10 text-amber-400")}>{t("Inside")}</span>;
  return (
    <div className="space-y-4">
      <RegisterToolbar
        filters={f}
        searchPlaceholder="Name or phone"
        action={
          canRegister ? (
            <Link
              href="/security/visitors"
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-14 sm:h-10 px-6 rounded-full bg-orange-600 hover:bg-orange-700 active:scale-[0.98] text-white text-base sm:text-sm font-semibold whitespace-nowrap shadow-[0_6px_16px_-8px_rgba(207,62,37,0.55)] transition-[background-color,transform]"
            >
              <UserPlus className="h-5 w-5 sm:h-4 sm:w-4" /> {t("Register visitor")}
            </Link>
          ) : null
        }
      />
      <Shell loading={loading} error={error} onRetry={reload} empty={!!data && data.rows.length === 0}>
        {/* Phones */}
        {data?.rows.length > 0 && (
          <ul className={cn(dt.mobileList, "xl:hidden")}>
            {data.rows.map((r: any) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelectedId(r.id)} className={mobileRowBtn}>
                  <Initial name={r.name} />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="flex items-start justify-between gap-2 min-w-0">
                      <span className={rowTitle}>{r.name}</span>
                      {!r.outTime && <span className="shrink-0">{insideChip}</span>}
                    </span>
                    <RowPairs
                      pairs={[
                        [t("Mobile"), r.phone],
                        [t("Person to Visit"), r.personToVisit],
                        [t("Purpose"), r.purpose],
                      ]}
                    />
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {r.inTime && <TimeChip kind="in" time={formatTime(r.inTime)} />}
                      {r.outTime && <TimeChip kind="out" time={formatTime(r.outTime)} />}
                    </span>
                  </span>
                  <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Larger screens */}
        {data?.rows.length > 0 && (
          <div className={cn(dt.wrap, "hidden xl:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  {["Visitor Name", "Address", "Mobile", "Person to Visit", "Purpose", "Department", "Date", "In-Time", "Out-Time", "Remarks", "Recorded by"].map((h) => (
                    <th key={h} className={dt.th}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id} onClick={() => setSelectedId(r.id)} className={dt.trClickable}>
                    <td className={cn(dt.td, "whitespace-nowrap")}><PersonCell name={r.name || "—"} /></td>
                    <td className={cn(dt.td, "whitespace-nowrap max-w-[200px] truncate")}>{r.address || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{r.phone}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.personToVisit || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap max-w-[200px] truncate")}>{r.purpose}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.department || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.inTime)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{r.inTime ? formatTime(r.inTime) : "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{r.outTime ? formatInstant(r.outTime) : insideChip}</td>
                    <td className={cn(dt.tdMuted, "whitespace-nowrap max-w-[200px] truncate")}>{r.remarks || "—"}</td>
                    <td className={cn(dt.tdMuted, "whitespace-nowrap")}>{r.recordedByName || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>
      {data && <PagerBar page={f.page} pageSize={data.pageSize} total={data.total} onPageChange={f.setPage} itemLabel={t("records")} />}

      <Modal open={!!selectedId} onClose={() => setSelectedId(null)} title={t("Visitor Details")} className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80" frosted>
        {selectedId && (
          <VisitorDetails
            key={`${selectedId}-${detailsNonce}`}
            id={selectedId}
            canAdminEdit={canAdminEdit}
            onChanged={(deleted) => {
              reload();
              if (deleted) setSelectedId(null);
              else setDetailsNonce((n) => n + 1);
            }}
          />
        )}
      </Modal>
    </div>
  );
}

export function VisitorDetails({
  id,
  canAdminEdit = false,
  onChanged,
}: {
  id: string;
  canAdminEdit?: boolean;
  /** After an admin edit (false) or delete (true) */
  onChanged?: (deleted: boolean) => void;
}) {
  const t = useT();
  const { data, error, loading } = useLoader<any>("visitor", () => callGate("getVisitorDetails", [id]), id);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  if (error) return <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>;
  if (loading || !data) return <p className="py-8 text-center text-sm text-zinc-500">{t("Loading…")}</p>;
  const v = data.visitor;
  const category: Record<string, string> = { GUEST: t("Guest / Visitor"), PARENT: t("Parent / Guardian"), VENDOR: t("Vendor / Delivery"), WORKER: t("Worker / Staff") };
  return (
    <div className="space-y-5">
      {/* Who: photo, name, kind of visitor, inside or left, call */}
      <div className="flex items-start gap-4">
        {v.photoUrl ? (
          <a href={v.photoUrl} target="_blank" rel="noreferrer" className="shrink-0" aria-label={t("Open photo")}>
            <ZoomablePhoto src={v.photoUrl} alt={`Photo of ${v.name}`} className="h-24 w-24 sm:h-28 sm:w-28 rounded-2xl object-cover border border-zinc-800" />
          </a>
        ) : (
          <span className="flex h-24 w-24 sm:h-28 sm:w-28 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-3xl font-semibold text-orange-500">
            {String(v.name || "?").charAt(0)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold leading-snug text-zinc-100 break-words">{v.name || "—"}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-orange-500/10 px-2.5 py-0.5 text-xs font-semibold text-orange-500">
              {category[v.category] ?? v.category}
            </span>
            <StatusBadge status={v.status} pass={v} />
          </div>
          {v.phone && (
            <a
              href={`tel:${v.phone}`}
              className="mt-2.5 inline-flex h-10 items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950 px-4 text-sm font-medium text-zinc-100 hover:border-orange-500/40"
            >
              <Phone className="h-4 w-4 text-orange-500" />
              <span className="tabular-nums">{v.phone}</span>
            </a>
          )}
        </div>
      </div>

      {/* When: came in, left */}
      <InOutCard
        sides={[
          { label: t("In"), time: v.inTime ? formatInstant(v.inTime) : null, detail: v.gate || null, direction: "IN" },
          { label: t("Out"), time: v.outTime ? formatInstant(v.outTime) : null, pending: t("Still inside"), direction: "OUT" },
        ]}
      />

      {/* Why: who they came for */}
      <FactList
        title={t("Visit")}
        facts={[
          { label: t("Person to Visit"), value: v.personToVisit, tone: "key" },
          { label: t("Department"), value: v.department },
          { label: t("Purpose of Visit"), value: v.purpose, wide: true, tone: "key" },
          { label: t("Vehicle Number"), value: v.vehicleNumber },
          { label: t("Remarks"), value: v.remarks, wide: true },
        ]}
      />
      <FactList title={t("Visitor")} facts={[{ label: t("Address"), value: v.address, wide: true }]} />

      {/* Who wrote it down */}
      <RegisteredBy name={v.recordedByName} at={v.createdAt ? formatInstant(v.createdAt) : null} />
      {canAdminEdit && (
        <div className="flex flex-col gap-2 border-t border-zinc-800 pt-4 sm:flex-row">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex h-12 sm:h-11 items-center justify-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-5 text-sm font-medium text-zinc-200 hover:bg-zinc-950"
          >
            <PencilLine className="h-4 w-4 text-orange-400" /> {t("Edit")}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={deleting}
            className="inline-flex h-12 sm:h-11 items-center justify-center gap-2 rounded-full border border-red-500/30 px-5 text-sm font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-60"
          >
            {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} {t("Delete")}
          </button>
        </div>
      )}
      {deleteError && (
        <p role="alert" className="flex items-start gap-2 rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          <span className="min-w-0 flex-1">{deleteError}</span>
          <button type="button" onClick={() => setDeleteError(null)} className="shrink-0 px-2 text-xs font-semibold hover:underline">
            OK
          </button>
        </p>
      )}
      <Modal open={editing} onClose={() => setEditing(false)} title={t("Edit visitor")} className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80">
        {editing && (
          <AdminVisitorForm
            visitor={v}
            onSaved={() => {
              setEditing(false);
              onChanged?.(false);
            }}
          />
        )}
      </Modal>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t("Delete this visitor record?")}
        description={t("The record is removed permanently and cannot be recovered.")}
        confirmText={t("Delete")}
        variant="danger"
        onConfirm={async () => {
          setConfirmDelete(false);
          if (deleting) return;
          setDeleting(true);
          setDeleteError(null);
          const res: any = await adminDeleteVisitor(v.id).catch(() => ({ error: "Could not save. Please try again." }));
          setDeleting(false);
          if (res?.error) setDeleteError(t(res.error));
          else onChanged?.(true);
        }}
      />
    </div>
  );
}

/** "…Z" instant → "YYYY-MM-DDTHH:mm" in India time (for a date-time box) */
const toIstInput = (iso?: string | null) => (iso ? new Date(new Date(iso).getTime() + 19_800_000).toISOString().slice(0, 16) : "");

/** Main Admin: correct every detail of a visitor record, including the times. */
function AdminVisitorForm({ visitor, onSaved }: { visitor: any; onSaved: () => void }) {
  const t = useT();
  const [form, setForm] = useState(() => ({
    name: visitor.name ?? "",
    phone: visitor.phone ?? "",
    category: visitor.category ?? "GUEST",
    purpose: visitor.purpose ?? "",
    visitingStudent: visitor.personToVisit ?? "",
    department: visitor.department ?? "",
    address: visitor.address ?? "",
    vehicleNumber: visitor.vehicleNumber ?? "",
    gate: visitor.gate ?? "",
    remarks: visitor.remarks ?? "",
    entryTime: toIstInput(visitor.inTime),
    exitTime: toIstInput(visitor.outTime),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((s) => ({ ...s, [k]: e.target.value }));
  const box =
    "h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 [color-scheme:light] outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10";
  const label = "field-label block space-y-1.5 text-sm font-medium text-zinc-200";
  return (
    <form data-look="clear"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const res: any = await adminUpdateVisitor(visitor.id, form);
          if (res?.error) setError(t(res.error));
          else onSaved();
        } catch (err) {
          setError(actionErrorMessage(err, t("Could not save. Please try again.")));
        }
        setBusy(false);
      }}
      className="space-y-4"
    >
      {error && <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={label}><span className="block">{t("Visitor Name")} *</span><input required value={form.name} onChange={set("name")} className={box} /></label>
        <label className={label}><span className="block">{t("Mobile Number")} *</span><input required inputMode="tel" value={form.phone} onChange={set("phone")} className={box} /></label>
        <label className={label}>
          <span className="block">{t("Category")} *</span>
          <ThemedSelect value={form.category} onChange={set("category")} className={box}>
            <option value="GUEST">{t("Guest / Visitor")}</option>
            <option value="PARENT">{t("Parent / Guardian")}</option>
            <option value="VENDOR">{t("Vendor / Delivery")}</option>
            <option value="WORKER">{t("Worker / Staff")}</option>
          </ThemedSelect>
        </label>
        <label className={label}><span className="block">{t("Vehicle Number")}</span><input value={form.vehicleNumber} onChange={set("vehicleNumber")} className={box} /></label>
        <label className={`${label} sm:col-span-2`}><span className="block">{t("Purpose of Visit")} *</span><input required value={form.purpose} onChange={set("purpose")} className={box} /></label>
        <label className={label}><span className="block">{t("Person to Visit")}</span><input value={form.visitingStudent} onChange={set("visitingStudent")} className={box} /></label>
        <label className={label}><span className="block">{t("Department")}</span><input value={form.department} onChange={set("department")} className={box} /></label>
        <label className={label}><span className="block">{t("Address")}</span><input value={form.address} onChange={set("address")} className={box} /></label>
        <label className={label}><span className="block">{t("Gate")}</span><input value={form.gate} onChange={set("gate")} className={box} /></label>
        <label className={label}><span className="block">{t("Actual In-Time")} *</span><input required type="datetime-local" value={form.entryTime} onChange={set("entryTime")} className={box} /></label>
        <label className={label}>
          <span className="block">{t("Actual Out-Time")}</span>
          <input type="datetime-local" value={form.exitTime} min={form.entryTime} onChange={set("exitTime")} className={box} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          <span className="block">{t("Remarks")}</span>
          <textarea value={form.remarks} onChange={set("remarks")} rows={2} className="flex min-h-[72px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-base sm:text-sm text-zinc-100 outline-none focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10" />
        </label>
      </div>
      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-orange-600 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} {busy ? t("Saving…") : t("Save changes")}
      </button>
    </form>
  );
}

export function DetailGrid({ items }: { items: [string, unknown][] }) {
  const t = useT();
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className={dtLabel}>{t(k)}</dt>
          <dd className="mt-0.5 text-zinc-200 break-words">{(v as any) || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Gate photos for a pass (exit / entry), loaded when the details open. */
function GatePhotos({ permissionId }: { permissionId: string }) {
  const t = useT();
  const { data } = useLoader<any>("pass-photos", () => callGate("getPassGatePhotos", [permissionId]), permissionId);
  if (!data?.photos?.length) return null;
  return (
    <div className="sm:col-span-2">
      <p className={cn(dtLabel, "mb-2")}>{t("Gate photos")}</p>
      <div className="flex flex-wrap gap-3">
        {data.photos.map((p: any) => (
          <figure key={p.at} className="space-y-1.5">
            <ZoomablePhoto src={p.url} alt={`${p.type === "EXIT" ? "Exit" : "Entry"} photo`} className="h-32 w-32 rounded-2xl object-cover border border-zinc-800" />
            <figcaption className="text-[11px] text-zinc-500 tabular-nums">
              {p.type === "EXIT" ? t("Exit") : t("Entry")} • {formatInstant(p.at)}
            </figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

// ─── Forms 12 & 13 — Hostel outing books ──────────────────────

export function HostelOutingView({ hostel }: { hostel: "BOYS" | "LADIES" }) {
  const t = useT();
  const f = useRegisterFilters();
  const { data, error, loading, reload } = useLoader<any>(
    "hostel-book",
    () => callGate("getHostelOutingBook", [{ hostel, date: f.dateParam, q: f.q, page: f.page }]),
    `${hostel}|${f.dateParam}|${f.q}|${f.page}`,
    LIVE_GATE
  );
  const [selected, setSelected] = useState<any | null>(null);

  return (
    <div className="space-y-4">
      <RegisterToolbar filters={f} searchPlaceholder="Name or roll number" />
      {data?.unassignedHostellers > 0 && (
        <p className="rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-xs text-amber-400">
          {t("{n} hosteller(s) have no Boys / Ladies hostel set in their profile and are not listed here. Set it in Admin → Users.", { n: data.unassignedHostellers })}
        </p>
      )}
      <Shell loading={loading} error={error} onRetry={reload} empty={!!data && data.rows.length === 0}>
        {/* Phones */}
        {data?.rows.length > 0 && (
          <ul className={cn(dt.mobileList, "xl:hidden")}>
            {data.rows.map((r: any) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r)} className={mobileRowBtn}>
                  <Initial name={r.studentName} />
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="flex items-start justify-between gap-2 min-w-0">
                      <span className={rowTitle}>{r.studentName}</span>
                      <span className={cn(dt.chip, "shrink-0")}>{r.roll}</span>
                    </span>
                    <RowPairs
                      pairs={[
                        [t("Room"), r.room],
                        [t("Outing Purpose"), r.purpose],
                        [t("Date"), formatDay(r.requestedFrom)],
                      ]}
                    />
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {r.actualOut ? <TimeChip kind="out" time={formatTime(r.actualOut.at)} /> : <span className="text-sm font-semibold text-zinc-500">{t("Not yet out")}</span>}
                      {r.actualReturn ? (
                        <TimeChip kind="in" time={formatTime(r.actualReturn.at)} />
                      ) : r.actualOut ? (
                        <span className="text-sm font-semibold text-amber-600">{t("Not returned")}</span>
                      ) : null}
                      <DelayBadge delay={r.delay} className="text-sm" />
                    </span>
                  </span>
                  <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Larger screens */}
        {data?.rows.length > 0 && (
          <div className={cn(dt.wrap, "hidden xl:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  {["Student Name", "Roll Number", "Room", "Mobile", "Parent / Guardian", "Outing Purpose", "Date", "Out Time", "Return Date & Time", "Remarks"].map((h) => (
                    <th key={h} className={dt.th}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id} onClick={() => setSelected(r)} className={dt.trClickable}>
                    <td className={cn(dt.td, "whitespace-nowrap")}><PersonCell name={r.studentName || "—"} /></td>
                    <td className={cn(dt.td, "whitespace-nowrap")}><span className={dt.chip}>{r.roll}</span></td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.room || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{r.mobile || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap")}>{r.guardianName || "—"}</td>
                    <td className={cn(dt.td, "whitespace-nowrap max-w-[200px] truncate")}>{r.purpose}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{formatDay(r.requestedFrom)}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>{r.actualOut ? formatTime(r.actualOut.at) : <span className="text-zinc-600">{t("Not yet out")}</span>}</td>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums")}>
                      {r.actualReturn ? (
                        formatInstant(r.actualReturn.at)
                      ) : r.actualOut ? (
                        <span className={cn(chipCls, "bg-amber-500/10 text-amber-400")}>{t("Not returned")}</span>
                      ) : (
                        "—"
                      )}
                      <DelayBadge delay={r.delay} className="mt-1 flex" />
                    </td>
                    <td className={cn(dt.tdMuted, "whitespace-nowrap max-w-[200px] truncate")}>{r.remarks || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>
      {data && <PagerBar page={f.page} pageSize={data.pageSize} total={data.total} onPageChange={f.setPage} itemLabel={t("records")} />}

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t("Outing pass")} className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80" frosted>
        {selected && (
          <div className="space-y-5">
            <RecordHeader
              title={selected.studentName || "—"}
              subtitle={[
                selected.roll,
                selected.branch,
                selected.room && `${t("Room")} ${selected.room}${selected.hostelBlock ? ` • ${t("Block")} ${selected.hostelBlock}` : ""}`,
              ]
                .filter(Boolean)
                .join(" · ") || null}
              status={<StatusBadge status={selected.status} pass={selected} />}
            />
            {/* The trip: planned times under the actual ones */}
            <InOutCard
              sides={[
                {
                  label: t("Out"),
                  time: selected.actualOut ? formatInstant(selected.actualOut.at) : null,
                  detail: [selected.actualOut?.gate || selected.actualOut?.guard ? [selected.actualOut.gate, selected.actualOut.guard].filter(Boolean).join(" • ") : null, selected.plannedOut ? `${t("Planned")}: ${formatInstant(selected.plannedOut)}` : null].filter(Boolean).join(" · ") || null,
                  pending: t("Not out yet"),
                  direction: "OUT",
                },
                {
                  label: t("Back"),
                  time: selected.actualReturn ? formatInstant(selected.actualReturn.at) : null,
                  detail: [selected.actualReturn?.gate || selected.actualReturn?.guard ? [selected.actualReturn.gate, selected.actualReturn.guard].filter(Boolean).join(" • ") : null, selected.plannedIn ? `${t("Planned")}: ${formatInstant(selected.plannedIn)}` : null].filter(Boolean).join(" · ") || null,
                  pending: selected.actualOut ? t("Not back yet") : "—",
                  direction: "IN",
                },
              ]}
              footer={selected.delay ? <DelayBadge delay={selected.delay} /> : undefined}
            />
            <FactList
              title={t("Outing")}
              facts={[
                { label: t("Purpose"), value: selected.purpose, wide: true, tone: "key" },
                { label: t("Destination"), value: selected.destination },
                {
                  label: t("Dates"),
                  value:
                    formatDay(selected.requestedTo) !== formatDay(selected.requestedFrom)
                      ? `${formatDay(selected.requestedFrom)} – ${formatDay(selected.requestedTo)}`
                      : formatDay(selected.requestedFrom),
                  tone: "key",
                },
                { label: t("Mobile"), value: selected.mobile },
                { label: t("Year"), value: studyLabel(selected.year, selected.semester, t) || null },
              ]}
            />
            <FactList
              title={t("Parent / guardian")}
              facts={[
                { label: t("Informed to Parent / Guardian"), value: selected.parentInformed === true ? t("Yes") : selected.parentInformed === false ? t("No") : null, tone: selected.parentInformed === true ? "good" : "warn" },
                { label: t("Parent / Guardian"), value: [selected.guardianName, selected.guardianRelation && `(${selected.guardianRelation})`].filter(Boolean).join(" ") || null },
                { label: t("Video Call Made to"), value: selected.videoCallNumber },
                { label: t("Hostel In-charge"), value: selected.hostelInchargeDetails },
                { label: t("Warden"), value: selected.wardenDetails },
                { label: t("Remarks"), value: selected.remarks, wide: true },
              ]}
            />
            <GatePhotos permissionId={selected.id} />
          </div>
        )}
      </Modal>
    </div>
  );
}

// ─── Form 16 — Home outing passbook ───────────────────────────

const OUTING_VIEWS = ["info", "counts"] as const;
const dayShift = (days: number) => istDateString(new Date(Date.now() + days * 86_400_000));
const outingDateCls =
  "h-12 sm:h-10 w-full sm:w-auto rounded-full border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 [color-scheme:light] outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10";
type DateRange = { from: string; to: string };

/** From / To boxes (To may be limited to today) */
function RangeFields({ range, onChange, maxTo }: { range: DateRange; onChange: (r: DateRange) => void; maxTo?: string }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
      <label className="flex flex-col gap-1 text-xs font-medium text-zinc-500 sm:flex-row sm:items-center sm:gap-2 sm:text-sm min-w-0">
        {t("From")}
        <DateField value={range.from} max={range.to} onChange={(e) => e.target.value && onChange({ ...range, from: e.target.value })} className={outingDateCls} />
      </label>
      <label className="flex flex-col gap-1 text-xs font-medium text-zinc-500 sm:flex-row sm:items-center sm:gap-2 sm:text-sm min-w-0">
        {t("To")}
        <DateField value={range.to} min={range.from} max={maxTo} onChange={(e) => e.target.value && onChange({ ...range, to: e.target.value })} className={outingDateCls} />
      </label>
    </div>
  );
}

/**
 * Home outing passbook: two big buttons, Information (notes for dates) and
 * Counts (pass totals for picked dates). The open screen is in the address
 * (?view=), so coming back to the book reopens it.
 */
export function HomeOutingSummaryView({ header, title }: { header?: React.ReactNode; title?: string }) {
  const t = useT();
  const { view, go, back } = useHubView(OUTING_VIEWS);
  const today = istDateString();
  // Kept while moving between the screens
  const [countsRange, setCountsRange] = useState<DateRange>(() => ({ from: dayShift(-13), to: today }));
  // Information: all dates (null) or only notes touching the chosen dates; 20 per page
  const [infoRange, setInfoRange] = useState<DateRange | null>(null);
  const [infoPage, setInfoPage] = useState(1);
  const infoNotes = useLoader<any>(
    "outing-notes-page",
    () => callGate("listOutingNotesPage", [{ ...(infoRange ?? {}), page: infoPage }]),
    `${infoRange?.from ?? ""}|${infoRange?.to ?? ""}|${infoPage}`
  );
  const infoCount: number | null = infoNotes.data ? infoNotes.data.total ?? 0 : null;

  if (view === "hub") {
    return (
      <div className="space-y-5">
        {header}
        <HubTiles
          tiles={[
            { key: "info", icon: Info, title: t("Information"), hint: t("Notes by date"), count: infoCount, onClick: () => go("info") },
            { key: "counts", icon: BarChart3, title: t("Counts"), hint: t("Totals by date"), onClick: () => go("counts") },
          ]}
        />
      </div>
    );
  }

  return (
    <div className={cn("space-y-5", HUB_PAGE_TOP)}>
      <HubScreenHeader
        onBack={back}
        title={view === "counts" ? t("Counts") : t("Information")}
        subtitle={title}
        count={view === "info" ? infoCount : null}
        busy={view === "info" && infoNotes.loading && !!infoNotes.data}
      />
      {view === "counts" ? (
        <OutingCounts range={countsRange} onRange={setCountsRange} />
      ) : (
        <OutingInfo
          range={infoRange}
          onRange={(r) => {
            setInfoRange(r);
            setInfoPage(1);
          }}
          page={infoPage}
          onPage={setInfoPage}
          state={infoNotes}
          onOpenCounts={(n) => {
            setCountsRange({ from: n.from, to: n.to < today ? n.to : today });
            go("counts");
          }}
        />
      )}
    </div>
  );
}

/** Date chips: Security's bold ones, or the portal's premium ones (coral when chosen) */
function chipClass(security: boolean, on: boolean, big = false) {
  if (security)
    return cn(
      big ? "inline-flex h-12 items-center gap-2 rounded-full border-[1.5px] px-4 text-base font-semibold transition-colors" : "inline-flex h-11 sm:h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors",
      on ? "border-sky-600 bg-sky-600 text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.7)]" : "border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15"
    );
  return cn(
    "inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-[background-color,border-color,color,box-shadow] duration-150",
    on
      ? "border-transparent bg-gradient-to-b bg-origin-border from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_20px_-12px_rgba(207,62,37,0.7)]"
      : "border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40 hover:text-orange-600"
  );
}

/** Counts: pass totals for the picked dates, day by day (a day opens its passes). */
function OutingCounts({ range, onRange }: { range: DateRange; onRange: (r: DateRange) => void }) {
  const t = useT();
  const security = useSecurityLook();
  const today = istDateString();
  const { from, to } = range;
  const { data, error, loading, reload } = useLoader<any>("outing-summary", () => callGate("getHomeOutingSummary", [{ from, to }]), `${from}|${to}`, LIVE_GATE);
  // Days with info get a chip (the notes are read here, added on Information)
  const notesState = useLoader<any>("outing-notes", () => callGate("listOutingNotes", [{ from, to }]), `${from}|${to}`);
  const notes: OutingNote[] = notesState.data?.notes ?? [];
  const notesOn = (date: string) => notes.filter((n) => n.from <= date && n.to >= date);
  // 14 days per page (a range can be up to 62 days)
  const DAYS_PER_PAGE = 14;
  const [page, setPage] = useState(1);
  const [rangeKey, setRangeKey] = useState(`${from}|${to}`);
  if (rangeKey !== `${from}|${to}`) {
    setRangeKey(`${from}|${to}`);
    setPage(1);
  }
  const [day, setDay] = useState<string | null>(null);
  const days: any[] = data?.days ?? [];
  const pageDays = days.slice((page - 1) * DAYS_PER_PAGE, page * DAYS_PER_PAGE);

  const cols = [
    ["boysPasses", "Boys passes"],
    ["boysOut", "Boys out"],
    ["ladiesPasses", "Girls passes"],
    ["ladiesOut", "Girls out"],
    ["facultyPasses", "Faculty passes"],
    ["facultyOut", "Faculty out"],
  ] as const;

  const quick: { label: string; r: DateRange }[] = [
    { label: "Today", r: { from: today, to: today } },
    { label: "Last 7 days", r: { from: dayShift(-6), to: today } },
    { label: "This month", r: { from: today.slice(0, 8) + "01", to: today } },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {quick.map((q) => {
          const on = q.r.from === from && q.r.to === to;
          return (
            <button
              key={q.label}
              type="button"
              aria-pressed={on}
              onClick={() => onRange(q.r)}
              className={
                security
                  ? cn(
                      "inline-flex h-11 sm:h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors",
                      on ? "border-orange-600 bg-orange-600 text-white" : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                    )
                  : chipClass(false, on)
              }
            >
              {t(q.label)}
            </button>
          );
        })}
      </div>
      <RangeFields range={range} onChange={onRange} maxTo={today} />
      {/* Totals for the whole selected range: first thing under the dates */}
      {data && data.days.length > 0 && (
        <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900 px-4 py-4 sm:px-5 shadow-card">
          <p className="text-sm font-semibold text-zinc-100">{t("Total")}</p>
          <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-3 sm:grid-cols-6">
            {cols.map(([k, label]) => (
              <div key={k} className="min-w-0 rounded-2xl bg-zinc-950 px-3 py-2.5">
                <p className="truncate text-[11px] text-zinc-500">{t(label)}</p>
                <p className={cn("text-xl font-semibold tabular-nums", data.totals[k] ? "text-orange-500" : "text-zinc-600")}>{data.totals[k]}</p>
              </div>
            ))}
          </div>
        </div>
      )}


      <Shell loading={loading} error={error} onRetry={reload} empty={!!data && days.length === 0}>
        {/* Phones */}
        {data && days.length > 0 && (
          <div className="lg:hidden">
            <ul className={dt.mobileList}>
              {pageDays.map((d: any) => (
                <li key={d.date}>
                  <button type="button" onClick={() => setDay(d.date)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-950/70 active:bg-zinc-950">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-base font-medium text-zinc-100 tabular-nums">
                        {formatDay(`${d.date}T00:00:00+05:30`)}
                        {notesOn(d.date).length > 0 && infoChip}
                      </span>
                      <span className="mt-2 grid grid-cols-3 gap-x-3 gap-y-2">
                        {cols.map(([k, label]) => (
                          <span key={k} className="min-w-0">
                            <span className="block truncate text-[11px] text-zinc-500">{t(label)}</span>
                            <span className={cn("block text-base font-medium tabular-nums", d[k] ? "text-zinc-100" : "text-zinc-600")}>{d[k]}</span>
                          </span>
                        ))}
                      </span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Larger screens */}
        {data && days.length > 0 && (
          <div className={cn(dt.wrap, "hidden lg:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  <th className={dt.th}>{t("Date")}</th>
                  {cols.map(([, label]) => (
                    <th key={label} className={dt.thRight}>{t(label)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageDays.map((d: any) => (
                  <tr key={d.date} onClick={() => setDay(d.date)} className={dt.trClickable}>
                    <td className={cn(dt.td, "whitespace-nowrap tabular-nums font-medium text-zinc-100")}>
                      <span className="inline-flex items-center gap-2">
                        {formatDay(`${d.date}T00:00:00+05:30`)}
                        {notesOn(d.date).length > 0 && infoChip}
                      </span>
                    </td>
                    {cols.map(([k]) => (
                      <td key={k} className={cn(dt.td, "text-right tabular-nums", d[k] ? "text-zinc-100" : "text-zinc-600")}>{d[k]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Shell>

      {data && <PagerBar page={page} pageSize={DAYS_PER_PAGE} total={days.length} onPageChange={setPage} itemLabel={t("days")} />}

      <Modal open={!!day} onClose={() => setDay(null)} title={day ? t("Passes on {date}", { date: formatDay(`${day}T00:00:00+05:30`) }) : ""} className="max-w-2xl">
        {day && (
          <div className="space-y-5">
            {notesOn(day).length > 0 && (
              <ul className="space-y-2">
                {notesOn(day).map((n) => (
                  <NoteItem key={n.id} note={n} />
                ))}
              </ul>
            )}
            <DayDetails date={day} />
          </div>
        )}
      </Modal>

    </div>
  );
}

/** Information: every note, newest first, 20 per page (or only the chosen dates); a row opens the full note. */
function OutingInfo({
  range,
  onRange,
  page,
  onPage,
  state,
  onOpenCounts,
}: {
  range: DateRange | null;
  onRange: (r: DateRange | null) => void;
  page: number;
  onPage: (p: number) => void;
  state: { data: any; error: string | null; loading: boolean; reload: () => void };
  onOpenCounts: (n: OutingNote) => void;
}) {
  const t = useT();
  const security = useSecurityLook();
  const today = istDateString();
  const notes: OutingNote[] = state.data?.notes ?? [];
  const total: number = state.data?.total ?? 0;
  const [addingNote, setAddingNote] = useState(false);
  const [open, setOpen] = useState<OutingNote | null>(null);
  const day = (d: string) => formatDay(`${d}T00:00:00+05:30`);
  const dates = (n: OutingNote) => (n.from === n.to ? day(n.from) : `${day(n.from)} – ${day(n.to)}`);

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setAddingNote(true)}
        className={
          security
            ? "flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-orange-600 px-4 text-base font-semibold text-white shadow-card transition-[background-color,transform] hover:bg-orange-700 active:scale-[0.98]"
            : "inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-12px_rgba(207,62,37,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] sm:w-auto"
        }
      >
        <Plus className="h-5 w-5" /> {t("Add info")}
      </button>

      {/* All dates, or only the chosen dates (up to today) */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={!range}
          onClick={() => onRange(null)}
          className={chipClass(security, !range, true)}
        >
          {!range ? <CheckCircle2 className={security ? "h-5 w-5 shrink-0" : "h-4 w-4 shrink-0"} aria-hidden="true" /> : <CalendarRange className={security ? "h-5 w-5 shrink-0" : "h-4 w-4 shrink-0"} aria-hidden="true" />}
          {t("All dates")}
        </button>
        <button
          type="button"
          aria-pressed={!!range}
          onClick={() => !range && onRange({ from: dayShift(-6), to: today })}
          className={chipClass(security, !!range)}
        >
          {t("Pick dates")}
        </button>
      </div>
      {range && <RangeFields range={range} onChange={onRange} maxTo={today} />}

      <Shell loading={state.loading} error={state.error} onRetry={state.reload} empty={!!state.data && notes.length === 0}>
        {notes.length > 0 && (
          <ul className={dt.mobileList}>
            {notes.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => setOpen(n)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-950/70 active:bg-zinc-950">
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-orange-500 tabular-nums">{dates(n)}</span>
                    <span className="mt-0.5 block truncate text-base text-zinc-100">{n.note}</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Shell>
      {state.data && <PagerBar page={page} pageSize={state.data.pageSize ?? 20} total={total} onPageChange={onPage} itemLabel={t("notes")} />}

      {/* The full note */}
      <Modal open={!!open} onClose={() => setOpen(null)} title={t("Information")} className="max-w-lg">
        {open && (
          <div className="space-y-4">
            <p className="text-sm font-semibold text-orange-500 tabular-nums">{dates(open)}</p>
            <p className="whitespace-pre-wrap break-words text-base text-zinc-100">{open.note}</p>
            <p className="text-xs text-zinc-500">
              {open.by} · {formatInstant(open.createdAt)}
            </p>
            {open.from <= today && (
              <button
                type="button"
                onClick={() => {
                  const n = open;
                  setOpen(null);
                  onOpenCounts(n);
                }}
                className="flex h-12 w-full items-center justify-center gap-1 rounded-2xl border border-orange-500/30 bg-zinc-900 text-sm font-semibold text-orange-500 transition-colors hover:bg-orange-500/10"
              >
                {t("See counts")} <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </Modal>

      <Modal open={addingNote} onClose={() => setAddingNote(false)} title={t("Add info")} className="max-w-lg">
        {addingNote && (
          <AddNoteForm
            onSaved={() => {
              setAddingNote(false);
              state.reload();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

type OutingNote = { id: string; from: string; to: string; note: string; by: string; createdAt: string; canDelete: boolean };

function InfoChip() {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/10 px-2 py-0.5 text-[11px] font-semibold text-orange-400">
      <Info className="h-3 w-3" /> {t("Info")}
    </span>
  );
}
const infoChip = <InfoChip />;

/** One information note: its dates, the text and who wrote it. */
function NoteItem({ note }: { note: OutingNote }) {
  const day = (d: string) => formatDay(`${d}T00:00:00+05:30`);
  return (
    <li className="flex items-start gap-3 rounded-2xl border border-orange-500/15 bg-orange-500/5 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-orange-400 tabular-nums">
          {note.from === note.to ? day(note.from) : `${day(note.from)} – ${day(note.to)}`}
        </p>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-zinc-100">{note.note}</p>
        <p className="mt-1 text-[11px] text-zinc-500">
          {note.by} · {formatInstant(note.createdAt)}
        </p>
      </div>
    </li>
  );
}

/** Information for one date, or a set of dates (From – To). */
function AddNoteForm({ onSaved }: { onSaved: () => void }) {
  const t = useT();
  const today = istDateString();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token] = useState(newClientToken);
  const inputCls =
    "h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 [color-scheme:light] outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10";
  return (
    <form data-look="clear"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const res: any = await addOutingNote({ from, to, note }, token);
          if (res?.error) setError(t(res.error));
          else onSaved();
        } catch (err) {
          setError(actionErrorMessage(err, t("Could not save. Please try again.")));
        }
        setBusy(false);
      }}
      className="space-y-4"
    >
      {error && <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1.5 text-sm font-medium text-zinc-200">
          <span className="block">{t("From")}</span>
          <DateField
            required
            value={from}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              setFrom(v);
              if (to < v) setTo(v);
            }}
            className={inputCls}
          />
        </label>
        <label className="space-y-1.5 text-sm font-medium text-zinc-200">
          <span className="block">{t("To")}</span>
          <DateField required value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className={inputCls} />
        </label>
      </div>
      <label className="block space-y-1.5 text-sm font-medium text-zinc-200">
        <span className="block">{t("Information")}</span>
        <textarea
          required
          value={note}
          maxLength={500}
          rows={3}
          placeholder={t("e.g. Dasara holidays — hostel closed")}
          onChange={(e) => setNote(e.target.value)}
          className="flex min-h-[96px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-orange-600 text-sm font-semibold text-white transition-[background-color,transform] hover:bg-orange-700 active:scale-[0.98] disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        {busy ? t("Saving…") : t("Save info")}
      </button>
    </form>
  );
}

/** The passes behind one day's totals in the home outing passbook. */
function DayDetails({ date }: { date: string }) {
  const t = useT();
  const { data, error, loading } = useLoader<any>("outing-day", () => callGate("getHomeOutingDay", [date]), date);
  if (error) return <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>;
  if (loading || !data) return <p className="py-8 text-center text-sm text-zinc-500">{t("Loading…")}</p>;

  const dates = (r: any) => `${formatDay(r.from)}${r.to && formatDay(r.to) !== formatDay(r.from) ? ` – ${formatDay(r.to)}` : ""}`;

  const section = (title: string, rows: any[], faculty = false) => (
    <div key={title} className="space-y-2">
      <p className="text-sm font-medium text-zinc-100">
        {t(title)} <span className="text-zinc-500 font-normal tabular-nums">({rows.length})</span>
      </p>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-zinc-950 px-4 py-3 text-xs text-zinc-500">{t("None")}</p>
      ) : (
        <>
          {/* Phones */}
          <ul className="lg:hidden divide-y divide-zinc-800/70 rounded-2xl border border-zinc-800">
            {rows.map((r) => (
              <li key={r.id} className="px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-medium text-zinc-100">{r.name}</p>
                  <StatusBadge status={r.status} pass={r} />
                </div>
                <p className="mt-0.5 truncate text-xs text-zinc-400">
                  {faculty ? r.department || "—" : [r.roll, r.room].filter(Boolean).join(" • ")}
                  {" · "}
                  {faculty ? t(r.requestType) : r.purpose}
                </p>
                <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                  {dates(r)} · {t("Exited")}: {r.exitedAt ? formatInstant(r.exitedAt) : "—"}
                </p>
              </li>
            ))}
          </ul>
          {/* Larger screens */}
          <div className="hidden lg:block overflow-x-auto rounded-2xl border border-zinc-800">
            <table className="w-full text-sm">
              <thead className="bg-zinc-950 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-3 py-2.5">{t("Name")}</th>
                  <th className="px-3 py-2.5">{faculty ? t("Department") : t("Roll / Room")}</th>
                  <th className="px-3 py-2.5">{faculty ? t("Type") : t("Purpose")}</th>
                  <th className="px-3 py-2.5">{t("Dates")}</th>
                  <th className="px-3 py-2.5">{t("Exited")}</th>
                  <th className="px-3 py-2.5">{t("Status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 text-zinc-300">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2.5 whitespace-nowrap font-medium text-zinc-100">{r.name}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{faculty ? r.department || "—" : [r.roll, r.room].filter(Boolean).join(" • ")}</td>
                    <td className="px-3 py-2.5 max-w-[180px] truncate">{faculty ? t(r.requestType) : r.purpose}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{dates(r)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{r.exitedAt ? formatInstant(r.exitedAt) : "—"}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={r.status} pass={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {section("Boys hostel", data.boys)}
      {section("Ladies hostel", data.ladies)}
      {section("Faculty", data.faculty, true)}
    </div>
  );
}

/** Full details of one gate exit / entry (student or faculty), in the registers layout. */
export function MovementDetails({ id }: { id: string }) {
  const t = useT();
  const { data, error, loading } = useLoader<any>("movement", () => callGate("getMovementDetails", [id]), id);
  if (error) return <p role="alert" className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">{error}</p>;
  if (loading || !data) return <p className="py-8 text-center text-sm text-zinc-500">{t("Loading…")}</p>;
  const m = data.movement;
  const p = m.pass;
  const person = m.person;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(chipCls, "px-3 py-1 text-xs uppercase tracking-wide", m.type === "EXIT" ? "bg-sky-500/10 text-sky-400" : "bg-emerald-500/10 text-emerald-400")}>
          {m.type === "EXIT" ? t("Exit") : t("Entry")}
        </span>
        <span className="text-sm font-medium text-zinc-200 tabular-nums">{formatInstant(m.at)}</span>
      </div>
      {m.photoUrl ? (
        <ZoomablePhoto src={m.photoUrl} alt={`Gate photo of ${person?.name ?? "the person"}`} className="h-32 w-32 sm:h-40 sm:w-40 rounded-2xl object-cover border border-zinc-800" />
      ) : (
        <p className="rounded-2xl bg-zinc-950 px-4 py-3 text-xs text-zinc-500">{person?.kind === "Faculty" ? t("No photo for this faculty pass.") : t("No photo for this movement.")}</p>
      )}
      <DetailGrid
        items={[
          [person?.kind === "Faculty" ? "Faculty Name" : "Student Name", person?.name],
          [person?.kind === "Faculty" ? "Employee ID" : "Roll Number", person?.id],
          ["Department", person?.department],
          [person?.kind === "Faculty" ? "Designation" : "Year", person?.detail],
          ["Type", person?.type ? t(person.type) : null],
          ["Phone", person?.phone],
          ["Gate", m.gate],
          ["Recorded by", m.guard],
          ["Notes", m.notes],
        ]}
      />
      {p && (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 space-y-3">
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">{t("Pass")}</p>
          <DetailGrid
            items={[
              ["Pass", t(p.hostelPass ? "Hostel pass" : p.requestType ?? (p.type === "EXIT" ? "Exit pass" : "Entry pass"))],
              ["Purpose / Reason", p.purpose],
              ["Destination", p.destination],
              ["Dates", p.dates.from ? `${formatDay(p.dates.from)}${p.dates.to && formatDay(p.dates.to) !== formatDay(p.dates.from) ? ` – ${formatDay(p.dates.to)}` : ""}` : null],
              ["Expected Out", p.expectedExit ? formatInstant(p.expectedExit) : null],
              ["Expected Return", p.expectedReturn ? formatInstant(p.expectedReturn) : null],
              ["Contact", p.contactNumber],
              ["Remarks", p.remarks],
              ["Requested", formatInstant(p.requestedAt)],
              ["Approved", p.approvedAt ? `${formatInstant(p.approvedAt)} • ${p.approvedBy}` : null],
            ]}
          />
        </div>
      )}
    </div>
  );
}
