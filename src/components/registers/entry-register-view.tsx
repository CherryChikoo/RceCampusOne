"use client";
import { InlineNotice } from "@/components/ui/inline-notice";
import { ThemedSelect } from "@/components/ui/themed-select";
import { callGate } from "@/lib/gate-call";
import { ZoomablePhoto } from "@/components/ui/zoomable-photo";
import { LoadingPill } from "@/components/ui/loading-pill";
import { useT } from "@/components/providers/language-provider";
import { hostNameLabel } from "@/lib/visits/host-label";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, Wallet, Paperclip, Receipt, CheckCircle2, ShieldCheck, Timer, ChevronDown, ChevronRight, Info, Clock, Eye, FilePlus2, FileText, History, Loader2, LogIn, LogOut, MapPin, PencilLine, Phone, Plus, Power, Trash2, Users, XCircle, AlertCircle, AlertTriangle } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Modal } from "@/components/ui/primitives";
import { Card } from "@/components/ui/card";
import { dt, IconAction, RowActions } from "@/components/ui/data-table";
import { PagerBar } from "@/components/ui/pager-bar";
import { cn, formatTime, withTimeout } from "@/lib/utils";
import type { EntryRegister, FieldDef } from "@/lib/registers/definitions";
import { REGISTER_BY_KEY, canEstateAct, isEntryRegister, type RegisterKey } from "@/lib/registers/definitions";
import { WORK_FOR_SEP, groupWorkFor } from "@/lib/registers/work-for-groups";
import { WorkForPicker } from "./work-for-picker";
import { MERGED_VIEWS, bookKeysOf, isMergedKey, mergedKeyOfBook, mergedValueOf, isCoolieBook, coolieListOfBook, coolieListOfRow, type CoolieList, pendingActions, updatableFields, yesNoWords, ESTATE_BOOKS, detailEditFields, estateEditFields, ESTATE_CHANGE_HOURS, BILL_PAY_MODES, billStateOf } from "@/lib/registers/definitions";
import { adminDeleteRegisterEntry, adminUpdateRegisterEntry, verifyRegisterEntry } from "@/server/actions/registers";
import { fetchEntryList, invalidateEntryLists, markEntryListsStale, peekEntryList } from "./entry-list-cache";
import { exitedWithoutHost } from "@/components/visits/visit-exit";
import { visitExitMessage } from "@/components/visits/visit-code";
import { MeetingChips, meetingFact, receptionFact } from "@/components/visits/visit-chips";
import { useLiveTopics } from "@/lib/realtime/live";
import { actionErrorMessage } from "@/lib/deployment";
import { AdminEditForm, CloseRecordForm, MovementForm, PhotoInput, RegisterForm, restoreRegisterDraft, takeRegisterDraft, wasFormOpen, type StaffOption, MultiPhotoInput, photoList, TypedRows } from "./register-form";
import { useSecurityLook } from "@/lib/ui/security-look";
import { useGateData } from "@/lib/gate-cache";
import { exitBatches, workersInside } from "@/lib/registers/validate";
import { formatFieldValue, formatInstant, newClientToken, formatClock } from "./format";
import { displayValue, registerMessage, countPairs } from "./localize";
import { FactList, InOutCard, RecordHeader, type Fact, type MoveSide } from "./record-layout";
import { CooliePicker, SirosPersonDialog, prefetchSirosPerson, useSirosPeople } from "./siros-people";
import { CoolieBar, CoolieRowCard, type CoolieForm, type CoolieKind, type CoolieRowInfo } from "./coolie-actions";
import { coolieSupplementPayments, type CooliePayment } from "@/lib/registers/coolie-pay";
import type { Translate } from "@/lib/i18n";
import { RegisterToolbar, useRegisterFilters } from "./toolbar";
import { fetchInsideEntries, invalidateInsideEntries, peekInsideEntries } from "./inside-entries";
import { insideForLabel, useMinuteClock } from "@/components/visits/hub-tiles";
import { START_BUTTON_FROM, vehicleEventsOf, vehicleState, workHours } from "@/lib/registers/work-vehicle";
import { startsWithOut } from "@/lib/registers/inside-choice";
import { ListEmpty, ListLoading, PersonCard, PersonCardAction } from "@/components/visits/person-card";

type Supplement = {
  id: string;
  kind: string;
  data: Record<string, any>;
  reason: string | null;
  createdAt: string;
  recordedByName: string;
  recordedByRole: string;
  recordedByEmployeeId: string | null;
  recordedAtGate: string | null;
};
type Entry = {
  id: string;
  /** The book the record is in (a merged list holds two books) */
  register?: string;
  entryDate: string;
  createdAt: string;
  recordedByName: string;
  recordedByRole: string;
  recordedByEmployeeId: string | null;
  recordedAtGate: string | null;
  original: Record<string, any>;
  current: Record<string, any>;
  supplements: Supplement[];
  /** Came to meet a faculty / staff member (going out needs the 4-digit exit code while needsCode; never the code itself) */
  visit?: {
    hostName: string;
    open: boolean;
    met: boolean;
    metAt: string | null;
    needsCode: boolean;
    locked: boolean;
    exitMethod: string | null;
    overrideReason: string | null;
    exitedByName: string | null;
    receptionOutcome: string | null;
    receptionNote: string | null;
    receptionByName: string | null;
    receptionAt: string | null;
  } | null;
};

function recorderLine(r: { recordedByName: string; recordedByRole: string; recordedByEmployeeId: string | null; recordedAtGate: string | null }, t: Translate) {
  return [r.recordedByName, r.recordedByEmployeeId, r.recordedAtGate, r.recordedByRole === "ADMIN" ? t("Admin") : null].filter(Boolean).join(" • ");
}

/** "Record In" / "Record Out" / "Mark workers out" — what the guard can still record. */
function nextActionLabel(def: EntryRegister, current: Record<string, any>, t: Translate): string | null {
  const p = pendingActions(def, current);
  if (p.next) return t("Record {side}", { side: p.next.label });
  if (p.groups.length) return t("Mark {group} out", { group: p.groups[0].group.label.toLowerCase() });
  return null;
}

/** Table headings: a little larger and darker than the shared ones, so each column reads clearly */
const TH = "text-xs! text-zinc-400! py-3.5!";

/** Coolie / gate stock books (and their merged Security view): their records show a "Work for" tag */
const hasWorkFor = (key: string) => isMergedKey(key) || !!mergedKeyOfBook(key);
const isEstateBook = (key: string) => bookKeysOf(key).some((k) => ESTATE_BOOKS.includes(k));

/** Small coloured tag (Work for / Labour type): the pair's first value one colour, the second another, anything else neutral */
function WorkForTag({ book, value }: { book: string; value: string }) {
  const t = useT();
  const view = mergedKeyOfBook(book);
  const i = view ? MERGED_VIEWS[view].values.findIndex((v) => v.toLowerCase() === value.toLowerCase()) : -1;
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-lg px-2 py-0.5 text-sm font-bold whitespace-nowrap",
        i === 0 ? "bg-violet-500/15 text-violet-700" : i === 1 ? "bg-teal-500/15 text-teal-700" : "border border-zinc-700 bg-zinc-950 text-zinc-200"
      )}
    >
      {t(value)}
    </span>
  );
}

/** The tag of a record in a book that belongs to a merged pair (also in the other logins' lists) */
const blankValue = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function tagOf(def: EntryRegister, e: Entry) {
  const book = e.register ?? def.key;
  return hasWorkFor(def.key) ? <WorkForTag book={book} value={mergedValueOf(book, e.current)} /> : null;
}

/** "Work for" / "Labour type" filter of a merged list: All, the pair's values, then every other typed value */
function WorkForFilter({ view, value, onChange }: { view: keyof typeof MERGED_VIEWS; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const v = MERGED_VIEWS[view];
  // Typed values come from the same suggestion list the form uses (no extra request of its own)
  const sug = useGateData<{ values?: Record<string, string[]> }>(
    v.typed ? `suggest|${view}|${v.field}` : null,
    () => callGate("getFieldSuggestions", [view, [v.field]], 15_000) as Promise<{ values?: Record<string, string[]> }>,
    bookKeysOf(view).map((k) => `reg:${k}`)
  );
  // The same place typed different ways (Telugu / English, capitals, "near…") is one option
  const typedValues = sug.data?.values?.[v.field];
  const { fixed, groups } = useMemo(
    () => (v.typed ? groupWorkFor(typedValues ?? [], v.values) : { fixed: v.values.map((x) => ({ label: x, members: [x] })), groups: [] }),
    [typedValues, v.typed, v.values]
  );
  const security = useSecurityLook();
  const filtered = value !== "";
  // Office logins: the premium picker (the other spellings under each name, search by sound)
  if (!security) return <WorkForPicker label={v.label} value={value} fixed={fixed} groups={groups} sep={WORK_FOR_SEP} onChange={onChange} />;
  // A dropdown: full width on phones; coral edge and tint while a choice other than All is on
  return (
    <label className="flex w-full items-center gap-2.5">
      <span className={cn("shrink-0 font-bold text-zinc-300", security ? "text-base" : "text-sm")}>{t(v.label)}</span>
      <ThemedSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t(v.label)}
        className={cn(
          // Fills the row (phone or tablet); a clear dark edge, coral while filtered (wins over the shared field styles)
          "min-w-0 flex-1 rounded-full border-2! px-4 font-bold transition-colors sm:max-w-md",
          security ? "h-12 text-base" : "h-11 text-sm",
          filtered ? "border-orange-600! bg-orange-50! text-orange-800" : "border-zinc-500! bg-white! text-zinc-100"
        )}
      >
        <option value="">{t("All")}</option>
        {[...fixed, ...groups].map((g) => (
          <option key={g.label} value={g.members.join(WORK_FOR_SEP)}>
            {t(g.label)}
          </option>
        ))}
      </ThemedSelect>
    </label>
  );
}

export function EntryRegisterView({
  def,
  canCreate,
  canAdminEdit = false,
  canEdit = false,
  canVerify = false,
  canAddDetails = false,
  canEstateEdit = false,
  canCoolieOut = false,
  canCooliePay = false,
  insideOnly = false,
  onInsideTotal,
  single,
  estateRole,
}: {
  def: EntryRegister;
  canCreate: boolean;
  /** Estate login on a merged list: each record opens in its own book (verify / pay rights are per book) */
  estateRole?: string;
  /** Estate Manager: "✓ Verify" on records of the stock / labour / work-vehicle books */
  canVerify?: boolean;
  /** Supervisor / Estate Manager / Admin: add or change a record's optional and empty details (with a reason) */
  canAddDetails?: boolean;
  /** Civil Engineer / Estate Manager: fill details, and change them for 2 days (with a remark) */
  canEstateEdit?: boolean;
  /** Coolie books — Civil Engineer / Estate Manager / Admin: mark coolies Out on their own (remark required) */
  canCoolieOut?: boolean;
  /** Coolie books — Civil Engineer / Admin: mark coolies paid */
  canCooliePay?: boolean;
  /** Main Admin: edit and delete saved records */
  canAdminEdit?: boolean;
  /** Security on registers they may edit (e.g. Cooli Book): edit, saved as a correction */
  canEdit?: boolean;
  /**
   * "Inside now" (Admission Book buttons): only today's and yesterday's records
   * still waiting for Out, with how long each has been inside; no date filter,
   * 20 per page.
   */
  insideOnly?: boolean;
  /** Inside now: how many are inside (the screen's title count), after every load */
  onInsideTotal?: (total: number) => void;
  /** Just one record as a pop-up (from the Bills / Coolie payments lists): no list is shown */
  single?: { id: string; date: string; onClose: () => void };
}) {
  const t = useT();
  const filters = useRegisterFilters(single?.date);
  const [data, setData] = useState<{ entries: Entry[]; total: number; pageSize: number; canOverrideVisit?: boolean } | null>(null);
  const insideTotal = insideOnly ? data?.total : undefined;
  useEffect(() => {
    if (insideTotal !== undefined) onInsideTotal?.(insideTotal);
  }, [insideTotal, onInsideTotal]);
  // "Inside 2 h 10 min" moves on once a minute (no requests)
  const now = useMinuteClock(insideOnly);
  // Books that start with Out (Returnable): "Out for 2 d 3 h" instead of "Inside …"
  const startsOutBook = startsWithOut(def);
  const openFor = (since: string | Date) => {
    if (!startsOutBook) return insideForLabel(t, since, now);
    const mins = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
    return t("Out for {d}", { d: durationText(t, mins) });
  };
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Bumped when a new date / filter's list replaces the one on screen: the new list fades in
  const [swapNo, setSwapNo] = useState(0);
  // A new day / page / filter: the list fades in softly (the graphics card animates it; the list
  // itself is not rebuilt, which is what made phones stutter before)
  const swapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = swapRef.current;
    if (!swapNo || !el || typeof el.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0.35, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }, [swapNo]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [selected, setSelected] = useState<Entry | null>(null);
  // Security's tablets keep the big bold cards; office logins get the calm compact one
  const securityList = useSecurityLook();
  // Opened with ?record=<id> (from the Bills / Coolie payments lists): that record opens by itself
  const wantRecord = useRef<string | null>(null);
  useEffect(() => {
    wantRecord.current = single?.id ?? new URLSearchParams(window.location.search).get("record");
    // Once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // ...as soon as the day's list holds it (first load included)
  useEffect(() => {
    const id = wantRecord.current;
    if (!id || !data) return;
    const hit = data.entries.find((e) => e.id === id);
    if (!hit) return;
    wantRecord.current = null;
    setSelected(hit);
  }, [data]);
  const [mode, setMode] = useState<null | "new" | "record" | "edit" | "close">(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Bumped on each failed save: the popup scrolls up to the error message
  const [errorNo, setErrorNo] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState(newClientToken);
  const [formKey, setFormKey] = useState(0);

  const needsStaff = def.fields.some((f) => f.type === "staff");
  // Registers with a Shift choice (Security Daily Book, Attendance) get shift chips
  const shiftField = def.fields.find((f) => f.key === "shift" && f.type === "select");

  // Only the newest load may update the list or clear the loading state
  const loadNo = useRef(0);
  // Every load gets a number; the screen keeps the answer of the latest one asked
  const askedNo = useRef(0);
  const appliedNo = useRef(0);
  /**
   * fresh: the register just changed here — skip the cached copy.
   * silent: changed elsewhere (live update) — keep the list on screen, no
   * loading state, and swap in the new list when it arrives.
   */
  /** Why a list did not load, in words the guard can act on (and the server's code, to report) */
  const loadError = useCallback(
    (err: unknown) => {
      const known = actionErrorMessage(err, "");
      if (known) return t(known);
      const e = err as { message?: string; status?: number } | null;
      const m = e?.message ?? "";
      if (/^Taking too long/.test(m)) return t("Taking too long. Check the connection and try again.");
      if (/^No internet/.test(m)) return t("No internet connection. Check the network and try again.");
      if (e?.status === 401 || /Unauthorized|Not signed in|sign in again/i.test(m)) return t("Please sign in again.");
      return t("Could not load the register.") + (e?.status ? ` (${e.status})` : "");
    },
    [t]
  );

  const load = useCallback(async (fresh = false, silent = false) => {
    // A quiet reload (live ping) does not cancel the guard's own load (date, filter, page):
    // only a newer own load does. Among answers, one asked earlier never replaces a later one.
    const no = silent ? loadNo.current : ++loadNo.current;
    const askedAt = ++askedNo.current;
    const current = () => no === loadNo.current && askedAt >= appliedNo.current;
    const applied = () => {
      appliedNo.current = askedAt;
    };
    // A slow or dropped connection (weak mobile data when the gate is crowded): tried
    // again by itself once before anything is shown as an error (three tries could spin ~50 s)
    const tries = async <T,>(get: () => Promise<T>): Promise<T> => {
      for (let i = 0; ; i++) {
        try {
          return await get();
        } catch (err) {
          const passing = /Taking too long|No internet|Could not load|Something went wrong/.test((err as Error)?.message ?? "");
          if (i >= 1 || !passing || no !== loadNo.current) throw err;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    };
    if (insideOnly) {
      if (fresh) {
        invalidateEntryLists(def.key);
        invalidateInsideEntries(def.key);
      }
      // A page seen before shows at once; the fresh copy replaces it quietly
      const kept = fresh || silent ? null : peekInsideEntries(def.key, filters.page);
      if (kept) {
        setData({ entries: kept.entries, total: kept.total, pageSize: kept.pageSize, canOverrideVisit: kept.canOverrideVisit });
        setSwapNo((n) => n + 1);
      }
      if (!silent) {
        setLoading(!kept);
        setError(null);
      }
      try {
        // One page (20) of the records still inside; the server picks them
        const res = await tries(() => withTimeout(fetchInsideEntries(def, !fresh && !silent, filters.page)));
        if (!current()) return;
        applied();
        setData({ entries: res.entries, total: res.total, pageSize: res.pageSize, canOverrideVisit: res.canOverrideVisit });
        if (!silent) setSwapNo((n) => n + 1);
        // The page's last records just went out: its last page was sent instead
        if (res.page !== filters.page) filters.setPage(res.page);
        if (silent) setError(null);
        return res.entries as Entry[];
      } catch (err) {
        if (no === loadNo.current && !silent) setError(loadError(err));
      } finally {
        if (no === loadNo.current && !silent) setLoading(false);
      }
      return;
    }
    const params = { register: def.key, date: filters.dateParam, q: filters.q, page: filters.page, shift: filters.shift, ...(filters.workFor ? { workFor: filters.workFor } : {}), ...(single ? { id: single.id } : {}) };
    if (fresh) invalidateEntryLists(def.key);
    // A list seen before shows at once; the fresh copy replaces it quietly
    const cached = fresh || silent ? null : peekEntryList(params);
    if (cached) {
      setData(cached);
      setSwapNo((n) => n + 1);
    }
    if (!silent) {
      setLoading(!cached);
      setError(null);
    }
    try {
      const res = await tries(() => withTimeout(fetchEntryList(params, !fresh && !silent)));
      if (!current()) return;
      applied();
      setData(res);
      if (!silent) setSwapNo((n) => n + 1);
      if (silent) setError(null);
      return res.entries as Entry[];
    } catch (err) {
      if (no === loadNo.current && !silent) setError(loadError(err));
    } finally {
      if (no === loadNo.current && !silent) setLoading(false);
    }
    // `def` matters only for the Inside now list (its key is already a dependency)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def.key, filters.dateParam, filters.q, filters.page, filters.shift, filters.workFor, t, insideOnly, loadError]);

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Live: another guard (or the admin) changed a register
  useLiveTopics(["reg:"], (changed) => {
    const all = changed.includes("*");
    const regs = changed.filter((c) => c.startsWith("reg:")).map((c) => c.slice(4));
    markEntryListsStale(all ? "*" : regs);
    if (!all && !bookKeysOf(def.key).some((k) => regs.includes(k))) return;
    // Every tablet hears the same ping: each waits a random moment (under 1.5 s) so they do not all ask the server at once
    const wait = Math.random() * 1500;
    setTimeout(() => loadRef.current(false, true).then((entries) => {
      // An open record shows its newest state (e.g. Out just recorded at another gate)
      if (entries) setSelected((cur) => (cur ? entries.find((e) => e.id === cur.id) ?? cur : cur));
      // The record asked for in the address: opened once, when it arrives
      if (entries && wantRecord.current) {
        const hit = entries.find((e) => e.id === wantRecord.current);
        if (hit) {
          wantRecord.current = null;
          setSelected(hit);
        }
      }
    }), wait);
  });

  useEffect(() => {
    load();
  }, [load]);

  // The phone closed this page while a new entry was open (low memory): open it again with what was typed
  useEffect(() => {
    if (canCreate && !insideOnly && wasFormOpen(def.key)) openMode("new");
    // Once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (needsStaff) callGate("getRegisterStaffOptions", [], 15_000).then((s: any) => setStaff(Array.isArray(s) ? s : [])).catch(() => setStaff([]));
  }, [needsStaff]);

  function openMode(m: "new" | "record" | "edit" | "close", entry?: Entry | null) {
    setFormError(null);
    setToken(newClientToken());
    setFormKey((k) => k + 1);
    if (entry !== undefined) setSelected(entry);
    setMode(m);
  }

  /**
   * New record: the form closes at once ("Saving…") and the record is saved
   * meanwhile. If it fails, the form opens again with everything typed and the reason.
   */
  async function saveNew(payload: Parameters<React.ComponentProps<typeof RegisterForm>["onSubmit"]>[0]) {
    const tok = token;
    const kept = takeRegisterDraft(def.key);
    setFormError(null);
    setMode(null);
    setNotice(t("Saving…"));
    let res: any;
    try {
      res = await callGate("createRegisterEntry", [def.key, payload, tok]);
    } catch (err) {
      res = { error: actionErrorMessage(err, t("Could not save. Please try again.")), keepToken: true };
    }
    if (res?.error) {
      setNotice(null);
      restoreRegisterDraft(def.key, kept);
      // A network failure may have saved it: the same token makes a retry save it only once
      setToken(res.keepToken ? tok : newClientToken());
      setFormKey((k) => k + 1);
      setFormError(res.keepToken ? res.error : visitExitMessage(t, res));
      setErrorNo((n) => n + 1);
      setMode("new");
      return;
    }
    setNotice(t("Record saved."));
    setTimeout(() => setNotice(null), 4000);
    const entries = await load(true);
    // Registers with a list (e.g. coolies): show the saved record and its list
    if (res?.id && def.groups?.length) {
      const saved = entries?.find((e) => e.id === res.id);
      if (saved) setSelected(saved);
    }
  }

  /**
   * A record that just left the Inside now list (closed / let out): taken off the
   * screen at once, then the list is fetched again quietly (no dimming, no fade),
   * so the closed record never flashes back.
   */
  function dropInside(id: string) {
    if (!insideOnly) return false;
    setData((d) => (d && d.entries.some((x) => x.id === id) ? { ...d, entries: d.entries.filter((x) => x.id !== id), total: Math.max(0, d.total - 1) } : d));
    return true;
  }

  async function run(action: () => Promise<any>, done: string, leaves?: string) {
    setBusy(true);
    setFormError(null);
    try {
      const res = await action();
      if (res?.error) {
        setFormError(visitExitMessage(t, res));
        setErrorNo((n) => n + 1);
        // The open form follows the answer at once: code box shown (an old list had no code yet), "Code locked" after five wrong codes
        if (res.needsCode) setSelected((cur) => (cur?.visit ? { ...cur, visit: { ...cur.visit, needsCode: true, locked: !!res.locked } } : cur));
        if (res.locked) void load(true);
      } else {
        setNotice(done);
        setTimeout(() => setNotice(null), 4000);
        setMode(null);
        setSelected(null);
        const entries = await load(true, !!leaves && dropInside(leaves));
        // Registers with a list (e.g. coolies): show the saved record and its list
        if (res?.id && def.groups?.length) {
          const saved = entries?.find((e) => e.id === res.id);
          if (saved) setSelected(saved);
        }
      }
    } catch (err) {
      setFormError(actionErrorMessage(err, t("Could not save. Please try again.")));
      setErrorNo((n) => n + 1);
      // It may have been saved before the connection dropped: show the newest list
      void load(true, true);
    }
    setBusy(false);
  }

  // One tap on a row: record the missing side now (e.g. "Duty end"). A side
  // that needs a reading (Car Book km) opens the small form instead.
  const [quickId, setQuickId] = useState<string | null>(null);
  const quickTokens = useRef(new Map<string, string>());
  async function quickRecord(e: Entry) {
    const next = pendingActions(def, e.current).next;
    if (!next || quickId) return;
    // A reading, an exit code or counts to enter: the small form instead of one tap
    if (
      next.readingKey ||
      (e.visit?.needsCode && next.direction === "OUT") ||
      ((def.movement?.exitCounts || def.movement?.outReasonKey) && next.direction === "OUT")
    ) {
      openMode("record", e);
      return;
    }
    setQuickId(e.id);
    setError(null);
    try {
      const tok = quickTokens.current.get(e.id) ?? newClientToken();
      quickTokens.current.set(e.id, tok);
      const res: any = await callGate("completeRegisterEntry", [e.id, { markMovement: true }, tok]);
      if (!res?.error) quickTokens.current.delete(e.id);
      if (res?.error && res.needsCode && e.visit) {
        // An old list (no code shown yet): the small form with the code box
        openMode("record", { ...e, visit: { ...e.visit, needsCode: true, locked: !!res.locked } });
      } else if (res?.error) {
        setError(res.error);
      } else {
        setNotice(t("{side} recorded.", { side: next.label }));
        setTimeout(() => setNotice(null), 4000);
        await load(true, next.direction === "OUT" && dropInside(e.id));
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not save. Please try again.")));
      void load(true, true);
    }
    setQuickId(null);
  }
  // Lists with people still in (e.g. coolies): "Mark out" opens the tick-list
  const hasQuick = (e: Entry) => {
    if (!canCreate) return false;
    const p = pendingActions(def, e.current);
    return !!p.next || p.groups.length > 0;
  };
  const quickButton = (e: Entry, size: "lg" | "sm") => {
    const pend = canCreate ? pendingActions(def, e.current) : null;
    const next = pend?.next ?? null;
    if (!next && pend?.groups.length) {
      return (
        <button
          type="button"
          onClick={(ev) => {
            ev.stopPropagation();
            openMode("record", e);
          }}
          className={cn(
            "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-sky-600 font-semibold text-white transition-[background-color,transform] hover:bg-sky-700 active:scale-[0.97]",
            size === "lg" ? "h-12 w-full px-5 text-base shadow-[0_8px_18px_-10px_rgba(2,132,199,0.7)] sm:w-auto sm:min-w-[9.5rem]" : "h-8 px-3 text-xs"
          )}
        >
          <LogOut className="h-4 w-4" />
          <span className="whitespace-nowrap">{t("Mark out")}</span>
        </button>
      );
    }
    if (!next) return null;
    const Icon = next.direction === "OUT" ? LogOut : LogIn;
    const saving = quickId === e.id;
    return (
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation();
          quickRecord(e);
        }}
        disabled={!!quickId}
        aria-label={t("Record {side}", { side: next.label })}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-semibold text-white transition-[background-color,transform] active:scale-[0.97] disabled:opacity-60",
          next.direction === "OUT" ? "bg-sky-600 hover:bg-sky-700" : "bg-emerald-600 hover:bg-emerald-700",
          size === "lg" ? "h-12 w-full px-5 text-base shadow-[0_8px_18px_-10px_rgba(2,132,199,0.7)] sm:w-auto sm:min-w-[9.5rem]" : "h-8 px-3 text-xs"
        )}
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
        <span className="whitespace-nowrap">{next.label}</span>
      </button>
    );
  };

  /** A list column's value; an older record without it shows its fallback field */
  const cellOf = (c: FieldDef, cur: Record<string, any>) => (cur[c.key] ?? "") !== "" || !c.listFallback ? cur[c.key] : cur[c.listFallback];
  const columns = def.listFields.map((k) => def.fields.find((f) => f.key === k)).filter((f): f is NonNullable<typeof f> => !!f);
  // Yes / No statuses (e.g. Payment completed): their own column in the list
  const statusCols = updatableFields(def).filter((f) => f.type === "yesno" && !def.listFields.includes(f.key));
  // Security (on registers they record in) and Main Admin change status / remarks from the record
  const canUpdate = canCreate || canAdminEdit;

  /** Saves one status / remarks change; returns an error message, or null when saved. */
  async function verifySelected(): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await verifyRegisterEntry(entry.id);
      if (res?.error) return t(res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Other logins: optional / empty details, with the reason (kept in the history with who) */
  async function addDetails(changes: Record<string, string>, reason: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("addRegisterDetails", [entry.id, changes, reason, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Civil Engineer / Estate Manager: fill or change details and photos (a remark when something filled changes) */
  async function saveEstate(changes: Record<string, unknown>, remark: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("saveEstateDetails", [entry.id, changes, remark, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Civil Engineer / Estate Manager: attach the bill later (remark required) */
  async function attachBillTo(photos: string[], remark: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("attachBill", [entry.id, photos, remark, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Civil Engineer / Estate Manager: mark the attached bill paid */
  async function payBill(form: { amount: string; date: string; mode: string; remark: string }): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("markBillPaid", [entry.id, form, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie books: the ticked coolies go Out on their own (remark required) */
  async function outCoolies(indexes: number[], remark: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("markCoolieOut", [entry.id, indexes, remark, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie books: the ticked coolies go Out for good (Left for the day) */
  async function finalOutCoolies(indexes: number[], remark: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("markCoolieOut", [entry.id, indexes, remark, newClientToken(), true]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie books: coolies that went Out come back (Mark In) */
  async function inCoolies(indexes: number[], remark: string): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("markCoolieIn", [entry.id, indexes, remark, newClientToken()]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie / labour books: more coolies or workers for this record (still open) */
  async function addRows(rows: Record<string, string>[]): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("addGroupRows", [entry.id, "workers", rows, addToken.current]);
      if (res?.error) return registerMessage(t, res.error);
      addToken.current = newClientToken();
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie books (Civil Engineer / Estate Manager): Final Out for the whole entry */
  async function closeAllCoolies(): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("closeCoolieEntry", [entry.id, ""]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  /** Coolie books (Civil Engineer): the ticked coolies are paid */
  async function payCoolies(indexes: number[], input: { amount: string; mode: string; remark: string }): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("markCooliesPaid", [entry.id, indexes, input]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  async function amountCoolies(indexes: number[], input: { amount: string; remark: string }): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("setCoolieAmount", [entry.id, indexes, input]);
      if (res?.error) return registerMessage(t, res.error);
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  async function updateField(key: string, value: unknown): Promise<string | null> {
    const entry = selected;
    if (!entry) return null;
    try {
      const res: any = await callGate("updateRegisterField", [entry.id, key, value, newClientToken()]);
      if (res?.error) return t(res.error);
      // Show the change at once; the reload adds the history line
      const shown = typeof value === "string" ? value.trim() || null : value;
      setSelected((cur) => (cur && cur.id === entry.id ? { ...cur, current: { ...cur.current, [key]: shown } } : cur));
      const entries = await load(true);
      const fresh = entries?.find((x) => x.id === entry.id);
      if (fresh) setSelected((cur) => (cur && cur.id === fresh.id ? fresh : cur));
      return null;
    } catch (err) {
      return actionErrorMessage(err, t("Could not save. Please try again."));
    }
  }

  // One-time token of the next "add coolies / workers" save (renewed after it is saved, so a retry never adds twice)
  const addToken = useRef(newClientToken());
  const hasStarted = !!def.movement && !def.movement.single;
  // Merged list for an estate login: the selected record's own book (and whether this login acts on it)
  const ownBook = (() => {
    if (!estateRole || !isMergedKey(def.key) || !selected?.register) return null;
    const own = REGISTER_BY_KEY[selected.register as RegisterKey];
    return own && isEntryRegister(own) ? { def: own, acts: canEstateAct(estateRole, own.key) } : null;
  })();
  const directionChip = (dir: unknown) =>
    def.movement && (dir === "IN" || dir === "OUT") ? (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
          dir === "IN" ? "bg-emerald-500/10 text-emerald-400" : "bg-sky-500/10 text-sky-400"
        }`}
      >
        {dir === "IN" ? <LogIn className="h-3 w-3" /> : <LogOut className="h-3 w-3" />}
        {dir === "IN" ? def.movement.in.label : def.movement.out.label}
      </span>
    ) : null;
  const openChip = (
    <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-400 whitespace-nowrap">
      {t("Open")}
    </span>
  );

  // Inside now (Admission Book): who, phone, the other list columns, time in and how long
  const inField = def.movement ? def.fields.find((f) => f.key === def.movement!.in.timeKey) : undefined;
  const insideCard = (e: Entry) => {
    const [first, ...rest] = columns;
    const name = first ? displayValue(first, cellOf(first, e.current), t) : formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate);
    const phoneKey = def.visitHost?.phoneField;
    const phone = phoneKey && typeof e.current[phoneKey] === "string" ? (e.current[phoneKey] as string) : null;
    // Each detail says what it is ("Total Coolies: 5", not a bare 5); merged books: who the work is for first
    const workFor = hasWorkFor(def.key) ? mergedValueOf(e.register ?? def.key, e.current) : "";
    const details = [
      workFor ? t(workFor) : "",
      ...rest
        .filter((c) => c.type !== "time")
        .map((c) => {
          const v = displayValue(c, cellOf(c, e.current), t);
          if (!v || v === "—") return "";
          return c.type === "number" || /^d+$/.test(String(v)) ? `${t(c.label)}: ${v}` : v;
        }),
    ]
      .filter(Boolean)
      .join(" · ");
    const timeIn = inField && e.current[inField.key] ? displayValue(inField, e.current[inField.key], t) : null;
    const pend = canCreate ? pendingActions(def, e.current) : null;
    const next = pend?.next ?? null;
    const action = next ? (
      <PersonCardAction
        icon={next.direction === "OUT" ? LogOut : LogIn}
        label={next.direction === "OUT" ? t("Mark exit") : t("Record {side}", { side: next.label })}
        tone={next.direction === "OUT" ? "sky" : "emerald"}
        onClick={() => quickRecord(e)}
        busy={quickId === e.id}
        disabled={!!quickId}
      />
    ) : pend?.groups.length ? (
      <PersonCardAction icon={LogOut} label={t("Mark out")} onClick={() => openMode("record", e)} />
    ) : null;
    const chips = (e.visit || statusCols.length > 0) && (
      <>
        {e.visit && <MeetingChip visit={e.visit} />}
        {statusCols.map((c) => (
          <StatusChip key={c.key} field={c} withLabel value={e.current[c.key]} />
        ))}
      </>
    );
    return (
      <PersonCard
        name={name}
        phone={phone}
        details={details}
        chips={chips}
        time={timeIn ? `${t("In")} ${timeIn}` : null}
        since={openFor(e.createdAt)}
        onOpen={() => setSelected(e)}
        action={action}
      />
    );
  };

  return (
    <div className="space-y-4">
      {/* Just one record: a small loading pop-up until it arrives */}
      {single && !selected && mode === null && (
        <Modal open onClose={single.onClose} title={def.title} className="max-w-md">
          {error || (data && !loading) ? (
            <div className="flex flex-col items-center gap-4 py-8 text-center">
              <p role="alert" className="text-sm font-medium text-zinc-300">
                {error ? registerMessage(t, error) : t("This record could not be found.")}
              </p>
              <button
                type="button"
                onClick={() => (error ? void load(true) : single.onClose())}
                className="inline-flex h-11 items-center justify-center rounded-full border border-orange-500/25 bg-orange-500/5 px-5 text-sm font-semibold text-orange-600 transition-colors hover:bg-orange-500/10"
              >
                {error ? t("Try again") : t("Close")}
              </button>
            </div>
          ) : (
            <p className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-500">
              <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading…")}
            </p>
          )}
        </Modal>
      )}
      {!single && (
      <>
      {!insideOnly && (
      <RegisterToolbar
        filters={filters}
        action={
          canCreate ? (
            <button
              onClick={() => openMode("new", null)}
              aria-label={t("New entry")}
              className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-full bg-orange-600 hover:bg-orange-700 active:scale-[0.98] text-white text-base font-bold shadow-[0_6px_16px_-8px_rgba(207,62,37,0.55)] transition-[background-color,transform]"
            >
              <FilePlus2 className="h-5 w-5 shrink-0" /> <span className="toolbar-action-text">{t("New entry")}</span>
            </button>
          ) : null
        }
      />
      )}

      {isMergedKey(def.key) && !insideOnly && <WorkForFilter view={def.key} value={filters.workFor} onChange={filters.setWorkFor} />}

      {shiftField && !insideOnly && (
        <div role="radiogroup" aria-label={t("Shift")} className="flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          <span className="shrink-0 text-xs font-medium text-zinc-500">{t("Shift")}</span>
          {[
            { v: "", l: t("All") },
            ...(shiftField.options ?? []).map((o) => ({ v: o, l: t(o) })),
            ...(shiftField.allowOther ? [{ v: "OTHER", l: t("Other") }] : []),
          ].map((o) => {
            const active = filters.shift === o.v;
            return (
              <button
                key={o.v || "all"}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => filters.setShift(o.v)}
                className={cn(
                  "h-10 min-w-10 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors",
                  active
                    ? "border-orange-500/30 bg-orange-500/10 text-orange-400"
                    : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                )}
              >
                {o.l}
              </button>
            );
          })}
        </div>
      )}

      <InlineNotice message={notice} />
      {/* The list is on screen (an earlier copy): only a small note, the guard keeps working */}
      {error && data && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-[1.5px] border-amber-500/50 bg-amber-500/10 px-4 py-2.5 text-base font-semibold text-amber-800">
          <span className="min-w-0">{t("Could not refresh. Showing the last copy.")}</span>
          <button type="button" onClick={() => load(true)} className="h-10 rounded-full bg-amber-600 px-4 text-sm font-bold text-white hover:bg-amber-700">
            {t("Try again")}
          </button>
        </div>
      )}
      {error && !data && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3.5 text-lg font-bold leading-snug text-red-700">
          <span className="flex min-w-0 items-start gap-2.5">
            <XCircle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" /> {registerMessage(t, error)}
          </span>
          <button type="button" onClick={() => load(true)} className="h-11 rounded-full bg-red-600 px-5 text-base font-bold text-white hover:bg-red-700">
            {t("Try again")}
          </button>
        </div>
      )}

      <LoadingPill active={loading} />
      <div ref={swapRef} className="min-w-0">
      {insideOnly ? (
        // Inside now: one card per person, the main action on the right (tablets) or under (phones)
        data && data.entries.length > 0 ? (
          <ul className={cn("space-y-2.5 transition-opacity", loading && "opacity-60")}>
            {data.entries.map((e) => (
              <li key={e.id} className="min-w-0">
                {insideCard(e)}
              </li>
            ))}
          </ul>
        ) : data ? (
          <ListEmpty icon={MapPin} title={t(startsOutBook ? "Nothing is out now." : "Nobody is inside now.")} hint="" />
        ) : error ? null : (
          <ListLoading />
        )
      ) : (
      <Card className={cn("overflow-hidden transition-opacity", loading && "opacity-60")}>
        {/* Phones: stacked rows */}
        {data && data.entries.length > 0 && (
          <ul className={cn(securityList ? dt.mobileList : "space-y-3 bg-zinc-950/60 p-2.5 sm:p-3", "xl:hidden")}>
            {data.entries.map((e) => {
              const open = pendingActions(def, e.current).any;
              const [first, ...rest] = columns;
              const has = (c: FieldDef) => {
                const v = displayValue(c, cellOf(c, e.current), t);
                return !!v && v !== "—";
              };
              // In / Out style values (Inward / Outward, In / Out): a coloured chip on the right
              const dirCol = rest.find((c) => c.type === "select" && (c.options ?? []).some((o) => /^(in|inward|out|outward)$/i.test(o)));
              const dirValue = dirCol ? String(cellOf(dirCol, e.current) ?? "") : "";
              const dirIn = /^(in|inward)$/i.test(dirValue);
              const times = rest.filter((c) => c.type === "time" && has(c));
              const pairs = rest.filter((c) => c !== dirCol && c.type !== "time" && has(c));
              const moveIn = def.movement?.in.timeKey;
              // In → Out with how long it took (registers with In and Out)
              const trip = tripOf(def, e);
              const tripKeys = def.movement ? [def.movement.in.timeKey, def.movement.out.timeKey] : [];
              const otherTimes = trip ? times.filter((c) => !tripKeys.includes(c.key)) : times;
              if (!securityList) {
                // Office look: name and tag, the work in words, In | Out | Time boxes, coolie counts, then a quiet footer
                const book = e.register ?? def.key;
                const workers = isCoolieBook(book) && Array.isArray(e.current.workers) ? (e.current.workers as Record<string, unknown>[]) : null;
                const counts = workers
                  ? (() => {
                      const paidMap = coolieSupplementPayments(e.supplements);
                      return {
                        total: workers.length,
                        inside: workers.filter((w) => w.final !== true && blankValue(w.outTime)).length,
                        paid: workers.filter((_, i) => paidMap.has(i)).length,
                      };
                    })()
                  : null;
                // The work in words (first filled long text that is not a remark)
                const about = def.fields.find((f) => f.type === "textarea" && !/remark/i.test(f.key) && !def.listFields.includes(f.key) && !blankValue(e.current[f.key]));
                const cardPairs = counts ? pairs.filter((c) => c.key !== "totalWorkers") : pairs;
                return (
                  <li
                    key={e.id}
                    className="relative flex flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-white shadow-[0_10px_24px_-18px_rgba(16,24,40,0.5)] transition-[border-color,box-shadow] hover:border-orange-500/40 sm:flex-row sm:items-center"
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(e)}
                      className="flex min-w-0 flex-1 items-start gap-3 px-3.5 py-3.5 text-left transition-colors hover:bg-zinc-950/70 active:bg-zinc-950 sm:px-4"
                    >
                      <span className="min-w-0 flex-1 space-y-2.5">
                        <span className="flex items-start justify-between gap-3">
                          <span className="min-w-0 break-words text-[17px] font-semibold leading-snug text-zinc-100">
                            {first ? displayValue(first, cellOf(first, e.current), t) : formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate)}
                          </span>
                          <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                            {dirValue && (
                              <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold", dirIn ? "bg-emerald-500/15 text-emerald-700" : "bg-sky-500/15 text-sky-700")}>
                                {dirIn ? <LogIn className="h-3 w-3" aria-hidden="true" /> : <LogOut className="h-3 w-3" aria-hidden="true" />}
                                {t(dirValue)}
                              </span>
                            )}
                            {open && !trip && openChip}
                            {tagOf(def, e)}
                          </span>
                        </span>
                        {about && (
                          <span className="block">
                            <span className="block text-[13px] font-medium text-zinc-500">{t(about.label)}</span>
                            <span className="mt-0.5 line-clamp-2 break-words text-[15px] leading-snug text-zinc-200">{String(e.current[about.key])}</span>
                          </span>
                        )}
                        {cardPairs.length > 0 && (
                          <span className={cn("grid gap-x-4 gap-y-2.5", cardPairs.length > 1 && "grid-cols-2")}>
                            {cardPairs.map((c, ci) => (
                              <span key={c.key} className={cn("min-w-0", cardPairs.length > 1 && cardPairs.length % 2 === 1 && ci === cardPairs.length - 1 && "col-span-2")}>
                                <span className="block truncate text-[12px] font-medium text-zinc-500">{t(c.label)}</span>
                                <span className="mt-0.5 block break-words text-[15px] font-semibold leading-snug text-zinc-100">{displayValue(c, cellOf(c, e.current), t)}</span>
                              </span>
                            ))}
                          </span>
                        )}
                        {(trip || otherTimes.length > 0) && (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {trip && <TripLine trip={trip} boxes />}
                            {otherTimes.map((c) => {
                              const isIn = c.key === moveIn || (/in/i.test(c.key) && !/out/i.test(c.key));
                              return (
                                <span key={c.key} className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-semibold tabular-nums", isIn ? "bg-emerald-500/10 text-emerald-700" : "bg-sky-500/10 text-sky-700")}>
                                  {isIn ? t("In") : t("Out")} {displayValue(c, cellOf(c, e.current), t)}
                                </span>
                              );
                            })}
                          </span>
                        )}
                        {counts && (
                          // Coolies: how many, how many still inside (or all left), how many paid
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold tabular-nums">
                            <span className="mr-1 inline-flex items-center gap-1.5 text-zinc-200">
                              <Users className="h-4 w-4 text-orange-500" aria-hidden="true" /> {t("{n} coolies", { n: counts.total })}
                            </span>
                            {counts.total > 0 &&
                              (counts.inside > 0 ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-800">
                                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" /> {counts.inside} {t("Inside")}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-white">
                                  <Power className="h-3.5 w-3.5" aria-hidden="true" /> {t("Left for the day")}
                                </span>
                              ))}
                            {counts.total > 0 && (
                              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1", counts.paid === counts.total ? "bg-emerald-500/15 text-emerald-700" : "bg-orange-500/10 text-orange-700")}>
                                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                                {counts.paid === counts.total ? t("All paid") : t("{paid} of {n} paid", { paid: counts.paid, n: counts.total })}
                              </span>
                            )}
                          </span>
                        )}
                        {e.visit && <MeetingChip visit={e.visit} />}
                        {insideOnly && <span className="block text-xs font-semibold text-amber-600 tabular-nums">{openFor(e.createdAt)}</span>}
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-zinc-800/60 pt-2.5 text-sm text-zinc-500">
                          {isEstateBook(def.key) && <VerifyChip entry={e} small />}
                          {statusCols.map((c) => (
                            <StatusChip key={c.key} field={c} withLabel value={e.current[c.key]} />
                          ))}
                          {hasStarted && !trip && directionChip(e.current.direction)}
                          <span className="font-medium tabular-nums">{formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate)}</span>
                          {e.recordedByName && (
                            <span className="inline-flex min-w-0 items-center gap-1 font-medium text-zinc-400">
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
                              <span className="truncate">{e.recordedByName}</span>
                            </span>
                          )}
                        </span>
                      </span>
                      {!hasQuick(e) && <ChevronRight className="mt-0.5 h-5 w-5 shrink-0 text-zinc-500" aria-hidden="true" />}
                    </button>
                    {hasQuick(e) && <span className="block px-4 pb-4 sm:px-0 sm:pb-0 sm:pr-4">{quickButton(e, "lg")}</span>}
                  </li>
                );
              }
              return (
                <li key={e.id} className="flex flex-col sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={() => setSelected(e)}
                    className="flex min-w-0 flex-1 min-h-[72px] items-center gap-3 px-4 py-3.5 text-left transition-colors active:bg-zinc-950 hover:bg-zinc-950/70"
                  >
                    <span className="min-w-0 flex-1 space-y-1.5">
                      {/* The name keeps its width; the chips move to the next line when there is no room */}
                      <span className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1">
                        <span className="min-w-[55%] flex-1 break-words text-lg font-bold leading-snug text-zinc-100">
                          {first ? displayValue(first, cellOf(first, e.current), t) : formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate)}
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5">
                          {dirValue && (
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-sm font-bold",
                                dirIn ? "bg-emerald-500/15 text-emerald-700" : "bg-sky-500/15 text-sky-700"
                              )}
                            >
                              {dirIn ? <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> : <LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
                              {t(dirValue)}
                            </span>
                          )}
                          {open && !trip && openChip}
                          {tagOf(def, e)}
                        </span>
                      </span>
                      {/* Each value with its small label, so it is clear what it is */}
                      {pairs.length > 0 && (
                        <span className="flex flex-wrap gap-x-5 gap-y-1.5">
                          {pairs.map((c) => (
                            <span key={c.key} className="flex min-w-0 flex-col">
                              <span className="text-xs font-semibold text-zinc-500">{t(c.label)}</span>
                              <span className="break-words text-base font-bold leading-snug text-zinc-100">{displayValue(c, cellOf(c, e.current), t)}</span>
                            </span>
                          ))}
                        </span>
                      )}
                      {/* In → Out, and how long */}
                      {trip && <TripLine trip={trip} tiles />}
                      {/* Other times as green / blue chips */}
                      {otherTimes.length > 0 && (
                        <span className="flex flex-wrap gap-1.5">
                          {otherTimes.map((c) => {
                            const isIn = c.key === moveIn || /in/i.test(c.key) && !/out/i.test(c.key);
                            return (
                              <span
                                key={c.key}
                                className={cn(
                                  "inline-flex items-center rounded-lg px-2 py-0.5 text-sm font-bold tabular-nums",
                                  isIn ? "bg-emerald-500/15 text-emerald-700" : "bg-sky-500/15 text-sky-700"
                                )}
                              >
                                {isIn ? t("In") : t("Out")} {displayValue(c, cellOf(c, e.current), t)}
                              </span>
                            );
                          })}
                        </span>
                      )}
                      {e.visit && <MeetingChip visit={e.visit} />}
                      {insideOnly && (
                        <span className="mt-1 block text-xs font-semibold text-amber-600 tabular-nums">{openFor(e.createdAt)}</span>
                      )}
                      {isEstateBook(def.key) && (
                        <span className="block">
                          <VerifyChip entry={e} />
                        </span>
                      )}
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-500">
                        {statusCols.map((c) => (
                          <StatusChip key={c.key} field={c} withLabel value={e.current[c.key]} />
                        ))}
                        {hasStarted && !trip && directionChip(e.current.direction)}
                        <span className="font-medium tabular-nums text-zinc-400">{formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate)}</span>
                        {e.recordedByName && (
                          <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-zinc-300">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-sky-600" aria-hidden="true" />
                            <span className="truncate">{e.recordedByName}</span>
                          </span>
                        )}
                      </span>
                    </span>
                    {!hasQuick(e) && (
                      <ChevronRight className="h-5 w-5 shrink-0 text-zinc-600" aria-hidden="true" />
                    )}
                  </button>
                  {/* Phones: the action full width under the card (like Mark exit on Visitors); tablets: on the right */}
                  {hasQuick(e) && <span className="block px-4 pb-3.5 sm:px-0 sm:pb-0 sm:pr-4">{quickButton(e, "lg")}</span>}
                </li>
              );
            })}
          </ul>
        )}

        {/* Larger screens: table */}
        {data && data.entries.length > 0 && (() => {
          // A Status column only when there is something to show in it
          const statusNeeded = isEstateBook(def.key) || insideOnly || data.entries.some((e) => pendingActions(def, e.current).any || !!e.visit);
          // Office: the Timings pills already show In and Out, so their own columns are not repeated
          const office = !securityList;
          const timeKeys = hasStarted && def.movement ? [def.movement.in.timeKey, def.movement.out.timeKey] : [];
          const tableCols = office ? columns.filter((c) => !timeKeys.includes(c.key)) : columns;
          return (
          <div className={cn(dt.wrap, "hidden xl:block")}>
            <table className={dt.table}>
              <thead>
                <tr>
                  <th className={cn(dt.th, TH)}>{t("Date")}</th>
                  {hasStarted && <th className={cn(dt.th, TH)}>{t("Timings")}</th>}
                  {tableCols.map((c) => (
                    <th key={c.key} className={cn(dt.th, TH)}>{t(c.label)}</th>
                  ))}
                  {statusCols.map((c) => (
                    <th key={c.key} className={cn(dt.th, TH)}>{t(c.label)}</th>
                  ))}
                  <th className={cn(dt.th, TH)}>{t("Recorded by")}</th>
                  {statusNeeded && <th className={cn(dt.th, TH)}>{t("Status")}</th>}
                  <th className={dt.thRight}>
                    <span className="sr-only">{t("Action")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => {
                  const open = pendingActions(def, e.current).any;
                  return (
                    <tr key={e.id} onClick={() => setSelected(e)} className={dt.trClickable}>
                      <td className={cn(dt.td, "whitespace-nowrap text-[15px] tabular-nums text-zinc-200")}>
                        {formatFieldValue({ key: "d", label: "", type: "date" }, e.entryDate)}
                      </td>
                      {hasStarted && (
                        <td className={dt.td}>
                          {(() => {
                            const trip = tripOf(def, e);
                            if (trip && office) {
                              return (
                                <span className="flex flex-nowrap items-center gap-1.5">
                                  <TripLine trip={trip} compact />
                                </span>
                              );
                            }
                            return trip ? <TripLine trip={trip} /> : directionChip(e.current.direction) ?? <span className="text-zinc-600">—</span>;
                          })()}
                        </td>
                      )}
                      {tableCols.map((c, i) =>
                        office && i === 0 ? (
                          // Office: the name on its own line, the book / place tag under it (no cut-off names)
                          <td key={c.key} className={cn(dt.td, "max-w-[280px]")}>
                            <span className="block truncate text-[15px] font-semibold text-zinc-100">{displayValue(c, cellOf(c, e.current), t)}</span>
                            {hasWorkFor(def.key) && <span className="mt-1 block">{tagOf(def, e)}</span>}
                          </td>
                        ) : (
                          <td key={c.key} className={cn(dt.td, "max-w-[260px] truncate whitespace-nowrap text-[15px]", i === 0 ? "font-semibold text-zinc-100" : "text-zinc-200 tabular-nums")}>
                            {i === 0 && hasWorkFor(def.key) && <span className="mr-2 align-middle">{tagOf(def, e)}</span>}
                            {displayValue(c, cellOf(c, e.current), t)}
                          </td>
                        )
                      )}
                      {statusCols.map((c) => (
                        <td key={c.key} className={cn(dt.td, "whitespace-nowrap")}>
                          <StatusChip field={c} value={e.current[c.key]} />
                        </td>
                      ))}
                      <td className={cn(dt.td, "whitespace-nowrap text-sm text-zinc-300")}>{e.recordedByName}</td>
                      {statusNeeded && (
                        <td className={dt.td}>
                          <span className="flex flex-wrap items-center gap-1.5">
                            {open && openChip}
                            {isEstateBook(def.key) && <VerifyChip entry={e} />}
                            {e.visit && <MeetingChip visit={e.visit} />}
                            {insideOnly && <span className="text-xs font-semibold text-amber-600">{openFor(e.createdAt)}</span>}
                            {!open && !isEstateBook(def.key) && !e.visit && !insideOnly && <span className="text-zinc-600">—</span>}
                          </span>
                        </td>
                      )}
                      <td className={dt.tdActions}>
                        <RowActions>
                          {quickButton(e, "sm")}
                          {/* A clear "View" button (not a bare eye) */}
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setSelected(e);
                            }}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-orange-500/30 bg-orange-500/5 px-3.5 text-sm font-semibold text-orange-600 transition-colors hover:bg-orange-500/10"
                          >
                            <Eye className="h-4 w-4" aria-hidden="true" /> {t("View")}
                          </button>
                        </RowActions>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          );
        })()}

        {data && data.entries.length === 0 && (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-950 text-zinc-500">
              <FileText className="h-5 w-5" />
            </span>
            <p className="text-sm text-zinc-500">
              {insideOnly ? t(startsOutBook ? "Nothing is out now." : "Nobody is inside now.") : filters.dateParam === "all" ? t("No records yet.") : t("No records for this date.")}
            </p>
          </div>
        )}
        {/* Loading: grey rows the shape of the real ones (after a short moment, so a quick load never flashes them) */}
        {!data && !error && (
          <div role="status" aria-label={t("Loading…")} className="animate-[fadeIn_220ms_ease-out_140ms_both] divide-y divide-zinc-800/70">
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
        )}
      </Card>
      )}
      </div>

      {data && <PagerBar page={filters.page} pageSize={data.pageSize} total={data.total} onPageChange={filters.setPage} itemLabel={t("records")} />}

      </>
      )}

      {/* Merged list (estate login): the record opens as its own book's pop-up — the same view and rights as inside that book */}
      {ownBook && selected && (
        <EntryRegisterView
          key={selected.id}
          def={ownBook.def}
          canCreate={false}
          canVerify={ownBook.acts}
          canEstateEdit={ownBook.acts}
          canCoolieOut={ownBook.acts}
          canCooliePay={ownBook.acts && (estateRole === "CIVIL_ENGINEER" || estateRole === "CIVIL_SUPERVISOR")}
          single={{
            id: selected.id,
            date: new Date(selected.entryDate).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
            onClose: () => {
              setSelected(null);
              void load(true, true);
            },
          }}
        />
      )}

      {/* Details */}
      <Modal
        open={!!selected && mode === null && !ownBook}
        onClose={() => {
          setSelected(null);
          single?.onClose();
        }}
        title={def.title}
        // Civil Engineer / Estate Manager: the portal's clean white pop-up (the heavy orange frame is for Security tablets)
        className={canEstateEdit ? "max-w-2xl max-sm:h-full md:max-w-[min(92vw,1000px)]" : "max-w-2xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80"}
        frosted={!canEstateEdit}
      >
        {selected && (
          <EntryDetails
            def={def}
            entry={selected}
            onRecord={canCreate && pendingActions(def, selected.current).any ? () => openMode("record") : undefined}
            // Someone with an open meeting leaves through Out (host confirmation is checked there), not "Close record"
            // Admin: may close any open record (a visitor still in a meeting too), with an optional remark
            onCloseRecord={
              pendingActions(def, selected.current).next && ((canCreate && !selected.visit?.open) || canAdminEdit) ? () => openMode("close") : undefined
            }
            onEdit={canAdminEdit || canEdit ? () => openMode("edit") : undefined}
            onDelete={canAdminEdit ? () => setConfirmDelete(true) : undefined}
            onUpdateField={canUpdate ? updateField : undefined}
            onAddLater={canVerify ? updateField : undefined}
            onAddDetails={canAddDetails ? addDetails : undefined}
            onEstateSave={canEstateEdit ? saveEstate : undefined}
            onBillAttach={canEstateEdit ? attachBillTo : undefined}
            onBillPaid={canEstateEdit ? payBill : undefined}
            onCoolieOut={(canCoolieOut || canCreate) && isCoolieBook(def.key) ? outCoolies : undefined}
            onCoolieFinal={(canCoolieOut || canCreate) && isCoolieBook(def.key) ? finalOutCoolies : undefined}
            onCoolieIn={(canCoolieOut || canCreate) && isCoolieBook(def.key) ? inCoolies : undefined}
            onAddRows={canCreate && addableGroup(def) ? addRows : undefined}
            onCoolieClose={canCoolieOut && isCoolieBook(def.key) ? closeAllCoolies : undefined}
            onCooliePay={canCooliePay && isCoolieBook(def.key) ? payCoolies : undefined}
            onCoolieAmount={canCooliePay && isCoolieBook(def.key) ? amountCoolies : undefined}
            onVerify={canVerify ? verifySelected : undefined}
          />
        )}
      </Modal>

      {/* New record / record the other side */}
      <Modal
        open={mode !== null}
        onClose={() => !busy && setMode(null)}
        title={
          mode === "new"
            ? def.title
            : mode === "edit"
            ? `${t("Edit record")} — ${def.title}`
            : mode === "close"
            ? t("Close record")
            : selected
            ? nextActionLabel(def, selected.current, t) ?? def.title
            : def.title
        }
        className="max-w-2xl md:max-w-[min(92vw,1000px)] border-2 border-orange-500/80"
        scrollTopKey={errorNo}
      >
        {formError && (
          <div role="alert" className="mb-4 rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3 text-base font-bold leading-snug text-red-700">
            {registerMessage(t, formError)}
          </div>
        )}
        {mode === "new" && (
          <RegisterForm
            key={formKey}
            def={def}
            staff={staff}
            busy={busy}
            onSubmit={(payload) => void saveNew(payload)}
          />
        )}
        {mode === "edit" && selected && (
          <AdminEditForm
            key={formKey}
            keepsHistory={!canAdminEdit}
            def={def}
            current={selected.current}
            staff={staff}
            busy={busy}
            onSubmit={(payload) =>
              run(
                () => (canAdminEdit ? adminUpdateRegisterEntry(selected.id, payload) : callGate("securityEditRegisterEntry", [selected.id, payload, token])),
                t("Record updated.")
              )
            }
          />
        )}
        {mode === "close" && selected && (
          <CloseRecordForm
            key={formKey}
            def={def}
            current={selected.current}
            // Admin: the meeting line only while the visitor is still in a meeting
            visit={canAdminEdit && !canCreate && !selected.visit?.open ? null : selected.visit ?? null}
            canOverrideVisit={!!data?.canOverrideVisit}
            busy={busy}
            asAdmin={canAdminEdit && !canCreate}
            onSubmit={(payload) => run(() => callGate("completeRegisterEntry", [selected.id, payload, token]), t("Record closed."), selected.id)}
          />
        )}
        {mode === "record" && selected && (
          <MovementForm
            key={formKey}
            def={def}
            current={selected.current}
            visit={selected.visit ?? null}
            canOverrideVisit={!!data?.canOverrideVisit}
            busy={busy}
            onSubmit={(payload) => run(() => callGate("completeRegisterEntry", [selected.id, payload, token]), t("Saved."), pendingActions(def, selected.current).next?.direction === "OUT" ? selected.id : undefined)}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this record?"
        description="The record is removed permanently from this register and cannot be recovered."
        confirmText="Delete"
        variant="danger"
        onConfirm={() => {
          setConfirmDelete(false);
          if (selected) {
            const id = selected.id;
            run(() => adminDeleteRegisterEntry(id), "Record deleted.");
          }
        }}
      />
    </div>
  );
}

/** Photo saved with a register entry (signed, short-lived link). */
function RegisterPhoto({ path, small = false }: { path: unknown; small?: boolean }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  // The link could not be loaded: say so instead of a placeholder forever
  const [failed, setFailed] = useState(false);
  const valid = typeof path === "string" && path.startsWith("registers/");
  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    callGate("getRegisterPhotoUrl", [path as string], 15_000)
      .then((u) => {
        if (cancelled) return;
        if (u) setUrl(u);
        else setFailed(true);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [path, valid]);
  if (!valid) return <span className="text-zinc-600">—</span>;
  if (failed) return <span className="text-sm text-zinc-500">{t("Photo unavailable")}</span>;
  const size = small ? "h-20 w-20 rounded-xl" : "h-28 w-28 rounded-2xl sm:h-36 sm:w-36";
  if (!url) return <span className={`inline-block animate-pulse bg-zinc-950 ${size}`} />;
  return <ZoomablePhoto src={url} className={`border border-zinc-800 object-cover ${size}`} />;
}

/** A worker type and its count, e.g. "పెద్దమేస్త్రి [4]" (no × sign) */
function CountTag({ label, n, tone = "sky" }: { label: string; n: number; tone?: "sky" | "amber" }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 py-0.5 pl-2.5 pr-1 text-base font-semibold text-zinc-100">
      {label}
      <span
        className={`min-w-[1.75rem] rounded-md px-1.5 text-center text-base font-bold tabular-nums text-white ${tone === "amber" ? "bg-amber-600" : "bg-sky-600"}`}
      >
        {n}
      </span>
    </span>
  );
}

/** Labour books: each group of workers that went out (time and counts), and who is still inside */
function ExitBatchesCard({ def, data }: { def: EntryRegister; data: Record<string, any> }) {
  const t = useT();
  const batches = exitBatches(data);
  const left = workersInside(def, data).filter((w) => w.inside > 0);
  const insideTotal = left.reduce((sum, w) => sum + w.inside, 0);
  if (batches.length === 0) return null;
  return (
    // Same look as the workers list above: the heading, then one card
    <section className="space-y-2">
      <p className="flex items-center gap-2 text-base font-bold text-zinc-100">
        <LogOut className="h-5 w-5 text-sky-600" aria-hidden="true" /> {t("Went out")}
        <span className="text-zinc-500">({batches.length})</span>
      </p>
      <div className="overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 shadow-card">
      <ul className="divide-y divide-zinc-800">
        {batches.map((b, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1 text-base font-bold tabular-nums text-sky-700">
              <Clock className="h-4 w-4" aria-hidden="true" /> {formatClock(b.time)}
            </span>
            {/* Each type as its own tag: name, then the count in a bold box */}
            <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {Object.entries(b.n ?? {}).map(([type, n]) => (
                <CountTag key={type} label={t(type)} n={Number(n) || 0} />
              ))}
            </span>
          </li>
        ))}
      </ul>
      {insideTotal > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800 bg-amber-500/10 px-4 py-2.5">
          <span className="text-base font-bold text-amber-700">{t("Still inside: {n}", { n: insideTotal })}</span>
          {left.map((w) => (
            <CountTag key={w.type} label={t(w.type)} n={w.inside} tone="amber" />
          ))}
        </div>
      )}
      </div>
    </section>
  );
}

/**
 * Other logins (Supervisor, Estate Manager, Admin): the record's optional
 * details and the ones left empty, shown and changeable — with a reason, kept
 * in the record history with who changed them (Security does not see this).
 */
function DetailsEditor({
  def,
  values,
  onSave,
}: {
  def: EntryRegister;
  values: Record<string, any>;
  onSave: (changes: Record<string, string>, reason: string) => Promise<string | null>;
}) {
  const t = useT();
  const fields = detailEditFields(def, values);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (fields.length === 0) return null;
  const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const start = () => {
    setDraft(Object.fromEntries(fields.map((f) => [f.key, text(values[f.key])])));
    setReason("");
    setError(null);
    setOpen(true);
  };
  const save = async () => {
    const changes: Record<string, string> = {};
    for (const f of fields) if ((draft[f.key] ?? "").trim() !== text(values[f.key]).trim()) changes[f.key] = (draft[f.key] ?? "").trim();
    if (Object.keys(changes).length === 0) return setError(t("Nothing changed"));
    setBusy(true);
    setError(null);
    const err = await onSave(changes, reason.trim());
    setBusy(false);
    if (err) setError(err);
    else setOpen(false);
  };
  const box =
    "flex h-12 w-full rounded-2xl border-[1.5px] border-zinc-600 bg-zinc-950 px-4 text-base text-zinc-100 outline-none focus:border-orange-500 focus:bg-zinc-900";

  return (
    <section className="space-y-3 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-bold text-zinc-100">
          <PencilLine className="h-5 w-5 text-orange-500" aria-hidden="true" /> {t("More details")}
        </h3>
        {!open && (
          <button
            type="button"
            onClick={start}
            className="inline-flex h-11 items-center gap-2 rounded-full border-2 border-orange-500 bg-orange-50 px-4 text-sm font-bold text-orange-700 hover:bg-orange-100"
          >
            <PencilLine className="h-4 w-4" aria-hidden="true" /> {t("Add / change details")}
          </button>
        )}
      </div>
      {!open ? (
        <dl className="divide-y divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800">
          {fields.map((f) => {
            const v = text(values[f.key]);
            return (
              <div key={f.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
                <dt className="text-sm font-medium text-zinc-400">{t(f.label)}</dt>
                <dd className={cn("min-w-0 break-words text-right text-base", v ? "font-semibold text-zinc-100" : "text-zinc-500")}>{v ? (f.type === "select" ? t(v) : v) : "—"}</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <label key={f.key} className={cn("block space-y-1.5", f.type === "textarea" && "sm:col-span-2")}>
                <span className="text-sm font-bold text-zinc-100">{t(f.label)}</span>
                {f.type === "select" && !f.allowOther ? (
                  <ThemedSelect
                    value={draft[f.key] ?? ""}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    className={box}
                  >
                    <option value="">{t("— Select —")}</option>
                    {(f.options ?? []).map((o) => (
                      <option key={o} value={o}>
                        {t(o)}
                      </option>
                    ))}
                  </ThemedSelect>
                ) : f.type === "textarea" ? (
                  <textarea
                    value={draft[f.key] ?? ""}
                    rows={2}
                    maxLength={1000}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                    className={cn(box, "h-auto min-h-[80px] resize-none py-3")}
                  />
                ) : (
                  <input
                    type={f.type === "phone" ? "tel" : "text"}
                    inputMode={f.type === "number" ? "numeric" : f.type === "phone" ? "tel" : undefined}
                    value={draft[f.key] ?? ""}
                    maxLength={200}
                    onChange={(e) => setDraft((d) => ({ ...d, [f.key]: f.type === "number" ? e.target.value.replace(/\D/g, "").slice(0, 10) : e.target.value }))}
                    className={box}
                  />
                )}
              </label>
            ))}
          </div>
          {/* Why: kept in the record history with who changed it */}
          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-zinc-100">
              {t("Reason for the change")} <span className="text-orange-500">*</span>
            </span>
            <textarea
              value={reason}
              rows={2}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className={cn(box, "h-auto min-h-[72px] resize-none py-3")}
            />
          </label>
          {error && <p role="alert" className="rounded-xl border-2 border-red-500 bg-red-50 px-3 py-2 text-base font-bold text-red-700">{error}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="h-12 rounded-full border-2 border-red-500 bg-red-50 text-base font-bold text-red-600 hover:bg-red-100 disabled:opacity-60"
            >
              ✕ {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="flex h-12 items-center justify-center gap-2 rounded-full bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} {t("Save")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** "{n} photos" / "1 photo" */
function photosText(t: Translate, v: unknown): string {
  const n = photoList(v).length;
  return n === 1 ? t("1 photo") : t("{n} photos", { n });
}

/**
 * Civil Engineer / Estate Manager: fill in the details Security did not ask
 * for (and any other empty one), and, for 2 days after the record was made,
 * change what is filled and replace or add photos, with a remark. After 2
 * days only the empty details can still be filled.
 */
function EstateDetailsEditor({
  def,
  entry,
  onSave,
}: {
  def: EntryRegister;
  entry: Entry;
  onSave: (changes: Record<string, unknown>, remark: string) => Promise<string | null>;
}) {
  const t = useT();
  const values = entry.current;
  const until = Date.parse(entry.createdAt) + ESTATE_CHANGE_HOURS * 3_600_000;
  const within = Date.now() <= until;
  const isEmpty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  // What can be done on this record now: not the fields that are not on its form, and (after 2 days) only the empty ones
  const fields = estateEditFields(def).filter((f) => {
    if (f.showWhen && values[f.showWhen] !== true) return false;
    if (f.hideWhen && values[f.hideWhen] === true) return false;
    if (f.addLaterWhen && values[f.addLaterWhen] === true) return false;
    if (f.type === "photo") return within;
    return within || isEmpty(values[f.key]);
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string | string[]>>({});
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (fields.length === 0) return null;
  const same = (f: FieldDef, d: string | string[] | undefined) => {
    const cur = values[f.key];
    if (f.type === "photo") return JSON.stringify(photoList(cur)) === JSON.stringify(Array.isArray(d) ? d : photoList(d));
    if (f.type === "yesno") return (cur === true ? "yes" : cur === false ? "no" : "") === (d ?? "");
    return String(cur ?? "").trim() === String(d ?? "").trim();
  };
  const toDraft = (f: FieldDef): string | string[] => {
    const cur = values[f.key];
    if (f.type === "photo") return f.maxPhotos ? photoList(cur) : (photoList(cur)[0] ?? "");
    if (f.type === "yesno") return cur === true ? "yes" : cur === false ? "no" : "";
    return cur === null || cur === undefined ? "" : String(cur);
  };
  const start = () => {
    setDraft(Object.fromEntries(fields.map((f) => [f.key, toDraft(f)])));
    setRemark("");
    setError(null);
    setOpen(true);
  };
  const changed = fields.filter((f) => !same(f, draft[f.key]));
  // A remark is needed when something already filled (or a photo already added) is changed
  const needsRemark = changed.some((f) => !isEmpty(values[f.key]));
  const save = async () => {
    if (changed.length === 0) return setError(t("Nothing changed"));
    if (needsRemark && remark.trim().length < 3) return setError(t("Write a remark for the change"));
    const changes: Record<string, unknown> = {};
    for (const f of changed) changes[f.key] = typeof draft[f.key] === "string" ? (draft[f.key] as string).trim() : draft[f.key];
    setBusy(true);
    setError(null);
    const err = await onSave(changes, remark.trim());
    setBusy(false);
    if (err) setError(err);
    else setOpen(false);
  };
  const emptyCount = fields.filter((f) => isEmpty(values[f.key])).length;
  const box =
    "field-box flex h-12 w-full rounded-2xl border px-4 text-base text-zinc-100 outline-none sm:text-sm";
  const set = (key: string, v: string | string[]) => setDraft((d) => ({ ...d, [key]: v }));

  return (
    <section className="space-y-3.5 rounded-3xl border border-zinc-700 bg-white p-4 shadow-[0_12px_30px_-22px_rgba(16,24,40,0.35)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-3 text-lg font-semibold text-zinc-100">
          <span className="icon-tile flex h-11 w-11 items-center justify-center rounded-2xl">
            <PencilLine className="h-5 w-5" aria-hidden="true" />
          </span>
          {t("Fill details")}
        </h3>
        {!open && (
          <button
            type="button"
            onClick={start}
            className="inline-flex h-12 items-center gap-2 rounded-full px-5 text-base font-semibold bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
          >
            <PencilLine className="h-5 w-5" aria-hidden="true" /> {t(emptyCount ? "Fill details" : "Change details")}
          </button>
        )}
      </div>
      {!open ? (
        <p className="text-base leading-relaxed text-zinc-400">
          {emptyCount ? t("{n} details not filled yet.", { n: emptyCount }) + " " : ""}
          {within
            ? t("Filled details can be changed until {when}, with a remark.", { when: formatInstant(new Date(until).toISOString()) })
            : t("Filled details can no longer be changed here. Ask the Admin.")}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((f) => {
              const d = draft[f.key];
              if (f.type === "photo") {
                return (
                  <div key={f.key} className="sm:col-span-2">
                    {f.maxPhotos ? (
                      <MultiPhotoInput
                        id={`estate-${f.key}`}
                        value={Array.isArray(d) ? d : []}
                        onChange={(v) => set(f.key, v)}
                        registerKey={def.key}
                        label={f.label}
                        max={f.maxPhotos}
                      />
                    ) : (
                      <div className="w-44">
                        <PhotoInput id={`estate-${f.key}`} value={typeof d === "string" ? d : ""} registerKey={def.key} label={t(f.label)} onChange={(v) => set(f.key, v)} />
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <label key={f.key} className={cn("block space-y-1.5", f.type === "textarea" && "sm:col-span-2")}>
                  <span className="text-sm font-bold text-zinc-100">{t(f.label)}</span>
                  {f.type === "select" && !f.allowOther ? (
                    <ThemedSelect value={typeof d === "string" ? d : ""} onChange={(e) => set(f.key, e.target.value)} className={box}>
                      <option value="">{t("— Select —")}</option>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {t(o)}
                        </option>
                      ))}
                    </ThemedSelect>
                  ) : f.type === "yesno" ? (
                    <ThemedSelect value={typeof d === "string" ? d : ""} onChange={(e) => set(f.key, e.target.value)} className={box}>
                      <option value="">{t("— Select —")}</option>
                      <option value="yes">{t(yesNoWords(f)[0])}</option>
                      <option value="no">{t(yesNoWords(f)[1])}</option>
                    </ThemedSelect>
                  ) : f.type === "textarea" ? (
                    <textarea
                      value={typeof d === "string" ? d : ""}
                      rows={2}
                      maxLength={1000}
                      onChange={(e) => set(f.key, e.target.value)}
                      className={cn(box, "h-auto min-h-[80px] resize-none py-3")}
                    />
                  ) : (
                    <input
                      type={f.type === "phone" ? "tel" : "text"}
                      inputMode={f.type === "number" ? "numeric" : f.type === "phone" ? "tel" : undefined}
                      value={typeof d === "string" ? d : ""}
                      maxLength={200}
                      onChange={(e) => set(f.key, f.type === "number" ? e.target.value.replace(/\D/g, "").slice(0, 10) : e.target.value)}
                      className={box}
                    />
                  )}
                </label>
              );
            })}
          </div>
          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-zinc-100">
              {t("Remark")} {needsRemark ? <span className="text-orange-500">*</span> : <span className="font-medium text-zinc-500">({t("optional")})</span>}
            </span>
            <textarea
              value={remark}
              rows={2}
              maxLength={300}
              onChange={(e) => setRemark(e.target.value)}
              className={cn(box, "h-auto min-h-[72px] resize-none py-3")}
            />
          </label>
          {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="h-11 rounded-full border border-zinc-800 bg-white text-sm font-semibold text-zinc-300 transition-colors hover:bg-zinc-950 disabled:opacity-60"
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="flex h-12 items-center justify-center gap-2 rounded-full text-sm font-semibold bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} {t("Save")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The record's bill: not attached / attached, not paid / paid, with the forms for the Civil Engineer and the Estate Manager */
function BillSection({
  def,
  entry,
  canEdit,
  onAttach,
  onPay,
}: {
  def: EntryRegister;
  entry: Entry;
  canEdit: boolean;
  onAttach?: (photos: string[], remark: string) => Promise<string | null>;
  onPay?: (form: { amount: string; date: string; mode: string; remark: string }) => Promise<string | null>;
}) {
  const t = useT();
  const cur = entry.current;
  const state = billStateOf(cur);
  const [mode, setMode] = useState<"attach" | "pay" | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [remark, setRemark] = useState("");
  const [amount, setAmount] = useState(typeof cur.billAmount === "number" ? String(cur.billAmount) : "");
  const [date, setDate] = useState(() => istDay(new Date().toISOString()));
  const [how, setHow] = useState<string>(BILL_PAY_MODES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const money = (v: unknown) => formatFieldValue({ key: "a", label: "Amount (₹)", type: "number" }, v);
  const dateText = (v: unknown) => formatFieldValue({ key: "d", label: "", type: "date" }, v);
  const attachedBy = str(cur.billAttachedBy);
  const paidBy = str(cur.billPaidBy);
  const field = "field-box flex h-12 w-full rounded-2xl border px-4 text-base text-zinc-100 outline-none sm:text-sm";
  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const err = await fn();
    setBusy(false);
    if (err) setError(err);
    else {
      setMode(null);
      setPhotos([]);
      setRemark("");
    }
  };

  // Not the Civil Engineer / Estate Manager: only a paid bill is shown (the rest is in the record already)
  if (!canEdit) {
    if (state !== "PAID") return null;
  }
  const paidCard = state === "PAID" && (
    <div className="space-y-1.5 rounded-2xl bg-emerald-500/[0.07] px-4 py-3">
      <p className="flex items-center gap-2 text-base font-bold text-emerald-800">
        <BadgeCheck className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
        {t("Paid by {name}", { name: paidBy ?? "—" })} · {dateText(cur.billPaidAt ? istDay(String(cur.billPaidAt)) : cur.billPaidDate)}
      </p>
      <p className="text-sm font-semibold text-emerald-700">
        {money(cur.billPaidAmount)} · {t(String(cur.billPaidMode ?? ""))} · {t("Paid on")} {dateText(cur.billPaidDate)}
      </p>
      {str(cur.billPaidRemark) && <p className="break-words text-sm text-emerald-800">{String(cur.billPaidRemark)}</p>}
    </div>
  );
  if (!canEdit) return <section>{paidCard}</section>;

  return (
    <section className="space-y-3.5 rounded-3xl border border-zinc-700 bg-white p-4 shadow-[0_12px_30px_-22px_rgba(16,24,40,0.35)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2.5 text-[15px] font-semibold text-zinc-100">
          <span className="icon-tile flex h-9 w-9 items-center justify-center rounded-xl">
            <Receipt className="h-4 w-4" aria-hidden="true" />
          </span>
          {t("Bill")}
        </h3>
        {state === "NONE" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-700">
            <Clock className="h-4 w-4" aria-hidden="true" /> {t("No bill attached")}
          </span>
        ) : state === "UNPAID" ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-700">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("Attached, not paid")}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700">
            <BadgeCheck className="h-4 w-4" aria-hidden="true" /> {t("Paid")}
          </span>
        )}
      </div>

      {state !== "NONE" && cur.noBill === true && <RegisterPhotos value={cur.billPhoto} />}
      {state !== "NONE" && attachedBy && (
        <p className="text-sm font-semibold text-zinc-400">
          {t("Bill attached by {name}", { name: attachedBy })} · {formatInstant(String(cur.billAttachedAt))}
        </p>
      )}
      {paidCard}

      {mode === null && state === "NONE" && onAttach && (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode("attach");
          }}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold sm:w-auto sm:px-6 bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
        >
          <Paperclip className="h-5 w-5" aria-hidden="true" /> {t("Attach bill")}
        </button>
      )}
      {mode === null && state === "UNPAID" && onPay && (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode("pay");
          }}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold sm:w-auto sm:px-6 bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
        >
          <BadgeCheck className="h-5 w-5" aria-hidden="true" /> {t("Mark bill paid")}
        </button>
      )}

      {mode === "attach" && onAttach && (
        <div className="space-y-3">
          <MultiPhotoInput id="bill-attach" value={photos} onChange={setPhotos} registerKey={def.key} label="Bill photos" max={4} gallery />
          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-zinc-100">
              {t("Remark")} <span className="text-orange-500">*</span>
            </span>
            <textarea value={remark} rows={2} maxLength={300} onChange={(e) => setRemark(e.target.value)} className={cn(field, "h-auto min-h-[72px] resize-none py-3")} />
          </label>
          {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => setMode(null)} className="h-11 rounded-full border border-zinc-800 bg-white text-sm font-semibold text-zinc-300 transition-colors hover:bg-zinc-950 disabled:opacity-60">
              {t("Cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (photos.length === 0) return setError(t("Add the bill photo"));
                if (remark.trim().length < 3) return setError(t("Write a remark for the change"));
                void run(() => onAttach(photos, remark.trim()));
              }}
              className="flex h-12 items-center justify-center gap-2 rounded-full text-sm font-semibold bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} {t("Save")}
            </button>
          </div>
        </div>
      )}

      {mode === "pay" && onPay && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1.5">
              <span className="text-sm font-bold text-zinc-100">{t("Amount (₹)")}</span>
              <input type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 10))} className={field} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-bold text-zinc-100">{t("Paid on")}</span>
              <input type="date" value={date} max={istDay(new Date().toISOString())} onChange={(e) => setDate(e.target.value)} className={field} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-bold text-zinc-100">{t("Mode")}</span>
              <ThemedSelect value={how} onChange={(e) => setHow(e.target.value)} className={field}>
                {BILL_PAY_MODES.map((o) => (
                  <option key={o} value={o}>
                    {t(o)}
                  </option>
                ))}
              </ThemedSelect>
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className="text-sm font-bold text-zinc-100">
              {t("Remark")} <span className="font-medium text-zinc-500">({t("optional")})</span>
            </span>
            <textarea value={remark} rows={2} maxLength={300} onChange={(e) => setRemark(e.target.value)} className={cn(field, "h-auto min-h-[72px] resize-none py-3")} />
          </label>
          {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => setMode(null)} className="h-11 rounded-full border border-zinc-800 bg-white text-sm font-semibold text-zinc-300 transition-colors hover:bg-zinc-950 disabled:opacity-60">
              {t("Cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => onPay({ amount, date, mode: how, remark: remark.trim() }))}
              className="flex h-12 items-center justify-center gap-2 rounded-full text-sm font-semibold bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} {t("Mark bill paid")}
            </button>
          </div>
        </div>
      )}
      {mode === null && error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

/** Who changed a record, when it was not a guard */
const ROLE_TAG: Record<string, string> = {
  ADMIN: "Admin",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
};

/** "Verified by Civil Engineer" / "Verified by Estate Manager" / "Verified by Admin": who really verified */
function verifiedText(t: Translate, role: string): string {
  const who = role === "CIVIL_ENGINEER" ? "Civil Engineer" : role === "CIVIL_SUPERVISOR" ? "Civil Supervisor" : role === "ADMIN" ? "Admin" : "Estate Manager";
  return t(`Verified by ${who}`);
}

/** "Civil Engineer" / "Civil Supervisor" / "Admin" / "Estate Manager": the role that verified */
function verifiedRole(role: string): string {
  return role === "CIVIL_ENGINEER" ? "Civil Engineer" : role === "CIVIL_SUPERVISOR" ? "Civil Supervisor" : role === "ADMIN" ? "Admin" : "Estate Manager";
}

/** "Verified · Name (Civil Engineer)" — who verified, in full */
function verifiedWho(t: Translate, role: string, name?: string | null): string {
  const who = role === "CIVIL_ENGINEER" ? "Civil Engineer" : role === "CIVIL_SUPERVISOR" ? "Civil Supervisor" : role === "ADMIN" ? "Admin" : "Estate Manager";
  return `${t("Verified")} · ${name ? `${name} (${t(who)})` : t(who)}`;
}

/** One photo, or several side by side (e.g. the stock photos) */
function RegisterPhotos({ value, small = false }: { value: unknown; small?: boolean }) {
  const list = photoList(value);
  if (list.length === 0) return <span className="text-zinc-600">—</span>;
  if (list.length === 1) return <RegisterPhoto path={list[0]} small={small} />;
  return (
    <div className="flex flex-wrap gap-2">
      {list.map((p) => (
        <RegisterPhoto key={p} path={p} small={small} />
      ))}
    </div>
  );
}

/** Photo taken at a QR check-in (signed, short-lived link); nothing when the record was typed by Security. */
function CheckInPhoto({ recordId }: { recordId: string }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    callGate("getCheckInPhotoUrl", [recordId], 15_000)
      .then((u) => !cancelled && setUrl(typeof u === "string" ? u : null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [recordId]);
  if (!url) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">{t("Photo at check-in")}</p>
      <ZoomablePhoto src={url} className="h-40 w-40 rounded-2xl border border-zinc-800 object-cover" />
    </div>
  );
}

/** A register record, top to bottom: who it is, the In / Out card, then the filled details */
function ValuesGrid({
  def,
  values,
  duration,
  startedAt = null,
  coolie,
  tag,
}: {
  def: EntryRegister;
  values: Record<string, any>;
  /** Office look: the "Work for" tag, inside the summary card */
  tag?: React.ReactNode;
  /** Coolie books: payments (everyone sees them) and, for the Civil Engineer / Estate Manager, ticking and Paid */
  coolie?: {
    payments: Map<number, CooliePayment>;
    picked: number[];
    toggle: (i: number) => void;
    canOut: boolean;
    canIn: boolean;
    canFinal: boolean;
    canPay: boolean;
    /** Open the form for one action on one coolie */
    act: (kind: CoolieKind, i: number) => void;
    /** Tick exactly these rows (Select all / Clear) */
    setPicked: (rows: number[]) => void;
  };
  duration?: string | null;
  /** When the record started (for "so far" while it is still open) */
  startedAt?: number | null;
}) {
  const t = useT();
  // Security sees only what was filled (the other logins also see what is empty)
  const securityView = useSecurityLook();
  const [showEmpty, setShowEmpty] = useState(false);
  // Siros labour: tap a coolie / the contractor for their full details
  const sirosPeople = useSirosPeople(isCoolieBook(def.key));
  const [personRef, setPersonRef] = useState<{ no: number; list: CoolieList } | null>(null);
  const bookList = coolieListOfBook(def.key);
  // Coolie books: Out / In / Final Out only while the entry is open
  const entryOpen = !!pendingActions(def, values).next;
  const m = def.movement;
  const fieldOf = (key?: string) => (key ? def.fields.find((f) => f.key === key) : undefined);
  const show = (key?: string) => {
    const f = fieldOf(key);
    const v = key ? values[key] : undefined;
    if (!f || v === null || v === undefined || v === "") return null;
    return displayValue(f, v, t);
  };

  // 1. Who / what: the list's headline field, and the next two as a short line
  const headField = fieldOf(def.listFields[0]);
  const title = headField && headField.type !== "photo" ? show(headField.key) ?? (headField.listFallback ? show(headField.listFallback) : null) : null;
  const moveKeys = new Set(
    m ? [m.in.timeKey, m.out.timeKey, m.in.readingKey, m.out.readingKey, m.directionField, "direction"].filter(Boolean) : []
  );
  const subtitle = def.listFields
    .slice(1)
    .filter((k) => !moveKeys.has(k) && fieldOf(k)?.type !== "photo")
    .map((k) => show(k))
    .filter(Boolean)
    .slice(0, 2)
    .join(" · ");

  // 2. In / Out, in the order they happened
  let sides: MoveSide[] = [];
  let status: React.ReactNode = null;
  if (m) {
    const startDir: "IN" | "OUT" = values.direction === "OUT" ? "OUT" : values.direction === "IN" ? "IN" : m.firstDirections[0] ?? "IN";
    const sideOf = (dir: "IN" | "OUT") => (dir === "IN" ? m.in : m.out);
    const reading = (key?: string) => (key && show(key) ? `${fieldOf(key)?.label}: ${show(key)}` : null);
    if (m.single) {
      const side = sideOf(startDir);
      sides = [{ label: side.label, time: show(side.timeKey), detail: reading(side.readingKey), direction: startDir }];
    } else {
      const otherDir: "IN" | "OUT" = startDir === "IN" ? "OUT" : "IN";
      const first = sideOf(startDir);
      const second = sideOf(otherDir);
      const firstTime = show(first.timeKey);
      const secondTime = show(second.timeKey);
      sides = [
        { label: first.label, time: firstTime, detail: reading(first.readingKey), direction: startDir },
        {
          label: second.label,
          time: secondTime,
          detail: reading(second.readingKey),
          direction: otherDir,
          pending: firstTime ? (otherDir === "IN" ? t("Not back yet") : t("Still inside")) : undefined,
        },
      ];
      const chip = (text: string, cls: string) => (
        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{text}</span>
      );
      if (firstTime && secondTime) status = chip(t("Completed"), "bg-emerald-500/10 text-emerald-600");
      else if (firstTime && values.oneWay !== true)
        status = startDir === "IN" ? chip(t("Inside"), "bg-amber-500/10 text-amber-600") : chip(t("Out"), "bg-sky-500/10 text-sky-500");
    }
  }

  // 3. Everything else (status / remarks sections and the In / Out fields have their own places)
  const facts: Fact[] = [
    ...(def.fixed ?? []).filter((x) => !x.note).map((x) => ({ label: x.label, value: x.value })),
    ...def.fields
      // Added-later fields stay with the details on records that had them from the start
      .filter((f) => (!f.updatable || (!!f.addLaterWhen && values[f.addLaterWhen] !== true)) && !moveKeys.has(f.key) && f.key !== headField?.key)
      .map((f) => ({
        label: f.label,
        value:
          f.type === "photo"
            ? photoList(values[f.key]).length
              ? <RegisterPhotos value={values[f.key]} />
              : null
            : show(f.key),
        wide: f.type === "textarea" || f.type === "photo",
      })),
  ];

  const isEmpty = (v: unknown) => v === null || v === undefined || v === "";
  const filled = facts.filter((f) => !isEmpty(f.value));
  // Office look: every photo group in one tile, side by side (not one full-width row per photo)
  const photoLabels = new Set(def.fields.filter((f) => f.type === "photo").map((f) => f.label));
  const officePhotos = securityView ? [] : filled.filter((f) => photoLabels.has(f.label));
  const officeFacts = securityView ? filled : filled.filter((f) => !photoLabels.has(f.label));
  const emptyFacts = facts.filter((f) => isEmpty(f.value));
  const [first, second] = sides;
  const done = !!first?.time && !!second?.time;
  const inside = !!first?.time && !second?.time && values.oneWay !== true;
  // Coolie books (office look): how many, still inside, paid — at the top of the record
  const workerList = isCoolieBook(def.key) && Array.isArray(values.workers) ? (values.workers as Record<string, any>[]) : null;
  const coolieCounts = workerList
    ? {
        total: workerList.length,
        inside: workerList.filter((w) => w.final !== true && isEmpty(w.outTime)).length,
        paid: coolie ? workerList.filter((_, i) => coolie.payments.has(i)).length : 0,
      }
    : null;
  // Office details: tiles, two per row (phones too) (a lone tile before a wide one, or at the end, takes the row)
  const spans: boolean[] = [];
  {
    let col = 0;
    officeFacts.forEach((f, i) => {
      if (f.wide) {
        if (col === 1) spans[i - 1] = true;
        spans[i] = true;
        col = 0;
      } else {
        spans[i] = false;
        col = col === 0 ? 1 : 0;
      }
    });
    if (col === 1) spans[filled.length - 1] = true;
  }
  return (
    <div className="space-y-5">
      {/* Who, and the In / Out times: the summary, tinted */}
      <div
        className={
          securityView
            ? "rounded-2xl border-[1.5px] border-orange-500/30 bg-orange-50 px-4 py-3.5 shadow-card"
            : "glass-card rounded-2xl px-4 py-4 sm:px-5"
        }
      >
        {tag && <div className="mb-2.5 flex">{tag}</div>}
        {(() => {
          const n = String(values.contractorName ?? "").trim().toLowerCase();
          const no = n ? sirosPeople?.people.find((p) => p.kind === "CONTRACTOR" && p.name.trim().toLowerCase() === n)?.no : undefined;
          return no ? (
            <button type="button" onClick={() => setPersonRef({ no, list: "SIROS" })} className="flex items-center gap-2 text-left">
              <span className="break-words text-2xl font-bold leading-snug text-zinc-100 underline decoration-zinc-400 decoration-2 underline-offset-4">{title ?? def.title}</span>
              <Info className="h-5 w-5 shrink-0 text-zinc-400" aria-hidden="true" />
            </button>
          ) : (
            (() => {
              // Worker counts (labour books): one row per type, the count on the right
              const rows = headField ? countPairs(values[headField.key]) : null;
              if (!rows) return <p className="break-words text-2xl font-bold leading-snug text-zinc-100">{title ?? def.title}</p>;
              const total = rows.reduce((sum, r) => sum + r.n, 0);
              return (
                <div className="w-full max-w-md overflow-hidden rounded-xl border-[1.5px] border-zinc-700 bg-zinc-900">
                  {rows.map((r) => (
                    <div key={r.type} className="flex items-center justify-between gap-3 border-b border-zinc-800 px-3 py-2">
                      <span className="min-w-0 break-words text-lg font-semibold text-zinc-100">{t(r.type)}</span>
                      <span className="min-w-[2.25rem] rounded-lg bg-sky-600 px-2 py-0.5 text-center text-lg font-bold tabular-nums text-white">{r.n}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 bg-zinc-950 px-3 py-2">
                    <span className="text-lg font-bold text-zinc-100">{t("Total")}</span>
                    <span className="min-w-[2.25rem] rounded-lg bg-orange-600 px-2 py-0.5 text-center text-lg font-bold tabular-nums text-white">{total}</span>
                  </div>
                </div>
              );
            })()
          );
        })()}
        {/* In / Out times as two clear chips */}
        {first?.time && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {[first, second].filter((x): x is MoveSide => !!x?.time).map((x) => (
              <span
                key={x.direction}
                className={cn(
                  "inline-flex items-center tabular-nums",
                  securityView ? "gap-2 rounded-xl px-3.5 py-2 text-xl font-bold" : "gap-2 rounded-full px-4 py-2 text-[15px] font-bold",
                  x.direction === "IN" ? (securityView ? "bg-emerald-500/15 text-emerald-700" : "bg-emerald-500/15 text-emerald-800") : securityView ? "bg-sky-500/15 text-sky-700" : "bg-sky-500/15 text-sky-800"
                )}
              >
                {x.direction === "IN" ? <LogIn className="h-5 w-5" aria-hidden="true" /> : <LogOut className="h-5 w-5" aria-hidden="true" />}
                {x.label} {x.time}
              </span>
            ))}
            {done && duration && (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 tabular-nums text-zinc-100",
                  securityView ? "rounded-xl border-[1.5px] border-zinc-700 bg-zinc-900 px-3 py-1.5 text-lg font-bold" : "rounded-full bg-orange-500/10 px-4 py-2 text-[15px] font-bold"
                )}
              >
                <Timer className={securityView ? "h-5 w-5 text-orange-500" : "h-4 w-4 text-orange-500"} aria-hidden="true" /> {duration}
              </span>
            )}
            {inside &&
              (securityView ? (
                <span className="text-sm font-semibold text-emerald-700">{t("Still inside")}</span>
              ) : (
                <span className="inline-flex items-center gap-2 rounded-full bg-zinc-950 px-4 py-2 text-[15px] font-semibold text-zinc-200">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-500 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-orange-500" />
                  </span>
                  {t("Still inside")}
                </span>
              ))}
            {inside && startedAt !== null && <SoFar startedAt={startedAt} />}
            {done && <span className="sr-only">{t("Completed")}</span>}
          </div>
        )}
        {!securityView && coolieCounts && (
          <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-zinc-800/70 pt-3.5">
            {[
              { label: t("Coolies"), n: coolieCounts.total, tone: "text-zinc-100" },
              { label: t("Inside"), n: coolieCounts.inside, tone: "text-amber-700" },
              { label: t("Paid"), n: `${coolieCounts.paid}/${coolieCounts.total}`, tone: coolieCounts.paid === coolieCounts.total && coolieCounts.total > 0 ? "text-emerald-700" : "text-orange-700" },
            ].map((x) => (
              <div key={x.label} className="min-w-0 rounded-xl bg-zinc-950/60 px-3 py-2">
                <p className="truncate text-[12px] font-medium text-zinc-500">{x.label}</p>
                <p className={cn("stat-number text-xl font-normal leading-tight tabular-nums", x.tone)}>{x.n}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Details: only the filled ones; label left, value right */}
      <div className="space-y-3">
        {securityView ? (
          <p className="flex items-center gap-2 border-t-2 border-zinc-700 pt-4 text-lg font-bold text-zinc-100">
            <FileText className="h-5 w-5 text-orange-500" aria-hidden="true" /> {t("Details")}
          </p>
        ) : (
          <p className="flex items-center gap-2.5 pt-1 text-base font-semibold text-zinc-100">
            <span className="icon-tile flex h-8 w-8 items-center justify-center rounded-xl">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
            {t("Details")}
          </p>
        )}
      {officePhotos.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-3 rounded-xl border border-zinc-700 bg-white px-3.5 py-3 shadow-[0_4px_12px_-10px_rgba(16,24,40,0.35)] sm:px-4">
          {officePhotos.map((f, i) => (
            <div key={i} className="min-w-0">
              <p className="mb-1.5 text-[13px] font-medium text-zinc-500">{t(f.label)}</p>
              {f.value}
            </div>
          ))}
        </div>
      )}
      {officeFacts.length > 0 && !securityView && (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          {officeFacts.map((f, i) => (
            <div key={i} className={cn("min-w-0 rounded-xl border border-zinc-700 bg-white px-3.5 py-3 shadow-[0_4px_12px_-10px_rgba(16,24,40,0.35)] sm:px-4", spans[i] && (officeFacts[i]?.wide ? "col-span-2 lg:col-span-3" : "col-span-2 lg:col-span-1"))}>
              <dt className="text-[13px] font-medium text-zinc-500">{t(f.label)}</dt>
              <dd className="mt-0.5 min-w-0 break-words text-[15px] font-semibold leading-snug text-zinc-100">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {filled.length > 0 && securityView && (
        <dl
          className={
            securityView
              ? "divide-y divide-zinc-800 overflow-hidden rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 shadow-card"
              : "divide-y divide-zinc-800/70 overflow-hidden rounded-2xl border border-zinc-800 bg-white shadow-[0_10px_24px_-20px_rgba(16,24,40,0.35)]"
          }
        >
          {filled.map((f, i) => (
            <div
              key={i}
              className={
                f.wide
                  ? "space-y-1 px-4 py-3"
                  : "grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] items-baseline gap-3 px-4 py-3 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]"
              }
            >
              <dt className={securityView ? "text-base font-semibold text-zinc-300" : "text-sm font-medium text-zinc-500"}>{t(f.label)}</dt>
              <dd className={cn("min-w-0 break-words text-zinc-100", securityView ? "text-lg font-bold" : "text-[15px] font-semibold")}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {/* Not filled: under their own button (not on Security screens) */}
      {!securityView && emptyFacts.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowEmpty((v) => !v)}
            aria-expanded={showEmpty}
            className="inline-flex h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-zinc-400 transition-colors hover:bg-zinc-950 hover:text-zinc-100"
          >
            {t("Not filled")} <span className="font-normal tabular-nums text-zinc-500">({emptyFacts.length})</span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", showEmpty && "rotate-180")} aria-hidden="true" />
          </button>
          {showEmpty && (
            <div className="flex flex-wrap gap-2 px-1">
              {emptyFacts.map((f, i) => (
                <span key={i} className="rounded-full border border-dashed border-zinc-700 px-3 py-1 text-[13px] text-zinc-500">
                  {t(f.label)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      </div>

      {/* Workers: a small card each — number, name, other details, In → Out */}
      {(def.groups ?? []).map((g) => {
        const rows = Array.isArray(values[g.key]) ? (values[g.key] as Record<string, any>[]) : [];
        const timeFields = g.fields.filter((f) => f.type === "time");
        // The title is the name (or, for items, the details): not repeated below
        const titleKey = g.fields.some((x) => x.key === "name") ? "name" : "description";
        const photoField = g.fields.find((f) => f.type === "photo");
        const otherFields = g.fields.filter((f) => f.type !== "time" && f.type !== "photo" && f.key !== "no" && f.key !== titleKey && !(isCoolieBook(def.key) && ["list", "outRemark", "outBy"].includes(f.key)));
        return (
          <div key={g.key} className="space-y-3">
            {securityView || !(isCoolieBook(def.key) && g.key === "workers") ? (
              <p className="flex items-center gap-2 border-t-2 border-zinc-700 pt-4 text-lg font-bold text-zinc-100">
                <Users className="h-5 w-5 text-amber-600" aria-hidden="true" /> {t(g.label)}{" "}
                <span className="font-semibold text-zinc-400 tabular-nums">({rows.length})</span>
              </p>
            ) : (
              (() => {
                // Office look: the heading, and Select all for the coolies something can still be done to
                const tickable = rows
                  .map((row, i) => ({ row, i }))
                  .filter(({ row, i }) => {
                    if (!coolie) return false;
                    const out = !isEmpty(row.outTime);
                    const fin = row.final === true;
                    return (coolie.canOut && entryOpen && !out) || (coolie.canIn && entryOpen && out && !fin) || (coolie.canFinal && entryOpen && !fin) || coolie.canPay;
                  })
                  .map(({ i }) => i);
                const all = tickable.length > 0 && tickable.every((i) => coolie?.picked.includes(i));
                return (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2">
                    <p className="flex min-w-0 flex-1 items-center gap-2.5 text-base font-semibold text-zinc-100">
                      <span className="icon-tile flex h-8 w-8 items-center justify-center rounded-xl">
                        <Users className="h-4 w-4" aria-hidden="true" />
                      </span>
                      {t(g.label)} <span className="font-normal tabular-nums text-zinc-500">({rows.length})</span>
                    </p>
                    {coolie && tickable.length > 0 && (
                      <button
                        type="button"
                        onClick={() => coolie.setPicked(all ? [] : tickable)}
                        className="inline-flex h-11 items-center gap-2 rounded-full border border-zinc-800 bg-white px-4 text-sm font-semibold text-zinc-200 transition-colors hover:border-orange-500/40 hover:text-orange-600 [@media(pointer:fine)]:h-9"
                      >
                        <CheckCircle2 className={cn("h-4 w-4", all ? "text-orange-500" : "text-zinc-500")} aria-hidden="true" />
                        {all ? t("Clear") : t("Select all")}
                      </button>
                    )}
                  </div>
                );
              })()
            )}
            {rows.length === 0 ? (
              <p className="text-sm text-zinc-500">{t("None")}</p>
            ) : isCoolieBook(def.key) && g.key === "workers" ? (
              <ul className={cn("lazy-rows divide-y overflow-hidden rounded-3xl border bg-white shadow-card", securityView ? "border-orange-500/15" : "border-zinc-700", securityView ? "divide-zinc-200/70" : "divide-zinc-800/70")}>
                {rows.map((row, i) => {
                  const paid = coolie?.payments.get(i);
                  const final = row.final === true;
                  const out = !isEmpty(row.outTime);
                  const info: CoolieRowInfo = {
                    no: isEmpty(row.no) ? null : String(row.no),
                    name: !isEmpty(row.name) ? String(row.name) : `${t(g.itemLabel)} ${i + 1}`,
                    gender: isEmpty(row.gender) ? null : String(row.gender),
                    sub: null,
                    inTime: isEmpty(row.inTime) ? null : String(row.inTime),
                    outTime: out ? String(row.outTime) : null,
                    final,
                    trips: (Array.isArray(row.trips) ? (row.trips as Record<string, any>[]) : []).map((x) => ({ in: x?.in ?? null, out: x?.out ?? null })),
                    outRemark: isEmpty(row.outRemark) ? null : String(row.outRemark),
                    outBy: isEmpty(row.outBy) ? null : String(row.outBy),
                    paid: paid
                      ? { amount: paid.amount, title: [paid.mode ? t(paid.mode) : "", paid.by, formatInstant(paid.at), paid.remark ?? ""].filter(Boolean).join(" · "), remark: paid.remark, by: paid.by }
                      : null,
                  };
                  return (
                    <CoolieRowCard
                      key={i}
                      r={info}
                      big={securityView}
                      open={entryOpen}
                      tick={
                        coolie && ((coolie.canOut && !out) || (coolie.canIn && out && !final) || (coolie.canFinal && !final) || coolie.canPay)
                          ? { checked: coolie.picked.includes(i), toggle: () => coolie.toggle(i) }
                          : undefined
                      }
                      onPointerDown={!isEmpty(row.no) ? () => prefetchSirosPerson(row.no, coolieListOfRow(def.key, row)) : undefined}
                      onOpen={!isEmpty(row.no) ? () => setPersonRef({ no: Number(row.no), list: coolieListOfRow(def.key, row) }) : undefined}
                      actions={{
                        out: coolie?.canOut && !out && !final ? { onClick: () => coolie.act("out", i) } : undefined,
                        in: coolie?.canIn && out && !final ? { onClick: () => coolie.act("in", i) } : undefined,
                        final: coolie?.canFinal && !final ? { onClick: () => coolie.act("final", i) } : undefined,
                        pay: coolie?.canPay ? { onClick: () => coolie.act("pay", i) } : undefined,
                        amount: coolie?.canPay && paid ? { onClick: () => coolie.act("amount", i) } : undefined,
                      }}
                    />
                  );
                })}
              </ul>
            ) : (
              <ul className="divide-y divide-amber-500/25 overflow-hidden rounded-2xl border-[1.5px] border-amber-500/40 bg-amber-50 shadow-card">
                {rows.map((row, i) => {
                  const meta = otherFields.filter((f) => !isEmpty(row[f.key])).map((f) => displayValue(f, row[f.key], t));
                  // Short In / Out chips (the row's time fields: the first is In, a later one Out)
                  const times = timeFields
                    .filter((f) => !isEmpty(row[f.key]))
                    .map((f) => ({ key: f.key, out: !!f.completion, text: displayValue(f, row[f.key], t) }));
                  // Coolie books: paid or not, who marked him Out and why
                  const paid = g.key === "workers" ? coolie?.payments.get(i) : undefined;
                  const isOut = !isEmpty(row.outTime);
                  const tickable = !!coolie && g.key === "workers" && ((coolie.canOut && !isOut) || (coolie.canPay && !paid));
                  return (
                    <li
                      key={i}
                      onPointerDown={isCoolieBook(def.key) && !isEmpty(row.no) ? () => prefetchSirosPerson(row.no, coolieListOfRow(def.key, row)) : undefined}
                      onClick={isCoolieBook(def.key) && !isEmpty(row.no) ? () => setPersonRef({ no: Number(row.no), list: coolieListOfRow(def.key, row) }) : undefined}
                      className={cn(
                        "flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3",
                        isCoolieBook(def.key) && !isEmpty(row.no) && "cursor-pointer transition-colors hover:bg-amber-500/10"
                      )}
                    >
                      {tickable && coolie && (
                        <input
                          type="checkbox"
                          aria-label={`${t("Select")} — ${String(row.name ?? i + 1)}`}
                          checked={coolie.picked.includes(i)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => coolie.toggle(i)}
                          className="h-6 w-6 shrink-0 accent-orange-600"
                        />
                      )}
                      {/* One line: number, name, then the In / Out chips (they wrap under the name only on a narrow phone) */}
                      <div className="flex min-w-[10rem] flex-1 items-center gap-3">
                        <span className="flex h-10 min-w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/25 px-2 text-base font-bold tabular-nums text-amber-800">
                          {isEmpty(row.no) ? i + 1 : String(row.no)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-lg font-bold leading-snug text-zinc-100">{!isEmpty(row.name) ? String(row.name) : !isEmpty(row.description) ? String(row.description) : `${t(g.itemLabel)} ${i + 1}`}</span>
                          {meta.length > 0 && <span className="block text-base text-zinc-400">{meta.join(" · ")}</span>}
                        </span>
                      </div>
                      {photoField && photoList(row[photoField.key]).length > 0 && (
                        <div className="shrink-0">
                          <RegisterPhotos value={row[photoField.key]} small />
                        </div>
                      )}
                      {times.length > 0 && (
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {times.map((x) => (
                            <span
                              key={x.key}
                              className={cn(
                                "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-base font-bold tabular-nums",
                                x.out ? "bg-sky-500/15 text-sky-700" : "bg-emerald-500/15 text-emerald-700"
                              )}
                            >
                              {x.out ? t("Out") : t("In")} {x.text}
                            </span>
                          ))}
                        </div>
                      )}
                      {paid && (
                        <span
                          title={[paid.mode ? t(paid.mode) : "", paid.by, formatInstant(paid.at), paid.remark ?? ""].filter(Boolean).join(" · ")}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-base font-bold tabular-nums text-white"
                        >
                          <BadgeCheck className="h-4 w-4" aria-hidden="true" /> {t("Paid")}
                          {paid.amount !== null && ` ₹${paid.amount}`}
                        </span>
                      )}
                      {coolie && g.key === "workers" && coolie.canPay && !paid && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            coolie.act("pay", i);
                          }}
                          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border-2 border-emerald-600 bg-white px-3 text-base font-bold text-emerald-700 hover:bg-emerald-50 active:scale-[0.98]"
                        >
                          <Wallet className="h-4 w-4" aria-hidden="true" /> {t("Paid")} ✓
                        </button>
                      )}
                      {isCoolieBook(def.key) && (!isEmpty(row.outRemark) || paid?.remark) && (
                        <div className="basis-full space-y-0.5 pl-0 text-base text-zinc-400">
                          {!isEmpty(row.outRemark) && (
                            <p className="break-words">
                              <span className="font-semibold">{t("Out")}:</span> {String(row.outRemark)}
                              {!isEmpty(row.outBy) && <span className="text-zinc-500"> · {String(row.outBy)}</span>}
                            </p>
                          )}
                          {paid?.remark && (
                            <p className="break-words">
                              <span className="font-semibold">{t("Paid")}:</span> {paid.remark}
                              <span className="text-zinc-500"> · {paid.by}</span>
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
      {personRef !== null && <SirosPersonDialog no={personRef.no} list={personRef.list} onClose={() => setPersonRef(null)} renderPhoto={(v, onPhoto) => <PhotoInput id="rf-siros-edit-photo" value={v} onChange={onPhoto} registerKey={def.key} label={t("Photo")} required />} />}
    </div>
  );
}

/** "Yes" (green) / "No" (amber) chip — in the status's own words — for a Yes / No status; not set counts as No. */
function StatusChip({ field, value, withLabel = false }: { field: FieldDef; value: unknown; withLabel?: boolean }) {
  const t = useT();
  const yes = value === true;
  const [yesWord, noWord] = yesNoWords(field);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        yes ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500"
      )}
    >
      {yes ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
      {withLabel ? `${field.label}: ` : ""}
      {yes ? t(yesWord) : t(noWord)}
    </span>
  );
}

/** A status (Yes / No buttons) or remarks (text with Add / Edit) section on a saved record. */
function UpdatableSection({
  field,
  value,
  onSave,
}: {
  field: FieldDef;
  value: unknown;
  onSave?: (value: unknown) => Promise<string | null>;
}) {
  const t = useT();
  const [saving, setSaving] = useState<unknown>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const busy = saving !== undefined;

  async function save(v: unknown) {
    if (!onSave || busy) return;
    setSaving(v);
    setError(null);
    const err = await onSave(v);
    setSaving(undefined);
    if (err) setError(err);
    else setEditing(false);
  }

  const yes = value === true;
  const shown = typeof value === "string" ? value.trim() : "";
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">{field.label}</h3>
        {field.type === "yesno" && <StatusChip field={field} value={value} />}
      </div>

      {field.type === "yesno" ? (
        onSave && (
          <div role="radiogroup" aria-label={field.label} className="grid grid-cols-2 gap-2">
            {[true, false].map((opt) => {
              const active = yes === opt;
              return (
                <button
                  key={String(opt)}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => !active && save(opt)}
                  className={cn(
                    "inline-flex h-12 items-center justify-center gap-2 rounded-full border text-base font-semibold transition-[background-color,transform] active:scale-[0.98] disabled:opacity-70",
                    active
                      ? opt
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-amber-500 bg-amber-500 text-white"
                      : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                  )}
                >
                  {saving === opt ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : opt ? (
                    <CheckCircle2 className="h-5 w-5" />
                  ) : (
                    <XCircle className="h-5 w-5" />
                  )}
                  {t(yesNoWords(field)[opt ? 0 : 1])}
                </button>
              );
            })}
          </div>
        )
      ) : editing ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save(text);
          }}
        >
          <textarea
            value={text}
            maxLength={field.type === "textarea" ? 1000 : 200}
            rows={3}
            autoFocus
            aria-label={field.label}
            onChange={(e) => setText(e.target.value)}
            className="flex min-h-[96px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
          />
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
              className="inline-flex h-12 sm:h-11 items-center justify-center gap-1.5 rounded-full border-2 border-red-500 bg-red-50 font-bold text-red-600 hover:bg-red-100 px-5 text-sm disabled:opacity-60"
            >
              <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {t("Cancel")}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-12 sm:h-11 items-center justify-center gap-2 rounded-full bg-orange-600 px-6 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {busy ? t("Saving…") : t("Save")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className={cn("whitespace-pre-wrap break-words text-sm", shown ? "text-zinc-200" : "text-zinc-500")}>
            {shown || t("Nothing added yet.")}
          </p>
          {onSave && (
            <button
              type="button"
              onClick={() => {
                setText(shown);
                setError(null);
                setEditing(true);
              }}
              className="inline-flex w-full sm:w-auto h-12 sm:h-11 items-center justify-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-5 text-sm font-medium text-zinc-200 hover:bg-zinc-950 hover:border-zinc-700 transition-colors"
            >
              <PencilLine className="h-4 w-4 text-orange-400" />
              {shown ? t("Edit {field}", { field: field.label }) : t("Add {field}", { field: field.label })}
            </button>
          )}
        </>
      )}
      {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

type Visit = NonNullable<Entry["visit"]>;

/** "Meeting: Dr X" with an amber "Exit code needed" chip (red when locked), Reception, or how they left. */
function MeetingChip({ visit }: { visit: Visit }) {
  const t = useT();
  const flagged = !visit.open && exitedWithoutHost(visit.exitMethod);
  return (
    <span className="mt-1 flex max-w-full flex-wrap items-center gap-1.5">
      <MeetingChips meeting={visit} />
      {flagged && (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[12px] font-semibold text-amber-800">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          {visit.exitMethod === "OVERRIDE" ? t("Let out without the code") : t("Left without host confirmation")}
        </span>
      )}
    </span>
  );
}

/** Who they came to meet, the exit code state (never the code), Reception, and how they left. */
function MeetingSection({ visit }: { visit: Visit }) {
  const t = useT();
  const flagged = !visit.open && exitedWithoutHost(visit.exitMethod);
  const fact = meetingFact(t, {
    hostName: visit.hostName,
    status: visit.open ? (visit.met ? "MET" : "INSIDE") : "EXITED",
    exitMethod: visit.exitMethod,
    needsCode: visit.needsCode,
    locked: visit.locked,
    overrideReason: visit.overrideReason,
    exitedByName: visit.exitedByName,
  });
  const reception = receptionFact(t, { ...visit, status: visit.open ? "INSIDE" : "EXITED" });
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-950 p-4 space-y-1.5">
      <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
        <Users className="h-3.5 w-3.5" /> {t("Meeting")}
      </h3>
      <p className="text-sm font-medium text-zinc-100">{hostNameLabel(visit.hostName, t)}</p>
      <p className={cn("text-sm font-medium", flagged ? "text-amber-700" : visit.open && visit.needsCode ? (visit.locked ? "text-red-700" : "text-amber-700") : !visit.open || visit.met ? "text-emerald-700" : "text-zinc-300")}>
        {String(fact.value ?? "").replace(`${hostNameLabel(visit.hostName, t)} · `, "")}
      </p>
      {reception.value != null && (
        <p className="text-sm font-medium text-teal-700">
          {reception.label}: {String(reception.value)}
        </p>
      )}
    </section>
  );
}

/** Work Vehicles Book: the work timer in short (read only) — working time, pauses, hour photos, paid */
function VehicleSummary({ entry }: { entry: Entry }) {
  const t = useT();
  const events = vehicleEventsOf(entry.supplements);
  const out = [...entry.supplements].reverse().find((x) => x.kind === "COMPLETION" && x.data && (x.data as Record<string, unknown>).timeOut);
  const src = {
    // The record's day in India (the stored instant is India's midnight)
    entryDay: istDay(String(entry.entryDate)),
    timeIn: typeof entry.current.timeIn === "string" ? entry.current.timeIn : null,
    timeOut: typeof entry.current.timeOut === "string" && entry.current.timeOut ? entry.current.timeOut : null,
    outDay: out ? istDay(out.createdAt) : null,
    // Made before the Start button existed: its clock started at the In time
    legacyStart: Date.parse(entry.createdAt) < START_BUTTON_FROM,
  };
  const open = !src.timeOut && !events.some((e) => e.event === "FINISH");
  const now = useMinuteClock(open);
  const st = vehicleState(src, events, now);
  if (!st) return null;
  const mins = (ms: number) => {
    const m = Math.floor(ms / 60_000);
    return m >= 60 ? t("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 }) : t("{m} min", { m });
  };
  const photos = Object.keys(st.photos).length;
  const facts: { label: string; value: string; tone?: string }[] = [
    { label: t("Working time"), value: `${mins(st.workMs)} · ${workHours(st.workMs)} ${t("h")}` },
    { label: t("Paused"), value: st.pausedMs > 0 ? mins(st.pausedMs) : "—" },
    { label: t("Hour photos"), value: st.missing.length ? t("{n} taken, {m} due", { n: photos, m: st.missing.length }) : String(photos), tone: st.missing.length ? "text-red-600" : undefined },
    { label: t("Payment"), value: st.paid ? t("Paid by {name}", { name: st.paid.by ?? "—" }) : t("Not paid"), tone: st.paid ? "text-orange-700" : undefined },
  ];
  return (
    <section className="glass-card space-y-3 rounded-3xl p-4 sm:p-5">
      <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
        <Timer className="h-3.5 w-3.5" /> {t("Work timer")}
        {st.endAt === null && (
          <span className={cn("ml-1 rounded-full px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal", st.waiting ? "bg-zinc-500/10 text-zinc-300" : st.paused ? "bg-amber-500/15 text-amber-700" : "bg-orange-500/10 text-orange-700")}>
            {st.waiting ? t("Not started") : st.paused ? t("Paused") : t("Working")}
          </span>
        )}
      </h3>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs font-medium text-zinc-500">{f.label}</dt>
            <dd className={cn("mt-0.5 break-words text-base font-semibold text-zinc-100", f.tone)}>{f.value}</dd>
          </div>
        ))}
      </dl>
      {(photos > 0 || st.missed.length > 0) && (
        <div className="space-y-2 border-t border-zinc-800/80 pt-3">
          <p className="text-sm font-semibold text-zinc-300">
            {t("{time} worked · {n} photos on time · {late} late · {missed} missed", { time: mins(st.workMs), n: st.proof.onTime, late: st.proof.late, missed: st.proof.missed })}
          </p>
          <ul className="flex flex-wrap gap-2">
            {[...Object.keys(st.photos).map((n) => ({ n: Number(n), late: st.photoLate[Number(n)] ?? 0, why: null as string | null })), ...st.missed.map((m) => ({ n: m.block, late: -1, why: m.remark }))]
              .sort((a, b) => a.n - b.n)
              .map((h) => (
                <li
                  key={h.n}
                  title={h.why ?? undefined}
                  className={cn("rounded-full px-3 py-1.5 text-sm font-semibold", h.late === 0 ? "bg-orange-500/10 text-orange-700" : "bg-red-500/10 text-red-600")}
                >
                  {h.late < 0
                    ? `${t("Hour {n} · missed", { n: h.n })}: ${h.why}`
                    : h.late > 0
                    ? t("Hour {n} · {m} min late", { n: h.n, m: h.late })
                    : t("Hour {n} · on time", { n: h.n })}
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** The "workers" list of a coolie / labour book (the rows Security can add to a saved record) */
function addableGroup(def: EntryRegister) {
  return (def.groups ?? []).find((g) => g.key === "workers" && (g.picker === "sirosCoolie" || g.picker === "typedRows")) ?? null;
}

/**
 * "Add coolies" / "Add workers" on an open record: the same row editor as the new-entry form
 * (coolie list with search, or the Peddamestri / Chinnamestri / Cooli counters) in a pop-up.
 */
function AddRowsButton({ def, onAdd }: { def: EntryRegister; onAdd: (rows: Record<string, string>[]) => Promise<string | null> }) {
  const t = useT();
  const security = useSecurityLook();
  const g = addableGroup(def);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const people = useSirosPeople(open && g?.picker === "sirosCoolie");
  if (!g) return null;
  const coolies = g.picker === "sirosCoolie";
  const label = coolies ? t("Add coolies") : t("Add workers");
  const count = rows.filter((r) => (coolies ? String(r.name ?? "").trim() : Number(r.count) > 0)).length;
  const save = async () => {
    setBusy(true);
    setError(null);
    const err = await onAdd(rows);
    setBusy(false);
    if (err) setError(err);
    else {
      setOpen(false);
      setRows([]);
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className={cn(
          "flex w-full items-center justify-center gap-2 font-bold text-white active:scale-[0.98]",
          security
            ? "h-14 rounded-2xl bg-emerald-600 text-lg hover:bg-emerald-700"
            : "h-12 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-base shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)]"
        )}
      >
        <Plus className="h-5 w-5" aria-hidden="true" /> {label}
      </button>
      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title={`${label} — ${t("Add to this record")}`}
        className={cn("max-w-2xl md:max-w-[min(92vw,1000px)]", security && "border-2 border-orange-500/80")}
      >
        <div className="space-y-4">
          {coolies ? (
            <CooliePicker
              rows={rows}
              onChange={setRows}
              people={people}
              list={coolieListOfBook(def.key)}
              renderPhoto={(v, onPhoto) => <PhotoInput id="rf-siros-add-photo" value={v} onChange={onPhoto} registerKey={def.key} label={t("Photo")} required />}
            />
          ) : (
            <TypedRows group={g} rows={rows} onChange={setRows} errorFor={() => null} />
          )}
          {error && <FormAlert>{error}</FormAlert>}
          <button
            type="button"
            disabled={busy || count === 0}
            onClick={() => void save()}
            className={cn(
              "flex w-full items-center justify-center gap-2 font-bold text-white disabled:opacity-50",
              security ? "h-14 rounded-2xl bg-orange-600 text-lg hover:bg-orange-700" : "h-12 rounded-full bg-orange-600 text-base hover:bg-orange-700"
            )}
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Plus className="h-5 w-5" aria-hidden="true" />}
            {busy ? t("Saving…") : `${coolies ? t("Save added coolies") : t("Save added workers")}${count ? ` (${count})` : ""}`}
          </button>
        </div>
      </Modal>
    </>
  );
}

function EntryDetails({
  def,
  entry,
  onRecord,
  onCloseRecord,
  onEdit,
  onDelete,
  onUpdateField,
  onAddLater,
  onAddDetails,
  onEstateSave,
  onBillAttach,
  onBillPaid,
  onCoolieOut,
  onCoolieFinal,
  onCoolieIn,
  onCoolieClose,
  onCooliePay,
  onCoolieAmount,
  onAddRows,
  onVerify,
}: {
  def: EntryRegister;
  entry: Entry;
  /** Security: add more coolies / workers to this open record (returns an error message, or null) */
  onAddRows?: (rows: Record<string, string>[]) => Promise<string | null>;
  /** Civil Engineer / Estate Manager: mark the ticked coolies Out (remark required) */
  onCoolieOut?: (indexes: number[], remark: string) => Promise<string | null>;
  /** The ticked coolies leave for the day (no more In) */
  onCoolieFinal?: (indexes: number[], remark: string) => Promise<string | null>;
  /** Coolies that went Out come back */
  onCoolieIn?: (indexes: number[], remark: string) => Promise<string | null>;
  /** Civil Engineer / Estate Manager: Final Out for the whole entry */
  onCoolieClose?: () => Promise<string | null>;
  /** Civil Engineer: mark the ticked coolies paid */
  onCooliePay?: (indexes: number[], input: { amount: string; mode: string; remark: string }) => Promise<string | null>;
  /** Civil Engineer: add / change the amount of coolies already paid */
  onCoolieAmount?: (indexes: number[], input: { amount: string; remark: string }) => Promise<string | null>;
  /** Estate Manager: mark this record verified (returns an error message, or null) */
  onVerify?: () => Promise<string | null>;
  onRecord?: () => void;
  /** Close without recording the other side */
  onCloseRecord?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** Change a status / remarks section (returns an error message, or null) */
  onUpdateField?: (key: string, value: unknown) => Promise<string | null>;
  /** Only the photos added later (e.g. the bill photos): the Estate Manager, who changes nothing else */
  onAddLater?: (key: string, value: unknown) => Promise<string | null>;
  /** Other logins: add / change optional or empty details, with a reason */
  onAddDetails?: (changes: Record<string, string>, reason: string) => Promise<string | null>;
  /** Civil Engineer / Estate Manager: fill / change details and photos */
  onEstateSave?: (changes: Record<string, unknown>, remark: string) => Promise<string | null>;
  /** Civil Engineer / Estate Manager: attach the bill later / mark it paid */
  onBillAttach?: (photos: string[], remark: string) => Promise<string | null>;
  onBillPaid?: (form: { amount: string; date: string; mode: string; remark: string }) => Promise<string | null>;
}) {
  const t = useT();
  const label = nextActionLabel(def, entry.current, t);
  const p = pendingActions(def, entry.current);
  const Icon = p.next?.direction === "OUT" ? LogOut : LogIn;
  // One-way record: "Out only" / "In only" (chosen when saved, or closed later)
  const m = def.movement;
  const startSide = m && entry.current.direction ? (entry.current.direction === "IN" ? m.in : m.out) : null;
  const otherSide = m && entry.current.direction ? (entry.current.direction === "IN" ? m.out : m.in) : null;
  const oneWay = entry.current.oneWay === true && startSide && otherSide && !entry.current[otherSide.timeKey];
  // Coolie books: the ticked coolies (for Out / paid) and what was paid
  const [pick, setPick] = useState<number[]>([]);
  const [coolieForm, setCoolieForm] = useState<CoolieForm>(null);
  const payments = isCoolieBook(def.key) ? coolieSupplementPayments(entry.supplements) : null;
  const workerRows = Array.isArray(entry.current.workers) ? (entry.current.workers as Record<string, any>[]) : [];
  const togglePick = (i: number) => setPick((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]));
  const coolie = payments
    ? {
        payments,
        picked: pick,
        toggle: togglePick,
        canOut: !!onCoolieOut,
        canIn: !!onCoolieIn,
        canFinal: !!onCoolieFinal,
        canPay: !!onCooliePay,
        act: (kind: CoolieKind, i: number) => {
          setPick([i]);
          setCoolieForm(kind);
        },
        setPicked: (rows: number[]) => {
          setCoolieForm(null);
          setPick(rows);
        },
      }
    : undefined;
  const coolieOpen = !!p.next;
  const [confirmClose, setConfirmClose] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const securityLook = useSecurityLook();
  return (
    <div className="space-y-5">
      {/* Estate Manager books: verified or not, first */}
      {isEstateBook(def.key) && <VerificationCard entry={entry} onVerify={onVerify} />}
      {hasWorkFor(def.key) && securityLook && <div>{tagOf(def, entry)}</div>}

      {oneWay && (
        <div className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-4 py-3">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-zinc-100">{t("{side} only", { side: startSide.label })}</p>
            <p className="text-zinc-500">{t("Closed — no {side} recorded.", { side: otherSide.label })}</p>
            {entry.current.closeNote && <p className="mt-1 text-zinc-300">{t("Note")}: {String(entry.current.closeNote)}</p>}
          </div>
        </div>
      )}
      <ValuesGrid
        def={def}
        values={entry.current}
        duration={(() => { const tr = tripOf(def, entry); return tr && tr.minutes !== null ? durationText(t, tr.minutes) : null; })()}
        startedAt={tripOf(def, entry)?.startedAt ?? null}
        coolie={coolie}
        tag={hasWorkFor(def.key) && !securityLook ? tagOf(def, entry) : undefined}
      />
      {coolie && (onCoolieOut || onCoolieIn || onCoolieFinal || onCooliePay || onCoolieAmount) && (
        <CoolieBar
          picked={pick}
          form={coolieForm}
          setForm={setCoolieForm}
          big={securityLook}
          remarkRequired={!securityLook}
          can={{
            out: coolieOpen && pick.every((i) => !workerRows[i]?.outTime),
            in: coolieOpen && pick.every((i) => !!workerRows[i]?.outTime && workerRows[i]?.final !== true),
            final: coolieOpen && pick.every((i) => workerRows[i]?.final !== true),
            pay: pick.every((i) => !payments?.has(i)),
            amount: pick.every((i) => !!payments?.has(i)),
          }}
          on={{
            ...(onCoolieOut ? { out: (x) => onCoolieOut(pick, x.remark) } : {}),
            ...(onCoolieIn ? { in: (x) => onCoolieIn(pick, x.remark) } : {}),
            ...(onCoolieFinal ? { final: (x) => onCoolieFinal(pick, x.remark) } : {}),
            ...(onCooliePay ? { pay: (x) => onCooliePay(pick, x) } : {}),
            ...(onCoolieAmount ? { amount: (x) => onCoolieAmount(pick, x) } : {}),
          }}
          onClear={() => setPick([])}
        />
      )}
      {onAddRows && coolieOpen && <AddRowsButton def={def} onAdd={onAddRows} />}
      {/* Civil Engineer / Estate Manager: Final Out for everyone at once (Security uses Record Out) */}
      {coolie && onCoolieClose && coolieOpen && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setConfirmClose(true)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-rose-700 text-base font-semibold text-white shadow-sm hover:bg-rose-800 active:scale-[0.98]"
          >
            <Power className="h-5 w-5" aria-hidden="true" /> {t("Final Out (all)")}
          </button>
          {closeError && <FormAlert>{closeError}</FormAlert>}
          <ConfirmDialog
            open={confirmClose}
            onClose={() => setConfirmClose(false)}
            title="Final Out for everyone?"
            description="The contractor and every coolie still inside are marked Out now. Coolies cannot be marked In after this."
            confirmText="Final Out (all)"
            onConfirm={() => {
              setConfirmClose(false);
              setCloseError(null);
              void onCoolieClose().then((err) => setCloseError(err));
            }}
          />
        </div>
      )}

      {def.key === "WORK_VEHICLES" && <VehicleSummary entry={entry} />}

      {onAddDetails && <DetailsEditor def={def} values={entry.current} onSave={onAddDetails} />}
      {onEstateSave && <EstateDetailsEditor def={def} entry={entry} onSave={onEstateSave} />}

      {/* Stock books: the bill — not attached / attached, not paid / paid */}
      {def.fields.some((f) => f.key === "billPhoto") && def.fields.some((f) => f.key === "noBill") && (
        <BillSection def={def} entry={entry} canEdit={!!onBillAttach} onAttach={onBillAttach} onPay={onBillPaid} />
      )}

      {/* Labour books: the groups that went out, right under the workers */}
      {def.movement?.exitCounts && <ExitBatchesCard def={def} data={entry.current} />}

      {/* Admission Book: the photo Security took when letting a QR check-in in (none for typed records) */}
      {def.key === "ADMISSION" && <CheckInPhoto recordId={entry.id} />}

      {entry.visit && <MeetingSection visit={entry.visit} />}

      {updatableFields(def).map((f) => {
        // Added later only on records saved without it (e.g. the bill after "No bill")
        if (f.addLaterWhen && entry.current[f.addLaterWhen] !== true) return null;
        // The Civil Engineer / Estate Manager attach the bill in the Bill section (with a remark)
        if (f.key === "billPhoto" && onBillAttach) return null;
        if (f.type === "photo") {
          return (
            <PhotoLaterSection
              key={f.key}
              field={f}
              registerKey={def.key}
              value={entry.current[f.key]}
              onSave={(() => {
                const save = onUpdateField ?? (f.addLaterWhen ? onAddLater : undefined);
                return save ? (v: unknown) => save(f.key, v) : undefined;
              })()}
            />
          );
        }
        // A Yes / No that locks a name (e.g. "Bill taken"): drawn together with that name
        if (def.fields.some((x) => x.lockedBy === f.key)) return null;
        const flag = f.lockedBy ? def.fields.find((x) => x.key === f.lockedBy) : undefined;
        if (flag) {
          return (
            <TakenSection
              key={f.key}
              nameField={f}
              flagField={flag}
              name={entry.current[f.key]}
              taken={entry.current[flag.key] === true}
              onSave={onUpdateField}
            />
          );
        }
        // A short name / note (e.g. "Given To"): one line with Save
        if (f.type === "text") {
          return <QuickTextSection key={f.key} field={f} value={entry.current[f.key]} onSave={onUpdateField ? (v) => onUpdateField(f.key, v) : undefined} />;
        }
        return <UpdatableSection key={f.key} field={f} value={entry.current[f.key]} onSave={onUpdateField ? (v) => onUpdateField(f.key, v) : undefined} />;
      })}

      <HistoryCards def={def} entry={entry} />

      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        {onRecord && label && (
          <button onClick={onRecord} className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-14 sm:h-11 px-6 rounded-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-base sm:text-sm font-semibold transition-[background-color,transform]">
            <Icon className="h-5 w-5 sm:h-4 sm:w-4" /> {label}
          </button>
        )}
        {onCloseRecord && (
          <button onClick={onCloseRecord} className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-950 hover:border-zinc-700 text-sm font-medium transition-colors">
            <CheckCircle2 className="h-4 w-4 text-orange-400" /> {t("Close record")}
          </button>
        )}
        {onEdit && (
          <button onClick={onEdit} className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-950 hover:border-zinc-700 text-sm font-medium transition-colors">
            <PencilLine className="h-4 w-4 text-orange-400" /> {t("Edit")}
          </button>
        )}
        {onDelete && (
          <button onClick={onDelete} className="inline-flex w-full sm:w-auto items-center justify-center gap-2 h-12 sm:h-11 px-5 rounded-full border border-red-500/30 text-red-400 hover:bg-red-500/10 text-sm font-medium transition-colors">
            <Trash2 className="h-4 w-4" /> {t("Delete")}
          </button>
        )}
      </div>
    </div>
  );
}

/** The fields whose value differs between two versions of a record (old → new, for the history) */
function changedFields(def: EntryRegister, before: Record<string, any>, after: Record<string, any>) {
  const norm = (f: FieldDef, v: unknown) => (f.type === "photo" ? JSON.stringify(photoList(v)) : v === undefined || v === "" ? null : JSON.stringify(v));
  return def.fields
    .filter((f) => !["time", "staff"].includes(f.type) && norm(f, before[f.key]) !== norm(f, after[f.key]))
    .map((f) => ({ f, before: before[f.key], after: after[f.key] }));
}

type HistoryStep = {
  id: string;
  createdAt: string;
  kind?: string;
  data?: Record<string, any> | null;
  /** The record itself: what was typed when it was saved */
  original?: Record<string, any> | null;
  reason?: string | null;
  recordedByName: string;
  recordedByRole: string;
  recordedByEmployeeId: string | null;
  recordedAtGate: string | null;
  recordedByPhone?: string | null;
};

/** The phone number as a tappable tag (call) */
function PhoneTag({ phone, big = false }: { phone?: string | null; big?: boolean }) {
  if (!phone) return null;
  const clean = phone.replace(/[^d+]/g, "");
  return (
    <a
      href={`tel:${clean}`}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex items-center gap-1 rounded-md bg-sky-500/10 font-semibold tabular-nums text-sky-700 hover:bg-sky-500/20",
        big ? "rounded-lg px-2 py-0.5 text-sm" : "px-2 py-0.5 text-xs"
      )}
    >
      <Phone className={big ? "h-4 w-4" : "h-3 w-3"} aria-hidden="true" /> {phone}
    </a>
  );
}

/** Record history as small cards: what happened and when (bold), and the guard as clear tags (name, ID, gate). */
function HistoryCards({ def, entry }: { def: EntryRegister; entry: HistoryStep & { supplements: HistoryStep[] } }) {
  const securityView = useSecurityLook();
  const t = useT();
  const m = def.movement;
  // In = green, Out = blue (like the In / Out buttons); other steps their own colour
  const IN = { tone: "bg-emerald-500/15 text-emerald-700", icon: LogIn };
  const OUT = { tone: "bg-sky-500/15 text-sky-700", icon: LogOut };
  const what = (step: HistoryStep, first: boolean): { text: string; tone: string; icon: typeof LogIn } => {
    if (first) {
      // The first step says what was recorded: In / Out for In-Out books, otherwise just "Recorded"
      // (the record's own details come as "original"; steps added later as "data")
      const dir = (step.original ?? step.data)?.direction;
      if (m && dir === "IN") return { text: t("{side} recorded", { side: t(m.in.label) }), ...IN };
      if (m && dir === "OUT") return { text: t("{side} recorded", { side: t(m.out.label) }), ...OUT };
      return { text: t("Recorded"), tone: "bg-orange-500/10 text-orange-700", icon: FilePlus2 };
    }
    if (step.kind === "VEHICLE") {
      const ev = step.data?.event;
      const text = ev === "PAUSE" ? t("Work paused") : ev === "RESUME" ? t("Work resumed") : ev === "FINISH" ? t("Work finished") : ev === "PAID" ? t("Paid") : ev === "MISSED" ? t("Hour {n} photo missed", { n: step.data?.block ?? "" }) : t("Hour {n} photo", { n: step.data?.block ?? "" });
      const late = ev === "HOUR_PHOTO" ? Math.max(0, Math.floor(Number(step.data?.late) || 0)) : 0;
      return {
        text: ev === "HOUR_PHOTO" ? `${text} · ${late > 0 ? t("{m} min late", { m: late }) : t("on time")}` : text,
        tone: ev === "PAID" ? "bg-emerald-500/15 text-emerald-700" : ev === "MISSED" || late > 0 ? "bg-red-500/10 text-red-600" : "bg-orange-500/10 text-orange-700",
        icon: Timer,
      };
    }
    if (step.kind === "VERIFICATION") return { text: verifiedText(t, step.recordedByRole), tone: "bg-emerald-600 text-white", icon: ShieldCheck };
    if (step.kind === "CORRECTION" && step.reason === "Bill paid") return { text: t("Bill paid"), tone: "bg-emerald-500/15 text-emerald-700", icon: BadgeCheck };
    if (step.kind === "CORRECTION" && step.reason?.startsWith("Bill paid — ")) return { text: t("Bill paid"), tone: "bg-emerald-500/15 text-emerald-700", icon: BadgeCheck };
    if (step.kind === "CORRECTION" && step.reason?.startsWith("Bill attached")) return { text: t("Bill attached"), tone: "bg-sky-500/15 text-sky-700", icon: Paperclip };
    if (step.kind === "CORRECTION") return { text: t("Correction"), tone: "bg-amber-500/15 text-amber-700", icon: PencilLine };
    // Coolies / workers added to the saved record
    if (step.data?.addRows) {
      const n = Object.values(step.data.addRows as Record<string, unknown[]>).reduce((sum, l) => sum + (Array.isArray(l) ? l.length : 0), 0);
      return { text: `${t(isCoolieBook(def.key) ? "Coolies added" : "Workers added")} · ${n}`, tone: "bg-emerald-500/15 text-emerald-700", icon: Users };
    }
    // Labour books: a group went out (the last group also records the Out time)
    if (m && Array.isArray(step.data?.exits) && step.data.exits.length) {
      const n = step.data.exits.reduce((sum: number, b: { total?: number }) => sum + (Number(b?.total) || 0), 0);
      return { text: `${t("{side} recorded", { side: t(m.out.label) })} · ${n}`, ...OUT };
    }
    if (step.data?.oneWay === true) return { text: t("Closed"), tone: "bg-zinc-950 text-zinc-300", icon: CheckCircle2 };
    if (m && step.data?.[m.out.timeKey]) return { text: t("{side} recorded", { side: t(m.out.label) }), ...OUT };
    // Coolie books: some coolies went out on their own
    if (m && isCoolieBook(def.key) && Array.isArray(step.data?.workers) && step.data.workers.some((r: Record<string, any>) => r?.outTime)) {
      return { text: `${t("Coolies out")} · ${step.data.workers.length}`, ...OUT };
    }
    if (m && step.data?.[m.in.timeKey]) return { text: t("{side} recorded", { side: t(m.in.label) }), ...IN };
    return { text: t("Updated"), tone: "bg-zinc-950 text-zinc-300", icon: PencilLine };
  };
  // Coolie payments show on each coolie's row (not as a card each)
  const supps = entry.supplements.filter((x) => x.kind !== "PAYMENT" && x.kind !== "PAYMENT_EDIT");
  const steps = [entry, ...supps];
  // A coolie (or several) marked Out on their own: the remark kept on their rows
  const outNote = (step: HistoryStep): string | null => {
    const w = Array.isArray(step.data?.workers) ? (step.data.workers as Record<string, any>[]) : [];
    return w.map((r) => r?.outRemark).find((v) => typeof v === "string" && v) ?? null;
  };
  const diffsOf = (step: HistoryStep, i: number) => {
    if (step.kind !== "CORRECTION") return [];
    const prev = [...supps.slice(0, i - 1)].reverse().find((x) => x.kind === "CORRECTION")?.data ?? entry.original ?? entry.data ?? {};
    return changedFields(def, prev, step.data ?? {});
  };
  if (!securityView) {
    return (
      <section className="space-y-3">
        <p className="flex items-center gap-2.5 pt-1 text-[15px] font-semibold text-zinc-100">
          <span className="icon-tile flex h-8 w-8 items-center justify-center rounded-xl">
            <History className="h-4 w-4" aria-hidden="true" />
          </span>
          {t("Record history")}
        </p>
        <ol className="rounded-3xl border border-zinc-700 bg-white p-4 sm:p-5">
          {steps.map((step, i) => {
            const w = what(step, i === 0);
            const Icon = w.icon;
            const note = step.kind === "VEHICLE" ? (step.data?.remark ? String(step.data.remark) : null) : step.reason ? t(step.reason) : outNote(step);
            const diffs = diffsOf(step, i);
            const who = [
              step.recordedByName,
              step.recordedByEmployeeId,
              step.recordedAtGate,
              step.recordedByRole !== "SECURITY" && ROLE_TAG[step.recordedByRole] ? t(ROLE_TAG[step.recordedByRole]) : null,
            ].filter(Boolean);
            return (
              <li key={step.id} className="relative flex gap-3 pb-5 last:pb-0">
                {/* The line joining the steps */}
                {i < steps.length - 1 && <span className="absolute bottom-0 left-[17px] top-10 w-0.5 rounded-full bg-zinc-800" aria-hidden="true" />}
                <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${w.tone}`}>
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 pt-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <p className="text-[15px] font-semibold text-zinc-100">{w.text}</p>
                    <p className="flex items-center gap-1.5 text-sm font-semibold tabular-nums text-zinc-200">
                      <Clock className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
                      {formatInstant(step.createdAt)}
                    </p>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="font-semibold text-zinc-200">{who[0]}</span>
                    {who.slice(1).map((x, k) => (
                      <span key={k} className="rounded-md bg-zinc-950 px-2 py-0.5 text-xs font-semibold text-zinc-300">{x}</span>
                    ))}
                    <PhoneTag phone={step.recordedByPhone} />
                  </p>
                  {note && <p className="mt-2 break-words rounded-xl bg-zinc-950 px-3 py-2 text-sm text-zinc-300">{note}</p>}
                  {diffs.length > 0 && (
                    <ul className="mt-2 space-y-1 rounded-xl bg-amber-500/[0.06] px-3 py-2 text-sm text-zinc-300">
                      {diffs.map((d) => (
                        <li key={d.f.key} className="break-words">
                          <span className="font-semibold text-zinc-200">{t(d.f.label)}:</span>{" "}
                          <span className="text-zinc-500 line-through decoration-zinc-400/60">{d.f.type === "photo" ? photosText(t, d.before) : displayValue(d.f, d.before, t)}</span>
                          <span aria-hidden="true"> → </span>
                          <span className="font-semibold text-zinc-100">{d.f.type === "photo" ? photosText(t, d.after) : displayValue(d.f, d.after, t)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    );
  }
  return (
    <section className="space-y-3">
      <p className="flex items-center gap-2 border-t-2 border-zinc-700 pt-4 text-lg font-bold text-zinc-100">
        <History className="h-5 w-5 text-orange-500" aria-hidden="true" /> {t("Record history")}
      </p>
      <ul className="space-y-2">
        {steps.map((step, i) => {
          const w = what(step, i === 0);
          const Icon = w.icon;
          return (
            <li key={step.id} className={cn("overflow-hidden rounded-2xl border-2 bg-zinc-900 shadow-card", historyFrame(w.tone).border)}>
              {/* Each card framed in the colour of what happened (green In, blue Out…), the tag on a tinted band, then When and By */}
              <div className={cn("px-4 pb-2.5 pt-3", historyFrame(w.tone).band)}>
                <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-base font-bold ${w.tone}`}>
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> {w.text}
                </span>
              </div>
              <div className="flex items-center gap-3 border-t border-zinc-800 px-4 py-2.5">
                <span className="w-16 shrink-0 text-sm font-medium text-zinc-500">{t("When")}</span>
                <span className="flex min-w-0 items-center gap-1.5 text-base font-bold tabular-nums text-zinc-100">
                  <Clock className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" /> {formatInstant(step.createdAt)}
                </span>
              </div>
              <div className="flex items-start gap-3 border-t border-zinc-800 px-4 py-2.5">
              <span className="mt-0.5 w-16 shrink-0 text-sm font-medium text-zinc-500">{t("By")}</span>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-base font-bold text-zinc-100">{step.recordedByName}</span>
                {step.recordedByEmployeeId && (
                  <span className="rounded-lg bg-zinc-950 px-2 py-0.5 text-sm font-semibold tabular-nums text-zinc-300">{step.recordedByEmployeeId}</span>
                )}
                {step.recordedAtGate && <span className="rounded-lg bg-orange-500/10 px-2 py-0.5 text-sm font-semibold text-orange-600">{step.recordedAtGate}</span>}
                {step.recordedByRole !== "SECURITY" && ROLE_TAG[step.recordedByRole] && (
                  <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 text-sm font-bold text-sky-700">{t(ROLE_TAG[step.recordedByRole])}</span>
                )}
                <PhoneTag phone={step.recordedByPhone} big />
              </div>
              </div>
              {(step.kind === "VEHICLE" ? step.data?.remark : step.reason ?? outNote(step)) && (
                <div className="flex items-start gap-3 border-t border-zinc-800 px-4 py-2.5">
                  <span className="w-16 shrink-0 text-sm font-medium text-zinc-500">{t(step.kind === "VEHICLE" || !step.reason ? "Remark" : "Reason")}</span>
                  <span className="min-w-0 break-words text-base text-zinc-200">{step.kind === "VEHICLE" ? String(step.data?.remark) : step.reason ? t(step.reason) : outNote(step)}</span>
                </div>
              )}
              {step.kind === "CORRECTION" && (() => {
                const prev = [...supps.slice(0, i - 1)].reverse().find((x) => x.kind === "CORRECTION")?.data ?? entry.original ?? entry.data ?? {};
                const diffs = changedFields(def, prev, step.data ?? {});
                if (diffs.length === 0) return null;
                return (
                  <div className="flex items-start gap-3 border-t border-zinc-800 px-4 py-2.5">
                    <span className="w-16 shrink-0 text-sm font-medium text-zinc-500">{t("Changed")}</span>
                    <ul className="min-w-0 space-y-1 text-base text-zinc-200">
                      {diffs.map((d) => (
                        <li key={d.f.key} className="break-words">
                          <span className="font-semibold">{t(d.f.label)}:</span>{" "}
                          <span className="text-zinc-500">{d.f.type === "photo" ? photosText(t, d.before) : displayValue(d.f, d.before, t)}</span>
                          <span aria-hidden="true"> → </span>
                          <span className="font-bold text-zinc-100">{d.f.type === "photo" ? photosText(t, d.after) : displayValue(d.f, d.after, t)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A short name filled in later (e.g. "Given To"): one line — the box and Save; once set, the name with Edit. */
function QuickTextSection({ field, value, onSave }: { field: FieldDef; value: unknown; onSave?: (value: unknown) => Promise<string | null> }) {
  const t = useT();
  const shown = typeof value === "string" ? value.trim() : "";
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(shown);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!onSave || busy || !text.trim()) return;
    setBusy(true);
    setError(null);
    const err = await onSave(text.trim());
    setBusy(false);
    if (err) setError(err);
    else setEditing(false);
  };
  const open = editing || (!shown && !!onSave);
  return (
    <section className="space-y-2 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 px-4 py-3 shadow-card">
      <p className="text-sm font-semibold text-zinc-400">{t(field.label)}</p>
      {open ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            value={text}
            maxLength={200}
            autoComplete="off"
            aria-label={t(field.label)}
            onChange={(e) => setText(e.target.value)}
            className="h-12 min-w-0 flex-1 rounded-xl border-[1.5px] border-zinc-600 bg-zinc-950 px-3 text-base text-zinc-100 outline-none focus:border-orange-500 focus:bg-zinc-900"
          />
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-orange-600 px-4 text-base font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {t("Save")}
          </button>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 break-words text-lg font-bold text-zinc-100">{shown || "—"}</p>
          {onSave && (
            <button
              type="button"
              onClick={() => {
                setText(shown);
                setEditing(true);
              }}
              className="shrink-0 text-sm font-semibold text-orange-600 hover:underline"
            >
              {t("Edit")}
            </button>
          )}
        </div>
      )}
      {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

/**
 * Who took something and whether it is done (e.g. the bill): one line — the name box and
 * "Bill taken"; once marked, one green line with the name (locked).
 */
function TakenSection({
  nameField,
  flagField,
  name,
  taken,
  onSave,
}: {
  nameField: FieldDef;
  flagField: FieldDef;
  name: unknown;
  taken: boolean;
  onSave?: (key: string, value: unknown) => Promise<string | null>;
}) {
  const t = useT();
  const saved = typeof name === "string" ? name.trim() : "";
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [yesWord] = yesNoWords(flagField);
  const mark = async () => {
    if (!onSave || busy) return;
    const who = text.trim();
    if (!who) return setError(t("Fill \"{field}\" first", { field: t(nameField.label) }));
    setBusy(true);
    setError(null);
    // The name first (if new / changed), then mark it
    const err = (who !== saved ? await onSave(nameField.key, who) : null) ?? (await onSave(flagField.key, true));
    setBusy(false);
    if (err) setError(err);
  };
  if (taken) {
    return (
      <section className="flex items-center gap-2 rounded-2xl border-[1.5px] border-emerald-500/40 bg-emerald-500/10 px-4 py-3 shadow-card">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
        <p className="min-w-0 break-words text-base font-bold text-emerald-800">
          {t(yesWord)}
          {saved && <span className="font-semibold"> · {saved}</span>}
        </p>
      </section>
    );
  }
  return (
    <section className="space-y-2 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 px-4 py-3 shadow-card">
      <p className="text-sm font-semibold text-zinc-400">{t(nameField.label)}</p>
      {onSave ? (
        <div className="flex gap-2">
          <input
            value={text}
            maxLength={200}
            autoComplete="off"
            aria-label={t(nameField.label)}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            className="h-12 min-w-0 flex-1 rounded-xl border-[1.5px] border-zinc-600 bg-zinc-950 px-3 text-base text-zinc-100 outline-none focus:border-orange-500 focus:bg-zinc-900"
          />
          <button
            type="button"
            onClick={() => void mark()}
            disabled={busy}
            className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-base font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {t(yesWord)}
          </button>
        </div>
      ) : (
        <p className="text-base font-semibold text-zinc-300">{saved || t("Not taken yet")}</p>
      )}
      {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

/** The record's "Verified by Estate Manager" step, if any */
function verificationOf(entry: Entry) {
  return entry.supplements.find((x) => x.kind === "VERIFICATION") ?? null;
}

/** Chip on list rows: solid green "Verified by Estate Manager" (with a shield) / amber "Not verified yet" */
function VerifyChip({ entry, small = false }: { entry: Entry; small?: boolean }) {
  const t = useT();
  const securityView = useSecurityLook();
  const v = verificationOf(entry);
  const size = small ? "rounded-full! px-2 py-0.5 text-[12px] [&>svg]:h-3.5 [&>svg]:w-3.5" : securityView ? "px-3 py-1.5 text-base" : "px-2.5 py-1 text-sm";
  return v ? (
    // Lists: short, one line — "Verified · Civil Engineer" (the name and time are in the record)
    <span
      title={verifiedWho(t, v.recordedByRole, v.recordedByName)}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap font-bold",
        securityView ? "rounded-lg bg-emerald-600 text-white shadow-sm" : "rounded-full bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_14px_-8px_rgba(5,150,105,0.7)]",
        size,
        !securityView && !small && "rounded-full"
      )}
    >
      <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> {securityView ? verifiedWho(t, v.recordedByRole, v.recordedByName) : `${t("Verified")} · ${t(verifiedRole(v.recordedByRole))}`}
    </span>
  ) : (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap border border-amber-500/40 bg-amber-500/10 font-semibold text-amber-700", securityView ? "rounded-lg" : "rounded-full", size)}>
      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" /> {t("Unverified")}
    </span>
  );
}

/** In the record: verified by whom and when — or "Not verified yet", with ✓ Verify for the Estate Manager */
function VerificationCard({ entry, onVerify }: { entry: Entry; onVerify?: () => Promise<string | null> }) {
  const securityView = useSecurityLook();
  const t = useT();
  const v = verificationOf(entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (v) {
    return (
      <section className="flex items-start gap-3 rounded-2xl border-[1.5px] border-emerald-500/40 bg-emerald-500/10 px-4 py-3 shadow-card">
        <ShieldCheck className="mt-0.5 h-7 w-7 shrink-0 text-emerald-600" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-base font-bold text-emerald-800">{verifiedWho(t, v.recordedByRole, v.recordedByName)}</p>
          <p className="text-sm font-medium text-emerald-700">
            {v.recordedByName} · {formatInstant(v.createdAt)}
          </p>
        </div>
      </section>
    );
  }
  if (!securityView) {
    // Office logins: one premium row — status on the left, the green Verify button on the right
    return (
      <section className="space-y-2 rounded-3xl border border-amber-500/40 bg-white px-4 py-3.5 shadow-[0_12px_30px_-22px_rgba(16,24,40,0.35)] sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2.5 text-[15px] font-semibold text-zinc-100">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </span>
            {t("Unverified")}
          </p>
          {onVerify && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                const err = await onVerify();
                setBusy(false);
                if (err) setError(err);
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold disabled:opacity-60 bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(210,52,32,0.7)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {t("Verify")}
            </button>
          )}
        </div>
        {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
      </section>
    );
  }
  return (
    <section className="space-y-3 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 px-4 py-3 shadow-card">
      <p className="flex items-center gap-2 text-base font-bold text-zinc-300">
        <Clock className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" /> {t("Unverified")}
      </p>
      {onVerify && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const err = await onVerify();
            setBusy(false);
            if (err) setError(err);
          }}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white shadow-card transition-[background-color,transform] hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />} {t("Verify")}
        </button>
      )}
      {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

/** "1 h 5 min", "45 min", "2 d 3 h" */
function durationText(t: Translate, mins: number): string {
  if (mins < 60) return t("{m} min", { m: mins });
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? t("{h} h {m} min", { h, m: mins % 60 }) : t("{h} h", { h });
  return t("{d} d {h} h", { d: Math.floor(h / 24), h: h % 24 });
}

type TripSide = { dir: "IN" | "OUT"; label: string; time: string | null };
type Trip = { first: TripSide; second: TripSide | null; pending: string | null; startedAt: number | null };

/** The day (India time) a step was saved: "2026-11-06" */
const IST_DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const istDay = (iso: string) => IST_DAY_FMT.format(new Date(iso));

/**
 * A record's In → Out (or Out → In): both times, and how long between them.
 * The second time's day is the day it was recorded (a trip can cross midnight).
 */
function tripOf(def: EntryRegister, e: Entry): (Trip & { minutes: number | null }) | null {
  const m = def.movement;
  if (!m || m.single) return null;
  const v = e.current;
  const startDir: "IN" | "OUT" = v.direction === "OUT" ? "OUT" : v.direction === "IN" ? "IN" : m.firstDirections[0] ?? "IN";
  const otherDir: "IN" | "OUT" = startDir === "IN" ? "OUT" : "IN";
  const sideOf = (d: "IN" | "OUT") => (d === "IN" ? m.in : m.out);
  const raw = (key: string) => (typeof v[key] === "string" && /^\d{1,2}:\d{2}/.test(v[key]) ? (v[key] as string) : null);
  const t1 = raw(sideOf(startDir).timeKey);
  if (!t1) return null;
  const t2 = raw(sideOf(otherDir).timeKey);
  const clock = (x: string | null) => (x ? formatFieldValue({ key: "t", label: "", type: "time" }, x) : null);
  const first: TripSide = { dir: startDir, label: sideOf(startDir).label, time: clock(t1) };
  const oneWay = v.oneWay === true;
  const second: TripSide | null = oneWay && !t2 ? null : { dir: otherDir, label: sideOf(otherDir).label, time: clock(t2) };
  let minutes: number | null = null;
  const day1 = String(e.entryDate).slice(0, 10);
  const startHm = t1.length === 4 ? "0" + t1 : t1.slice(0, 5);
  const startedAt = Date.parse(`${day1}T${startHm}:00+05:30`);
  if (t2) {
    const done = [...e.supplements].reverse().find((x) => x.data && Object.prototype.hasOwnProperty.call(x.data, sideOf(otherDir).timeKey));
    const day2 = done ? istDay(done.createdAt) : day1;
    const at = (day: string, hm: string) => Date.parse(`${day}T${hm.length === 4 ? "0" + hm : hm.slice(0, 5)}:00+05:30`);
    const a = at(day1, t1);
    let b = at(day2, t2);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (b < a && day1 === day2) b += 86_400_000;
      const mins = Math.round((b - a) / 60_000);
      if (mins >= 0 && mins < 60 * 24 * 60) minutes = mins;
    }
  }
  return {
    first,
    second,
    pending: second && !second.time ? (otherDir === "IN" ? "Not back yet" : "Still inside") : null,
    minutes,
    startedAt: Number.isFinite(startedAt) ? startedAt : null,
  };
}

/** "⏱ 2 h 10 min so far": how long a record has been open, moving on each minute */
function SoFar({ startedAt }: { startedAt: number }) {
  const t = useT();
  const securityView = useSecurityLook();
  const now = useMinuteClock(true);
  const mins = Math.max(0, Math.floor((now - startedAt) / 60_000));
  if (mins >= 60 * 24 * 60) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 tabular-nums",
        securityView
          ? "rounded-xl bg-amber-500/15 px-3 py-1.5 text-lg font-bold text-amber-800"
          : "rounded-full bg-orange-500/10 px-4 py-2 text-[15px] font-bold text-orange-700"
      )}
    >
      <Timer className="h-5 w-5" aria-hidden="true" /> {t("{d} so far", { d: durationText(t, mins) })}
    </span>
  );
}

/**
 * In and Out of a record. tiles (phone cards): two tinted blocks side by side —
 * green In, blue Out (amber "Still inside" with the time so far while open) — and
 * the total time under them. Otherwise one line (table cells):
 * "In 10:30 AM → Out 11:30 AM · ⏱ 1 h".
 */
function TripLine({ trip, tiles = false, compact = false, boxes = false }: { trip: Trip & { minutes: number | null }; tiles?: boolean; compact?: boolean; boxes?: boolean }) {
  const t = useT();
  const open = !!trip.second && !trip.second.time && trip.startedAt !== null;
  const now = useMinuteClock(open);
  const soFar = open && trip.startedAt !== null ? Math.max(0, Math.floor((now - trip.startedAt) / 60_000)) : null;
  const showSoFar = soFar !== null && soFar < 60 * 24 * 60;
  if (boxes) {
    // Office phone cards: In | Out | Time — small coloured label on top, the value under it
    const label = "block text-[11px] font-semibold uppercase tracking-wide";
    const box = (x: TripSide) => (
      <span key={x.dir} className={cn("min-w-0 px-2 py-2 min-[400px]:px-2.5", !x.time && "bg-amber-50")}>
        <span className={cn(label, x.dir === "IN" ? "text-emerald-700" : "text-sky-700")}>{t(x.label)}</span>
        <span className={cn("mt-0.5 block truncate text-sm font-bold tabular-nums min-[400px]:text-[15px]", x.time ? "text-zinc-100" : "text-amber-800")}>{x.time ?? t(trip.pending ?? "")}</span>
      </span>
    );
    const took = trip.minutes !== null ? durationText(t, trip.minutes) : showSoFar ? durationText(t, soFar ?? 0) : null;
    return (
      <span className={cn("grid w-full divide-x divide-zinc-800 overflow-hidden rounded-xl border border-zinc-800 bg-white", trip.second ? "grid-cols-[1fr_1fr_1.2fr]" : "grid-cols-2")}>
        {box(trip.first)}
        {trip.second && box(trip.second)}
        <span className="min-w-0 bg-orange-50/60 px-2 py-2 min-[400px]:px-2.5">
          <span className={cn(label, "text-orange-600")}>{trip.minutes === null && showSoFar ? t("So far") : t("Time")}</span>
          <span className="mt-0.5 block whitespace-nowrap text-sm font-bold tabular-nums text-orange-700 min-[400px]:text-[15px]">{took ?? "—"}</span>
        </span>
      </span>
    );
  }
  if (compact) {
    // Office cards: small soft pills — In · Out (or still waiting) · how long
    const pill = "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold tabular-nums";
    const side = (x: TripSide) =>
      x.time ? (
        <span key={x.dir} className={cn(pill, x.dir === "IN" ? "bg-emerald-500/10 text-emerald-700" : "bg-sky-500/10 text-sky-700")}>
          {x.dir === "IN" ? <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> : <LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
          {x.time}
        </span>
      ) : (
        <span key={x.dir} className={cn(pill, "bg-amber-500/10 text-amber-700")}>
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
          {t(trip.pending ?? "")}
        </span>
      );
    return (
      <>
        {side(trip.first)}
        {trip.second && side(trip.second)}
        {trip.minutes !== null && (
          <span className={cn(pill, "bg-zinc-950 text-zinc-300")}>
            <Timer className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" /> {durationText(t, trip.minutes)}
          </span>
        )}
        {showSoFar && (
          <span className={cn(pill, "bg-amber-500/10 text-amber-800")}>
            <Timer className="h-3.5 w-3.5" aria-hidden="true" /> {t("{d} so far", { d: durationText(t, soFar ?? 0) })}
          </span>
        )}
      </>
    );
  }
  if (tiles) {
    const tile = (x: TripSide) => {
      const isIn = x.dir === "IN";
      const pending = !x.time;
      return (
        <span
          key={x.dir}
          className={cn(
            "flex min-w-0 flex-col rounded-xl border-[1.5px] px-2.5 py-1.5",
            pending ? "border-amber-500/40 bg-amber-50" : isIn ? "border-emerald-500/35 bg-emerald-50" : "border-sky-500/35 bg-sky-50"
          )}
        >
          <span className={cn("flex items-center gap-1 text-xs font-bold", pending ? "text-amber-700" : isIn ? "text-emerald-700" : "text-sky-700")}>
            {pending ? (
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
              </span>
            ) : isIn ? (
              <LogIn className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{pending && showSoFar ? t(trip.pending ?? "") : t(x.label)}</span>
          </span>
          {pending ? (
            showSoFar ? (
              <span className="inline-flex items-center gap-1 whitespace-nowrap text-base font-bold leading-snug text-amber-800 tabular-nums">
                <Timer className="h-4 w-4 shrink-0" aria-hidden="true" />
                {durationText(t, soFar ?? 0)}
              </span>
            ) : (
              <span className="break-words text-sm font-bold leading-snug text-amber-800">{t(trip.pending ?? "")}</span>
            )
          ) : (
            <span className="whitespace-nowrap text-base font-bold leading-snug text-zinc-100 tabular-nums">{x.time}</span>
          )}
        </span>
      );
    };
    return (
      <span className="block space-y-1.5">
        <span className={cn("grid gap-1.5", trip.second ? "grid-cols-2" : "grid-cols-1 max-w-[50%]")}>
          {tile(trip.first)}
          {trip.second && tile(trip.second)}
        </span>
        {trip.minutes !== null && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-zinc-950 px-2 py-0.5 text-sm font-bold text-zinc-100 tabular-nums ring-1 ring-inset ring-zinc-700/60">
            <Timer className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
            {durationText(t, trip.minutes)}
          </span>
        )}
      </span>
    );
  }
  const part = (x: TripSide) => (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap", x.dir === "IN" ? "text-emerald-700" : "text-sky-700")}>
      {x.dir === "IN" ? <LogIn className="h-4 w-4" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
      {t(x.label)} {x.time}
    </span>
  );
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-base font-bold tabular-nums">
      {part(trip.first)}
      {trip.second && (
        <>
          <span className="text-zinc-400" aria-hidden="true">→</span>
          {trip.second.time ? (
            part(trip.second)
          ) : (
            <span className="whitespace-nowrap text-sm font-semibold text-amber-700">{t(trip.pending ?? "")}</span>
          )}
        </>
      )}
      {trip.minutes !== null && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-zinc-900 px-2 py-0.5 text-sm text-zinc-100 shadow-sm">
          <Timer className="h-4 w-4 text-orange-500" aria-hidden="true" /> {durationText(t, trip.minutes)}
        </span>
      )}
      {soFar !== null && soFar < 60 * 24 * 60 && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500/15 px-2 py-0.5 text-sm text-amber-800">
          <Timer className="h-4 w-4" aria-hidden="true" /> {t("{d} so far", { d: durationText(t, soFar) })}
        </span>
      )}
    </span>
  );
}

/** A photo added later on the saved record (e.g. the bill after "No bill"): the photo, or "Add" */
function PhotoLaterSection({
  field,
  registerKey,
  value,
  onSave,
}: {
  field: FieldDef;
  registerKey: string;
  value: unknown;
  onSave?: (value: unknown) => Promise<string | null>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Several photos: taken here first, then saved together
  const [taken, setTaken] = useState<string[]>([]);
  const has = photoList(value).length > 0;
  const [doneWord, pendingWord] = field.laterStatus ?? ["Added", "Not added yet"];
  const saveTaken = async () => {
    if (!onSave || busy || taken.length === 0) return;
    setBusy(true);
    setError(null);
    const err = await onSave(taken);
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <section className="space-y-3 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-zinc-100">{t(field.label)}</h3>
        {has ? (
          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-sm font-bold text-white">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t(doneWord)}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-amber-500/60 bg-amber-500/15 px-2.5 py-1 text-sm font-bold text-amber-700">
            <Clock className="h-4 w-4" aria-hidden="true" /> {t(pendingWord)}
          </span>
        )}
      </div>
      {has ? (
        <RegisterPhotos value={value} />
      ) : onSave && field.maxPhotos ? (
        <div className="space-y-3">
          <div>
          <MultiPhotoInput
            id={`later-${field.key}`}
            value={taken}
            onChange={setTaken}
            registerKey={registerKey}
            label={field.label}
            max={field.maxPhotos}
          />
          </div>
          {taken.length > 0 && (
            <button
              type="button"
              onClick={saveTaken}
              disabled={busy}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-emerald-600 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
              {t("Save {label}", { label: t(field.label) })}
            </button>
          )}
        </div>
      ) : onSave ? (
        <div className="w-44">
          <PhotoInput
            id={`later-${field.key}`}
            value=""
            registerKey={registerKey}
            label={t(field.label)}
            onChange={async (path) => {
              if (!path) return;
              setBusy(true);
              setError(null);
              const err = await onSave(path);
              setBusy(false);
              if (err) setError(err);
            }}
          />
        </div>
      ) : null}
      {busy && (
        <p className="flex items-center gap-2 text-sm font-medium text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("Saving…")}
        </p>
      )}
      {error && <FormAlert>{registerMessage(t, error)}</FormAlert>}
    </section>
  );
}

/** A form problem (e.g. "Add the bill photo"): a compact white card with a red warning tile */
function FormAlert({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="flex w-fit max-w-full items-center gap-2.5 rounded-2xl border border-red-500/20 bg-white py-2 pl-2 pr-4 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.6)] animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-b from-[#ff6b5e] to-[#d92d20] text-white">
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** A Record history card's frame: its border and top band in the colour of its tag */
function historyFrame(tone: string): { border: string; band: string } {
  if (/emerald/.test(tone)) return { border: "border-emerald-500/45", band: "bg-emerald-50/70" };
  if (/sky/.test(tone)) return { border: "border-sky-500/45", band: "bg-sky-50/70" };
  if (/red/.test(tone)) return { border: "border-red-500/45", band: "bg-red-50/70" };
  if (/amber/.test(tone)) return { border: "border-amber-500/50", band: "bg-amber-50/70" };
  if (/orange/.test(tone)) return { border: "border-orange-500/45", band: "bg-orange-50/70" };
  return { border: "border-zinc-600", band: "bg-zinc-950/60" };
}
