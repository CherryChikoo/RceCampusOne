"use client";
import { InlineNotice } from "@/components/ui/inline-notice";
import { ThemedSelect } from "@/components/ui/themed-select";
import { useT } from "@/components/providers/language-provider";
import { actionErrorMessage } from "@/lib/deployment";

import { useState, useEffect, useRef, useMemo } from "react";
import { HostPicker, loadHosts } from "@/components/visits/host-picker";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dt, PersonCell } from "@/components/ui/data-table";
import { PagerBar } from "@/components/ui/pager-bar";
import { cn, formatDateTime, formatTime, upperLatin } from "@/lib/utils";
import { exitedWithoutHost } from "@/components/visits/visit-exit";
import { VisitExitDialog } from "@/components/visits/visit-code";
import { RegisteredBy } from "@/components/visits/registered-by";
import { MeetingChips, meetingFact, receptionFact } from "@/components/visits/visit-chips";
import { AlertCircle, BellRing, CalendarRange, CheckCircle2, History, KeyRound, Loader2, LogIn, LogOut, MapPin, PencilLine, Phone, RotateCcw, Search, UserPlus, Users } from "lucide-react";
import { callGate } from "@/lib/gate-call";
import { loadGateData, prefetchGateData, seedGateData, useGateData } from "@/lib/gate-cache";
import { FactList, InOutCard } from "@/components/registers/record-layout";
import { OUTSIDERS_QUERY, outsidersQuery } from "@/lib/gate-queries";
import { DateField } from "@/components/ui/date-field";
import { LoadingPill } from "@/components/ui/loading-pill";
import { istDateString } from "@/lib/time/ist";
import { Modal, StatusBadge } from "@/components/ui/primitives";
import { BackButton } from "@/components/ui/back-button";
import { GoBackButton } from "@/components/ui/go-back-button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { LiveDateTime } from "@/components/registers/register-form";
import { HUB_PAGE_TOP, HubQrButton, HubScreenHeader, HubTiles, useHubView, useMinuteClock } from "@/components/visits/hub-tiles";
import { ListEmpty, ListError, ListLoading, PersonCard, PersonCardAction } from "@/components/visits/person-card";
import { CheckInQrScreen } from "@/components/visits/checkin-qr-screen";
import { ARRIVAL_COUNTS_QUERY } from "@/components/visits/arrival-alert";
import { useLiveTopics } from "@/lib/realtime/live";
import type { ArrivalCounts, StudentParents } from "@/server/actions/visit-requests";
import { ParentSearch, parentOf, type ParentWho } from "./parent-search";
import { COMING_FOR, COMING_FOR_KEYS, comingForFields, isComingFor, missingComingForDetail } from "@/lib/visits/visitor-categories";

/**
 * What was typed in the new-visitor form, kept for this browser tab until it is
 * saved: a mistaken Back loses nothing, and the form shows it again when it
 * opens. Removed on save and by "Clear form".
 */
const VISITOR_DRAFT_KEY = "gatepass:visitor-draft";
const VISITOR_DRAFT_MAX_AGE_MS = 12 * 60 * 60_000;
// Nothing chosen at first: the guard picks "Coming for", then the rest of the form shows
const EMPTY_VISITOR = {
  comingFor: "", name: "", phone: "", address: "", vehicleNumber: "", detail: "", hostProfileId: "", hostDepartment: "", withFaculty: "" as "" | "YES" | "NO", visitingStudent: "",
};
type VisitorDraft = { formData: typeof EMPTY_VISITOR; onFoot: boolean; at: number };

/** "5 min" / "2 h 10 min" / "3 d 7 h": how long they have been inside */
function insideDuration(t: ReturnType<typeof useT>, since: string | Date | null | undefined, now: number): string | null {
  if (!since) return null;
  const start = new Date(since).getTime();
  if (!Number.isFinite(start)) return null;
  const mins = Math.max(0, Math.floor((now - start) / 60_000));
  if (mins < 60) return t("{m} min", { m: mins });
  const h = Math.floor(mins / 60);
  if (h < 24) return t("{h} h {m} min", { h, m: mins % 60 });
  return t("{d} d {h} h", { d: Math.floor(h / 24), h: h % 24 });
}

function forgetVisitorDraft() {
  try {
    sessionStorage.removeItem(VISITOR_DRAFT_KEY);
  } catch {}
}

/** Screens behind the 4 buttons (?view=…); no view = the buttons ("qr": the buttons with the QR pop-up open) */
const VIEWS = ["qr", "gate", "new", "inside", "log"] as const;
type View = (typeof VIEWS)[number];

/** Photo link could not be loaded (shown instead of "Loading…" forever) */
const PHOTO_FAILED = "__failed__";

export function OutsidersClient() {
  const t = useT();
  // The 4 buttons (Show QR · Type it myself · Inside now · Old records); each opens its screen
  const { view, go, back } = useHubView(VIEWS);
  const formOpen = view === "new";
  const activeTab: "INSIDE" | "HISTORY" = view === "log" ? "HISTORY" : "INSIDE";
  const showList = view === "inside" || view === "log";
  // The 4 buttons are on screen (also under the QR pop-up)
  const onHub = view === "hub" || view === "qr";
  // Visitors waiting at the gate after scanning the QR (shown on the At the gate button;
  // same cached copy as the arrival pop-up, so no extra request)
  const arrivals = useGateData<ArrivalCounts | { error: string }>(
    onHub ? ARRIVAL_COUNTS_QUERY.key : null,
    ARRIVAL_COUNTS_QUERY.fetch,
    ARRIVAL_COUNTS_QUERY.topics
  );
  useLiveTopics(ARRIVAL_COUNTS_QUERY.topics, () => {}, onHub);
  const waiting = arrivals.data && "VISITORS" in arrivals.data ? arrivals.data.VISITORS : 0;
  // While the buttons show, today's Old records load quietly, so that button opens at once
  // (same key as the Old records screen: date | search | page)
  useEffect(() => {
    if (!onHub) return;
    const today = istDateString();
    prefetchGateData(`visitors-log|${today}||1`, () => callGate("getVisitorsBook", [{ date: today, q: "", page: 1 }], 15_000), ["visitors"]);
    // The faculty / staff list of the form's "Meeting", so the form opens without waiting
    void loadHosts();
  }, [onHub]);
  // "Inside 2 h 10 min" moves on by itself, once a minute (no requests)
  const now = useMinuteClock(view === "inside");
  // The visitor just registered: highlighted at the top of the list for a moment
  const [highlightId, setHighlightId] = useState<string | null>(null);
  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), 6000);
    return () => clearTimeout(timer);
  }, [highlightId]);
  const [searchQuery, setSearchQuery] = useState("");
  const openView = (v: View) => {
    setError(null);
    setSuccess(null);
    setSearchQuery("");
    go(v);
  };
  // Saved: the Inside now list, new visitor on top (Back still returns to the buttons)
  const closeForm = () => go("inside", { replace: true });
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [activeTab, searchQuery]);
  // The search sent to the server (both lists): after a short pause in typing; cleared at once
  const [listQuery, setListQuery] = useState("");
  useEffect(() => {
    const q = searchQuery.trim();
    const timer = setTimeout(() => setListQuery(q), q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // "Inside now (n)" on the buttons: the total sent with Inside now's first page
  // (same cached copy, so that screen opens at once); fetched again only when a
  // visitor is registered / let out (live), at any gate
  const insideFirst = useGateData<any>(onHub ? OUTSIDERS_QUERY.key : null, OUTSIDERS_QUERY.fetch, OUTSIDERS_QUERY.topics);
  // Inside now: one page (20, newest first) of the visitors on campus; each search / page is kept
  const insideQuery = outsidersQuery(listQuery, page);
  const insideList = useGateData<any>(view === "inside" ? insideQuery.key : null, insideQuery.fetch, insideQuery.topics, { keepPrevious: true });
  // Visitors let out here: off the list at once (the fresh list follows quietly), so a closed record never flashes back
  const [goneIds, setGoneIds] = useState<ReadonlySet<string>>(() => new Set());
  const insidePage: { rows: any[]; total: number; pageSize: number; page: number } | null = useMemo(() => {
    if (!insideList.data?.success) return null;
    const all: any[] = insideList.data.inside ?? [];
    const rows = goneIds.size ? all.filter((r) => !goneIds.has(r.id)) : all;
    return { rows, total: Math.max(0, insideList.data.total - (all.length - rows.length)), pageSize: insideList.data.pageSize, page: insideList.data.page };
  }, [insideList.data, goneIds]);
  const markGone = (id: string) => setGoneIds((g) => new Set(g).add(id));
  // The page's last visitors left: the server sent the last page; show it under its own number
  const servedPage = insidePage?.page;
  useEffect(() => {
    if (!servedPage || servedPage === page) return;
    seedGateData(outsidersQuery(listQuery, servedPage).key, insideList.data, Date.now(), OUTSIDERS_QUERY.topics);
    setPage(servedPage);
  }, [servedPage, page, listQuery, insideList.data]);
  /** After a visitor was let out here: the list on screen fetched again now */
  const reloadLists = () => {
    void insideList.reload();
    void visitorsLog.reload();
  };
  const [selectedOutsider, setSelectedOutsider] = useState<any>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  
  // Form state
    const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  
  // Visitor on foot: no vehicle number needed
  const [onFoot, setOnFoot] = useState(false);
  // Bumped after each registration so the department picker clears too
  const [formNonce, setFormNonce] = useState(0);
  // hostProfileId: faculty / staff they came to meet (meeting)
  const [formData, setFormData] = useState(EMPTY_VISITOR);


  // ── Parent of a student: found by roll no / name, the form fills itself ──
  const [parentNote, setParentNote] = useState<string | null>(null);
  // Parent picked from the search (their student is the person to visit: no box for it)
  const [parentPicked, setParentPicked] = useState(false);
  // Student not found: "Type details instead" shows the normal boxes
  const [parentTyping, setParentTyping] = useState(false);
  const fillFromParent = (s: StudentParents, who: ParentWho) => {
    // Guardian: anyone other than the father / mother — the guard types their name and phone
    if (who === "GUARDIAN") {
      setFormData((f) => ({ ...f, name: "", phone: "", address: s.homeAddress?.trim() || f.address, visitingStudent: `${s.name} (${s.roll})` }));
      setParentPicked(true);
      setParentNote(t("Guardian of {student}: type their name and phone.", { student: s.name }));
      return;
    }
    const p = parentOf(s, who);
    if (!p) return;
    const vehicle = (s.parentVehicle ?? "").trim().toUpperCase();
    const walks = /^ON FOOT$/.test(vehicle);
    setFormData((f) => ({
      ...f,
      name: p.name,
      phone: p.phone,
      address: s.homeAddress?.trim() || f.address,
      // Their usual vehicle (the guard can change it, or tap No vehicle)
      vehicleNumber: vehicle && !walks ? vehicle : f.vehicleNumber,
      visitingStudent: `${s.name} (${s.roll})`,
    }));
    if (walks) setOnFoot(true);
    else if (vehicle) setOnFoot(false);
    setParentPicked(true);
    const whoLabel = who === "FATHER" ? t("Father") : who === "MOTHER" ? t("Mother") : t("Guardian");
    setParentNote(t("Filled from {student}'s {who}. Check the details.", { student: s.name, who: whoLabel }));
  };

  // ── Unsaved details kept for this tab (see VISITOR_DRAFT_KEY) ──
  const typedSomething = onFoot || Object.values(formData).some((v) => String(v ?? "").trim() !== "");
  const [restoredDraft, setRestoredDraft] = useState(false);
  const draftChecked = useRef(false);
  // Opening the form: bring back what was typed before (read after the page is up, never while it is drawn on the server)
  useEffect(() => {
    if (!formOpen || draftChecked.current) return;
    draftChecked.current = true;
    let d: VisitorDraft | null = null;
    try {
      d = JSON.parse(sessionStorage.getItem(VISITOR_DRAFT_KEY) || "null");
    } catch {}
    if (!d || Date.now() - d.at > VISITOR_DRAFT_MAX_AGE_MS) return;
    // Only the boxes this form has (an older kept copy may hold others)
    const kept: Record<string, string> = { ...EMPTY_VISITOR };
    for (const k of Object.keys(EMPTY_VISITOR)) {
      const v = (d.formData as Record<string, unknown> | undefined)?.[k];
      if (typeof v === "string") kept[k] = v;
    }
    if (!isComingFor(kept.comingFor)) kept.comingFor = "";
    setFormData(kept as typeof EMPTY_VISITOR);
    setOnFoot(!!d.onFoot);
    setFormNonce((n) => n + 1);
    setRestoredDraft(true);
  }, [formOpen]);
  // Keep it while typing (after the check above, so an empty first render never wipes it)
  useEffect(() => {
    if (!formOpen || !draftChecked.current) return;
    try {
      if (typedSomething) {
        sessionStorage.setItem(VISITOR_DRAFT_KEY, JSON.stringify({ formData, onFoot, at: Date.now() } satisfies VisitorDraft));
      } else {
        sessionStorage.removeItem(VISITOR_DRAFT_KEY);
      }
    } catch {}
  }, [formOpen, typedSomething, formData, onFoot]);

  // Fetch photo URL when outsider is selected
  useEffect(() => {
    let cancelled = false;
    async function fetchUrl() {
      if (selectedOutsider?.photoUrl) {
        if (selectedOutsider.photoUrl.startsWith("data:") || selectedOutsider.photoUrl.startsWith("http")) {
          setPhotoUrl(selectedOutsider.photoUrl);
        } else {
          setPhotoUrl(null); // loading state
          const url = await callGate("getExitPhotoUrl", [selectedOutsider.photoUrl], 15_000).catch(() => null);
          if (!cancelled) setPhotoUrl(url || PHOTO_FAILED);
        }
      } else {
        setPhotoUrl(null);
      }
    }
    fetchUrl();
    return () => {
      cancelled = true;
    };
  }, [selectedOutsider]);

  const openOutsiderDetails = (outsider: any) => {
    setSelectedOutsider(outsider);
  };

  /** Empty form (after saving, or "Clear form"); the kept copy goes too */
  const clearVisitorForm = () => {
    setFormData(EMPTY_VISITOR);
    setOnFoot(false);
    setFormNonce((n) => n + 1);
    setParentNote(null);
    setParentPicked(false);
    setParentTyping(false);
    setRestoredDraft(false);
    forgetVisitorDraft();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    // Checked here first, in the form's order (the server checks the same)
    const stop = (message: string) => {
      setError(t(message));
      setTimeout(() => setError(null), 4000);
    };
    if (!isComingFor(formData.comingFor)) return stop("Choose what they are coming for");
    const coming = formData.comingFor;
    const comingOpts = { detail: formData.detail, hostProfileId: formData.hostProfileId, hostDepartment: formData.hostDepartment, student: formData.visitingStudent };
    const missingComing = missingComingForDetail(coming, comingOpts);
    if (missingComing) return stop(missingComing);
    // Other work: with a faculty member? (asked like the visitor's QR form)
    if (coming === "OTHER" && !formData.withFaculty) return stop("Tell us if the work is with a faculty member");
    if (coming === "OTHER" && formData.withFaculty === "YES" && !formData.hostProfileId && !formData.hostDepartment) return stop("Select the faculty member or the department");
    if (!formData.name.trim()) return stop("Enter the full name");
    if (!formData.phone.trim()) return stop("Enter the phone number");

    setLoading(true);
    try {
      const result: any = await callGate("registerOutsider", [{
        name: formData.name.trim(),
        phone: formData.phone.trim(),
        address: formData.address.trim(),
        vehicleNumber: onFoot ? "On foot" : formData.vehicleNumber.trim(),
        ...comingForFields(coming, comingOpts),
        hostDepartment: formData.hostProfileId ? "" : formData.hostDepartment,
      }], 20_000);
      
      if (result.success) {
        setSuccess(t("Visitor registered successfully!")); setTimeout(() => setSuccess(null), 4000);
        clearVisitorForm();
        // Back to the list's first page, with the new visitor at the top (highlighted)
        loadGateData(OUTSIDERS_QUERY.key, OUTSIDERS_QUERY.fetch, OUTSIDERS_QUERY.topics).catch(() => {});
        if (result.outsiderId) setHighlightId(String(result.outsiderId));
        setSearchQuery("");
        setPage(1);
        closeForm();
      } else {
        setError(t(result.error || "Failed to register")); setTimeout(() => setError(null), 4000);
      }
    } catch (err: any) {
      setError(actionErrorMessage(err, t("Failed to register visitor"))); setTimeout(() => setError(null), 3000);
    } finally {
      setLoading(false);
    }
  };

  // Visitor who came to meet a faculty / staff member: leaves only with the exit code
  const [exitFor, setExitFor] = useState<any | null>(null);
  // Head Security / Admin may let a visitor out without the code (with a reason)
  const canOverrideExit = !!insideList.data?.canOverride;
  // The visitor being marked exited (the buttons wait meanwhile, so a double tap sends one request)
  const [exitingId, setExitingId] = useState<string | null>(null);
  // Visitor waiting for "Exit?"
  const [confirmExit, setConfirmExit] = useState<any | null>(null);
  const handleMarkExited = (person: any) => {
    if (exitingId) return;
    if (person.visitPass?.needsCode) {
      setExitFor(person);
      return;
    }
    setConfirmExit(person);
  };
  const doMarkExited = async (person: any) => {
    if (exitingId) return;
    setExitingId(person.id);
    try {
      const res: any = await callGate("markOutsiderExited", [person.id], 20_000);
      if (res?.success) {
        markGone(person.id);
        setSuccess(t("Marked as exited")); setTimeout(() => setSuccess(null), 3000);
        reloadLists();
      } else if (res?.needsCode) {
        // The list was old (no code shown yet): ask for the code now and refresh the list
        setExitFor({ ...person, visitPass: { ...(person.visitPass ?? {}), hostName: res.hostName ?? person.visitPass?.hostName, needsCode: true, locked: !!res.locked } });
        reloadLists();
      } else {
        setError(t(res?.error || "Failed to mark exited")); setTimeout(() => setError(null), 4000);
      }
    } catch (err: any) {
      setError(t(err?.message || "Failed to mark exited")); setTimeout(() => setError(null), 4000);
    } finally {
      setExitingId(null);
    }
  };

  
  /** The exit code (or Head Security's reason) from the pop-up: the server's answer goes back to it */
  const markExitWithCode = async (person: any, input: { code?: string; overrideReason?: string }) => {
    const res: any = await callGate("markOutsiderExited", [person.id, input], 20_000);
    if (res?.success) {
      markGone(person.id);
      setSuccess(t("Marked as exited")); setTimeout(() => setSuccess(null), 3000);
      reloadLists();
    } else if (res?.locked) {
      // The list shows "Code locked" from now on
      reloadLists();
    }
    return res ?? { success: false };
  };

  /** Pager size until the first page arrives (the server sends its own page size) */
  const ITEMS_PER_PAGE = 20;

  // Entry/Exit Log: pick a day (default today); every visitor who came that day
  const [logDate, setLogDate] = useState(() => istDateString());
  // Only while the Log tab is open; each day / search / page is kept, so going back is instant
  const visitorsLog = useGateData<any>(
    activeTab === "HISTORY" ? `visitors-log|${logDate}|${listQuery}|${page}` : null,
    () => callGate("getVisitorsBook", [{ date: logDate, q: listQuery, page }], 15_000),
    ["visitors"], { keepPrevious: true }
  );
  const log: { rows: any[]; total: number; pageSize: number } | null = visitorsLog.data?.success
    ? {
        total: visitorsLog.data.total,
        pageSize: visitorsLog.data.pageSize,
        // Same shape as the visitor list (details popup, photo)
        rows: visitorsLog.data.rows.map((r: any) => ({
          ...r,
          visitingStudent: r.personToVisit,
          entryTime: r.inTime,
          exitTime: r.outTime,
        })),
      }
    : null;
  const logLoading = visitorsLog.loading || visitorsLog.refreshing;

  // Inside now: this page only (the server searched and paged)
  const paginatedInside: any[] = insidePage ? insidePage.rows : [];

  // Log tab: the chosen day only (nothing from another day while it loads)
  const paginatedHistory = log ? log.rows : [];

  const errorAlert = error && (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3.5 text-red-700">
      <AlertCircle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
      <p className="text-lg font-bold leading-snug">{error}</p>
    </div>
  );
  // Saved / exited: a clear green strip right here, sliding in and out
  const successAlert = <InlineNotice message={success} />;

  const labelCls = "field-label block text-sm font-medium text-zinc-300";
  const categoryChip = "inline-flex shrink-0 items-center rounded-full border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-[11px] font-medium text-zinc-300";
  const selectCls =
    "flex h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10 [&>option]:bg-zinc-900";
  const requiredMark = <span className="text-orange-400">*</span>;
  const optionalTag = <span className="font-normal text-zinc-500">({t("optional")})</span>;

  // ── New visitor form: "Coming for" first, then the boxes ──
  const comingFor = isComingFor(formData.comingFor) ? formData.comingFor : null;
  const isParent = comingFor === "PARENT";
  // A parent's boxes show once their student is picked, or after "Type details
  // instead" (or when a kept draft already filled them)
  const showDetails =
    !!comingFor && (!isParent || parentPicked || parentTyping || !!(formData.name.trim() || formData.visitingStudent.trim()));
  const pickComingFor = (value: string) => {
    if (value === formData.comingFor) return;
    setFormData({ ...formData, comingFor: value, detail: "", hostProfileId: "", hostDepartment: "", withFaculty: "", visitingStudent: "" });
    setParentPicked(false);
    setParentTyping(false);
    setParentNote(null);
  };

  return (
    // Lists of people (Waiting to accept, Inside now): one readable column on tablets / desktops
    <div
      className={cn(
        "mx-auto space-y-5 sm:space-y-6 pb-24 sm:pb-8",
        view === "inside" || view === "gate" ? "max-w-[720px]" : "max-w-5xl",
        HUB_PAGE_TOP
      )}
    >
      {/* The 4 buttons; every other screen has the round "←" in the same place */}
      {onHub ? (
        <>
          <div className="min-w-0">
            <GoBackButton className="mb-3" />
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-600 text-white">
                <Users className="h-5 w-5" />
              </span>
              <h1 className="min-w-0 flex-1 break-words text-2xl font-bold leading-tight tracking-tight text-zinc-100 sm:text-3xl">{t("Visitors")}</h1>
              {/* The check-in QR, as a pop-up (like the registers list's QR button) */}
              <HubQrButton register="VISITORS" label={`${t("Show QR")} — ${t("Visitors Book")}`} onClick={() => openView("qr")} />
            </div>
          </div>
          <HubTiles
            tiles={[
              {
                key: "gate",
                icon: BellRing,
                title: t("Waiting"),
                hint: t("Check and accept"),
                count: arrivals.data ? waiting : null,
                primary: true,
                onClick: () => openView("gate"),
              },
              {
                key: "new",
                icon: PencilLine,
                title: t("Manual entry"),
                hint: t("Fill here"),
                onClick: () => openView("new"),
              },
              {
                key: "inside",
                icon: MapPin,
                title: t("Inside now"),
                hint: t("Mark exit"),
                count: insideFirst.data?.success ? insideFirst.data.total : null,
                onClick: () => openView("inside"),
              },
              {
                key: "log",
                icon: History,
                title: t("Old records"),
                hint: t("Any day"),
                onClick: () => openView("log"),
              },
            ]}
          />
          {view === "qr" && (
            <Modal open onClose={back} title={`${t("Visitors Book")} — ${t("Show QR")}`} className="max-w-xl">
              <CheckInQrScreen register="VISITORS" inModal />
            </Modal>
          )}
        </>
      ) : view === "gate" ? (
        <CheckInQrScreen register="VISITORS" showQr={false} onBack={back} />
      ) : (
        <HubScreenHeader
          onBack={back}
          title={view === "new" ? t("New visitor") : view === "inside" ? t("Inside now") : t("Old records")}
          subtitle={t("Visitors Book")}
          // Everyone inside (hidden while searching: the pager shows the matches)
          count={view === "inside" && insidePage && !listQuery ? insidePage.total : null}
          busy={view === "inside" && insideList.refreshing}
        />
      )}

      {/* Messages (the form shows its own, next to the submit button) */}
      {(onHub || showList) && errorAlert}
      {(onHub || showList) && successAlert}

      {/* Filters: search (both lists) and, for the log, the day — one row on wider screens */}
      {showList && (
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="relative w-full lg:max-w-sm lg:flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="search"
              placeholder={t("Search visitors...")}
              aria-label={t("Search visitors...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-12 w-full rounded-full border border-zinc-800 bg-zinc-900 pl-11 pr-4 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
            />
          </div>
          {activeTab === "HISTORY" && (
            <div className="lg:flex-1">
            {/* One day (date picker), today, or every visitor ever (newest first) */}
            <div className="flex items-center gap-2">
              <DateField
                aria-label={t("Date")}
                value={logDate === "all" ? "" : logDate}
                max={istDateString()}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setLogDate(e.target.value);
                  setPage(1);
                }}
                className="h-12 min-w-0 flex-1 sm:w-56 sm:flex-none"
              />
              <div className="flex shrink-0 gap-2">
                {logDate !== istDateString() && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogDate(istDateString());
                      setPage(1);
                    }}
                    className="h-12 whitespace-nowrap rounded-full border border-zinc-800 bg-zinc-900 px-3 sm:px-4 text-sm font-medium text-orange-500 hover:bg-zinc-950"
                  >
                    {t("Today")}
                  </button>
                )}
                <button
                  type="button"
                  aria-pressed={logDate === "all"}
                  onClick={() => {
                    setLogDate("all");
                    setPage(1);
                  }}
                  // Same as every list's "All dates": light blue, solid blue with ✓ when selected
                  className={`inline-flex h-12 items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-3 sm:px-4 text-base font-semibold transition-colors ${
                    logDate === "all" ? "border-sky-600 bg-sky-600 text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.7)]" : "border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15"
                  }`}
                >
                  {logDate === "all" ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <CalendarRange className="h-5 w-5 shrink-0" aria-hidden="true" />}
                  {t("All dates")}
                </button>
              </div>
            </div>
            </div>
          )}
        </div>
      )}

      {/* New visitor screen */}
      {formOpen && (
        <div className="mx-auto max-w-2xl">
          <Card>
            <CardContent className="p-5 sm:p-6">
              <form onSubmit={handleSubmit} autoComplete="off" data-look="clear" className="space-y-6">

                {/* Brought-back details, and one tap to start again */}
                {(restoredDraft || typedSomething) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {restoredDraft ? (
                      <p className="flex min-w-0 items-center gap-1.5 text-base font-semibold text-emerald-700">
                        <History className="h-5 w-5 shrink-0" aria-hidden="true" /> {t("Your unsaved details were kept.")}
                      </p>
                    ) : (
                      <span />
                    )}
                    {typedSomething && (
                      <button
                        type="button"
                        onClick={clearVisitorForm}
                        className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border-2 border-red-500/50 bg-red-500/10 px-5 text-sm font-semibold text-red-600 transition-[background-color,transform] hover:bg-red-500/15 active:scale-[0.97]"
                      >
                        <RotateCcw className="h-[18px] w-[18px]" aria-hidden="true" />
                        {t("Clear form")}
                      </button>
                    )}
                  </div>
                )}

                {/* 1. Coming for, first: the rest of the form follows it */}
                <div className="space-y-1.5">
                  <label htmlFor="visitor-coming-for" className={labelCls}>
                    {t("Coming for")} {requiredMark}
                  </label>
                  <ThemedSelect
                    id="visitor-coming-for"
                    value={comingFor ?? ""}
                    onChange={(e) => pickComingFor(e.target.value)}
                    className={selectCls}
                  >
                    <option value="">{t("— Select —")}</option>
                    {COMING_FOR_KEYS.map((k) => (
                      <option key={k} value={k}>{t(COMING_FOR[k].label)}</option>
                    ))}
                  </ThemedSelect>
                </div>

                {/* Parent / Guardian: find the student; picking who came fills the boxes from the saved details */}
                {isParent && (
                  <div className="space-y-2">
                    <ParentSearch onPick={fillFromParent} label={t("Find the student: roll no or name")} onTypeDetails={() => setParentTyping(true)} />
                    {parentNote && (
                      <p role="status" className="flex items-start gap-2 px-1 text-sm font-medium text-emerald-500">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> {parentNote}
                      </p>
                    )}
                    {!showDetails && (
                      <button
                        type="button"
                        onClick={() => setParentTyping(true)}
                        className="flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-orange-500 bg-white px-4 py-2 text-center text-base font-bold leading-snug text-orange-700 transition-colors hover:bg-orange-50 active:scale-[0.99]"
                      >
                        <PencilLine className="h-5 w-5 shrink-0" aria-hidden="true" />
                        {t("Not listed? Type the details")}
                      </button>
                    )}
                  </div>
                )}

                {showDetails && (
                  <>
                    {/* Who: name and phone (needed), address (optional) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label htmlFor="visitor-name" className={labelCls}>
                          {t("Full Name")} {requiredMark}
                        </label>
                        <Input id="visitor-name" required autoComplete="off" autoCapitalize="words" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className={`text-base sm:text-sm`} />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="visitor-phone" className={labelCls}>
                          {t("Phone Number")} {requiredMark}
                        </label>
                        <Input id="visitor-phone" required type="tel" inputMode="tel" autoComplete="off" maxLength={15} value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value})} className={`text-base sm:text-sm`} />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <label htmlFor="visitor-address" className={labelCls}>
                          {t("Address / Company")}
                        </label>
                        <Input id="visitor-address" maxLength={300} value={formData.address} onChange={e => setFormData({...formData, address: e.target.value})} className={`text-base sm:text-sm`} />
                      </div>
                    </div>

                    {/* Vehicle number (optional), full width; "No vehicle" on its own line for visitors on foot */}
                    <div className="space-y-2">
                      <label htmlFor="visitor-vehicle" className={labelCls}>
                        {t("Vehicle Number")}
                      </label>
                      <Input
                        id="visitor-vehicle"
                        disabled={onFoot}
                        autoComplete="off"
                        autoCapitalize="characters"
                        maxLength={30}
                        placeholder={onFoot ? t("No vehicle") : undefined}
                        value={onFoot ? "" : formData.vehicleNumber}
                        onChange={(e) => setFormData({ ...formData, vehicleNumber: upperLatin(e.target.value) })}
                        className={`w-full text-base sm:text-sm disabled:opacity-60`}
                      />
                      <button
                        type="button"
                        role="switch"
                        aria-checked={onFoot}
                        onClick={() => setOnFoot((v) => !v)}
                        className={`flex min-h-12 w-full items-center justify-center rounded-2xl border px-4 py-2 text-center text-sm font-medium leading-snug transition-colors ${
                          onFoot
                            ? "border-orange-500/50 bg-orange-500/10 text-orange-400"
                            : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                        }`}
                      >
                        {onFoot ? "✓ " : ""}{t("No vehicle (on foot)")}
                      </button>
                    </div>

                    {/* The one extra box for what they are coming for (a parent needs none) */}
                    {comingFor === "MEETING" && (
                      <div className="space-y-1.5">
                        <label htmlFor="visitor-host" className={`${labelCls} flex items-center gap-1.5`}>
                          <KeyRound className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t(COMING_FOR.MEETING.detailLabel)} {requiredMark}
                        </label>
                        <HostPicker
                          key={`host-${formNonce}`}
                          id="visitor-host"
                          value={formData.hostProfileId}
                          onChange={(v) => setFormData((f) => ({ ...f, hostProfileId: v, ...(v ? { hostDepartment: "" } : {}) }))}
                          department={formData.hostDepartment}
                          onDepartmentChange={(d) => setFormData((f) => ({ ...f, hostDepartment: d, ...(d ? { hostProfileId: "" } : {}) }))}
                        />
                      </div>
                    )}
                    {(comingFor === "DELIVERY" || comingFor === "OTHER") && (
                      <div className="space-y-1.5">
                        <label htmlFor="visitor-detail" className={labelCls}>
                          {t(COMING_FOR[comingFor].detailLabel)} {comingFor === "OTHER" ? requiredMark : optionalTag}
                        </label>
                        <Input id="visitor-detail" maxLength={200} autoComplete="off" value={formData.detail} onChange={(e) => setFormData({ ...formData, detail: e.target.value })} className="text-base sm:text-sm" />
                      </div>
                    )}
                    {/* Other work: with a faculty member? Yes → the faculty (they are told, and the visitor needs their exit code to leave) */}
                    {comingFor === "OTHER" && (
                      <div className="space-y-1.5">
                        <p className={labelCls}>
                          {t("Is the work with a faculty member?")} {requiredMark}
                        </p>
                        <div role="radiogroup" className="grid grid-cols-2 gap-2">
                          {(["YES", "NO"] as const).map((v) => {
                            const on = formData.withFaculty === v;
                            return (
                              <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                onClick={() => setFormData((f) => ({ ...f, withFaculty: v, ...(v === "NO" ? { hostProfileId: "", hostDepartment: "" } : {}) }))}
                                className={`h-12 rounded-2xl border-[1.5px] text-base font-semibold transition-colors ${
                                  on
                                    ? "border-transparent bg-gradient-to-b from-[#4f7cf0] to-[#2448c4] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(36,72,196,0.75)]"
                                    : "border-zinc-500 bg-white text-zinc-200 hover:border-orange-500/60"
                                }`}
                              >
                                {on ? "✓ " : ""}
                                {t(v === "YES" ? "Yes" : "No")}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {comingFor === "OTHER" && formData.withFaculty === "YES" && (
                      <div className="space-y-1.5">
                        <label htmlFor="visitor-host-other" className={`${labelCls} flex items-center gap-1.5`}>
                          <KeyRound className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t("Select faculty")} {requiredMark}
                        </label>
                        <HostPicker
                          key={`host-other-${formNonce}`}
                          id="visitor-host-other"
                          value={formData.hostProfileId}
                          onChange={(v) => setFormData((f) => ({ ...f, hostProfileId: v, ...(v ? { hostDepartment: "" } : {}) }))}
                          department={formData.hostDepartment}
                          onDepartmentChange={(d) => setFormData((f) => ({ ...f, hostDepartment: d, ...(d ? { hostProfileId: "" } : {}) }))}
                        />
                      </div>
                    )}

                    <LiveDateTime />
                  </>
                )}

                {errorAlert}
                {successAlert}

                {showDetails && (
                  <Button type="submit" className="h-14 w-full whitespace-normal text-center text-base leading-tight" size="lg" disabled={loading}>
                    {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <UserPlus className="h-5 w-5" />}
                    {loading ? t("Registering…") : t("Save & let in")}
                  </Button>
                )}
                <button
                  type="button"
                  onClick={back}
                  disabled={loading}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-zinc-300 bg-white font-semibold text-zinc-700 hover:bg-zinc-100 text-base disabled:opacity-60"
                >
                  ✕ {t("Cancel")}
                </button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Inside now: one card per visitor, Mark exit on the right (tablets) or under (phones) */}
      {view === "inside" && (
        <>
          <LoadingPill active={insideList.loading || insideList.refreshing} />
          {insideList.error ? (
            <ListError message={t(insideList.error)} onRetry={() => void insideList.reload()} />
          ) : !insidePage ? (
            <ListLoading />
          ) : paginatedInside.length === 0 ? (
            <ListEmpty
              icon={MapPin}
              title={searchQuery ? t("No active visitors match your search.") : t("No active visitors inside campus")}
              hint={searchQuery ? undefined : t("Visitors currently on campus will appear here.")}
            />
          ) : (
            <ul className="animate-fade-in space-y-2.5">
              {paginatedInside.map((person) => {
                const meeting = person.visitPass && person.visitPass.status !== "EXITED" ? person.visitPass : null;
                return (
                  <li key={person.id} className="min-w-0">
                    <PersonCard
                      name={person.name || "—"}
                      phone={person.phone}
                      details={meeting ? undefined : person.purpose ? t(person.purpose) : undefined}
                      chips={meeting && <MeetingChips meeting={{ ...meeting, open: true, met: meeting.status === "MET" }} />}
                      time={`${t("In")} ${formatTime(person.entryTime)}${insideDuration(t, person.entryTime, now) ? ` · ${insideDuration(t, person.entryTime, now)}` : ""}`}
                      highlight={highlightId === person.id}
                      onOpen={() => openOutsiderDetails(person)}
                      action={
                        <PersonCardAction
                          icon={LogOut}
                          label={t("Mark exit")}
                          onClick={() => handleMarkExited(person)}
                          busy={exitingId === person.id}
                          disabled={!!exitingId}
                        />
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <PagerBar
            page={page}
            pageSize={insidePage ? insidePage.pageSize : ITEMS_PER_PAGE}
            total={insidePage ? insidePage.total : 0}
            onPageChange={setPage}
            itemLabel={t("visitors")}
          />
        </>
      )}

      {/* Today's log (any day) */}
      {view === "log" && (
        <>
          <LoadingPill active={logLoading} />
          <Card className={`overflow-hidden transition-opacity ${logLoading ? "opacity-60" : ""}`}>
            {visitorsLog.error ? (
              <div role="alert" className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                <AlertCircle className="h-6 w-6 text-red-400" />
                <p className="text-sm font-medium text-red-400">{t(visitorsLog.error)}</p>
                <Button variant="outline" className="h-11" onClick={() => void visitorsLog.reload()}>
                  <RotateCcw className="h-4 w-4" /> {t("Try Again")}
                </Button>
              </div>
            ) : !log ? (
              <div className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading…")}
              </div>
            ) : paginatedHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-zinc-950 text-zinc-500">
                  <History className="h-5 w-5" />
                </span>
                <p className="text-sm font-medium text-zinc-300">{t("No visitor logs found")}</p>
                <p className="text-xs text-zinc-500">
                  {searchQuery ? t("No records match your search query.") : t("Past visitor entries and exits will appear here.")}
                </p>
              </div>
            ) : (
              <>
                {/* Phones: stacked rows */}
                <ul className={`lg:hidden ${dt.mobileList}`}>
                  {paginatedHistory.map((mov: any) => (
                    <li key={mov.id}>
                      <button
                        type="button"
                        onClick={() => openOutsiderDetails(mov)}
                        className="w-full space-y-2.5 px-4 py-4 text-left transition-colors hover:bg-zinc-950/70"
                      >
                        <div className="flex items-center gap-3">
                          <PersonCell
                            className="flex-1"
                            name={mov.name || "—"}
                            sub={[mov.phone, t(mov.category)].filter(Boolean).join(" · ")}
                          />
                          <StatusBadge status={mov.status} pass={mov} />
                        </div>
                        {/* Entry and exit as two tinted blocks: green in, coral out (grey while still inside) */}
                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0 rounded-2xl border-[1.5px] border-emerald-500/30 bg-emerald-50 px-3 py-2">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                              <LogIn className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{t("Entry Time")}</span>
                            </div>
                            <div className="mt-1 text-sm font-bold leading-snug text-zinc-100 tabular-nums">{formatDateTime(new Date(mov.entryTime))}</div>
                          </div>
                          <div className={`min-w-0 rounded-2xl border-[1.5px] px-3 py-2 ${mov.exitTime ? "border-orange-500/30 bg-orange-50" : "border-zinc-700/60 bg-zinc-950"}`}>
                            <div className={`flex items-center gap-1.5 text-xs font-bold ${mov.exitTime ? "text-orange-700" : "text-zinc-500"}`}>
                              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{t("Exit Time")}</span>
                            </div>
                            <div className={`mt-1 text-sm font-bold leading-snug tabular-nums ${mov.exitTime ? "text-zinc-100" : "text-zinc-500"}`}>{mov.exitTime ? formatDateTime(new Date(mov.exitTime)) : "—"}</div>
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>

                {/* Tablet & up: table */}
                <div className={`hidden lg:block ${dt.wrap}`}>
                  <table className={dt.table}>
                    <thead>
                      <tr>
                        <th className={dt.th}>{t("Name & Phone")}</th>
                        <th className={dt.th}>{t("Category / Purpose")}</th>
                        <th className={dt.th}>{t("Entry Time")}</th>
                        <th className={dt.th}>{t("Exit Time")}</th>
                        <th className={dt.thRight}>{t("Status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedHistory.map((mov: any) => (
                        <tr key={mov.id} className={dt.trClickable} onClick={() => openOutsiderDetails(mov)}>
                          <td className={dt.td}>
                            <PersonCell name={mov.name || "—"} sub={mov.phone} />
                          </td>
                          <td className={dt.td}>
                            <span className="font-medium text-zinc-200">{t(mov.category)}</span>
                            <p className="mt-0.5 max-w-[220px] truncate text-xs text-zinc-500">{mov.purpose}</p>
                          </td>
                          <td className={dt.td}>
                            <span className="tabular-nums">{formatDateTime(new Date(mov.entryTime))}</span>
                          </td>
                          <td className={dt.td}>
                            <span className="tabular-nums">{mov.exitTime ? formatDateTime(new Date(mov.exitTime)) : "-"}</span>
                          </td>
                          <td className={`${dt.tdActions}`}>
                            <StatusBadge status={mov.status} pass={mov} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
          <PagerBar
            page={page}
            pageSize={log ? log.pageSize : ITEMS_PER_PAGE}
            total={log ? log.total : 0}
            onPageChange={setPage}
            itemLabel={t("records")}
          />
        </>
      )}

      {/* Visitor Details Modal */}
      <Modal
        open={!!selectedOutsider}
        onClose={() => setSelectedOutsider(null)}
        title={t("Visitor Details")}
        className="max-w-xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80"
      >
        {selectedOutsider && (
          <div className="space-y-5">
            {/* Who: photo, name, kind of visitor, inside or left, call */}
            <div className="flex items-start gap-4">
              <div className="flex h-24 w-24 sm:h-28 sm:w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
                {selectedOutsider.photoUrl ? (
                  photoUrl === PHOTO_FAILED ? (
                    <span className="px-2 text-center text-xs text-zinc-500">{t("Photo unavailable")}</span>
                  ) : photoUrl ? (
                    <img src={photoUrl} alt="Visitor" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full animate-pulse items-center justify-center bg-zinc-950">
                      <span className="text-xs text-zinc-500">{t("Loading…")}</span>
                    </div>
                  )
                ) : (
                  <span className="text-3xl font-semibold text-orange-500">{String(selectedOutsider.name || "?").charAt(0)}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-2xl font-bold leading-snug text-zinc-100 break-words">{selectedOutsider.name}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex shrink-0 items-center rounded-full border-[1.5px] border-zinc-600 bg-zinc-950 px-3 py-1 text-base font-bold text-zinc-200">{t(selectedOutsider.category)}</span>
                  <StatusBadge status={selectedOutsider.status} pass={selectedOutsider} className="!px-3 !py-1 !text-base" />
                </div>
                {selectedOutsider.phone && (
                  <a
                    href={`tel:${selectedOutsider.phone}`}
                    className="mt-3 inline-flex h-12 items-center gap-2 rounded-full bg-orange-600 px-5 text-lg font-bold text-white hover:bg-orange-700"
                  >
                    <Phone className="h-5 w-5" />
                    <span className="tabular-nums">{selectedOutsider.phone}</span>
                  </a>
                )}
              </div>
            </div>

            {/* When: came in, left */}
            <InOutCard
              sides={[
                {
                  label: t("In"),
                  time: selectedOutsider.entryTime ? formatDateTime(new Date(selectedOutsider.entryTime)) : null,
                  detail: selectedOutsider.gate || null,
                  direction: "IN",
                },
                {
                  label: t("Out"),
                  time: selectedOutsider.exitTime ? formatDateTime(new Date(selectedOutsider.exitTime)) : null,
                  pending: t("Still inside"),
                  direction: "OUT",
                },
              ]}
            />

            {/* Why: who they came for */}
            <FactList
              title={t("Visit")}
              facts={[
                { label: t("Person to Visit"), value: selectedOutsider.visitingStudent, tone: "key" },
                { label: t("Department"), value: selectedOutsider.department },
                meetingFact(t, selectedOutsider.visitPass),
                receptionFact(t, selectedOutsider.visitPass),
                { label: t("Purpose of Visit"), value: selectedOutsider.purpose, wide: true, tone: "key" },
                { label: t("Vehicle Number"), value: selectedOutsider.vehicleNumber },
                { label: t("Remarks"), value: selectedOutsider.remarks, wide: true },
              ]}
            />
            <FactList title={t("Visitor")} facts={[{ label: t("Address"), value: selectedOutsider.address, wide: true }]} />

            {/* Who wrote it down */}
            {selectedOutsider.recordedByName && (
              <RegisteredBy name={selectedOutsider.recordedByName} />
            )}

            {selectedOutsider.status === "INSIDE" && (
              <Button
                className="h-12 w-full"
                onClick={() => {
                  handleMarkExited(selectedOutsider);
                  setSelectedOutsider(null);
                }}
              >
                <LogOut className="h-4 w-4" />
                {t("Mark as Exited Now")}
              </Button>
            )}
          </div>
        )}
      </Modal>

      {/* Plain exit: a quick confirmation */}
      <ConfirmDialog
        open={!!confirmExit}
        onClose={() => setConfirmExit(null)}
        title={t("Mark this visitor as exited?")}
        description={confirmExit ? `${confirmExit.name || "—"} · ${t("In")} ${formatTime(confirmExit.entryTime)}` : ""}
        confirmText={t("Exit")}
        variant="info"
        onConfirm={() => confirmExit && doMarkExited(confirmExit)}
      />

      {/* Came to meet someone: the visitor's 4-digit exit code (or Head Security's reason) */}
      {exitFor && (
        <VisitExitDialog
          key={exitFor.id}
          open
          onClose={() => setExitFor(null)}
          visitorName={exitFor.name || "—"}
          hostName={exitFor.visitPass?.hostName ?? ""}
          canOverride={canOverrideExit}
          locked={!!exitFor.visitPass?.locked}
          onSubmit={(input) => markExitWithCode(exitFor, input)}
        />
      )}
    </div>
  );

}
