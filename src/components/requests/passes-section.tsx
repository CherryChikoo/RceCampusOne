"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Check, ClipboardCheck, XCircle, Shapes, ListFilter, SearchX, ScanLine, History, Hourglass, Info } from "lucide-react";
import { IconBadge } from "@/components/ui/icon-badge";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/banner";
import { Modal, Textarea } from "@/components/ui/primitives";
import { SearchBox, ToolbarDate } from "@/components/ui/search-box";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { FilterSelect } from "@/components/ui/filter-select";
import { PagerBar } from "@/components/ui/pager-bar";
import { LoadingVeil } from "@/components/ui/table-fade";
import { TopLoadingBar } from "@/components/ui/top-loading-bar";
import { ViewingDay } from "@/components/ui/viewing-day";
import { canDecide, RequestList, RequestPopup, RequestRow, RequestRowsPlaceholder, ScanPopup, ScanRow } from "@/components/requests/request-row";
import { useT } from "@/components/providers/language-provider";
import { RAISE_ROLES, RaisePassButton } from "@/components/requests/raise-pass";
import { callList } from "@/lib/gate-call";
import { useDebounced, usePagedList } from "@/hooks/use-paged-list";
import { batchApproval, handleApproval, handleMentorDecision } from "@/server/actions/approvals";
import { useAppStore } from "@/stores/app-store";
import { istDateString } from "@/lib/time/ist";

/**
 * "Passes": ONE screen per login, in place of the separate Requests and Activity
 * pages. A sliding switch at the top — To decide | History (view-only logins:
 * Pending | History) — then one row of filters (search, who, type, result, day),
 * the list as one card, and the pager. The server decides what each login may
 * see (getPassesFeed); this screen only asks and shows.
 */

type Who = "ALL" | "STUDENTS" | "FACULTY";
type PassType = "ALL" | "OUT" | "IN" | "HOSTEL" | "SCAN";
type ResultKey = "ALL" | "APPROVED" | "OUT" | "BACK" | "REJECTED" | "CANCELLED" | "EXPIRED";
type View = "DECIDE" | "HISTORY";

type Feed = {
  /** false: a Dean who does not approve faculty passes (view only) */
  canApprove?: boolean;
  rows?: any[];
  total?: number;
  page?: number;
  pageSize?: number;
  counts?: { decide?: number; history?: number; who?: Record<Who, number>; result?: Record<string, number> };
  error?: string;
};

const NO_ROWS: any[] = [];
const VIEW_ONLY = ["DIRECTOR", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ADMIN"];
const SEES_BOTH = ["FACULTY_ADMIN", "DEAN", "DIRECTOR", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ADMIN"];
const BATCH_ROLES = ["FACULTY_ADMIN", "DEAN", "DIRECTOR", "WARDEN"];

/** A student pass still with the mentor: the HOD cannot decide yet */
const isWaitingMentor = (r: any) => !r.facultyId && r.status === "PENDING" && r.mentorStatus === "WAITING" && !r.mentorUnavailable && !r.mine;

export function PassesSection({ role, today: todayAtLoad, initialView, initialDate }: { role: string; today: string; initialView?: string; initialDate?: string }) {
  const t = useT();
  // A screen left open past midnight: the day is checked again when the tab comes back
  const [today, setToday] = useState(todayAtLoad);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setToday(istDateString());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const showWho = SEES_BOTH.includes(role);

  const [view, setView] = useState<View>(initialView === "history" ? "HISTORY" : "DECIDE");
  const [date, setDate] = useState<string>(initialDate === "all" ? "" : initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today);
  const [who, setWho] = useState<Who>("ALL");
  const [type, setType] = useState<PassType>("ALL");
  const [result, setResult] = useState<ResultKey>("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "info" | "success"; text: string } | null>(null);
  // The opened pass is read from the current rows (live changes update its buttons); the last copy stays if it leaves the list
  const [openId, setOpenId] = useState<string | null>(null);
  const [lastOpen, setLastOpen] = useState<any | null>(null);
  const setOpenReq = (r: any | null) => {
    setOpenId(r ? r.id : null);
    setLastOpen(r);
  };
  const [openScan, setOpenScan] = useState<any | null>(null);
  const [batchReject, setBatchReject] = useState(false);
  const [reason, setReason] = useState("");

  const q = useDebounced(search);
  // The day and the view stay in the address (a link reopens the same screen); no server round trip
  useEffect(() => {
    try {
      const qs = new URLSearchParams();
      if (view === "HISTORY") {
        qs.set("view", "history");
        if (date !== today) qs.set("date", date === "" ? "all" : date);
      }
      const s = qs.toString();
      window.history.replaceState(window.history.state, "", s ? `${window.location.pathname}?${s}` : window.location.pathname);
    } catch {
      /* the address is only a convenience */
    }
  }, [view, date, today]);

  const params = { view, who, type, result: view === "HISTORY" ? result : "ALL", date: view === "HISTORY" ? date : "", q, page };
  const list = usePagedList<Feed>("passes", params, () => callList("getPassesFeed", [params], 12_000), view === "HISTORY" ? ["requests", "gate"] : ["requests"]);
  const data = list.data;
  // The one approving Principal (a Director) decides faculty passes sent to Principal; other Directors only look
  const viewOnly = VIEW_ONLY.includes(role) && !(role === "DIRECTOR" && data?.canApprove === true);
  // A Dean who does not approve faculty passes sees them but never gets buttons or select-all
  const actRole = data?.canApprove === false ? "VIEWER" : role;
  const canBatch = BATCH_ROLES.includes(actRole);
  const rows = useMemo(() => (data?.rows ?? NO_ROWS).filter((r: any) => !gone.has(r.id)), [data, gone]);
  const decideCount = Math.max(0, (data?.counts?.decide ?? 0) - (view === "DECIDE" ? gone.size : 0));
  const total = Math.max(0, (data?.total ?? 0) - (view === "DECIDE" ? gone.size : 0));
  const filtersOn = who !== "ALL" || type !== "ALL" || !!q || (view === "HISTORY" && result !== "ALL");

  const fromRows = openId ? rows.find((r: any) => r.id === openId) ?? null : null;
  useEffect(() => {
    if (fromRows) setLastOpen(fromRows);
  }, [fromRows]);
  const openStale = !!openId && !fromRows;

  function reset() {
    setPage(1);
    setSelected(new Set());
  }
  // A pass raised from here: the notice, and the list reloads
  function raised(text: string) {
    setNotice({ tone: "success", text });
    void list.reload();
  }

  function changeView(v: View) {
    setView(v);
    if (v === "DECIDE" && type === "SCAN") setType("ALL");
    reset();
  }
  function clearFilters() {
    setWho("ALL");
    setType("ALL");
    setResult("ALL");
    setSearch("");
    reset();
  }

  const forget = (ids: string[]) =>
    setGone((g) => {
      const n = new Set(g);
      ids.forEach((id) => n.delete(id));
      return n;
    });
  async function reload(ids: string[]) {
    useAppStore.getState().refresh(true);
    try {
      await list.reloadAll();
    } finally {
      forget(ids);
    }
  }

  async function decide(id: string, action: "APPROVE" | "REJECT", why?: string, mins?: number) {
    setBusyId(id);
    setGone((g) => new Set(g).add(id));
    setSelected((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    try {
      const res: any = await handleApproval(id, action, why, mins);
      if (res?.error) {
        forget([id]);
        setNotice({ tone: "error", text: res.error });
      } else if (res?.action === "PARTIAL") {
        setNotice({ tone: "info", text: res.message || t("Approved. Waiting for the Dean's approval.") });
      }
      void reload([id]);
    } catch {
      forget([id]);
      setNotice({ tone: "error", text: t("Could not save. Check the connection and try again.") });
    } finally {
      setBusyId(null);
    }
  }

  async function decideAsMentor(id: string, action: "APPROVE" | "REJECT", why?: string) {
    setBusyId(id);
    setGone((g) => new Set(g).add(id));
    try {
      const res: any = await handleMentorDecision(id, action, action === "APPROVE" ? { parentsInformed: true } : { reason: why });
      if (res?.error) {
        forget([id]);
        setNotice({ tone: "error", text: res.error });
      }
      void reload([id]);
    } catch {
      forget([id]);
      setNotice({ tone: "error", text: t("Could not save. Check the connection and try again.") });
    } finally {
      setBusyId(null);
    }
  }

  async function decideBatch(action: "APPROVE" | "REJECT", why?: string) {
    // Passes still with the mentor are skipped (the server refuses them too)
    const ids = Array.from(selected)
      .filter((id) => canDecide(rows.find((r: any) => r.id === id), actRole))
      .slice(0, 5);
    setBatchReject(false);
    setSelected(new Set());
    if (ids.length === 0) return;
    setBatchBusy(true);
    setGone((g) => new Set([...g, ...ids]));
    try {
      const res: any = await batchApproval(ids, action, why);
      if (res?.error || !res?.success) {
        setNotice({ tone: "error", text: res?.error || t("Some requests could not be processed. Please try again.") });
      } else if ((res.results || []).some((r: any) => r.action === "PARTIAL")) {
        setNotice({ tone: "info", text: t("Approved. Waiting for the Dean's approval.") });
      }
      void reload(ids);
    } catch {
      forget(ids);
      setNotice({ tone: "error", text: t("Could not save. Check the connection and try again.") });
    } finally {
      setBatchBusy(false);
      setReason("");
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else {
        if (next.size >= 5) {
          setNotice({ tone: "info", text: t("You can select up to 5 requests at a time.") });
          return prev;
        }
        next.add(id);
      }
      return next;
    });
  }

  const selectable = view === "DECIDE" && canBatch ? rows.filter((r: any) => canDecide(r, actRole)) : NO_ROWS;
  function toggleAll() {
    setSelected(selected.size > 0 ? new Set() : new Set(selectable.slice(0, 5).map((r: any) => r.id)));
  }

  // The pop-up: the mentor's own mentee, or an approver's decision, or just the details
  const open = openId ? fromRows ?? lastOpen : null;
  const openNote = !open || openStale || open.status !== "PENDING" || view !== "DECIDE"
    ? null
    : open.watch
      ? t("Waiting for the approver. You can only see it.")
      : isWaitingMentor(open)
      ? t("With the mentor — {name}. You can decide after the mentor approves.", { name: open.mentor?.profile?.name || t("mentor") })
      : null;
  const canDecideOpen = !!open && !openStale && view === "DECIDE" && canDecide(open, actRole);

  const yourLabel = viewOnly ? t("Pending") : t("To decide");
  const isScan = view === "HISTORY" && type === "SCAN";
  const whoCounts = data?.counts?.who;
  const resultCounts = data?.counts?.result ?? {};
  const opt = (label: string, n?: number) => (n === undefined ? label : `${label} · ${n}`);

  return (
    <div className="relative mx-auto w-full max-w-7xl space-y-5 pb-28">
      <TopLoadingBar active={!!busyId || batchBusy} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Passes")}</h1>
        <div className="flex flex-wrap items-center gap-2.5">
        {decideCount > 0 && (
          <span className="inline-flex items-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 py-1.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(224,68,42,0.7)]">
            {viewOnly ? t("{n} pending", { n: decideCount }) : t("{n} to decide", { n: decideCount })}
          </span>
        )}
        {/* Raise a pass (phones: here, beside the title — the tabs fill the width below) */}
        <RaisePassButton role={role} onDone={raised} className="sm:hidden" />
        </div>
      </div>

      {notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Banner>
      )}
      {list.error && (
        <Banner
          tone="error"
          action={
            <button type="button" onClick={() => void list.reload()} className="h-11 rounded-full px-4 text-sm font-semibold text-orange-600">
              {t("Try again")}
            </button>
          }
        >
          {list.error}
        </Banner>
      )}

      {/* To decide | History, and Raise a pass on the same line, the same height (tablets and up) */}
      <div className="flex items-center justify-between gap-3">
        <SlideTabs
          label={t("Passes")}
          value={view}
          onChange={changeView}
          options={[
            { id: "DECIDE", label: yourLabel, count: data ? decideCount : undefined },
            { id: "HISTORY", label: t("History") },
          ]}
          className="w-full sm:w-[360px]"
        />
        <div className="flex min-w-0 items-center gap-3 max-sm:hidden">
          {/* What the button is for (wide screens, where the row has room) */}
          {RAISE_ROLES.includes(role) && (
            <span className="hidden min-w-0 items-center gap-2 rounded-full border border-[#34446e]/15 bg-[#34446e]/[0.06] py-1.5 pl-1.5 pr-3.5 text-[13px] font-semibold text-[#2b3a5e] lg:inline-flex">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#34446e] text-white" aria-hidden="true">
                <Info className="h-3.5 w-3.5" />
              </span>
              <span className="truncate">{t("No phone or can't apply? Raise the pass for them")}</span>
            </span>
          )}
          <RaisePassButton role={role} onDone={raised} className="h-[46px]" />
        </div>
      </div>

      {/* Filters: one row on wide screens, stacked on phones */}
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <div className="min-w-0 md:min-w-[240px] md:flex-1">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              reset();
            }}
            placeholder={t("Search name, roll, employee ID, purpose…")}
          />
        </div>
        {showWho && (
          <SlideTabs
            label={t("Who")}
            value={who}
            onChange={(v) => {
              setWho(v);
              reset();
            }}
            options={[
              { id: "ALL", label: t("All") },
              { id: "STUDENTS", label: t("Students"), count: whoCounts?.STUDENTS },
              {
                id: "FACULTY",
                label: t("Faculty"),
                count: whoCounts?.FACULTY,
                pill: "from-[#5b8cff] to-[#2f5bd8] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(47,91,216,0.7)]",
              },
            ]}
            className="w-full md:w-[380px] md:shrink-0"
          />
        )}
        <FilterSelect
          icon={<Shapes />}
          label={t("Type")}
          value={type}
          onChange={(v) => {
            setType(v as PassType);
            reset();
          }}
          className="w-full md:w-52"
        >
          <option value="ALL">{t("All types")}</option>
          <option value="OUT">{t("Going out")}</option>
          <option value="IN">{t("Coming in")}</option>
          <option value="HOSTEL">{t("To hostel")}</option>
          {view === "HISTORY" && <option value="SCAN">{t("Gate scan")}</option>}
        </FilterSelect>
        {view === "HISTORY" && !isScan && (
          <FilterSelect
            icon={<ListFilter />}
            label={t("Result")}
            value={result}
            onChange={(v) => {
              setResult(v as ResultKey);
              reset();
            }}
            className="w-full md:w-56"
          >
            <option value="ALL">{opt(t("All results"), data ? resultCounts.ALL : undefined)}</option>
            <option value="APPROVED">{opt(t("Approved"), data ? resultCounts.APPROVED : undefined)}</option>
            <option value="OUT">{opt(t("Out now"), data ? resultCounts.OUT : undefined)}</option>
            <option value="BACK">{opt(t("Back in"), data ? resultCounts.BACK : undefined)}</option>
            <option value="REJECTED">{opt(t("Rejected"), data ? resultCounts.REJECTED : undefined)}</option>
            <option value="CANCELLED">{opt(t("Cancelled"), data ? resultCounts.CANCELLED : undefined)}</option>
            <option value="EXPIRED">{opt(t("Expired"), data ? resultCounts.EXPIRED : undefined)}</option>
          </FilterSelect>
        )}
        {view === "HISTORY" && (
          <ToolbarDate
            value={date}
            max={today}
            allowAll
            onChange={(v) => {
              setDate(v);
              reset();
            }}
          />
        )}
      </div>

      {view === "HISTORY" && <ViewingDay date={date} today={today} onToday={() => { setDate(today); reset(); }} />}

      {selectable.length > 0 && (
        <button
          type="button"
          onClick={toggleAll}
          aria-pressed={selected.size > 0}
          className={`inline-flex h-11 items-center gap-2.5 rounded-full border py-1 pl-1 pr-4 text-sm font-semibold shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition-colors ${
            selected.size > 0 ? "border-orange-500/50 bg-orange-50 text-[#b4412c]" : "border-zinc-700 bg-white text-zinc-100 hover:border-orange-500/45"
          }`}
        >
          {selected.size > 0 ? (
            <span className="icon-tile flex h-9 w-9 items-center justify-center rounded-full">
              <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
            </span>
          ) : (
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-950">
              <span className="h-[18px] w-[18px] rounded-[6px] bg-white ring-[1.5px] ring-inset ring-zinc-600" />
            </span>
          )}
          {selected.size > 0 ? (
            <>
              {t("{n} selected", { n: selected.size })}
              <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-zinc-400 ring-1 ring-inset ring-orange-500/20">{t("Clear")}</span>
            </>
          ) : (
            <>
              {t("Select")}
              <span className="rounded-full bg-zinc-950 px-2 py-0.5 text-xs font-semibold text-zinc-300">{t("up to 5")}</span>
            </>
          )}
        </button>
      )}

      <div className="relative" aria-busy={list.busy} data-list-top="">
        {/* First load: skeleton rows. A filter / page not loaded before: what is on screen stays (rows or
            "No passes") under the coral Loading veil — no skeleton swap, so the page never jumps */}
        {!data && !list.error ? (
          <RequestRowsPlaceholder />
        ) : data && rows.length === 0 ? (
          // Fills the rest of the screen (content centred), so no blank band is left under a short page
          <div className="glass-card flex min-h-[max(18rem,calc(100dvh-20rem))] animate-[fadeIn_260ms_cubic-bezier(0.22,1,0.36,1)_both] flex-col items-center justify-center gap-3 rounded-3xl px-5 py-12 text-center">
            {/* A premium badge in the colour of the case: all clear green, filters amber, scans blue, history violet */}
            {view === "DECIDE" ? (
              viewOnly ? (
                <IconBadge tone="sky" size="xl"><Hourglass /></IconBadge>
              ) : (
                <IconBadge tone="emerald" size="xl"><ClipboardCheck /></IconBadge>
              )
            ) : filtersOn ? (
              <IconBadge tone="amber" size="xl"><SearchX /></IconBadge>
            ) : isScan ? (
              <IconBadge tone="sky" size="xl"><ScanLine /></IconBadge>
            ) : (
              <IconBadge tone="violet" size="xl"><History /></IconBadge>
            )}
            <p className="text-base font-semibold text-zinc-100">
              {view === "DECIDE" ? (viewOnly ? t("No pending passes") : t("Nothing waiting for you")) : isScan ? t("No gate scans") : t("No passes found")}
            </p>
            {/* What this means and what happens next, in one short line */}
            <p className="max-w-sm text-sm leading-relaxed text-zinc-500">
              {view === "DECIDE"
                ? viewOnly
                  ? t("Passes waiting for approval in your area will show here.")
                  : t("New pass requests that need your approval will appear here at once, with an alert.")
                : filtersOn
                ? t("Nothing matches these filters. Try another day or clear the filters.")
                : isScan
                ? t("Gate exits and entries will show here as they are scanned.")
                : t("Passes you have decided will be listed here.")}
            </p>
            {filtersOn && (
              <Button variant="outline" onClick={clearFilters}>
                {t("Clear filters")}
              </Button>
            )}
          </div>
        ) : data ? (
          <RequestList>
            {rows.map((r: any) =>
              r.scan ? (
                <ScanRow key={r.id} scan={r} onOpen={setOpenScan} />
              ) : (
                <RequestRow
                  key={r.id}
                  req={r}
                  muted={view === "DECIDE" && (isWaitingMentor(r) || r.watch)}
                  tag={r.approvalMode === "EMERGENCY" ? t("Emergency") : r.overstay && !r.overstay.undone ? (r.overstay.outcome === "TWO_HOURS" ? t("2 hours · counts as 2") : r.overstay.outcome === "FULL_DAY" ? t("Became Full-Day CL") : t("Became Half-Day CL")) : r.raisedBy ? t("Raised by {role}", { role: t(r.raisedBy.role) }) : view === "DECIDE" && (r.mine || r.watch) ? t("Your mentee") : undefined}
                  onOpen={setOpenReq}
                  select={view === "DECIDE" && canBatch && canDecide(r, actRole) ? { checked: selected.has(r.id), toggle: () => toggleSelect(r.id) } : undefined}
                />
              )
            )}
          </RequestList>
        ) : null}
        <LoadingVeil show={list.switching && !!data} label={t("Loading…")} />
      </div>

      <PagerBar page={data?.page ?? page} pageSize={data?.pageSize ?? 20} total={total} onPageChange={(p) => { setPage(p); setSelected(new Set()); }} itemLabel={isScan ? t("scans") : t("passes")} />

      {/* The pass in full, with the decision at the bottom */}
      <RequestPopup
        req={open}
        onClose={() => setOpenReq(null)}
        note={openNote}
        decide={
          canDecideOpen
            ? {
                busy: busyId === open.id,
                approve: (mins) => {
                  const id = open.id;
                  setOpenReq(null);
                  void decide(id, "APPROVE", undefined, mins);
                },
                reject: (why) => {
                  const id = open.id;
                  setOpenReq(null);
                  void decide(id, "REJECT", why);
                },
              }
            : undefined
        }
        mentor={
          open && !openStale && view === "DECIDE" && open.mine
            ? {
                busy: busyId === open.id,
                approve: () => {
                  const id = open.id;
                  setOpenReq(null);
                  void decideAsMentor(id, "APPROVE");
                },
                reject: (why) => {
                  const id = open.id;
                  setOpenReq(null);
                  void decideAsMentor(id, "REJECT", why);
                },
              }
            : undefined
        }
      />
      <ScanPopup scan={openScan} onClose={() => setOpenScan(null)} />

      {/* Several at once: the reason for rejecting all of them */}
      <Modal open={batchReject} onClose={() => setBatchReject(false)} title={t("Reject {n} requests", { n: selected.size })}>
        <div className="space-y-4">
          <p className="text-sm font-semibold text-zinc-300">{t("Reason for rejecting")}</p>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          <div className="grid grid-cols-2 gap-2.5">
            <Button variant="outline" onClick={() => setBatchReject(false)}>
              {t("Cancel")}
            </Button>
            <Button variant="destructive" disabled={!reason.trim()} onClick={() => void decideBatch("REJECT", reason)}>
              {t("Reject all")}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Selected passes: one floating bar to decide them together */}
      {selected.size > 0 && view === "DECIDE" && (
        <div className="fixed bottom-[5.25rem] left-1/2 z-50 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-orange-500/20 bg-white py-1.5 pl-4 pr-1.5 shadow-[0_16px_36px_-14px_rgba(16,24,40,0.4)] sm:bottom-24">
          <span className="whitespace-nowrap pr-1 text-sm font-semibold text-zinc-100">{t("{n} selected", { n: selected.size })}</span>
          <button
            type="button"
            disabled={batchBusy}
            onClick={() => {
              setReason("");
              setBatchReject(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-red-500/30 bg-white px-4 text-sm font-semibold text-red-600 hover:bg-red-500/[0.06] disabled:opacity-60"
          >
            <XCircle className="h-4 w-4" aria-hidden="true" /> {t("Reject")}
          </button>
          <button
            type="button"
            disabled={batchBusy}
            onClick={() => void decideBatch("APPROVE")}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] hover:brightness-105 disabled:opacity-60"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("Approve")}
          </button>
        </div>
      )}
    </div>
  );
}
