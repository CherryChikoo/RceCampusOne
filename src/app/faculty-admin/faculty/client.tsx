"use client";

import React, { useState } from "react";
import { useAppStore } from "@/stores/app-store";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SearchBox } from "@/components/ui/search-box";
import { FilterSelect } from "@/components/ui/filter-select";
import { Badge, EmptyState } from "@/components/ui/primitives";
import { dt, PersonCell, RowActions, IconAction } from "@/components/ui/data-table";
import { PagerBar } from "@/components/ui/pager-bar";
// Student/faculty pages load their data on hover/touch (intent), not on click
import { IntentLink as Link } from "@/components/ui/intent-link";
import {
  Users,
  Search,
  Mail,
  Phone,
  Building2,
  Briefcase,
  ToggleLeft,
  Shield,
  ChevronDown,
  History,
  Eye,
  Ban,
  CircleCheck,
} from "lucide-react";
import { AccountSwitchDialog, DisabledNote, forgetDisabledNote, type DisabledInfo, type SwitchTarget } from "@/components/users/account-switch";
import { showToast } from "@/lib/toast";
import { matchesEveryWord } from "@/lib/search/words";

interface Props {
  user?: { name: string; email: string; role: string; profileId: string };
}

export function FacultyAdminFacultyClient({ user }: Props) {
  const isReady = useStoreReady();
  const allUsers = useAppStore((s) => s.data.allUsers);
  const [searchTerm, setSearchTerm] = useState("");
  // Filters (the whole department is already here, so they apply at once)
  const [designationFilter, setDesignationFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [expandedFacultyId, setExpandedFacultyId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;
  // Disable / enable (reason dialog); shown at once, the list refresh confirms
  const [switchTarget, setSwitchTarget] = useState<SwitchTarget | null>(null);
  const [activeOverride, setActiveOverride] = useState<Record<string, { active: boolean; info: DisabledInfo }>>({});

  if (!isReady || !allUsers) {
    return <DashboardSkeleton />;
  }

  const isActive = (f: any) => (activeOverride[f.id] ? activeOverride[f.id].active : f.active !== false);
  const switchAction = (f: any) => (
    <IconAction
      label={isActive(f) ? "Disable" : "Enable"}
      icon={isActive(f) ? <Ban /> : <CircleCheck />}
      tone={isActive(f) ? "danger" : "success"}
      onClick={() => setSwitchTarget({ id: f.id, name: f.name, active: isActive(f) })}
    />
  );
  function switchDone(target: SwitchTarget, res: { disabledInfo: DisabledInfo }) {
    forgetDisabledNote(target.id);
    setActiveOverride((prev) => ({ ...prev, [target.id]: { active: !target.active, info: res.disabledInfo } }));
    showToast({ id: "acct-switch", message: target.active ? `${target.name} is disabled and signed out` : `${target.name} can sign in again`, tone: "success", durationMs: 4000 });
    useAppStore.getState().refresh(true, true);
  }

  // 1. Exclude HOD / Head of Department / FACULTY_ADMIN / current user
  const nonHodFaculty = allUsers.filter((f: any) => {
    if (f.role === "FACULTY_ADMIN") return false;
    if (user && (f.id === user.profileId || f.email === user.email)) return false;
    if (f.faculty?.designation?.toLowerCase()?.includes("head of department")) return false;
    if (f.name?.toLowerCase() === "hod") return false;
    return f.role === "FACULTY" || !!f.faculty;
  });

  const designations = [...new Set(nonHodFaculty.map((f: any) => (f.faculty?.designation || "").trim()).filter(Boolean))].sort() as string[];

  // 2. Filters, then the search query
  const filteredFaculty = nonHodFaculty.filter((f: any) => {
    if (designationFilter !== "ALL" && (f.faculty?.designation || "").trim() !== designationFilter) return false;
    if (statusFilter !== "ALL" && (statusFilter === "ACTIVE") !== isActive(f)) return false;
    return matchesEveryWord(searchTerm, f.name, f.email, f.phone, f.faculty?.department, f.faculty?.designation, f.faculty?.employeeId);
  });

  const total = filteredFaculty.length;
  const paginatedFaculty = filteredFaculty.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const getInitials = (f: any) =>
    f.name
      ? f.name
          .split(" ")
          .map((n: string) => n[0])
          .slice(0, 2)
          .join("")
          .toUpperCase()
      : "F";

  // Expanded details panel (shared by the phone cards and the table rows)
  const renderDetails = (f: any) => (
    <div className="space-y-4">
      {/* Top info bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-zinc-800">
        <span className="self-start rounded-full bg-orange-500/10 px-3 py-1 text-xs font-medium text-orange-400">
          {f.faculty?.designation || "Faculty Member"}
        </span>
        <Link
          href={`/faculty-admin/faculty/${f.id}`}
          prefetch={true}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-orange-600 px-4 text-xs font-medium text-white hover:bg-orange-700 transition-colors"
        >
          <History className="h-3.5 w-3.5" />
          View Pass History
        </Link>
      </div>

      {/* Detail tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5 min-w-0">
          <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <Building2 className="h-3.5 w-3.5" />
            Department
          </span>
          <p className="text-sm font-medium text-zinc-200 break-words">
            {f.faculty?.department || "General Department"}
          </p>
          <p className="text-xs text-zinc-500">{f.faculty?.designation || "Teaching Staff"}</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5 min-w-0">
          <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <Mail className="h-3.5 w-3.5" />
            Contact Information
          </span>
          <p className="text-xs text-zinc-200 truncate font-mono">{f.email}</p>
          <p className="text-xs text-zinc-500">{f.phone || "No phone registered"}</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5 min-w-0">
          <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <Users className="h-3.5 w-3.5" />
            Staff Credentials
          </span>
          <p className="text-xs text-zinc-300">
            <span className="text-zinc-500">Employee ID: </span>
            <span className="font-mono text-zinc-200">{f.faculty?.employeeId || "N/A"}</span>
          </p>
          <p className="text-xs text-zinc-300">
            <span className="text-zinc-500">Role: </span>
            <span className="font-medium text-zinc-200">Faculty</span>
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5 min-w-0">
          <span className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            <Shield className="h-3.5 w-3.5" />
            Account Status
          </span>
          <div className="flex items-center gap-2 pt-0.5">
            <Badge variant={isActive(f) ? "success" : "danger"}>
              {isActive(f) ? "Active" : "Disabled"}
            </Badge>
          </div>
          {!isActive(f) && <DisabledNote profileId={f.id} info={activeOverride[f.id]?.info} />}
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100 flex items-center gap-3 flex-wrap">
            <span>Faculty Directory</span>
            <span className="rounded-full bg-orange-500/10 px-2.5 py-0.5 text-xs font-medium text-orange-400">
              {nonHodFaculty.length} Total
            </span>
          </h1>
        </div>

        {/* Search: fills the space beside the title */}
        <div className="w-full min-w-0 sm:ml-6 sm:max-w-3xl sm:flex-1 [&>div]:w-full">
          <SearchBox
            value={searchTerm}
            onChange={(v) => {
              setSearchTerm(v);
              setCurrentPage(1);
            }}
            placeholder="Search name, email, ID or phone"
          />
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-3xl border border-zinc-800/80 bg-zinc-900 p-2.5 shadow-card">
        <FilterSelect
          icon={<Briefcase />}
          label="Designation"
          value={designationFilter}
          onChange={(v) => {
            setDesignationFilter(v);
            setCurrentPage(1);
          }}
          className="w-full sm:w-72"
        >
          <option value="ALL">Designation</option>
          {designations.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          icon={<ToggleLeft />}
          label="Status"
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v);
            setCurrentPage(1);
          }}
          className="w-full sm:w-44"
        >
          <option value="ALL">Status</option>
          <option value="ACTIVE">Active</option>
          <option value="DISABLED">Disabled</option>
        </FilterSelect>
        {(designationFilter !== "ALL" || statusFilter !== "ALL") && (
          <button
            type="button"
            onClick={() => {
              setDesignationFilter("ALL");
              setStatusFilter("ALL");
              setCurrentPage(1);
            }}
            className="inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-orange-600 hover:bg-orange-500/10"
          >
            Clear
          </button>
        )}
        <span className="ml-auto rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold tabular-nums text-zinc-300 ring-1 ring-inset ring-zinc-800">
          {total} found
        </span>
      </div>

      {/* Faculty list */}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {/* Phones: stacked rows */}
          <ul className={`sm:hidden ${dt.mobileList}`}>
            {paginatedFaculty.map((f: any) => {
              const isExpanded = expandedFacultyId === f.id;
              const toggle = () => setExpandedFacultyId(isExpanded ? null : f.id);
              return (
                <li key={f.id} className={isExpanded ? "bg-zinc-950/70" : ""}>
                  <div className="flex items-center gap-2 px-4 py-3.5">
                    <button
                      type="button"
                      onClick={toggle}
                      className="flex flex-1 min-w-0 items-center gap-3 text-left"
                      title="Tap to view full details"
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-400 text-sm font-semibold">
                        {getInitials(f)}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium text-zinc-100 truncate">{f.name}</span>
                          {f.faculty?.employeeId && (
                            <span className="shrink-0 rounded-full border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                              {f.faculty.employeeId}
                            </span>
                          )}
                        </span>
                        <span className="block text-xs text-zinc-500 truncate">{f.email}</span>
                        <span className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500 min-w-0">
                          <Building2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">{f.faculty?.department || "General Department"}</span>
                        </span>
                        {f.phone && (
                          <span className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500 tabular-nums">
                            <Phone className="h-3 w-3 shrink-0" />
                            {f.phone}
                          </span>
                        )}
                        <span className="mt-1.5 block">
                          <Badge variant={isActive(f) ? "success" : "danger"}>
                            {isActive(f) ? "Active" : "Disabled"}
                          </Badge>
                        </span>
                      </span>
                    </button>
                    <RowActions className="shrink-0 gap-0.5">
                      {switchAction(f)}
                      <IconAction label="History" icon={<History />} href={`/faculty-admin/faculty/${f.id}`} />
                      <IconAction
                        label={isExpanded ? "Hide Details" : "View Details"}
                        icon={<Eye />}
                        onClick={toggle}
                      />
                      <IconAction
                        label={isExpanded ? "Collapse details" : "Expand details"}
                        icon={
                          <ChevronDown className={`transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
                        }
                        onClick={toggle}
                        active={isExpanded}
                      />
                    </RowActions>
                  </div>
                  {isExpanded && (
                    <div className="mb-3 rounded-b-2xl bg-zinc-950/70 px-4 pb-4 pt-1 animate-fade-in">{renderDetails(f)}</div>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Tablet & up: table */}
          {paginatedFaculty.length > 0 && (
            <div className={`hidden sm:block ${dt.wrap}`}>
              <table className={dt.table}>
                <thead>
                  <tr>
                    <th className={dt.th}>Faculty</th>
                    <th className={dt.th}>Email</th>
                    <th className={dt.th}>Department</th>
                    <th className={dt.th}>Status</th>
                    <th className={dt.thRight}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedFaculty.map((f: any) => {
                    const isExpanded = expandedFacultyId === f.id;
                    const toggle = () => setExpandedFacultyId(isExpanded ? null : f.id);

                    return (
                      <React.Fragment key={f.id}>
                        <tr
                          onClick={toggle}
                          className={`${dt.trClickable} select-none ${
                            isExpanded
                              ? "[&>td]:bg-zinc-950/70 [&>td]:border-b-0 [&>td:first-child]:rounded-bl-none [&>td:last-child]:rounded-br-none"
                              : ""
                          }`}
                          title="Click row to view full details"
                        >
                          {/* Faculty name & emp ID */}
                          <td className={dt.td}>
                            <PersonCell
                              name={f.name || "Faculty"}
                              chip={
                                f.faculty?.employeeId ? (
                                  <span className={dt.chip}>{f.faculty.employeeId}</span>
                                ) : undefined
                              }
                              sub={
                                f.phone ? (
                                  <span className="inline-flex items-center gap-1 tabular-nums">
                                    <Phone className="h-3 w-3" />
                                    {f.phone}
                                  </span>
                                ) : undefined
                              }
                            />
                          </td>

                          {/* Email */}
                          <td className={dt.tdMuted}>{f.email}</td>

                          {/* Department */}
                          <td className={dt.td}>
                            <div className="flex items-center gap-1.5">
                              <Building2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                              <span className="text-xs">{f.faculty?.department || "General Department"}</span>
                            </div>
                          </td>

                          {/* Status */}
                          <td className={dt.td}>
                            <Badge variant={isActive(f) ? "success" : "danger"}>
                              {isActive(f) ? "Active" : "Disabled"}
                            </Badge>
                          </td>

                          {/* Actions */}
                          <td className={dt.tdActions}>
                            <RowActions>
                              {switchAction(f)}
                              <IconAction label="History" icon={<History />} href={`/faculty-admin/faculty/${f.id}`} />
                              <IconAction
                                label={isExpanded ? "Hide Details" : "View Details"}
                                icon={<Eye />}
                                onClick={toggle}
                              />
                              <IconAction
                                label={isExpanded ? "Collapse details" : "Expand details"}
                                icon={
                                  <ChevronDown
                                    className={`transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`}
                                  />
                                }
                                onClick={toggle}
                                active={isExpanded}
                              />
                            </RowActions>
                          </td>
                        </tr>

                        {/* Expanded details row */}
                        {isExpanded && (
                          <tr className="animate-fade-in">
                            <td colSpan={5} className="px-0 pt-0 pb-3">
                              <div className="rounded-b-2xl bg-zinc-950/70 px-4 pb-5 pt-1 sm:px-5">
                                {renderDetails(f)}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {filteredFaculty.length === 0 && (
            <EmptyState
              icon={<Users className="h-6 w-6" />}
              title="No faculty members found"
              description={
                searchTerm
                  ? "Try adjusting your search filter."
                  : "No faculty profiles registered for this department."
              }
            />
          )}
        </CardContent>
      </Card>

      <AccountSwitchDialog target={switchTarget} onClose={() => setSwitchTarget(null)} onDone={switchDone} />

      <PagerBar
        page={currentPage}
        pageSize={pageSize}
        total={total}
        onPageChange={setCurrentPage}
        itemLabel="faculty members"
      />
    </div>
  );
}
