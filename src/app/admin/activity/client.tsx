"use client";

import { Banner } from "@/components/ui/banner";
import { PassFullDetails, prefetchPassDetails } from "@/components/passes/pass-full-details";
import { DateField } from "@/components/ui/date-field";
import { LoadingPill } from "@/components/ui/loading-pill";
import React, { useState, useEffect } from "react";
// Student/faculty pages load their data on hover/touch (intent), not on click
import { IntentLink as Link } from "@/components/ui/intent-link";
import { StatCard, StatusBadge, Badge, EmptyState, Modal, Select } from "@/components/ui/primitives";
import { Card, CardContent } from "@/components/ui/card";
import { TableFade } from "@/components/ui/table-fade";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatDate, getRelativeTime } from "@/lib/utils";
import { logoutAction } from "@/server/actions/auth";
import { callGate } from "@/lib/gate-call";
import { useDebounced, usePagedList } from "@/hooks/use-paged-list";
import { registerOutsider, markOutsiderExited } from "@/server/actions/outsiders";
import { istDateString } from "@/lib/time/ist";
import { getExitPhotoUrl, uploadOutsiderPhoto } from "@/lib/storage/image-upload";
import { compressPhoto } from "@/lib/images/compress-photo";
import {
  Clock,
  CheckCircle2,
  XCircle,
  MapPin,
  History,
  DoorOpen,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  UserCheck,
  Building2,
  Search,
  Plus,
  Phone,
  User,
  Shield,
  Car,
  Footprints,
  AlertCircle,
  ExternalLink,
  Calendar,
  ClipboardCheck,
  Layers,
  LogOut,
} from "lucide-react";
import { PagerBar } from "@/components/ui/pager-bar";
import { useT } from "@/components/providers/language-provider";
import { VisitExitDialog } from "@/components/visits/visit-code";
import { meetingFact, receptionFact } from "@/components/visits/visit-chips";
import { dt, PersonCell, RowActions, IconAction } from "@/components/ui/data-table";

interface Props {
  user: { name: string; email: string; role: string };
}

/** One page of the day (getActivityData): the rows of the open tab and the day's counts */
type ActivityPage = {
  stats?: {
    entriesToday: number;
    exitsToday: number;
    outsidersOnCampus: number;
    outsidersTotal: number;
  };
  counts?: { entries: number; exits: number; outsiders: number; entriesWaiting?: number; exitsWaiting?: number };
  tab?: string;
  rows?: any[];
  total?: number;
  page?: number;
  error?: string;
};

const NO_ROWS: any[] = [];

interface OutsiderRecord {
  id: string;
  name: string;
  phone: string;
  category: "PARENT" | "RELATIVE" | "GUEST" | "VENDOR";
  purpose: string;
  visitingStudent: string;
  gate: string;
  vehicleNumber?: string;
  entryTime: string;
  exitTime?: string;
  status: "INSIDE" | "EXITED";
}

/** Rows per page (one page is downloaded at a time) */
const PAGE_SIZE = 20;

export function ActivityClient({ user }: Props) {
  const [date, setDate] = useState(() => istDateString());
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"entries" | "exits" | "outsiders">("entries");

  // Search states
  const [entrySearch, setEntrySearch] = useState("");
  const [exitSearch, setExitSearch] = useState("");
  const [outsiderSearch, setOutsiderSearch] = useState("");
  const [outsiderCategory, setOutsiderCategory] = useState("ALL");

  // Back to page 1 whenever the tab, a search, the category or the date changes
  const [page, setPage] = useState(1);
  const pageKey = `${activeTab}|${entrySearch}|${exitSearch}|${outsiderSearch}|${outsiderCategory}|${date}`;
  const [lastPageKey, setLastPageKey] = useState(pageKey);
  if (lastPageKey !== pageKey) {
    setLastPageKey(pageKey);
    setPage(1);
  }

  // Only the page on screen is downloaded (a busy day has 1,000+ records): the
  // search, the category and the counts run in the database. The page opens at
  // once; a page seen before shows at once and is refreshed quietly (gate /
  // visitor changes reload it); the last page stays on screen while the next loads.
  const q = useDebounced(activeTab === "entries" ? entrySearch : activeTab === "exits" ? exitSearch : outsiderSearch);
  const params = { tab: activeTab, page, pageSize: PAGE_SIZE, q, category: activeTab === "outsiders" ? outsiderCategory : "ALL" };
  const day = usePagedList<ActivityPage>(
    `admin-activity|${date}`,
    params,
    () => callGate("getActivityData", [date, params], 20_000),
    ["gate", "visitors"]
  );
  const data: ActivityPage = day.data ?? {};
  // The rows on screen belong to the open tab (the previous tab's page stays only while loading)
  const tabRows: any[] = data.tab === activeTab ? data.rows ?? NO_ROWS : NO_ROWS;
  // Nothing to show for this day yet
  const loading = !day.data && !day.error;

  async function reloadData(_forDate: string) {
    await day.reloadAll();
  }

  function handleDateChange(newDate: string) {
    if (newDate) setDate(newDate);
  }

  const formatDisplayDate = (dateStr: string) => {
    if (!dateStr) return "";
    return new Date(`${dateStr}T00:00:00+05:30`).toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
  };
  const isToday = date === istDateString();

  const stats = data.stats || {
    entriesToday: 0,
    exitsToday: 0,
    outsidersOnCampus: 0,
    outsidersTotal: 0,
  };
  const counts = data.counts || { entries: 0, exits: 0, outsiders: 0 };

  const [selectedRecord, setSelectedRecord] = useState<any>(null);
  const [signedPhotoUrl, setSignedPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    const path = selectedRecord?.photoUrl || selectedRecord?.imagePath;
    if (path) {
      if (path.startsWith("data:") || path.startsWith("http")) {
        setSignedPhotoUrl(path);
      } else {
        getExitPhotoUrl(path).then(url => {
          setSignedPhotoUrl(url);
        });
      }
    } else {
      setSignedPhotoUrl(null);
    }
  }, [selectedRecord]);

  // The open tab's page (search and filters were applied by the server)
  const filteredEntries: any[] = activeTab === "entries" ? tabRows : NO_ROWS;
  const filteredExits: any[] = activeTab === "exits" ? tabRows : NO_ROWS;
  const outsiders: OutsiderRecord[] = activeTab === "outsiders" ? tabRows : NO_ROWS;
  const filteredOutsiders = outsiders;
  // Rows matching the search / filter in the open tab (all pages)
  const filteredTotal = data.tab === activeTab ? data.total ?? 0 : 0;
  const shownPage = data.tab === activeTab ? data.page ?? page : page;
  const pageSlice = <T,>(list: T[]): T[] => list;

  // Count active outsiders inside campus for this date
  const activeOutsidersCount = stats.outsidersOnCampus;
  const [showAddModal, setShowAddModal] = useState(false);

  // Add new outsider (persisted)
  const [savingOutsider, setSavingOutsider] = useState(false);
  // The visitor's photo is mandatory (compressed in the browser before upload)
  const [visitorPhoto, setVisitorPhoto] = useState<string | null>(null);
  // Visitor on foot: no vehicle number needed
  const [visitorOnFoot, setVisitorOnFoot] = useState(false);
  async function handleVisitorPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setVisitorPhoto(await compressPhoto(file));
    } catch (err: any) {
      setActionError(err?.message || "Could not read the photo");
    }
  }
  async function handleAddOutsider(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingOutsider) return;
    const formData = new FormData(e.currentTarget);
    if (!visitorPhoto) {
      setActionError("Take the visitor's photo before registering");
      return;
    }
    setSavingOutsider(true);
    setActionError(null);
    try {
      const upload = await uploadOutsiderPhoto(visitorPhoto, (formData.get("name") as string) || "visitor");
      if (upload.error || !upload.path) {
        setActionError(`Photo upload failed: ${upload.error || "unknown error"}`);
        return;
      }
      const res = await registerOutsider({
        photoUrl: upload.path,
        name: formData.get("name") as string,
        phone: formData.get("phone") as string,
        category: (formData.get("category") as string) || "GUEST",
        purpose: formData.get("purpose") as string,
        visitingStudent: (formData.get("visitingStudent") as string) || "",
        gate: (formData.get("gate") as string) || "",
        vehicleNumber: visitorOnFoot ? "On foot" : ((formData.get("vehicleNumber") as string) || "").trim().toUpperCase(),
      });
      if (!res?.success) {
        setActionError(res?.error || "Failed to register visitor.");
        return;
      }
      setShowAddModal(false);
      setVisitorPhoto(null);
      setVisitorOnFoot(false);
      await reloadData(date);
    } catch {
      setActionError("Failed to register visitor.");
    } finally {
      setSavingOutsider(false);
    }
  }

  // Mark outsider as exited (persisted). A visitor who came to meet someone needs the exit code (Main Admin may give a reason instead)
  const [exitFor, setExitFor] = useState<any | null>(null);
  // The visitor being marked exited: the buttons wait, so a double tap sends one request
  const [exitingId, setExitingId] = useState<string | null>(null);
  async function handleMarkExited(id: string) {
    if (exitingId) return;
    setActionError(null);
    const person: any = (outsiders || []).find((o) => o.id === id);
    if (person?.visitPass?.needsCode) {
      setExitFor(person);
      return;
    }
    setExitingId(id);
    try {
      const res: any = await markOutsiderExited(id);
      if (!res?.success && res?.needsCode && person) {
        // The list was old (no code shown yet): ask for the code now
        setExitFor({ ...person, visitPass: { ...(person.visitPass ?? {}), hostName: res.hostName ?? person.visitPass?.hostName, needsCode: true, locked: !!res.locked } });
        return;
      }
      if (!res?.success) {
        setActionError(res?.error || "Failed to mark visitor as exited.");
        return;
      }
      await reloadData(date);
    } catch {
      setActionError("Failed to mark visitor as exited.");
    } finally {
      setExitingId(null);
    }
  }

  /** The code (or Main Admin's reason) from the pop-up; the server's answer goes back to it */
  async function markExitWithCode(id: string, input: { code?: string; overrideReason?: string }) {
    const res = await markOutsiderExited(id, input);
    if (res?.success) await reloadData(date);
    return res;
  }

  // ── Shared presentational bits (markup only) ──
  const searchInputClass =
    "h-10 rounded-full pl-10 pr-4 text-sm focus:ring-4 focus:ring-orange-500/10 focus:border-orange-500/50";
  const tabClass = (active: boolean) =>
    `inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 sm:px-5 text-sm font-semibold whitespace-nowrap transition-[background-color,box-shadow,color] cursor-pointer active:scale-[0.98] ${
      active
        ? "bg-gradient-to-b from-[#ff6a55] to-[#e2432b] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_22px_-14px_rgba(210,52,32,0.85)]"
        : "bg-white text-zinc-200 ring-1 ring-inset ring-zinc-700 hover:bg-orange-50 hover:text-zinc-100 hover:ring-orange-300"
    }`;
  const countChipClass = (active: boolean) =>
    `min-w-6 rounded-full px-2 py-1 text-center text-xs font-bold leading-none tabular-nums ${active ? "bg-white/25 text-white" : "bg-orange-50 text-orange-600 ring-1 ring-inset ring-orange-200"}`;

  // Approved passes not scanned at the gate yet: amber, apart from the real gate scans
  const waitingChipClass = "rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-amber-700";
  const waitingTag = (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-700">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" /> Not scanned yet
    </span>
  );

  const initials = (m: any) => m.student?.profile?.name?.slice(0, 2).toUpperCase() || "—";

  const personLink = (m: any) => (
    <Link
      href={`/admin/users/${m.student?.profileId || m.student?.profile?.id}`}
      className="font-medium text-zinc-100 hover:text-orange-400 transition-colors inline-flex items-center gap-1 min-w-0"
    >
      <span className="truncate">{m.student?.profile?.name || "Unknown person"}</span>
      <ExternalLink className="h-3 w-3 text-zinc-500 shrink-0" />
    </Link>
  );

  const facultyTag = (
    <span className="text-[10px] font-medium uppercase tracking-wide px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-400 shrink-0">
      Faculty
    </span>
  );

  // Stacked row-card for phones (same data as the table row)
  const renderMovementCard = (m: any, kind: "entry" | "exit") => (
    <li key={m.id} className="px-4 py-3.5 hover:bg-zinc-950/70 transition-colors cursor-pointer" onPointerDown={() => prefetchPassDetails(m.permissionId)} onClick={() => setSelectedRecord(m)}>
      <div className="flex gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-400 text-sm font-semibold">
          {initials(m)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 text-sm">
            {personLink(m)}
            {m.student?.isFaculty && facultyTag}
          </div>
          <p className="text-xs text-zinc-500 truncate">
            {m.student?.studentRoll && <span className="font-mono">{m.student.studentRoll}</span>}
            {m.student?.studentRoll && (m.student?.profile?.email || m.student?.profile?.phone) ? " · " : ""}
            {m.student?.profile?.email || m.student?.profile?.phone}
          </p>
          <p className="mt-1.5 flex items-center gap-1 text-xs text-zinc-300 min-w-0">
            {m.isRequest ? (
              waitingTag
            ) : (
              <>
                <MapPin className="h-3 w-3 text-zinc-500 shrink-0" />
                <span className="truncate">
                  {m.gate?.name || "Main Gate"}
                  {m.gate?.location ? <span className="text-zinc-500"> · {m.gate.location}</span> : null}
                </span>
              </>
            )}
          </p>
          {m.permission ? (
            <p className="mt-0.5 text-xs text-zinc-500 truncate">
              {m.permission.purpose}
              {m.permission.destination ? ` · Destination: ${m.permission.destination}` : ""}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-zinc-500 italic">{kind === "entry" ? "Direct Entry Scan" : "Direct Exit Scan"}</p>
          )}
          <p className="mt-1 text-[11px] text-zinc-500">
            <span className="text-zinc-300">{formatDateTime(m.createdAt)}</span> · {getRelativeTime(m.createdAt)}
          </p>
        </div>
      </div>
    </li>
  );

  // Desktop/tablet table row
  const renderMovementRow = (m: any, kind: "entry" | "exit") => (
    <tr key={m.id} className={dt.trClickable} onPointerDown={() => prefetchPassDetails(m.permissionId)} onClick={() => setSelectedRecord(m)}>
      {/* Student (same look as PersonCell, with the name linking to the profile) */}
      <td className={dt.td}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-[13px] font-semibold text-orange-400">
            {initials(m)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              {personLink(m)}
              {m.student?.isFaculty && facultyTag}
              {m.student?.studentRoll && <span className={dt.chip}>{m.student.studentRoll}</span>}
            </div>
            <p className="mt-0.5 truncate text-xs text-zinc-500">
              {m.student?.profile?.email || m.student?.profile?.phone}
            </p>
          </div>
        </div>
      </td>

      {/* Gate */}
      <td className={dt.td}>
        {m.isRequest ? (
          waitingTag
        ) : (
          <p className="font-medium text-zinc-200 truncate">{m.gate?.name || "Main Gate"}</p>
        )}
        {!m.isRequest && m.gate?.location && (
          <p className="text-xs text-zinc-500 flex items-center gap-1 mt-0.5 truncate">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{m.gate.location}</span>
          </p>
        )}
      </td>

      {/* Pass / purpose */}
      <td className={`${dt.td} text-xs`}>
        {m.permission ? (
          <div className="truncate">
            <p className="font-medium text-zinc-200 truncate">{m.permission.purpose}</p>
            {m.permission.destination && (
              <p className="text-[11px] text-zinc-500 mt-0.5 truncate">
                Destination: {m.permission.destination}
              </p>
            )}
          </div>
        ) : (
          <span className="text-zinc-500 italic">{kind === "entry" ? "Direct Entry Scan" : "Direct Exit Scan"}</span>
        )}
      </td>

      {/* Timestamp */}
      <td className={`${dt.td} text-right`}>
        <span className="text-sm text-zinc-200 whitespace-nowrap tabular-nums">{formatDateTime(m.createdAt)}</span>
        <p className="text-[11px] text-zinc-500 mt-0.5">{getRelativeTime(m.createdAt)}</p>
      </td>
    </tr>
  );

  const categoryPill = (category: string) => (
    <span className="inline-flex items-center rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
      {category}
    </span>
  );

  const campusStatusPill = (o: OutsiderRecord) => (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
        o.status === "INSIDE"
          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
          : "bg-zinc-950 text-zinc-500 border-zinc-800"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${o.status === "INSIDE" ? "bg-emerald-500" : "bg-zinc-600"}`}></span>
      {o.status === "INSIDE" ? "Inside Campus" : "Exited"}
    </span>
  );

  const markExitedButton = (o: OutsiderRecord) =>
    o.status === "INSIDE" ? (
      <RowActions>
        <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMarkExited(o.id);
                                }}
                                disabled={!!exitingId}
                                className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-sky-600 px-4 text-sm font-semibold text-white shadow-[0_6px_14px_-8px_rgba(2,132,199,0.7)] transition-[background-color,transform] hover:bg-sky-700 active:scale-95 disabled:opacity-60"
                              >
                                <LogOut className="h-4 w-4" /> {exitingId === o.id ? "Saving…" : "Mark Exited"}
                              </button>
      </RowActions>
    ) : (
      <span className="text-zinc-600" aria-label="Completed">—</span>
    );

  return (
    <>
      <div className="mx-auto max-w-7xl space-y-6 lg:space-y-8 pb-12">
        {/* Page Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
              Gate Movement Logs
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {(loading || day.busy) && (
              <div className="flex items-center text-sm text-zinc-500 gap-2">
                <div className="w-4 h-4 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
                <span className="hidden sm:inline">Loading data...</span>
              </div>
            )}
            <div className="relative flex-1 sm:flex-none">
              <Calendar className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none" />
              <DateField
                value={date}
                max={istDateString()}
                onChange={(e) => handleDateChange(e.target.value)}
                disabled={loading}
                aria-label="Select date"
                className="h-10 w-full sm:w-auto rounded-full border border-zinc-800 bg-zinc-900 pl-10 pr-4 text-sm font-medium text-zinc-200 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10 disabled:opacity-50 [color-scheme:light] cursor-pointer"
 showIcon={false}
/>
            </div>
            {activeTab === "outsiders" && (
              <Button onClick={() => setShowAddModal(true)} className="h-10 flex-1 sm:flex-none">
                <Plus className="h-4 w-4" />
                Register Visitor
              </Button>
            )}
          </div>
        </div>

        {/* Main Content Area with Loading State */}
        {day.error && (
          <Banner tone="error" action={<Button variant="outline" size="sm" onClick={() => day.reload()}>Try again</Button>}>
            {day.error}
          </Banner>
        )}
        <LoadingPill active={loading} />
        <div className={`space-y-6 lg:space-y-8 transition-opacity duration-200 ${loading ? "opacity-50 pointer-events-none grayscale-[0.2]" : "opacity-100"}`}>
          {/* Movement Operations Summary Cards */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">
                Movement Overview
              </h2>
              <span className="rounded-full bg-orange-500/10 px-3 py-1 text-xs font-medium text-orange-400">
                {isToday ? "Showing Data for Today" : `Showing Data for ${formatDisplayDate(date)}`}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <StatCard
                title={isToday ? "Entries Today" : `Entries on ${formatDisplayDate(date)}`}
                value={stats.entriesToday}
                icon={<ArrowDownLeft />}
              />
              <StatCard
                title={isToday ? "Exits Today" : `Exits on ${formatDisplayDate(date)}`}
                value={stats.exitsToday}
                icon={<ArrowUpRight />}
              />
              <StatCard
                title="Total Visitor Visits"
                value={stats.outsidersTotal}
                icon={<Users />}
              />
              <StatCard
                title="Visitors on Campus"
                value={activeOutsidersCount}
                icon={<UserCheck />}
              />
            </div>
          </section>

          {/* Movement Tabs */}
          <div className="space-y-4">
            <div
              className="-mx-1 flex max-w-full gap-2 overflow-x-auto px-1 py-1 scrollbar-none"
              role="tablist"
              aria-label="Movement type"
            >
              {/* Tab 1: Entries */}
              <button role="tab" aria-selected={activeTab === "entries"} onClick={() => setActiveTab("entries")} className={tabClass(activeTab === "entries")}>
                <ArrowDownLeft className="h-[18px] w-[18px]" />
                Campus Entries
                <span className={countChipClass(activeTab === "entries")}>{counts.entries}</span>
                {(counts.entriesWaiting ?? 0) > 0 && <span className={waitingChipClass} title="Approved, not scanned yet">+{counts.entriesWaiting} waiting</span>}
              </button>

              {/* Tab 2: Exits */}
              <button role="tab" aria-selected={activeTab === "exits"} onClick={() => setActiveTab("exits")} className={tabClass(activeTab === "exits")}>
                <ArrowUpRight className="h-[18px] w-[18px]" />
                Campus Exits
                <span className={countChipClass(activeTab === "exits")}>{counts.exits}</span>
                {(counts.exitsWaiting ?? 0) > 0 && <span className={waitingChipClass} title="Approved, not scanned yet">+{counts.exitsWaiting} waiting</span>}
              </button>

              {/* Tab 3: Visitors (Parents, Guests & Vendors) */}
              <button role="tab" aria-selected={activeTab === "outsiders"} onClick={() => setActiveTab("outsiders")} className={tabClass(activeTab === "outsiders")}>
                <UserCheck className="h-[18px] w-[18px]" />
                Visitors <span className="hidden font-medium opacity-80 sm:inline">(Parents, Guests & Vendors)</span>
                <span className={countChipClass(activeTab === "outsiders")}>{counts.outsiders}</span>
              </button>
            </div>

            {/* TAB 1: Campus Entries */}
            {activeTab === "entries" && (
              <Card className="overflow-hidden">
                {/* Search toolbar */}
                <div className="p-4 sm:p-5 border-b border-zinc-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative w-full sm:w-80">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none z-10" />
                    <Input
                      value={entrySearch}
                      onChange={(e) => setEntrySearch(e.target.value)}
                      placeholder="Search entries by student, roll no, gate..."
                      className={searchInputClass}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <span>
                      Showing <strong className="font-medium text-zinc-200">{filteredTotal}</strong> of {counts.entries} entry logs
                    </span>
                    {entrySearch && (
                      <button
                        onClick={() => setEntrySearch("")}
                        className="text-orange-400 hover:text-orange-300 text-xs font-medium cursor-pointer ml-1"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <TableFade busy={day.busy} empty={tabRows.length === 0}>
                <CardContent className="p-0 sm:p-0">
                  {/* Phones: stacked rows */}
                  <ul className={`sm:hidden ${dt.mobileList}`}>
                    {pageSlice(filteredEntries).map((m) => renderMovementCard(m, "entry"))}
                  </ul>
                  {/* Tablet and up: table */}
                  <div className={`hidden sm:block ${dt.wrap}`}>
                    <table className={dt.table}>
                      <thead>
                        <tr>
                          <th className={dt.th}>Student Name</th>
                          <th className={dt.th}>Gate & Location</th>
                          <th className={dt.th}>Associated Pass / Purpose</th>
                          <th className={dt.thRight}>Entry Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageSlice(filteredEntries).map((m) => renderMovementRow(m, "entry"))}
                      </tbody>
                    </table>
                  </div>

                  <PagerBar page={shownPage} pageSize={PAGE_SIZE} total={filteredTotal} onPageChange={setPage} itemLabel="entries" />

                  {!day.busy && filteredTotal === 0 && (
                    <EmptyState
                      icon={<Search className="h-6 w-6" />}
                      title={entrySearch ? "No matching entries" : "No entry records found"}
                      description={
                        entrySearch
                          ? `No student entry records found matching "${entrySearch}".`
                          : "Student entries logged through gate security scans will appear here."
                      }
                      action={
                        entrySearch ? (
                          <Button variant="outline" size="sm" onClick={() => setEntrySearch("")} className="h-10 sm:h-9">
                            Clear Filter
                          </Button>
                        ) : undefined
                      }
                    />
                  )}
                </CardContent>
                </TableFade>
              </Card>
            )}

            {/* TAB 2: Campus Exits */}
            {activeTab === "exits" && (
              <Card className="overflow-hidden">
                {/* Search toolbar */}
                <div className="p-4 sm:p-5 border-b border-zinc-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative w-full sm:w-80">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none z-10" />
                    <Input
                      value={exitSearch}
                      onChange={(e) => setExitSearch(e.target.value)}
                      placeholder="Search exits by student, roll no, destination..."
                      className={searchInputClass}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <span>
                      Showing <strong className="font-medium text-zinc-200">{filteredTotal}</strong> of {counts.exits} exit logs
                    </span>
                    {exitSearch && (
                      <button
                        onClick={() => setExitSearch("")}
                        className="text-orange-400 hover:text-orange-300 text-xs font-medium cursor-pointer ml-1"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <TableFade busy={day.busy} empty={tabRows.length === 0}>
                <CardContent className="p-0 sm:p-0">
                  {/* Phones: stacked rows */}
                  <ul className={`sm:hidden ${dt.mobileList}`}>
                    {pageSlice(filteredExits).map((m) => renderMovementCard(m, "exit"))}
                  </ul>
                  {/* Tablet and up: table */}
                  <div className={`hidden sm:block ${dt.wrap}`}>
                    <table className={dt.table}>
                      <thead>
                        <tr>
                          <th className={dt.th}>Student Name</th>
                          <th className={dt.th}>Exit Gate</th>
                          <th className={dt.th}>Exit Purpose & Destination</th>
                          <th className={dt.thRight}>Exit Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageSlice(filteredExits).map((m) => renderMovementRow(m, "exit"))}
                      </tbody>
                    </table>
                  </div>

                  <PagerBar page={shownPage} pageSize={PAGE_SIZE} total={filteredTotal} onPageChange={setPage} itemLabel="exits" />

                  {!day.busy && filteredTotal === 0 && (
                    <EmptyState
                      icon={<Search className="h-6 w-6" />}
                      title={exitSearch ? "No matching exits" : "No exit records found"}
                      description={
                        exitSearch
                          ? `No student exit records found matching "${exitSearch}".`
                          : "Student exits verified through campus security will appear here."
                      }
                      action={
                        exitSearch ? (
                          <Button variant="outline" size="sm" onClick={() => setExitSearch("")} className="h-10 sm:h-9">
                            Clear Filter
                          </Button>
                        ) : undefined
                      }
                    />
                  )}
                </CardContent>
                </TableFade>
              </Card>
            )}

            {/* TAB 3: Visitors */}
            {activeTab === "outsiders" && (
              <div className="space-y-4">
                {actionError && !showAddModal && (
                  <Banner tone="error" onClose={() => setActionError(null)}>{actionError}</Banner>
                )}
                <Card className="overflow-hidden">
                  {/* Toolbar */}
                  <div className="p-4 sm:p-5 border-b border-zinc-800/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div
                      className="inline-flex max-w-full self-start rounded-full bg-zinc-950 p-1 border border-zinc-800 overflow-x-auto scrollbar-none"
                      role="tablist"
                      aria-label="Visitor category"
                    >
                      {[
                        { key: "ALL", label: "All Visitors" },
                        { key: "PARENT", label: "Parents" },
                        { key: "RELATIVE", label: "Relatives" },
                        { key: "GUEST", label: "Official Guests" },
                        { key: "VENDOR", label: "Couriers / Vendors" },
                        { key: "OTHER", label: "Other" },
                      ].map((cat) => (
                        <button
                          key={cat.key}
                          role="tab"
                          aria-selected={outsiderCategory === cat.key}
                          onClick={() => setOutsiderCategory(cat.key)}
                          className={`text-xs font-medium px-3.5 h-9 sm:h-8 rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                            outsiderCategory === cat.key ? "bg-zinc-900 text-zinc-100 shadow-card" : "text-zinc-500 hover:text-zinc-200"
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative w-full lg:w-72">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none z-10" />
                        <Input
                          value={outsiderSearch}
                          onChange={(e) => setOutsiderSearch(e.target.value)}
                          placeholder="Search by visitor, student, or phone..."
                          className={searchInputClass}
                        />
                      </div>
                      {outsiderSearch && (
                        <button
                          onClick={() => setOutsiderSearch("")}
                          className="text-orange-400 hover:text-orange-300 text-xs font-medium cursor-pointer shrink-0"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <TableFade busy={day.busy} empty={tabRows.length === 0}>
                <CardContent className="p-0 sm:p-0">
                    {/* Phones: one tidy card per visitor — who, why, how they came, in / out times, status */}
                    <ul className="space-y-3 bg-zinc-950 p-3 md:hidden">
                      {pageSlice(filteredOutsiders).map((o) => {
                        const inside = o.status === "INSIDE";
                        const initials = (o.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]?.toUpperCase()).join("");
                        return (
                          <li
                            key={o.id}
                            onClick={() => setSelectedRecord(o)}
                            className="cursor-pointer overflow-hidden rounded-2xl border border-zinc-800 bg-white p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.05),0_8px_20px_-14px_rgba(16,24,40,0.25)] transition-transform active:scale-[0.99]"
                          >
                            <div className="flex items-start gap-3">
                              <span
                                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-bold ${inside ? "bg-emerald-500/10 text-emerald-700" : "bg-orange-500/10 text-[#d23420]"}`}
                                aria-hidden="true"
                              >
                                {initials}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="min-w-0 truncate text-base font-semibold text-zinc-100">{o.name}</p>
                                  <span className="shrink-0">{categoryPill(o.category)}</span>
                                </div>
                                <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium tabular-nums text-zinc-300">
                                  <Phone className="h-3.5 w-3.5 shrink-0 text-orange-500" />
                                  {o.phone}
                                </p>
                              </div>
                            </div>

                            {(o.purpose || o.visitingStudent) && (
                              <p className="mt-2.5 line-clamp-2 break-words text-sm text-zinc-200">
                                {o.visitingStudent ? <span className="font-semibold">Visiting {o.visitingStudent}{o.purpose ? " · " : ""}</span> : null}
                                {o.purpose}
                              </p>
                            )}

                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-zinc-800">
                                {!o.vehicleNumber || /on foot/i.test(o.vehicleNumber) ? <Footprints className="h-3.5 w-3.5 text-zinc-400" /> : <Car className="h-3.5 w-3.5 text-zinc-400" />}
                                {o.vehicleNumber || "On foot"}
                              </span>
                              {o.gate && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-zinc-950 px-2.5 py-1 text-xs font-semibold text-zinc-200 ring-1 ring-inset ring-zinc-800">
                                  <MapPin className="h-3.5 w-3.5 text-zinc-400" />
                                  {o.gate}
                                </span>
                              )}
                            </div>

                            {/* In and out, side by side */}
                            <div className="mt-3 grid grid-cols-2 gap-2">
                              <div className="rounded-xl bg-emerald-50 px-3 py-2 ring-1 ring-inset ring-emerald-200">
                                <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                                  <ArrowDownLeft className="h-3.5 w-3.5" /> In
                                </p>
                                <p className="mt-0.5 text-sm font-bold tabular-nums text-zinc-100">{formatDateTime(o.entryTime)}</p>
                              </div>
                              <div className={`rounded-xl px-3 py-2 ring-1 ring-inset ${o.exitTime ? "bg-orange-50 ring-orange-200" : "bg-zinc-950 ring-zinc-800"}`}>
                                <p className={`flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${o.exitTime ? "text-[#b4412c]" : "text-zinc-400"}`}>
                                  <ArrowUpRight className="h-3.5 w-3.5" /> Out
                                </p>
                                <p className="mt-0.5 text-sm font-bold tabular-nums text-zinc-100">{o.exitTime ? formatDateTime(o.exitTime) : "Still inside"}</p>
                              </div>
                            </div>

                            <div className="mt-3 flex min-h-9 items-center justify-between gap-3">
                              {campusStatusPill(o)}
                              {inside && markExitedButton(o)}
                            </div>
                          </li>
                        );
                      })}
                    </ul>

                    {/* Tablet and up: table */}
                    <div className={`hidden md:block ${dt.wrap}`}>
                      <table className={dt.table}>
                        <thead>
                          <tr>
                            <th className={dt.th}>Visitor</th>
                            <th className={dt.th}>Category</th>
                            <th className={dt.th}>Visiting Student / Target</th>
                            <th className={dt.th}>Purpose & Vehicle</th>
                            <th className={dt.th}>Campus Status</th>
                            <th className={dt.thRight}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageSlice(filteredOutsiders).map((o) => (
                            <tr key={o.id} className={dt.trClickable} onClick={() => setSelectedRecord(o)}>
                              {/* Visitor Info */}
                              <td className={dt.td}>
                                <PersonCell
                                  name={o.name}
                                  sub={
                                    <span className="inline-flex items-center gap-1.5">
                                      <Phone className="h-3 w-3 shrink-0" />
                                      {o.phone}
                                    </span>
                                  }
                                />
                                <p className="text-[11px] text-zinc-500 mt-1 max-w-[17rem] truncate tabular-nums">
                                  Entered{o.gate ? ` via ${o.gate}` : ""} • {formatDateTime(o.entryTime)}
                                </p>
                              </td>

                              {/* Category */}
                              <td className={dt.td}>{categoryPill(o.category)}</td>

                              {/* Visiting Target */}
                              <td className={`${dt.td} text-xs`}>
                                {o.visitingStudent ? <p className="font-medium text-zinc-200 max-w-[13rem] truncate" title={o.visitingStudent}>{o.visitingStudent}</p> : <span className="text-zinc-600">—</span>}
                              </td>

                              {/* Purpose & Vehicle */}
                              <td className={`${dt.td} text-xs`}>
                                <p className="text-zinc-300 max-w-[15rem] truncate" title={o.purpose}>{o.purpose || "—"}</p>
                                {o.vehicleNumber && (
                                  <p className="text-[11px] text-zinc-500 flex max-w-[15rem] items-center gap-1 mt-0.5 truncate">
                                    {/on foot/i.test(o.vehicleNumber) ? <Footprints className="h-3 w-3 shrink-0" /> : <Car className="h-3 w-3 shrink-0" />}
                                    <span className="truncate">{o.vehicleNumber}</span>
                                  </p>
                                )}
                              </td>

                              {/* Campus Status */}
                              <td className={dt.td}>
                                {campusStatusPill(o)}
                                {o.exitTime && (
                                  <p className="text-[11px] text-zinc-500 mt-1 truncate tabular-nums">Left at {formatDateTime(o.exitTime)}</p>
                                )}
                              </td>

                              {/* Actions */}
                              <td className={dt.tdActions}>{markExitedButton(o)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <PagerBar page={shownPage} pageSize={PAGE_SIZE} total={filteredTotal} onPageChange={setPage} itemLabel="visitors" />

                    {!day.busy && filteredTotal === 0 && (
                      <EmptyState
                        icon={<UserCheck className="h-6 w-6" />}
                        title="No visitor records found"
                        description={
                          outsiderSearch || outsiderCategory !== "ALL"
                            ? "No visitor records matched your search or category filter."
                            : "Click 'Register Visitor' above to log an entry for parents or relatives."
                        }
                        action={
                          outsiderSearch || outsiderCategory !== "ALL" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setOutsiderSearch("");
                                setOutsiderCategory("ALL");
                              }}
                              className="h-10 sm:h-9"
                            >
                              Reset Filters
                            </Button>
                          ) : undefined
                        }
                      />
                    )}
                  </CardContent>
                </TableFade>
                </Card>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Register Outsider Modal */}
      <Modal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Register Visitor Entry"
        className="max-w-xl"
      >
        <form onSubmit={handleAddOutsider} className="space-y-4">
          {actionError && (
            <div role="alert" className="flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
              {actionError}
            </div>
          )}
          {/* Visitor photo (mandatory) */}
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-zinc-300">Visitor Photo <span className="text-orange-400">*</span></p>
            <div className="flex items-center gap-4">
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 flex items-center justify-center">
                {visitorPhoto ? (
                  <img src={visitorPhoto} alt="Visitor" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  <User className="h-8 w-8 text-zinc-600" />
                )}
              </div>
              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-4 text-sm font-medium text-zinc-200 hover:bg-zinc-950 transition-colors">
                {visitorPhoto ? "Retake photo" : "Take photo"}
                <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleVisitorPhoto} />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-zinc-300">Visitor Name <span className="text-orange-400">*</span></label>
              <Input name="name" required placeholder="e.g. Ramesh Nair" />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-zinc-300">Phone Number <span className="text-orange-400">*</span></label>
              <Input name="phone" required type="tel" maxLength={15} placeholder="+91-9876543210" />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-zinc-300">Visitor Category</label>
              <Select name="category" defaultValue="PARENT" className="h-12">
                <option value="PARENT">Parent / Guardian</option>
                <option value="RELATIVE">Relative / Family</option>
                <option value="GUEST">Official Guest</option>
                <option value="VENDOR">Courier / Vendor</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-zinc-300">Entry Gate</label>
              <Input name="gate" placeholder="e.g. Main Gate" maxLength={100} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium text-zinc-300">Person to Visit</label>
              <Input
                name="visitingStudent"
                placeholder="e.g. Aditya Nair (Roll 21BCS1001, Block A)"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-sm font-medium text-zinc-300">Purpose of Visit</label>
              <Input
                name="purpose"
                placeholder="e.g. Ward visit, fee clearance, emergency"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label htmlFor="admin-visitor-vehicle" className="text-sm font-medium text-zinc-300">
                Vehicle Number <span className="text-orange-400">*</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  id="admin-visitor-vehicle"
                  name="vehicleNumber"
                  required={!visitorOnFoot}
                  disabled={visitorOnFoot}
                  autoCapitalize="characters"
                  placeholder={visitorOnFoot ? "No vehicle" : "e.g. AP 05 AB 1234"}
                  className="disabled:opacity-60"
                />
                <button
                  type="button"
                  role="switch"
                  aria-checked={visitorOnFoot}
                  onClick={() => setVisitorOnFoot((v) => !v)}
                  className={`h-12 shrink-0 rounded-2xl border px-4 text-sm font-medium transition-colors ${
                    visitorOnFoot
                      ? "border-orange-500/50 bg-orange-500/10 text-orange-400"
                      : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
                  }`}
                >
                  {visitorOnFoot ? "✓ " : ""}No vehicle (on foot)
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 pt-4 border-t border-zinc-800">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowAddModal(false)}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={savingOutsider} className="w-full sm:w-auto">
              {savingOutsider ? "Saving..." : "Save Entry"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record Details Modal */}
      <Modal
        open={!!selectedRecord}
        anchor="top"
        className="max-w-2xl"
        onClose={() => setSelectedRecord(null)}
        title="Record Details"
      >
        {selectedRecord?.permissionId && <PassFullDetails permissionId={selectedRecord.permissionId} preview={selectedRecord} />}
        {selectedRecord && !selectedRecord.permissionId && <RecordDetails r={selectedRecord} photoUrl={signedPhotoUrl} />}
      </Modal>

      {/* Came to meet someone: the 4-digit exit code, or Main Admin's reason */}
      {exitFor && (
        <VisitExitDialog
          key={exitFor.id}
          open
          onClose={() => setExitFor(null)}
          visitorName={exitFor.name || "—"}
          hostName={exitFor.visitPass?.hostName ?? ""}
          canOverride
          locked={!!exitFor.visitPass?.locked}
          onSubmit={(input) => markExitWithCode(exitFor.id, input)}
        />
      )}
    </>
  );
}

/** A gate record (visitor visit or a gate scan without a pass): the premium details layout */
function RecordDetails({ r, photoUrl }: { r: any; photoUrl: string | null | undefined }) {
  const name: string = r.student?.profile?.name || r.name || "Unknown";
  const initialsOf = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  const phone: string | undefined = r.phone || r.student?.profile?.phone;
  const purpose: string | undefined = r.purpose || r.permission?.purpose;
  const gate: string | undefined = r.gate?.name || (typeof r.gate === "string" ? r.gate : undefined);
  const isVisitor = !!r.entryTime || !!r.category;
  const inside = r.status === "INSIDE";
  const onFoot = !r.vehicleNumber || /on foot/i.test(r.vehicleNumber);
  const t = useT();
  const meeting = meetingFact(t, r.visitPass).value as string | null;
  const reception = receptionFact(t, r.visitPass).value as string | null;
  const rows: [string, React.ReactNode][] = (
    [
      ["Email", r.student?.profile?.email],
      ["Role", r.student?.isFaculty ? `Faculty${r.student.designation ? ` • ${r.student.designation}` : ""}` : null],
      ["Destination", r.permission?.destination],
      ["Visiting", r.visitingStudent],
      ["Meeting", meeting],
      ["Attended at Reception", reception],
      [
        "Came by",
        isVisitor || r.vehicleNumber ? (
          <span className="inline-flex items-center gap-1.5">
            {onFoot ? <Footprints className="h-4 w-4 text-zinc-500" aria-hidden="true" /> : <Car className="h-4 w-4 text-zinc-500" aria-hidden="true" />}
            {r.vehicleNumber || "On foot"}
          </span>
        ) : null,
      ],
      ["Gate", gate],
      ["Recorded by", r.securityUser?.profile?.name],
    ] as [string, React.ReactNode][]
  ).filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false);

  return (
    <div className="space-y-4">
      {/* Who: avatar, name, category / ID and phone; status on the right */}
      <div className="rounded-3xl border border-orange-500/15 bg-white p-4 sm:p-5">
        <div className="flex items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#e2432b] text-base font-bold text-white shadow-[0_10px_22px_-14px_rgba(210,52,32,0.85)]">
            {initialsOf}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 text-xl font-semibold leading-snug text-zinc-100 break-words">{name}</p>
              {isVisitor ? (
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${
                    inside ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-zinc-950 text-zinc-400 ring-zinc-800"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${inside ? "bg-emerald-500" : "bg-zinc-500"}`} aria-hidden="true" />
                  {inside ? "On campus" : "Exited"}
                </span>
              ) : (
                <StatusBadge status={r.type || r.status} pass={r} />
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {r.category && (
                <span className="rounded-lg bg-orange-500/10 px-2.5 py-1 text-xs font-semibold tracking-wide text-orange-700">{r.category}</span>
              )}
              {r.student?.studentRoll && (
                <span className="rounded-lg bg-orange-500/10 px-2.5 py-1 text-xs font-semibold tracking-wide text-orange-700 tabular-nums">{r.student.studentRoll}</span>
              )}
              {phone && (
                <a href={`tel:${phone}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-300 tabular-nums hover:text-orange-600">
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" /> {phone}
                </a>
              )}
            </div>
          </div>
        </div>

        {purpose && (
          <div className="mt-4 rounded-2xl bg-zinc-950 px-3.5 py-2.5">
            <p className="text-xs font-medium text-zinc-500">Purpose</p>
            <p className="mt-0.5 text-[15px] font-medium text-zinc-100 break-words">{purpose}</p>
          </div>
        )}

        {/* When: In and Out side by side (a single gate scan shows its one time) */}
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {isVisitor ? (
            <>
              <TimeBox tone="in" label="Came in" time={r.entryTime} note={gate ? `via ${gate}` : null} />
              <TimeBox tone="out" label="Went out" time={r.exitTime} note={r.exitTime ? null : "Still on campus"} />
            </>
          ) : r.createdAt ? (
            <TimeBox tone={r.type === "EXIT" ? "out" : "in"} label={r.type === "EXIT" ? "Exit" : "Entry"} time={r.createdAt} note={gate ? `via ${gate}` : null} />
          ) : null}
        </div>
      </div>

      {/* More details: label / value rows */}
      {rows.length > 0 && (
        <section className="rounded-2xl border border-zinc-800/80 bg-white px-4 py-2">
          <dl className="divide-y divide-zinc-800/60">
            {rows.map(([k, v]) => (
              <div key={k} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-[13px] text-zinc-500">{k}</dt>
                <dd className="min-w-0 break-words text-right text-sm font-medium text-zinc-100">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Photo taken at the gate */}
      {(r.photoUrl || r.imagePath) && (
        <section className="rounded-2xl border border-zinc-800/80 bg-white p-3">
          <p className="mb-2 px-1 text-[13px] text-zinc-500">Photo at the gate</p>
          <div className="flex max-h-64 items-center justify-center overflow-hidden rounded-xl bg-zinc-950">
            {photoUrl ? (
              <img src={photoUrl} alt={`${name} at the gate`} decoding="async" className="max-h-64 object-contain" />
            ) : (
              <div className="flex min-h-[120px] w-full animate-pulse items-center justify-center">
                <span className="text-xs text-zinc-500">Loading photo…</span>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** One time box: green for coming in, coral for going out */
function TimeBox({ tone, label, time, note }: { tone: "in" | "out"; label: string; time?: string | Date | null; note?: string | null }) {
  const isIn = tone === "in";
  return (
    <div className={`rounded-2xl px-3.5 py-3 ring-1 ring-inset ${isIn ? "bg-emerald-50 ring-emerald-200" : time ? "bg-orange-50 ring-orange-200" : "bg-zinc-950 ring-zinc-800"}`}>
      <p className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${isIn ? "text-emerald-700" : time ? "text-[#b4412c]" : "text-zinc-400"}`}>
        {isIn ? <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
        {label}
      </p>
      <p className="mt-1 text-[15px] font-semibold tabular-nums text-zinc-100">{time ? formatDateTime(time) : "—"}</p>
      {note && <p className="mt-0.5 text-xs text-zinc-500">{note}</p>}
    </div>
  );
}
