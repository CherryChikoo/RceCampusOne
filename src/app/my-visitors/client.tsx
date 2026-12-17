"use client";

/**
 * "My visitors": people Security registered as coming to meet me. Each open
 * visit has a 4-digit exit code shown here (only to me): when our meeting is
 * over I tell the visitor the code, and Security lets them out only with it.
 * (Older passes made without a code keep the "Meeting completed" button.)
 * Rows like the Students list; tap a row for the full details.
 * Updates live when a visitor arrives or leaves.
 */
import { Banner } from "@/components/ui/banner";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Clock, ConciergeBell, KeyRound, Loader2, Phone, UserRound, Users } from "lucide-react";
import { EmptyState } from "@/components/ui/primitives";
import { Card, CardContent } from "@/components/ui/card";
import { dt, RowActions, IconAction } from "@/components/ui/data-table";
import { cn, formatDateTime, formatTime } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";
import { useOwnLive } from "@/lib/realtime/live";
import { claimVisit, markVisitMet, type MyVisit, type MyVisitsPage } from "@/server/actions/visits";
import { callGate } from "@/lib/gate-call";
import { useGateData } from "@/lib/gate-cache";
import { actionErrorMessage } from "@/lib/deployment";
import { ToolbarDate } from "@/components/ui/search-box";
import { Collapse } from "@/components/ui/collapse";
import { ViewingDay } from "@/components/ui/viewing-day";
import { PagerBar } from "@/components/ui/pager-bar";
import { istDateString } from "@/lib/time/ist";
import { receptionOutcomeLabel } from "@/components/visits/visit-chips";

const SOURCE: Record<string, string> = { VISITORS: "Visitor", ADMISSION: "Admission" };
const CATEGORY: Record<string, string> = { GUEST: "Guest", PARENT: "Parent / Guardian", VENDOR: "Vendor / Delivery", WORKER: "Worker / Staff" };

function Avatar({ v, size = "sm" }: { v: MyVisit; size?: "sm" | "lg" }) {
  const box = size === "lg" ? "h-14 w-14 rounded-2xl text-lg" : "h-10 w-10 rounded-xl text-sm";
  if (v.photoUrl) {
    return <img src={v.photoUrl} alt="" loading="lazy" decoding="async" className={cn(box, "shrink-0 border border-zinc-800 object-cover")} />;
  }
  return (
    <span className={cn(box, "flex shrink-0 items-center justify-center bg-orange-500/10 font-semibold text-orange-500")}>
      {v.visitorName.charAt(0).toUpperCase()}
    </span>
  );
}

function StatusChip({ v }: { v: MyVisit }) {
  const t = useT();
  const [label, cls] =
    v.status === "INSIDE"
      ? ["Inside", "bg-orange-500/10 text-orange-500"]
      : v.status === "MET"
      ? ["Meeting completed", "bg-emerald-600 text-white"]
      : ["Left", "bg-zinc-900 text-zinc-500 border border-zinc-800"];
  return <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap", cls)}>{t(label)}</span>;
}

/** The visit's exit code, big and clear, with what to do with it */
function CodeTile({ code, compact = false }: { code: string; compact?: boolean }) {
  const t = useT();
  return (
    <div className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-4">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-orange-500">
        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> {t("Exit code")}
      </p>
      <p
        className={cn("mt-1 font-light tabular-nums leading-none tracking-[0.4em] text-orange-500", compact ? "text-4xl" : "text-5xl")}
        aria-label={code.split("").join(" ")}
      >
        {code}
      </p>
      <p className="mt-2 text-sm text-zinc-300">{t("Tell the visitor this code when the meeting is over. Security lets them out only with it.")}</p>
    </div>
  );
}

/** Reception attended the visitor (host busy / away): who, when and what */
function receptionLine(t: ReturnType<typeof useT>, v: MyVisit): string | null {
  if (!v.receptionAt) return null;
  return t("Attended at Reception by {name} · {time}: {outcome}{note}", {
    name: v.receptionByName ?? "—",
    time: formatTime(v.receptionAt),
    outcome: t(receptionOutcomeLabel(v.receptionOutcome)),
    note: v.receptionNote ? ` — ${v.receptionNote}` : "",
  });
}

/** The big button: the meeting is over (shown while the visitor is still inside and it is not marked yet) */
function CompleteButton({ busy, onClick, className }: { busy: boolean; onClick: () => void; className?: string }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] hover:brightness-105 disabled:opacity-60",
        className
      )}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
      {t("Meeting completed")}
    </button>
  );
}

/** The button for a department request nobody has met yet: the first to press it becomes the host and gets the exit code */
function ClaimButton({ busy, onClick, className }: { busy: boolean; onClick: () => void; className?: string }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={cn(
        "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] hover:brightness-105 disabled:opacity-60",
        className
      )}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
      {t("I met them")}
    </button>
  );
}

/** "CSE department" (violet) for a department request, and who met them once someone did */
function DepartmentChips({ v }: { v: MyVisit }) {
  const t = useT();
  if (!v.department) return null;
  return (
    <>
      <span className="inline-flex max-w-full items-center rounded-full bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-violet-800 ring-1 ring-violet-500/30">
        {t("{dept} department", { dept: v.department })}
      </span>
      {!v.claimable && !v.mine && (
        <span className="inline-flex max-w-full items-center rounded-full bg-zinc-900 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300 border border-zinc-800">
          {t("Met by {name}", { name: v.hostName })}
        </span>
      )}
    </>
  );
}

function ReceptionChip() {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-teal-800">
      <ConciergeBell className="h-3 w-3" aria-hidden="true" /> {t("Attended at Reception")}
    </span>
  );
}

/** Shown until the first copy arrives */
const NO_VISITS: MyVisitsPage = { rows: [], total: 0, page: 1, pageSize: 10, hereCount: 0, date: "" };

export function MyVisitorsClient() {
  const t = useT();
  // Who came on this day: today, or a day picked on the calendar
  const [date, setDate] = useState(() => istDateString());
  const [page, setPage] = useState(1);
  // The page opens at once; the day loads here (a day / page seen before shows at
  // once and is refreshed quietly)
  const list = useGateData<MyVisitsPage>(`my-visits|${date}|${page}`, () => callGate("listMyVisits", [{ view: "day", date, page }], 20_000), [], { keepPrevious: true });
  const data = list.data ?? NO_VISITS;
  const loading = list.loading || list.refreshing;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = list.reload;

  // Live: a visitor for me arrived / left (or I marked a meeting done in another tab)
  useOwnLive((changed) => {
    if (changed.includes("visits") || changed.includes("*")) void reload();
  });

  const rows = data.rows;

  async function done(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await markVisitMet(id);
      if (res?.error) setError(res.error);
      await reload();
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not update. Please try again.")));
    } finally {
      setBusyId(null);
    }
  }

  async function claim(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await claimVisit(id);
      if ("error" in res && res.error) setError("alreadyBy" in res && res.alreadyBy ? t(res.error, { name: res.alreadyBy }) : t(res.error));
      await reload();
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not update. Please try again.")));
    } finally {
      setBusyId(null);
    }
  }

  /** The button a visit still inside offers: "I met them" for an unclaimed department request, else "Meeting completed" (older passes) */
  const actionButton = (v: MyVisit, className: string) =>
    v.claimable ? (
      <ClaimButton busy={busyId === v.id} onClick={() => claim(v.id)} className={className} />
    ) : (
      <CompleteButton busy={busyId === v.id} onClick={() => done(v.id)} className={className} />
    );

  /** Everything about the visit, shown when its row is opened: three tiles (visitor, visit, meeting) */
  const details = (v: MyVisit) => {
    const tile = "min-w-0 space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-4";
    const tileLabel = "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500";
    const facts: [string, string | null][] = [
      ["Purpose", v.purpose],
      ["Vehicle", v.vehicleNumber],
      ["Arrived", formatDateTime(v.arrivedAt)],
      [t("Meeting completed"), v.metAt ? formatTime(v.metAt) : null],
      ["Left", v.exitedAt ? formatDateTime(v.exitedAt) : null],
    ];
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* Who */}
        <section className={tile}>
          <p className={tileLabel}>
            <UserRound className="h-3.5 w-3.5 text-orange-500" /> Visitor
          </p>
          <div className="flex items-center gap-3">
            <Avatar v={v} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-zinc-100">{v.visitorName}</p>
              <p className="text-xs text-zinc-500">
                {[SOURCE[v.register] ?? v.register, v.category ? CATEGORY[v.category] ?? v.category : null].filter(Boolean).join(" · ")}
              </p>
            </div>
          </div>
          {v.visitorPhone && (
            <a
              href={`tel:${v.visitorPhone}`}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950 text-sm font-medium text-zinc-200 hover:border-orange-500/40 hover:text-orange-500"
            >
              <Phone className="h-4 w-4" /> Call {v.visitorPhone}
            </a>
          )}
        </section>

        {/* The visit */}
        <section className={tile}>
          <p className={tileLabel}>
            <Clock className="h-3.5 w-3.5 text-orange-500" /> Visit
          </p>
          <dl className="space-y-2 text-sm">
            {facts
              .filter(([, val]) => !!val)
              .map(([label, val]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-xs text-zinc-500">{label}</dt>
                  <dd className="min-w-0 break-words text-right text-zinc-200">{val}</dd>
                </div>
              ))}
          </dl>
        </section>

        {/* Meeting */}
        <section className={cn(tile, v.status === "INSIDE" && "border-orange-500/30 bg-orange-500/5")}>
          <p className={cn(tileLabel, v.status === "INSIDE" && "text-orange-500")}>
            <CheckCircle2 className="h-3.5 w-3.5" /> {t("Meeting")}
          </p>
          {v.code ? (
            <CodeTile code={v.code} />
          ) : v.status === "INSIDE" ? (
            actionButton(v, "w-full")
          ) : v.status === "MET" ? (
            <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-600">
              <CheckCircle2 className="h-4 w-4" /> {t("Meeting completed")}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-sm font-medium text-zinc-300">
              <CheckCircle2 className="h-4 w-4" /> {t("Left")}
            </p>
          )}
          {receptionLine(t, v) && (
            <p className="flex items-start gap-1.5 text-sm font-medium text-teal-700">
              <ConciergeBell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span className="min-w-0 break-words">{receptionLine(t, v)}</span>
            </p>
          )}
        </section>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-10">
      <div>
        <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">My Visitors</h1>
      </div>

      {error && (
        <Banner tone="error" onClose={() => setError(null)}>{t(error)}</Banner>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <ToolbarDate
          value={date}
          max={istDateString()}
          allowAll
          onChange={(v) => {
            setDate(v);
            setPage(1);
          }}
        />
        {loading && <Loader2 className="h-4 w-4 animate-spin text-orange-500" aria-label="Loading" />}
      </div>
      <ViewingDay
        date={date}
        today={istDateString()}
        onToday={() => {
          setDate(istDateString());
          setPage(1);
        }}
      />

      <Card className={cn("transition-opacity", loading && "opacity-60")}>
        <CardContent className="p-0">
          {list.error ? (
            <div role="alert" className="px-4 py-10 text-center text-sm text-red-500 space-y-3">
              <p>{list.error}</p>
              <button
                type="button"
                onClick={() => void list.reload()}
                className="h-11 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] hover:brightness-105"
              >
                Try again
              </button>
            </div>
          ) : rows.length === 0 ? (
            list.loading ? (
              <div role="status" aria-label="Loading" className="animate-[fadeIn_220ms_ease-out_140ms_both] divide-y divide-zinc-800/70">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                    <span className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-zinc-800/70" />
                    <span className="min-w-0 flex-1 space-y-2">
                      <span className="block h-4 w-2/5 animate-pulse rounded-md bg-zinc-800/80" />
                      <span className="block h-3.5 w-1/4 animate-pulse rounded-md bg-zinc-800/60" />
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={<Users />}
                title={!date ? "No visitors yet" : date === istDateString() ? "No visitors today" : "No visitors on this day"}
                description={
                  !date
                    ? "Visitors who come to meet you will be listed here."
                    : date === istDateString()
                    ? "No visitors have come to meet you today. You will get an alert when someone arrives."
                    : "No visitors came to meet you on this day."
                }
              />
            )
          ) : (
            <>
              {/* Phones: stacked rows */}
              <ul className={`sm:hidden animate-fade-in ${dt.mobileList}`}>
                {rows.map((v) => {
                  const open = expanded === v.id;
                  return (
                    <li key={v.id} className={open ? "bg-zinc-950/70" : ""}>
                      <button
                        type="button"
                        onClick={() => setExpanded(open ? null : v.id)}
                        aria-expanded={open}
                        className="flex w-full items-center gap-3 px-4 py-3.5 text-left"
                      >
                        <Avatar v={v} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-zinc-100">{v.visitorName}</span>
                          <span className="block truncate text-xs text-zinc-500">
                            {[v.purpose, `Arrived ${date ? formatTime(v.arrivedAt) : formatDateTime(v.arrivedAt)}`].filter(Boolean).join(" · ")}
                          </span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <StatusChip v={v} />
                            <DepartmentChips v={v} />
                            {v.receptionAt && <ReceptionChip />}
                          </span>
                        </span>
                        <ChevronDown className={cn("h-5 w-5 shrink-0 text-zinc-500 transition-transform", open && "rotate-180")} />
                      </button>
                      {v.code ? (
                        <div className="px-4 pb-3.5">
                          <CodeTile code={v.code} compact />
                        </div>
                      ) : (
                        v.status === "INSIDE" && (
                          <div className="px-4 pb-3.5">{actionButton(v, "w-full")}</div>
                        )
                      )}
                      <Collapse open={open} lite>
                        <div className="px-4 pb-4">{details(v)}</div>
                      </Collapse>
                    </li>
                  );
                })}
              </ul>

              {/* Tablet and up: table */}
              <div className={`hidden sm:block animate-fade-in ${dt.wrap}`}>
                <table className={cn(dt.table, "[border-spacing:0_4px]")}>
                  <thead>
                    <tr>
                      <th className={dt.th}>Visitor</th>
                      <th className={dt.th}>Purpose</th>
                      <th className={dt.th}>Arrived</th>
                      <th className={dt.th}>Status</th>
                      <th className={dt.th}>{t("Exit code")}</th>
                      <th className={dt.th}>{t("Meeting completed")} / {t("Left")}</th>
                      <th className={dt.thRight}>
                        <span className="sr-only">Details</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((v) => {
                      const open = expanded === v.id;
                      const toggle = () => setExpanded(open ? null : v.id);
                      return (
                        <React.Fragment key={v.id}>
                          <tr
                            onClick={toggle}
                            className={cn(
                              dt.trClickable,
                              "select-none",
                              open && "[&>td]:bg-zinc-950/70 [&>td]:border-b-0 [&>td:first-child]:rounded-bl-none [&>td:last-child]:rounded-br-none"
                            )}
                            title="Click row to view full details"
                          >
                            <td className={dt.td}>
                              <span className="flex items-center gap-3">
                                <Avatar v={v} />
                                <span className="min-w-0">
                                  <span className="block truncate font-medium text-zinc-100">{v.visitorName}</span>
                                  {v.visitorPhone && (
                                    <span className="inline-flex items-center gap-1 text-xs text-zinc-500 tabular-nums">
                                      <Phone className="h-3 w-3" /> {v.visitorPhone}
                                    </span>
                                  )}
                                </span>
                              </span>
                            </td>
                            <td className={cn(dt.td, "max-w-[220px] truncate")}>{v.purpose || <span className="text-zinc-600">—</span>}</td>
                            <td className={cn(dt.tdMuted, "whitespace-nowrap tabular-nums")}>{date ? formatTime(v.arrivedAt) : formatDateTime(v.arrivedAt)}</td>
                            <td className={dt.td}>
                              <span className="flex flex-wrap items-center gap-1.5">
                                <StatusChip v={v} />
                                <DepartmentChips v={v} />
                                {v.receptionAt && <ReceptionChip />}
                              </span>
                            </td>
                            <td className={cn(dt.td, "whitespace-nowrap text-xl font-light tabular-nums tracking-[0.25em] text-orange-500")}>
                              {v.code ?? <span className="text-sm tracking-normal text-zinc-600">—</span>}
                            </td>
                            <td className={dt.td} onClick={(e) => e.stopPropagation()}>
                              {v.status === "INSIDE" && !v.code ? (
                                actionButton(v, "h-10 px-4")
                              ) : (
                                <span className="text-xs text-zinc-500 tabular-nums">{v.exitedAt ? formatDateTime(v.exitedAt) : "—"}</span>
                              )}
                            </td>
                            <td className={dt.tdActions}>
                              <RowActions>
                                <IconAction
                                  label={open ? "Collapse details" : "View full details"}
                                  icon={<ChevronDown className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />}
                                  active={open}
                                  onClick={toggle}
                                />
                              </RowActions>
                            </td>
                          </tr>
                          {/* Always here: its details slide open and closed smoothly */}
                          <tr aria-hidden={!open}>
                            <td colSpan={7} className="p-0">
                              <Collapse open={open} lite>
                                <div className="pb-3">
                                  <div className="rounded-b-2xl bg-zinc-950/70 px-4 pb-5 pt-1 sm:px-5">{details(v)}</div>
                                </div>
                              </Collapse>
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <PagerBar page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} itemLabel="visitors" />
    </div>
  );
}
