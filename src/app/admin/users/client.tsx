"use client";
import { LiteFold, useLiteReveal } from "@/components/ui/collapse";
import { Banner } from "@/components/ui/banner";
import { actionErrorMessage } from "@/lib/deployment";

import React, { useState, useEffect, useTransition } from "react";
import { Modal, Select, Badge, EmptyState } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { logoutAction } from "@/server/actions/auth";
import { 
  deleteUser,
  getUserGroup,
  getUserDetails,
  assignFacultyToStudent,
  assignWardenToStudent,
  assignGateToSecurity,
} from "@/server/actions/admin";
import { useAppStore } from "@/stores/app-store";
import { callGate } from "@/lib/gate-call";
import { MentorPicker, mentorNames, mentorIdsOf, mentorNameMap } from "@/components/users/mentor-picker";
import { forgetGateData, prefetchGateData, seedGateData, useGateData } from "@/lib/gate-cache";
import { ordinal, studyLabel } from "@/lib/students/study";
import { liftToTop, rememberScroll } from "@/lib/ui/scroll-top";

/**
 * Phone / tablet user row. It keeps its own open state, so a tap redraws only this row,
 * at once — not the whole Users page. The details are built only while open.
 */
/** A row's details: fade in on open, fade out on close */
function RowReveal({ open, children }: { open: boolean; children: () => React.ReactNode }) {
  return <LiteFold open={open}>{children}</LiteFold>;
}

/**
 * Table row details: drawn only while open, and only opacity / transform move (no height change,
 * so the table is never re-laid-out frame by frame).
 */
function DetailRow({ open, colSpan, children }: { open: boolean; colSpan: number; children: () => React.ReactNode }) {
  const { shown, cls } = useLiteReveal(open);
  if (!shown) return null;
  return (
    <tr>
      <td colSpan={colSpan} className="p-0">
        <div className={`${cls} motion-reduce:animate-none`}>
          <div className="mb-3 rounded-b-2xl bg-zinc-950/70 px-5 pb-5 pt-2 shadow-[0_10px_22px_-18px_rgba(16,24,40,0.45)]">{children()}</div>
        </div>
      </td>
    </tr>
  );
}

function TapRow({ head, details, lead }: { head: React.ReactNode; details: () => React.ReactNode; lead?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={cn("transition-[margin,border-radius,box-shadow,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]", open && "relative z-[1] mx-2 my-2.5 rounded-2xl border border-orange-500/25 bg-white shadow-[0_14px_30px_-20px_rgba(207,62,37,0.45)]")}>
      <div className="flex items-center">
        {lead && <div className="flex shrink-0 items-center pl-4 sm:pl-5">{lead}</div>}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={cn(
            "flex w-full min-w-0 flex-1 items-center gap-3 py-3.5 text-left active:bg-zinc-950 [@media(hover:hover)]:hover:bg-zinc-950/70",
            lead ? "pl-3 pr-4 sm:pr-5" : "px-4 sm:px-5"
          )}
        >
          {head}
          <span className="flex shrink-0 items-center">
            <ChevronDown className={cn("h-4 w-4 text-zinc-500", open && "rotate-180 text-orange-500")} aria-hidden="true" />
          </span>
        </button>
      </div>
      <RowReveal open={open}>{details}</RowReveal>
    </li>
  );
}

/** One colour per study year, so a list of students reads by year at a glance */
const YEAR_COLOR = [
  { tile: "bg-sky-500/10 text-sky-700", pill: "bg-sky-50 text-sky-800 ring-sky-300/70" },
  { tile: "bg-emerald-500/10 text-emerald-700", pill: "bg-emerald-50 text-emerald-800 ring-emerald-300/70" },
  { tile: "bg-amber-500/15 text-amber-800", pill: "bg-amber-50 text-amber-800 ring-amber-300/70" },
  { tile: "bg-violet-500/10 text-violet-700", pill: "bg-violet-50 text-violet-800 ring-violet-300/70" },
];

const USERS_PAGE_SIZE = 15;
const usersKey = (role: string, page: number, q = "", f: Record<string, string> = {}) =>
  `users|${role}|${page}` + (q || Object.keys(f).length ? `|${q}|${JSON.stringify(f)}` : "");
import { BulkAccountsBar, BulkAccountsDialog, SelectAllMatching, SelectBox, useAccountSelection } from "@/components/users/bulk-accounts";
import { AccountSyncPanel } from "./account-sync-panel";
import { UserEditModal } from "@/components/users/user-edit-modal";
import { UserCreateModal } from "@/components/users/user-create-modal";
import { AccountSwitchDialog, DisabledNote, forgetDisabledNote, type DisabledInfo, type SwitchTarget } from "@/components/users/account-switch";
import { SignOutEverywhereDialog } from "@/components/users/sign-out-everywhere";
import { Search,
  UserPlus,
  Users,
  Shield,
  ArrowLeft,
  Phone,
  GraduationCap,
  Building2,
  Trash2,
  AlertTriangle,
  X,
  User,
  PencilLine,
  Ban,
  CircleCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Loader2, Briefcase, Mail, CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BackButton } from "@/components/ui/back-button";
import { PagerBar } from "@/components/ui/pager-bar";
import { dt, PersonCell, RowActions, IconAction } from "@/components/ui/data-table";
import { getDepartmentCode, getDepartmentFullName } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { CIVIL_ENGINEER_LIVE, CIVIL_SUPERVISOR_LIVE } from "@/lib/registers/definitions";
import { FilterSelect } from "@/components/ui/filter-select";
import { showToast } from "@/lib/toast";
import { useDebounced } from "@/hooks/use-paged-list";
import { TableFade } from "@/components/ui/table-fade";
import { DEPARTMENTS } from "@/lib/constants";
import { Rows3, House, UserCheck, SlidersHorizontal, LogOut } from "lucide-react";
import { RoleFilter } from "./role-filter";
import { IconBadge } from "@/components/ui/icon-badge";

interface Props {
  user: { name: string; email: string; role: string };
  initialUsers: { users: any[]; total: number; noDeanApproves?: boolean; noPrincipalApproves?: boolean };
  faculty: any[];
  wardens: any[];
  gates: any[];
  currentPage: number;
  currentRole: string;
  /** Filters from the address (a dashboard card: ?status=DISABLED / OUT) */
  initialFilters?: Record<string, string>;
  /** When the server read initialUsers (the page may have been pre-loaded earlier) */
  loadedAt: number;
}

export function UserManagementClient({
  user,
  initialUsers,
  faculty,
  wardens,
  gates,
  currentPage,
  currentRole,
  initialFilters,
  loadedAt,
}: Props) {
  const router = useRouter();
  const [usersData, setUsersData] = useState(initialUsers);
  const [searchQuery, setSearchQuery] = useState("");
  // Search + filters run on the server, over every page (not only the 20 rows on screen)
  const q = useDebounced(searchQuery);
  const [filters, setFilters] = useState<Record<string, string>>(() => initialFilters ?? {});
  // Phones: the filters fold away behind one button
  const [showFilters, setShowFilters] = useState(false);
  const setFilter = (key: string, value: string) => {
    setFilters((f) => {
      const next = { ...f };
      if (!value || value === "ALL") delete next[key];
      else next[key] = value;
      return next;
    });
    setPage(1);
  };
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  // Role tab and page switch in place (no page load): a list seen before shows
  // at once from the browser cache and is fetched again only when older than 15 s
  const [role, setRole] = useState(currentRole);
  const [page, setPage] = useState(currentPage);
  useState(() => {
    seedGateData(usersKey(currentRole, currentPage, "", initialFilters ?? {}), initialUsers, loadedAt);
    return 0;
  });
  const list = useGateData<any>(
    usersKey(role, page, q, filters),
    () => callGate("getUsers", [page, USERS_PAGE_SIZE, role === "ALL" ? undefined : role, { q, ...filters }], 30_000),
    [], { keepPrevious: true }
  );
  // A new search starts at page 1
  const [lastQ, setLastQ] = useState(q);
  if (q !== lastQ) {
    setLastQ(q);
    setPage(1);
  }
  useEffect(() => {
    if (!list.data) return;
    setUsersData(list.data);
    setPendingRole(null);
  }, [list.data]);
  /** After a change here: the lists are fetched again (all roles, all pages) */
  const refreshList = () => {
    forgetGateData("users|");
    void list.reload();
  };
  // Group disable / enable: ticks clear when the tab, search or filters change, not on paging
  const selection = useAccountSelection(JSON.stringify([role, q, filters]));
  const [bulkMode, setBulkMode] = useState<"disable" | "enable" | null>(null);
  const [detailsCache, setDetailsCache] = useState<Record<string, any>>({});
  

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [switchTarget, setSwitchTarget] = useState<SwitchTarget | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<string | null>(null);
  const [signOutTarget, setSignOutTarget] = useState<{ id: string; name: string } | null>(null);
  // Why the delete was refused (shown inside the dialog, with "Deactivate instead" when that applies)
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Page-level problem from a list action (status change…), shown above the list
  const [pageError, setPageError] = useState<string | null>(null);
  const [selectedUserDetails, setSelectedUserDetails] = useState<any>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [loadingDetails, setLoadingDetails] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [editingUser, setEditingUser] = useState<any>(null);
  // Open rows: up to two at once (opening a third closes the oldest), to compare two people
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const toggleExpanded = (id: string) =>
    setExpandedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-2)));
  const [navigatingUserId, setNavigatingUserId] = useState<string | null>(null);
  const [isNavigatingId, startIdTransition] = useTransition();

  function navigateToHistory(userId: string) {
    setNavigatingUserId(userId);
    startIdTransition(() => {
      router.push(`/admin/users/${userId}`);
    });
  }


  // Where the page was when a window opened: put back after the save (the list reloads under it)
  const scrollBack = React.useRef<(() => void) | null>(null);
  const savedWhileOpen = React.useRef(false);
  function handleOpenEdit(u: any) {
    scrollBack.current = rememberScroll();
    setEditingUser(u);
  }
  /** After a save in a window: the list reloads and the page stays where it was */
  function refreshInPlace() {
    const back = scrollBack.current ?? rememberScroll();
    requestAnimationFrame(back);
    forgetGateData("users|");
    void list.reload().then(() => requestAnimationFrame(back));
  }

  function handleRoleFilter(next: string) {
    if (next === role) return;
    setPendingRole(next);
    setRole(next);
    setPage(1);
    // Filters belong to a login type (a Course filter means nothing for Security)
    setFilters({});
    // Kept in the address, so a reload (or Back from a user's page) shows the same tab
    window.history.replaceState(null, "", next === "ALL" ? "/admin/users?page=1" : `/admin/users?role=${next}&page=1`);
  }

  function handlePageChange(next: number) {
    setPage(next);
    window.history.replaceState(null, "", `/admin/users?page=${next}${role !== "ALL" ? `&role=${role}` : ""}`);
  }

  /** Disable / enable: opens the reason dialog (the change is made there) */
  function handleToggle(profileId: string) {
    const u = usersData.users.find((x: any) => x.id === profileId);
    if (!u) return;
    setPageError(null);
    setSwitchTarget({ id: u.id, name: u.name, active: !!u.active });
  }

  function switchDone(target: SwitchTarget, res: { disabledInfo: DisabledInfo }) {
    forgetDisabledNote(target.id);
    setUsersData((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === target.id ? { ...u, active: !target.active, disabledInfo: res.disabledInfo } : u)),
    }));
    setSuccess(target.active ? `${target.name} is disabled and signed out.` : `${target.name} can sign in again.`);
    useAppStore.getState().refresh(true, true);
    refreshList();
  }

  function handleDeleteClick(profileId: string) {
    setDeleteError(null);
    setUserToDelete(profileId);
  }

  function closeDeleteDialog() {
    if (deleting) return;
    setUserToDelete(null);
    setDeleteError(null);
  }

  async function confirmDelete() {
    if (!userToDelete) return;
    const id = userToDelete;
    setDeleting(id);
    setDeleteError(null);
    try {
      const res = await deleteUser(id);
      if (res?.error) {
        // Refused (e.g. has gate-pass history): nothing was removed; say why, in the dialog
        setDeleteError(res.error);
        setDeleting(null);
        return;
      }
      // Removed from the database: take it off the list now; the refresh confirms it
      setUsersData((prev) => ({ ...prev, users: prev.users.filter((u) => u.id !== id), total: Math.max(0, (prev.total ?? 1) - 1) }));
      setUserToDelete(null);
      setSuccess("User deleted.");
      useAppStore.getState().refresh(true, true);
      refreshList();
    } catch (err) {
      setDeleteError(actionErrorMessage(err, "Failed to delete the user. Please try again."));
    }
    setDeleting(null);
  }

  /** Delete was refused because of history: switch the account off instead */
  async function deactivateInstead() {
    if (!userToDelete) return;
    const id = userToDelete;
    setUserToDelete(null);
    setDeleteError(null);
    handleToggle(id);
  }

  async function handleViewDetails(profileId: string, role: string) {
    if (detailsCache[profileId]) {
      setSelectedUserDetails({ role, details: detailsCache[profileId] });
      return;
    }
    setLoadingDetails(profileId);
    const details = await getUserDetails(profileId, role);
    if (details) {
      setDetailsCache((prev) => ({ ...prev, [profileId]: details }));
    }
    setSelectedUserDetails({ role, details });
    setLoadingDetails(null);
  }

  async function handleAssign(type: 'faculty' | 'warden' | 'gate', targetId: string, assigneeId: string | string[]) {
    setAssigning(true);
    setAssignError(null);
    if (type === 'faculty') {
      const ids = Array.isArray(assigneeId) ? assigneeId : assigneeId ? [assigneeId] : [];
      // Shown at once; the fresh details below put the real list back if it was refused
      setSelectedUserDetails((cur: any) =>
        cur?.details
          ? {
              ...cur,
              details: {
                ...cur.details,
                facultyId: ids[0] ?? null,
                mentors: ids.map((id) => ({ faculty: { id, profile: { name: faculty.find((f: any) => f.id === id)?.profile?.name ?? "" } } })),
              },
            }
          : cur
      );
      const res: any = await assignFacultyToStudent(targetId, ids);
      if (res?.error) setAssignError(res.error);
    } else if (typeof assigneeId === 'string' && type === 'warden') {
      await assignWardenToStudent(targetId, assigneeId);
    } else if (typeof assigneeId === 'string' && type === 'gate') {
      await assignGateToSecurity(targetId, assigneeId);
    }
    
    // Refresh details silently
    if (selectedUserDetails?.details?.profile?.id) {
      const freshDetails = await getUserDetails(selectedUserDetails.details.profile.id, selectedUserDetails.role);
      setSelectedUserDetails({ role: selectedUserDetails.role, details: freshDetails });
    }
    setAssigning(false);
  }

  const ROLES = ["STUDENT", "FACULTY", "FACULTY_ADMIN", "DIRECTOR", "DEAN", "WARDEN", "SECURITY", "GUARD_SUPERVISOR", "SECURITY_SUPERVISOR", "ESTATE_MANAGER", ...(CIVIL_ENGINEER_LIVE ? ["CIVIL_ENGINEER"] : []), ...(CIVIL_SUPERVISOR_LIVE ? ["CIVIL_SUPERVISOR"] : []), "RECEPTION", "ADMIN"];

  // Saved / failed: a floating notice at the top (seen wherever the page is scrolled)
  useEffect(() => {
    if (!success) return;
    showToast({ id: "users", message: success, tone: "success", durationMs: 4000 });
    setSuccess(null);
  }, [success]);
  useEffect(() => {
    if (!pageError) return;
    showToast({ id: "users", message: pageError, tone: "error", durationMs: 7000 });
    setPageError(null);
  }, [pageError]);

  // Page changes: the next page is fetched ahead, so it opens at once
  useEffect(() => {
    if (!list.data || page * USERS_PAGE_SIZE >= (usersData.total ?? 0)) return;
    const next = page + 1;
    prefetchGateData(usersKey(role, next, q, filters), () => callGate("getUsers", [next, USERS_PAGE_SIZE, role === "ALL" ? undefined : role, { q, ...filters }], 30_000), []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, page, role, q, filters]);

  // Already searched and filtered by the server
  const filteredUsers: any[] = usersData.users;
  const studentTab = role === "STUDENT";
  const deptTab = studentTab || role === "FACULTY" || role === "FACULTY_ADMIN";
  const anyFilter = Object.keys(filters).length > 0;

  // Admins can't be ticked (the server refuses them), nor can your own row
  const canTick = (u: any) => u.role !== "ADMIN" && u.email !== user.email;
  const pageIds: string[] = filteredUsers.filter(canTick).map((u: any) => u.id);
  const pageTicked = pageIds.filter((id) => selection.has(id)).length;
  const bulkGroupLabel = (() => {
    const tabName: Record<string, string> = { FACULTY_ADMIN: "HODs", SECURITY_SUPERVISOR: "Campus supervisors", GUARD_SUPERVISOR: "Security supervisors", ESTATE_MANAGER: "Estate managers", CIVIL_ENGINEER: "Civil engineers", CIVIL_SUPERVISOR: "Civil supervisors" };
    const f = filters;
    const parts = [
      role === "ALL" ? "" : tabName[role] ?? `${role.charAt(0)}${role.slice(1).toLowerCase()}s`,
      f.department,
      f.course,
      f.year ? `${ordinal(Number(f.year))} Year` : "",
      f.section ? (f.section === "NONE" ? "No section" : `Section ${f.section}`) : "",
      f.type === "HOSTELLER" ? "Hostellers" : f.type === "DAY_SCHOLAR" ? "Day scholars" : "",
      f.mentor === "WITH" ? "With mentor" : f.mentor === "WITHOUT" ? "No mentor" : "",
      f.status === "ACTIVE" ? "Active" : f.status === "DISABLED" ? "Disabled" : f.status === "OUT" ? "Out now" : f.status === "GRADUATED" ? "Graduated" : "",
    ].filter(Boolean) as string[];
    if (q) return parts.length ? `${parts.join(" · ")} · matching "${q}"` : `Users matching "${q}"`;
    return parts.join(" · ");
  })();
  /** The tick box in a card's head: the rows of that card on this page */
  const renderPageTick = (ids: string[]) => {
    if (ids.length === 0) return null;
    const on = ids.filter((id) => selection.has(id)).length;
    return (
      <SelectBox
        checked={on === ids.length}
        partial={on > 0 && on < ids.length}
        onChange={() => selection.setMany(ids, on !== ids.length)}
        label="Select all on this page"
      />
    );
  };

  // ── Shared visual helpers (markup only) ─────────────────────
  const sectionLabelCls = "flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-zinc-500";
  const tileLabelCls = "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#b4412c]";

  function initials(name: string) {
    return name.split(" ").map((n: string) => n[0]).slice(0, 2).join("").toUpperCase();
  }

  function employeeIdOf(u: any) {
    return u.faculty?.employeeId || u.warden?.employeeId || u.securityStaff?.employeeId || "N/A";
  }

  // Assignment / department summary for staff rows
  function renderAssignment(u: any, role: string) {
    return (
      <>
        {(role === "FACULTY" || role === "FACULTY_ADMIN" || role === "DIRECTOR" || role === "DEAN") && (
          <>
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {u.faculty?.department ? (
                <span className="rounded-full border border-orange-500/20 bg-orange-500/10 px-2 py-0.5 text-[11px] font-medium text-orange-400">
                  {getDepartmentCode(u.faculty.department)}
                </span>
              ) : null}
              <span className="font-medium text-zinc-200 break-words">
                {u.faculty?.department || "No Department"}
              </span>
            </div>
            <p className="text-zinc-500 mt-0.5">
              {u.faculty?.designation || (role === "DIRECTOR" ? "Director" : role === "DEAN" ? "Dean" : role === "FACULTY_ADMIN" ? "Head of Department" : "Faculty")}
            </p>
          </>
        )}
        {role === "WARDEN" && (
          <>
            <p className="font-medium text-zinc-200">
              {u.warden?.hostelBlock ? `Hostel Block ${u.warden.hostelBlock}` : "All Blocks"}
            </p>
            <p className="text-zinc-500 mt-0.5">Warden</p>
          </>
        )}
        {role === "SECURITY" && (
          <>
            <p className="font-medium text-zinc-200">
              {u.securityStaff?.gate?.name ? `Assigned: ${u.securityStaff.gate.name}` : "Unassigned Gate"}
            </p>
            <p className="text-zinc-500 mt-0.5">Security Personnel</p>
          </>
        )}
        {role === "ADMIN" && (
          <p className="text-zinc-500">System Administrator</p>
        )}
      </>
    );
  }

  // "All Data" icon action (opens the user's page; spinner while navigating)
  function allDataAction(u: any) {
    const navigating = isNavigatingId && navigatingUserId === u.id;
    return (
      <IconAction
        label="All Data"
        icon={navigating ? <Loader2 className="animate-spin" /> : <History />}
        onClick={() => navigateToHistory(u.id)}
        disabled={navigating}
      />
    );
  }

  // Row actions (All Data / Edit / Disable / Delete, + expand toggle in the table) as icon buttons with hover labels.
  // `isExpanded` undefined = no expand toggle (the phone row itself toggles).
  // Other admins: only Disable / Enable (never delete or a password change); none on your own row
  function renderAdminActions(u: any) {
    if (u.email === user.email) return null;
    return (
      <RowActions>
        <IconAction
          label={u.active ? "Disable" : "Enable"}
          icon={u.active ? <Ban /> : <CircleCheck />}
          tone={u.active ? "danger" : "success"}
          onClick={() => handleToggle(u.id)}
        />
        <IconAction label="Sign out of all devices" icon={<LogOut />} tone="coral" onClick={() => setSignOutTarget({ id: u.id, name: u.name })} />
      </RowActions>
    );
  }

  function renderActions(u: any, isExpanded?: boolean) {
    return (
      <RowActions>
        {allDataAction(u)}
        <IconAction label="Edit" icon={<PencilLine />} tone="coral" onClick={() => handleOpenEdit(u)} />
        <IconAction
          label={u.active ? "Disable" : "Enable"}
          icon={u.active ? <Ban /> : <CircleCheck />}
          tone={u.active ? "danger" : "success"}
          onClick={() => handleToggle(u.id)}
          disabled={deleting === u.id}
        />
        <IconAction label="Sign out of all devices" icon={<LogOut />} tone="coral" onClick={() => setSignOutTarget({ id: u.id, name: u.name })} />
        <IconAction
          label="Delete"
          icon={deleting === u.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
          tone="danger"
          onClick={() => handleDeleteClick(u.id)}
          disabled={deleting === u.id}
        />
        {isExpanded !== undefined && (
          <IconAction
            label={isExpanded ? "Collapse details" : "View full details"}
            icon={<ChevronDown className={`transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />}
            active={isExpanded}
            onClick={() => toggleExpanded(u.id)}
          />
        )}
      </RowActions>
    );
  }

  // Expanded "full details" panel, shared by the table and the stacked list
  function renderExpanded(u: any, role: string) {
    if (role === "STUDENT") {
      return (
        <div className="space-y-4">
          {/* Detail tiles */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
            <div className="col-span-2 sm:col-span-1 rounded-2xl border border-zinc-800 bg-white p-3.5 sm:p-4 space-y-1.5 min-w-0 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <span className={tileLabelCls}>
                <GraduationCap className="h-3.5 w-3.5 text-orange-400" />
                Academic Cohort
              </span>
              <p className="text-[15px] font-semibold leading-snug text-zinc-100 break-words">
                {u.student?.department || "General Department"}
              </p>
              <p className="text-[13px] text-zinc-500">
                {u.student?.year ? studyLabel(u.student.year, null) : "Year N/A"}
                {u.student?.section ? ` • Section ${u.student.section}` : ""}
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-white p-3.5 sm:p-4 space-y-1.5 min-w-0 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <span className={tileLabelCls}>
                <Building2 className="h-3.5 w-3.5 text-orange-400" />
                Residency & Hostel
              </span>
              <p className="text-[15px] font-semibold leading-snug text-zinc-100">
                {u.student?.studentType === "HOSTELLER" ? "Hosteller" : "Day Scholar"}
              </p>
              <p className="text-[13px] text-zinc-500">
                {u.student?.studentType === "HOSTELLER" ? (
                  <>
                    {u.student?.hostelBlock ? `Block: ${u.student.hostelBlock}` : "Block not assigned"}
                    {u.student?.roomNumber ? ` • Room: ${u.student.roomNumber}` : ""}
                  </>
                ) : (
                  "Lives Off-Campus"
                )}
              </p>
            </div>

            <div className="col-span-2 sm:col-span-1 order-last sm:order-none xl:order-none rounded-2xl border border-zinc-800 bg-white p-3.5 sm:p-4 space-y-1.5 min-w-0 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <span className={tileLabelCls}>
                <Users className="h-3.5 w-3.5 text-orange-400" />
                Assigned Mentors
              </span>
              {/* The names as the value (the heading already says what they are); the warden under them */}
              {mentorNames(u.student) ? (
                <p className="text-[15px] font-semibold leading-snug text-zinc-100 break-words">{mentorNames(u.student)}</p>
              ) : (
                <p className="text-[15px] font-semibold leading-snug text-zinc-500">Not assigned</p>
              )}
              {u.student?.studentType === "HOSTELLER" && (
                <p className="text-[13px] text-zinc-500 break-words">
                  Warden: {u.student?.warden?.profile?.name || "Not assigned"}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-white p-3.5 sm:p-4 space-y-1.5 min-w-0 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <span className={tileLabelCls}>
                <Shield className="h-3.5 w-3.5 text-orange-400" />
                Campus & Account
              </span>
              {/* Same shape as the other tiles: the state as the value, when it was added under it */}
              <p className={cn("flex items-center gap-2 text-[15px] font-semibold leading-snug", u.active ? "text-emerald-700" : "text-red-600")}>
                <span className={cn("h-2 w-2 rounded-full", u.active ? "bg-emerald-500" : "bg-red-500")} aria-hidden="true" />
                {u.active ? "Active" : "Disabled"}
              </p>
              {!u.active && <DisabledNote profileId={u.id} info={u.disabledInfo} />}
              {u.createdAt && (
                <p className="text-[13px] text-zinc-500">
                  Added {new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(u.createdAt))}
                </p>
              )}
            </div>
          </div>
        </div>
      );
    }

    // Every staff role: the same detail tiles (some roles had nothing to show — only a border)
    const roleName: Record<string, string> = {
      FACULTY: "Faculty", FACULTY_ADMIN: "Head of Department", DIRECTOR: "Director", DEAN: "Dean", WARDEN: "Warden",
      SECURITY: "Security", SECURITY_SUPERVISOR: "Campus Supervisor", GUARD_SUPERVISOR: "Security Supervisor", ESTATE_MANAGER: "Estate Manager",
      CIVIL_ENGINEER: "Civil Engineer", CIVIL_SUPERVISOR: "Civil Supervisor", RECEPTION: "Reception", ADMIN: "Admin",
    };
    const designation = u.designation || u.faculty?.designation || roleName[u.role] || u.role;
    const joined = u.createdAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(u.createdAt)) : "—";
    const tile = "rounded-2xl border border-zinc-800 bg-white p-3.5 sm:p-4 space-y-1.5 min-w-0 shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
    const wide = "col-span-2 sm:col-span-1";
    return (
      <div className="space-y-3 min-w-0">
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
          <div className={cn(tile, wide)}>
            <span className={tileLabelCls}>
              <Briefcase className="h-3.5 w-3.5 text-orange-400" />
              Role
            </span>
            <p className="text-[15px] font-semibold leading-snug text-zinc-100 break-words">{designation}</p>
            {(roleName[u.role] || u.role) !== designation && <p className="text-[13px] text-zinc-500">{roleName[u.role] || u.role}</p>}
          </div>
          <div className={cn(tile, wide)}>
            <span className={tileLabelCls}>
              <Mail className="h-3.5 w-3.5 text-orange-400" />
              Email
            </span>
            <p className="text-[15px] font-semibold leading-snug text-zinc-100 break-all">{u.email || "—"}</p>
          </div>
          <div className={tile}>
            <span className={tileLabelCls}>
              <Phone className="h-3.5 w-3.5 text-orange-400" />
              Phone
            </span>
            <p className="text-[15px] font-semibold leading-snug text-zinc-100">{u.phone || "Not added"}</p>
          </div>
          <div className={tile}>
            <span className={tileLabelCls}>
              <CalendarDays className="h-3.5 w-3.5 text-orange-400" />
              Account
            </span>
            <p className="text-[15px] font-semibold leading-snug text-zinc-100">{u.active ? "Active" : "Disabled"}</p>
            {!u.active && <DisabledNote profileId={u.id} info={u.disabledInfo} />}
            <p className="text-[13px] text-zinc-500">Added {joined}</p>
          </div>
        </div>
          {(role === "FACULTY" || role === "FACULTY_ADMIN") && u.faculty && (
            <p className="text-xs text-zinc-400">
              {u.faculty.department ? `Department: ${getDepartmentFullName(u.faculty.department)} (${getDepartmentCode(u.faculty.department)})` : "No Department"} • {u.faculty.designation || (role === "FACULTY_ADMIN" ? "Head of Department" : "Faculty Member")} {role === "FACULTY" ? `• ${u.faculty._count?.assignedStudents || 0} Assigned Students` : ""}
            </p>
          )}
          {role === "WARDEN" && u.warden && (
            <p className="text-xs text-zinc-400">
              {u.warden.hostelBlock ? `Hostel Block ${u.warden.hostelBlock}` : "All Hostel Blocks"} • {u.warden._count?.assignedHostellers || 0} Hostellers
            </p>
          )}
          {role === "SECURITY" && u.securityStaff && (
            <p className="text-xs text-zinc-400">
              {u.securityStaff.isHead && <span className="mr-1.5 rounded-full bg-orange-500/10 px-2 py-0.5 font-medium text-orange-400">Head Security</span>}
              {u.securityStaff.gate?.name ? `Gate: ${u.securityStaff.gate.name}` : "Unassigned Gate"}
            </p>
          )}
      </div>
    );
  }

  return (
    <>
      <div className={cn("mx-auto max-w-7xl space-y-6 lg:space-y-8", selection.count > 0 ? "pb-28" : "pb-12")}>
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <BackButton href="/admin" label="Back to Dashboard" className="mb-2" />
            <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100">
              User Management
            </h1>
          </div>
          <Button onClick={() => setShowCreateModal(true)} className="w-full sm:w-auto">
            <UserPlus className="h-4 w-4" />
            Create User
          </Button>
        </div>

        <AccountSyncPanel />

        {currentRole === "DEAN" && usersData.noDeanApproves && (
          <Banner tone="warning" keep>No Dean approves faculty passes right now. Open a Dean, choose Edit, and turn on “Approves faculty passes”.</Banner>
        )}

        {currentRole === "DIRECTOR" && usersData.noPrincipalApproves && (
          <Banner tone="warning" keep>No Principal approves faculty passes right now. Open the Principal, choose Edit, and turn on “Approves faculty passes as Principal”.</Banner>
        )}

        {list.error && (
          <Banner
            tone="error"
            action={
              <button
                type="button"
                onClick={() => void list.reload()}
                className="inline-flex h-9 shrink-0 items-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 text-xs font-semibold text-white"
              >
                Try again
              </button>
            }
          >
            Could not load this list.
          </Banner>
        )}

        {/* Role tabs & search */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="relative w-full lg:max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              enterKeyHint="search"
              onFocus={(e) => {
                // Phones: the open filters fold away so the results sit right under the box
                setShowFilters(false);
                liftToTop(e.currentTarget);
              }}
              onKeyDown={(e) => {
                // Search pressed: the keyboard goes away, the results are in full view
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder="Search users by name, email, roll no..."
              aria-label="Search users"
              className="h-11 w-full rounded-full border border-zinc-800 bg-zinc-900 pl-10 pr-4 text-base [&::-webkit-search-cancel-button]:hidden sm:h-10 sm:text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10"
            />
          </div>
          {/* Login types in groups: all visible on laptops; group → type on phones and tablets */}
          <RoleFilter
            roles={ROLES}
            value={role}
            onChange={handleRoleFilter}
            onWarm={(tabRole) => prefetchGateData(usersKey(tabRole, 1), () => callGate("getUsers", [1, USERS_PAGE_SIZE, tabRole], 30_000), [])}
          />

          {/* Phone: a Filters button (how many are on) and the count */}
          <div className="flex items-center gap-2 sm:hidden">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
              className={cn(
                "inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
                anyFilter || showFilters ? "border-orange-500/50 bg-orange-50 text-[#b4412c]" : "border-zinc-800 bg-white text-zinc-200"
              )}
            >
              <SlidersHorizontal className="h-4 w-4 text-orange-600" aria-hidden="true" />
              Filters
              {anyFilter && <span className="rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-2 py-0.5 text-[11px] text-white">{Object.keys(filters).length}</span>}
              <ChevronDown className={cn("h-4 w-4 transition-transform", showFilters && "rotate-180")} aria-hidden="true" />
            </button>
            <span className="ml-auto rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold tabular-nums text-zinc-300 ring-1 ring-inset ring-zinc-800">
              {(usersData.total ?? 0).toLocaleString("en-IN")} found
            </span>
          </div>

          {/* Filters for the chosen login type (run on the server, over all pages) */}
          <div className={cn("min-w-0 flex-wrap items-center gap-2 transition-opacity sm:flex", showFilters ? "flex animate-[collapseLite_180ms_ease-out]" : "hidden")}>
            {deptTab && (
              <FilterSelect icon={<Building2 />} label="Department" value={filters.department ?? "ALL"} onChange={(v) => setFilter("department", v)} className="w-full sm:w-56">
                <option value="ALL">Department</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code}
                  </option>
                ))}
              </FilterSelect>
            )}
            {studentTab && (
              <>
                <FilterSelect icon={<GraduationCap />} label="Course" value={filters.course ?? "ALL"} onChange={(v) => setFilter("course", v)} className="w-[calc(50%-4px)] sm:w-44">
                  <option value="ALL">Course</option>
                  <option value="BTECH">B.Tech</option>
                  <option value="MTECH">M.Tech</option>
                  <option value="MBA">MBA</option>
                  <option value="BBA">BBA</option>
                </FilterSelect>
                <FilterSelect icon={<CalendarDays />} label="Year" value={filters.year ?? "ALL"} onChange={(v) => setFilter("year", v)} className="w-[calc(50%-4px)] sm:w-44">
                  <option value="ALL">Year</option>
                  {[1, 2, 3, 4].map((y) => (
                    <option key={y} value={String(y)}>
                      {studyLabel(y, null)}
                    </option>
                  ))}
                </FilterSelect>
                <FilterSelect icon={<Rows3 />} label="Section" value={filters.section ?? "ALL"} onChange={(v) => setFilter("section", v)} className="w-[calc(50%-4px)] sm:w-44">
                  <option value="ALL">Section</option>
                  {["A", "B", "C", "D"].map((s) => (
                    <option key={s} value={s}>
                      Section {s}
                    </option>
                  ))}
                  <option value="NONE">No section</option>
                </FilterSelect>
                <FilterSelect icon={<House />} label="Type" value={filters.type ?? "ALL"} onChange={(v) => setFilter("type", v)} className="w-[calc(50%-4px)] sm:w-52">
                  <option value="ALL">Day / Hostel</option>
                  <option value="DAY_SCHOLAR">Day scholars</option>
                  <option value="HOSTELLER">Hostellers</option>
                </FilterSelect>
                <FilterSelect icon={<UserCheck />} label="Mentor" value={filters.mentor ?? "ALL"} onChange={(v) => setFilter("mentor", v)} className="w-[calc(50%-4px)] sm:w-48">
                  <option value="ALL">Mentor</option>
                  <option value="WITH">With mentor</option>
                  <option value="WITHOUT">No mentor</option>
                </FilterSelect>
              </>
            )}
            <FilterSelect icon={<CircleCheck />} label="Status" value={filters.status ?? "ALL"} onChange={(v) => setFilter("status", v)} className="w-[calc(50%-4px)] sm:w-44">
              <option value="ALL">Status</option>
              <option value="ACTIVE">Active</option>
              <option value="DISABLED">Disabled</option>
              {(role === "STUDENT" || role === "FACULTY" || role === "ALL") && <option value="OUT">Out now</option>}
              {(role === "STUDENT" || role === "ALL") && <option value="GRADUATED">Graduated</option>}
            </FilterSelect>
            {anyFilter && (
              <button
                type="button"
                onClick={() => {
                  setFilters({});
                  setPage(1);
                }}
                className="inline-flex h-11 items-center gap-1.5 rounded-full border border-orange-500/25 bg-white px-4 text-sm font-semibold text-[#b4412c] transition-colors hover:bg-orange-500/[0.06]"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Clear filters
              </button>
            )}
            <span className="ml-auto hidden rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold tabular-nums text-zinc-300 ring-1 ring-inset ring-zinc-800 sm:inline">
              {(usersData.total ?? 0).toLocaleString("en-IN")} found
            </span>
          </div>
        </div>

        {pageIds.length > 0 && (
          <Card className="overflow-hidden empty:hidden">
            <SelectAllMatching
              pageCount={pageIds.length}
              selectedCount={selection.count}
              total={usersData.total ?? 0}
              fetchGroup={() => getUserGroup(role === "ALL" ? undefined : role, { q, ...filters })}
              onPick={selection.replace}
            />
          </Card>
        )}

        {/* Users by role: while the next page / filter loads, the list dims and a coral spinner floats over it */}
        <TableFade busy={list.busy || list.loading} empty={filteredUsers.length === 0}>
        <div className="space-y-6">
          {ROLES.map((role) => {
            const roleUsers = filteredUsers.filter((u) => u.role === role);
            if (roleUsers.length === 0) return null;

            return (
              <Card key={role} className="overflow-hidden">
                <div className="flex items-center gap-2 px-5 sm:px-6 pt-5 pb-3">
                  <span className="h-2 w-2 rounded-full bg-orange-500" />
                  {renderPageTick(roleUsers.filter(canTick).map((u: any) => u.id)) && (
                    <span className="mr-2.5 flex items-center">{renderPageTick(roleUsers.filter(canTick).map((u: any) => u.id))}</span>
                  )}
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">
                    {role === "FACULTY" ? "FACULTY" : role === "FACULTY_ADMIN" ? "HOD (HEAD OF DEPARTMENT)" : role === "SECURITY" ? "SECURITY" : role === "SECURITY_SUPERVISOR" ? "CAMPUS SUPERVISOR" : role === "GUARD_SUPERVISOR" ? "SECURITY SUPERVISOR" : role === "ESTATE_MANAGER" ? "ESTATE MANAGER" : role === "CIVIL_ENGINEER" ? "CIVIL ENGINEERS" : role === "CIVIL_SUPERVISOR" ? "CIVIL SUPERVISORS" : role === "RECEPTION" ? "RECEPTION" : role === "DIRECTOR" ? "DIRECTOR" : role === "DEAN" ? "DEAN" : `${role}S`}
                  </h2>
                </div>

                {/* Phone & tablet: one light two-line row each; tap opens the details and actions */}
                <ul className="lg:hidden divide-y divide-zinc-800">
                  {roleUsers.map((u) => {
                    const st = u.student;
                    const code = role === "STUDENT" ? st?.studentRoll : employeeIdOf(u) !== "N/A" ? employeeIdOf(u) : null;
                    const yc = role === "STUDENT" && st?.year ? YEAR_COLOR[(st.year - 1) % YEAR_COLOR.length] : null;
                    const second =
                      role === "STUDENT"
                        ? [getDepartmentCode(st?.department) || st?.department, st?.section ? `Sec ${st.section}` : null]
                        : [getDepartmentCode(u.faculty?.department) || u.faculty?.department || u.designation || u.faculty?.designation];
                    return (
                      <TapRow
                        key={u.id}
                        lead={canTick(u) ? <SelectBox checked={selection.has(u.id)} onChange={() => selection.toggle(u.id)} label={`Select ${u.name}`} /> : undefined}
                        head={
                          <>
                          <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-sm font-semibold", yc ? yc.tile : "bg-orange-500/10 text-[#d23420]")}>
                            {initials(u.name)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="min-w-0 truncate text-sm font-semibold text-zinc-100">{u.name}</span>
                              {u.securityStaff?.isHead && <span className="shrink-0 rounded-full bg-orange-500/10 px-2 py-0.5 text-[10px] font-semibold text-[#b4412c] ring-1 ring-inset ring-orange-300/70">Head Security</span>}
                              {!u.active && <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700 ring-1 ring-inset ring-red-300/70">Disabled</span>}
                            </span>
                            <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-medium text-zinc-300">
                              {code && <span className="shrink-0 rounded-md bg-zinc-950 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-zinc-100 ring-1 ring-inset ring-zinc-800">{code}</span>}
                              {yc && st?.year && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset", yc.pill)}>{ordinal(st.year)} Year</span>}
                              <span className="min-w-0 truncate">{second.filter(Boolean).join(" · ") || (code ? "" : u.email)}</span>
                            </span>
                          </span>
                          </>
                        }
                        details={() => (
                          <div className="space-y-3 border-t border-orange-500/15 px-3 pb-3.5 pt-3 sm:px-4">
                            {role === "STUDENT" && (
                              <div className="flex flex-wrap gap-2">
                                <a href={`mailto:${u.email}`} className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-2 rounded-full border border-zinc-800 bg-white px-3.5 text-[13px] font-semibold text-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.05)] active:scale-[0.98]">
                                  <Mail className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" /><span className="truncate">{u.email}</span>
                                </a>
                                {u.phone && (
                                  <a href={`tel:${u.phone}`} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-zinc-800 bg-white px-3.5 text-[13px] font-semibold tabular-nums text-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.05)] active:scale-[0.98]">
                                    <Phone className="h-4 w-4 text-orange-500" aria-hidden="true" />{u.phone}
                                  </a>
                                )}
                              </div>
                            )}
                            {role !== "STUDENT" && <div className="text-xs">{renderAssignment(u, role)}</div>}
                            {u.role !== "ADMIN" && renderExpanded(u, role)}
                            {u.role !== "ADMIN" ? (
                              <div className="flex justify-end border-t border-zinc-800/70 pt-3">{renderActions(u)}</div>
                            ) : (
                              u.email !== user.email && <div className="flex justify-end">{renderAdminActions(u)}</div>
                            )}
                          </div>
                        )}
                      />
                    );
                  })}
                </ul>

                {/* Desktop: table */}
                <div className={`hidden lg:block ${dt.wrap}`}>
                  <table className={cn(dt.table, "min-w-[760px]")}>
                    <thead>
                      <tr>
                        <th className={`${dt.th} w-12`} aria-hidden="true" />
                        {role === "STUDENT" ? (
                          <>
                            <th className={dt.th}>Student</th>
                            <th className={dt.th}>Email</th>
                            <th className={dt.th}>Status</th>
                            <th className={dt.thRight}>Actions</th>
                          </>
                        ) : (
                          <>
                            <th className={dt.th}>Name & Contact</th>
                            <th className={dt.th}>Employee ID</th>
                            <th className={dt.th}>Assignment / Dept</th>
                            <th className={dt.th}>Status</th>
                            <th className={dt.thRight}>Actions</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {roleUsers.map((u, ui) => {
                        const isExpanded = expandedIds.includes(u.id);

                        return (
                          <React.Fragment key={u.id}>
                            {/* An open record stands apart: a small gap above it too */}
                            {isExpanded && ui > 0 && <tr aria-hidden="true" className="h-3" />}
                            <tr
                              onClick={() => toggleExpanded(u.id)}
                              className={`${dt.trClickable} select-none ${
                                isExpanded
                                  ? "[&>td]:bg-zinc-950/70 [&>td]:border-b-0 [&>td:first-child]:rounded-bl-none [&>td:last-child]:rounded-br-none"
                                  : ""
                              }`}
                              title="Click row to view full details"
                            >
                              <td className={`${dt.td} w-12`}>
                                {canTick(u) && <SelectBox checked={selection.has(u.id)} onChange={() => selection.toggle(u.id)} label={`Select ${u.name}`} />}
                              </td>
                              {role === "STUDENT" ? (
                                <>
                                  <td className={dt.td}>
                                    <PersonCell
                                      name={u.name}
                                      chip={u.student?.studentRoll ? <span className={`${dt.chip} shrink-0`}>{u.student.studentRoll}</span> : undefined}
                                      sub={
                                        u.phone ? (
                                          <span className="inline-flex items-center gap-1">
                                            <Phone className="h-3 w-3" />
                                            {u.phone}
                                          </span>
                                        ) : undefined
                                      }
                                    />
                                  </td>
                                  <td className={dt.tdMuted}>{u.email}</td>
                                  <td className={dt.td}>
                                    <Badge variant={u.active ? "success" : "danger"}>
                                      {u.active ? "Active" : "Disabled"}
                                    </Badge>
                                  </td>
                                </>
                              ) : (
                                <>
                                  <td className={dt.td}>
                                    <PersonCell
                                      name={u.name}
                                      sub={
                                        <>
                                          <span className="block truncate">{u.email}</span>
                                          {u.phone && <span className="block truncate">{u.phone}</span>}
                                        </>
                                      }
                                    />
                                  </td>
                                  <td className={dt.td}>
                                    <span className={dt.chip}>{employeeIdOf(u)}</span>
                                  </td>
                                  <td className={`${dt.td} text-xs`}>{renderAssignment(u, role)}</td>
                                  <td className={dt.td}>
                                    <Badge variant={u.active ? "success" : "danger"}>
                                      {u.active ? "Active" : "Disabled"}
                                    </Badge>
                                  </td>
                                </>
                              )}

                              {/* Actions */}
                              <td className={dt.tdActions}>
                                {u.role !== "ADMIN" ? renderActions(u, isExpanded) : renderAdminActions(u)}
                              </td>
                            </tr>

                            {/* Built only while open; fades in and out (no height animation) */}
                            <DetailRow open={isExpanded} colSpan={role === "STUDENT" ? 5 : 6}>
                              {() => renderExpanded(u, role)}
                            </DetailRow>
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            );
          })}

          {filteredUsers.length === 0 && (
            <Card>
              <EmptyState
                icon={<Users className="h-8 w-8" />}
                title="No users found"
                description="There are currently no users for this role. You can create a new one using the button above."
              />
            </Card>
          )}
        </div>
        </TableFade>

        {/* Pagination (docked at the bottom of the screen) */}
        <PagerBar
          page={page}
          pageSize={USERS_PAGE_SIZE}
          total={usersData.total}
          onPageChange={handlePageChange}
          itemLabel="users"
        />
      </div>

      {/* Create a person: same numbered parts as the Edit window */}
      <UserCreateModal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={(message) => {
          setSuccess(message);
          setShowCreateModal(false);
          refreshList();
          // The faculty / warden pickers in the forms come with the page
          router.refresh();
        }}
        faculty={faculty}
        wardens={wardens}
        gates={gates}
      />

      <BulkAccountsBar count={selection.count} onDisable={() => setBulkMode("disable")} onEnable={() => setBulkMode("enable")} onClear={selection.clear} />
      <BulkAccountsDialog
        mode={bulkMode}
        ids={[...selection.selected]}
        groupLabel={bulkGroupLabel}
        onClose={() => setBulkMode(null)}
        onDone={() => {
          selection.selected.forEach((id) => forgetDisabledNote(id));
          selection.clear();
          useAppStore.getState().refresh(true, true);
          refreshList();
        }}
      />

      <AccountSwitchDialog target={switchTarget} onClose={() => setSwitchTarget(null)} onDone={switchDone} />
      <SignOutEverywhereDialog profileId={signOutTarget?.id ?? null} name={signOutTarget?.name ?? ""} onClose={() => setSignOutTarget(null)} />

      {/* Delete Confirmation Modal */}
      <Modal
        open={!!userToDelete}
        onClose={closeDeleteDialog}
        className="max-w-md"
      >
        <div className="flex flex-col items-center justify-center p-2 sm:p-4 text-center">
          <IconBadge tone="red" size="lg" className="mb-4">
            <AlertTriangle className="h-7 w-7" />
          </IconBadge>
          <h2 className="mb-2 text-xl font-medium text-zinc-100">Delete User?</h2>
          <p className="mb-6 text-sm text-zinc-500 leading-relaxed">
            This permanently removes the account and its login. It cannot be undone. Accounts with gate-pass history
            can't be deleted (the campus record is kept) — deactivate them instead.
          </p>
          {deleteError && (
            <div role="alert" className="mb-5 flex w-full items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
              {deleteError}
            </div>
          )}
          <div className="flex w-full flex-col-reverse sm:flex-row gap-3">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={closeDeleteDialog}
              disabled={!!deleting}
            >
              Cancel
            </Button>
            {deleteError && usersData.users.some((u: any) => u.id === userToDelete && u.active) ? (
              <Button type="button" className="flex-1" onClick={deactivateInstead}>
                Deactivate instead
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive"
                className="flex-1"
                onClick={confirmDelete}
                loading={!!deleting}
                disabled={!!deleteError}
              >
                Yes, Delete
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Edit a person: the shared window (also used on the person's page) */}
      <UserEditModal
        user={editingUser}
        onClose={() => {
          setEditingUser(null);
          // Saved while it was open: the list updates now (never moving behind the open window)
          if (savedWhileOpen.current) {
            savedWhileOpen.current = false;
            refreshInPlace();
          }
        }}
        onSaved={(message) => {
          // The window stays open (more to fill, or Close when done)
          setSuccess(message);
          savedWhileOpen.current = true;
        }}
        faculty={faculty}
        wardens={wardens}
        gates={gates}
        canSetPassword={editingUser?.role !== "ADMIN"}
      />

      {/* View Details Modal */}
      <Modal
        open={!!selectedUserDetails}
        onClose={() => setSelectedUserDetails(null)}
        title="User Details"
        className="max-w-xl"
      >
        {selectedUserDetails?.details ? (
          <div className="space-y-5">
            <div className="flex items-center gap-4 border-b border-zinc-800 pb-4 min-w-0">
              <IconBadge size="md" className="rounded-2xl">
                <User className="h-6 w-6" />
              </IconBadge>
              <div className="min-w-0">
                <h2 className="text-lg font-medium text-zinc-100 truncate">{selectedUserDetails.details.profile.name}</h2>
                <p className="text-sm text-zinc-500 break-all">{selectedUserDetails.details.profile.email} • {selectedUserDetails.details.profile.phone || "No phone"}</p>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className={sectionLabelCls}>Role Info</h3>

              {selectedUserDetails.role === "STUDENT" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Roll Number</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.studentRoll}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Department</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.department || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Type</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.studentType}</p>
                  </div>
                  {selectedUserDetails.details.studentType === "HOSTELLER" && (
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500">Hostel Block / Room</p>
                      <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.hostelBlock || "N/A"} - {selectedUserDetails.details.roomNumber || "N/A"}</p>
                    </div>
                  )}

                  <div className="sm:col-span-2 pt-4 border-t border-zinc-800 space-y-4">
                    <div>
                      <div className={assigning ? "pointer-events-none opacity-60" : ""}>
                        <MentorPicker
                          faculty={faculty}
                          value={mentorIdsOf(selectedUserDetails.details)}
                          known={mentorNameMap(selectedUserDetails.details)}
                          onChange={(ids) => handleAssign("faculty", selectedUserDetails.details.id, ids)}
                          label="Assigned Mentors"
                        />
                      </div>
                      {assignError && (
                        <p role="alert" className="mt-1.5 text-sm font-medium text-red-600">{assignError}</p>
                      )}
                    </div>
                    {selectedUserDetails.details.studentType === "HOSTELLER" && (
                      <div>
                        <label className="text-sm font-medium text-zinc-300 mb-1.5 block">Assigned Warden</label>
                        <div className="flex gap-2">
                          <Select
                            disabled={assigning}
                            value={selectedUserDetails.details.wardenId || ""}
                            onChange={(e) => handleAssign("warden", selectedUserDetails.details.id, e.target.value)}
                          >
                            <option value="">None</option>
                            {wardens.map(w => (
                              <option key={w.id} value={w.id}>{w.profile.name} (Block {w.hostelBlock || "N/A"})</option>
                            ))}
                          </Select>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(selectedUserDetails.role === "FACULTY" || selectedUserDetails.role === "FACULTY_ADMIN") && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Employee ID</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.employeeId || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Department</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.department || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Designation</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.designation || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Assigned Students</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details._count.assignedStudents}</p>
                  </div>
                </div>
              )}

              {selectedUserDetails.role === "WARDEN" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Employee ID</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.employeeId || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Hostel Block</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.hostelBlock || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Assigned Hostellers</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details._count.assignedHostellers}</p>
                  </div>
                </div>
              )}

              {selectedUserDetails.role === "SECURITY" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">Employee ID</p>
                    <p className="text-sm text-zinc-200 break-words">{selectedUserDetails.details.employeeId || "N/A"}</p>
                  </div>
                  <div className="sm:col-span-2 pt-4 border-t border-zinc-800">
                    <label className="text-sm font-medium text-zinc-300 mb-1.5 block">Assigned Gate</label>
                    <div className="flex gap-2">
                      <Select
                        disabled={assigning}
                        value={selectedUserDetails.details.gateId || ""}
                        onChange={(e) => handleAssign("gate", selectedUserDetails.details.id, e.target.value)}
                      >
                        <option value="">None</option>
                        {gates?.map(g => (
                          <option key={g.id} value={g.id}>{g.name}</option>
                        ))}
                      </Select>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-12 text-center text-sm text-zinc-500">Failed to load details</div>
        )}
      </Modal>
    </>
  );
}
