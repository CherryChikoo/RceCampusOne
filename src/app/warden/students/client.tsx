"use client";
import { TapRow, TapTableRow, StudentHead, yearColorOf } from "@/components/students/student-row";
import { SearchBox } from "@/components/ui/search-box";
import { StudentFilters, NO_STUDENT_FILTERS, studentFilterParams, type StudentFilterValues } from "@/components/students/student-filters";
import { Banner } from "@/components/ui/banner";
import { actionErrorMessage } from "@/lib/deployment";
import { ResetPasswordButton } from "@/components/users/reset-password-button";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Select, Badge, EmptyState } from "@/components/ui/primitives";
import { logoutAction } from "@/server/actions/auth";
import { UserEditModal } from "@/components/users/user-edit-modal";
import { showToast } from "@/lib/toast";
import { batchCreatePermissions } from "@/server/actions/permissions";
// Student/faculty pages load their data on hover/touch (intent), not on click
import { IntentLink as Link } from "@/components/ui/intent-link";
import {
  Users,
  Search,
  Pencil,
  PencilLine,
  AlertTriangle,
  CheckCircle2,
  Phone,
  Mail,
  GraduationCap,
  Building2,
  Shield,
  ChevronDown,
  History,
} from "lucide-react";
import { dt, PersonCell, RowActions, IconAction } from "@/components/ui/data-table";
import { PagerBar } from "@/components/ui/pager-bar";
import { useAppStore } from "@/stores/app-store";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { callGate } from "@/lib/gate-call";
import { mentorNames } from "@/components/users/mentor-picker";
import { TableFade } from "@/components/ui/table-fade";
import { useDebounced, usePagedList } from "@/hooks/use-paged-list";
import type { getExecutiveStudents } from "@/server/actions/executive";
import { ordinal, yearLabel } from "@/lib/students/study";
import { getDepartmentCode } from "@/lib/constants";
import { CountPill } from "@/components/ui/count-pill";

type StudentsPage = Awaited<ReturnType<typeof getExecutiveStudents>>;
const PAGE_SIZE = 20;

interface Props {
  user: { name: string; email: string; role: string; profileId: string };
}

export function WardenStudentsClient({ user }: Props) {
  const router = useRouter();
  const isReady = useStoreReady();
  const wardensData = useAppStore((s) => s.data.wardens);
  const refreshStore = useAppStore((s) => s.refresh);

  const [search, setSearch] = useState("");
  // The Edit window (the same one as Admin → Users): the person being edited, as a profile with its student record
  const [editingUser, setEditingUser] = useState<any>(null);
  const savedWhileOpen = React.useRef(false);
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = PAGE_SIZE;

  // One page at a time from the server (search runs in the database; only this
  // warden's hostellers). A page seen before shows at once.
  const debouncedSearch = useDebounced(search);
  // Year · Section · Day/Hostel · Status (server side, over every page)
  const [filters, setFilters] = useState<StudentFilterValues>(NO_STUDENT_FILTERS);
  const params = { page: currentPage, pageSize, q: debouncedSearch, ...studentFilterParams(filters) };
  const list = usePagedList<StudentsPage>("my-students", params, () => callGate("getExecutiveStudents", [params], 15_000));

  async function handleBatchGrant(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (selectedStudents.size === 0) return;
    setBatchLoading(true);
    setBatchError(null);
    const formData = new FormData(e.currentTarget);
    try {
      const res = await batchCreatePermissions(Array.from(selectedStudents), {
        type: formData.get("type") as "ENTRY" | "EXIT",
        purpose: formData.get("purpose") as string,
        destination: formData.get("destination") as string,
        expectedExit: formData.get("expectedExit") as string,
        expectedReturn: formData.get("expectedReturn") as string,
        contactNumber: formData.get("contactNumber") as string,
        remarks: formData.get("remarks") as string,
      });
      if (res?.error) {
        setBatchError(res.error);
        setBatchLoading(false);
        return;
      }
      setSuccess("Passes granted successfully for " + selectedStudents.size + " students!");
      setShowBatchModal(false);
      setSelectedStudents(new Set());
      refreshStore(true);
      
      setTimeout(() => setSuccess(null), 4000);
    } catch (err: any) {
      setBatchError(actionErrorMessage(err, "Failed to grant passes"));
    } finally {
      setBatchLoading(false);
    }
  }

  function handleSelectStudent(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    const newSet = new Set(selectedStudents);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      if (newSet.size >= 5) {
        setBatchError("You can only select up to 5 students at a time.");
        setTimeout(() => setBatchError(null), 3000);
        return;
      }
      newSet.add(id);
    }
    setSelectedStudents(newSet);
  }

  if (!isReady || (!list.data && !list.error)) {
    return <DashboardSkeleton />;
  }

  const wardens = wardensData || [];
  const paginatedStudents: any[] = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const studentsTotal = list.data?.metrics.total ?? 0;

  function handleOpenEdit(student: any) {
    setEditingUser({ ...student.profile, role: "STUDENT", student });
  }

  // Expanded student details (shared by the phone list and the table; display only)
  const renderDetails = (s: any) => (
    <div className="space-y-4">
      {/* Top Info Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <span
          className={`self-start rounded-full px-3 py-1 text-xs font-medium ${
            s.studentType === "HOSTELLER" ? "bg-orange-500/10 text-orange-400" : "bg-sky-500/10 text-sky-400"
          }`}
        >
          {s.studentType === "HOSTELLER" ? "Hosteller" : "Day Scholar"}
        </span>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <Link
            href={`/warden/students/${s.profile.id}`}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex h-10 sm:h-9 items-center justify-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900 px-3.5 text-xs font-medium text-zinc-200 hover:bg-zinc-950 hover:border-zinc-700 transition-colors"
          >
            <History className="h-3.5 w-3.5 text-zinc-500" />
            All Details & Past Activity
          </Link>
          <Button
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenEdit(s);
            }}
            className="h-10 sm:h-9"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit Student Details
          </Button>
          <ResetPasswordButton profileId={s.profile.id} name={s.profile.name} />
        </div>
      </div>

      {/* 4 Detail Grid Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* Card 1: Roll & Academic Cohort */}
        <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#b4412c] flex items-center gap-1.5">
            <GraduationCap className="h-3.5 w-3.5" />
            Academic Cohort
          </span>
          <p className="text-sm font-medium text-zinc-100">
            {s.hostelBlock || "General Department"}
          </p>
          <p className="text-sm font-medium text-zinc-400">
            {s.year ? yearLabel(s.year) : "Year N/A"}
            {s.section ? ` • Section ${s.section}` : ""}
          </p>
        </div>

        {/* Card 2: Residency & Accommodation */}
        <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#b4412c] flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" />
            Residency & Hostel
          </span>
          <p className="text-sm font-medium text-zinc-100">
            {s.studentType === "HOSTELLER" ? "Hosteller" : "Day Scholar"}
          </p>
          <p className="text-sm font-medium text-zinc-400">
            {s.studentType === "HOSTELLER" ? (
              <>
                {s.hostelBlock ? `Block: ${s.hostelBlock}` : "Block not assigned"}
                {s.roomNumber ? ` • Room: ${s.roomNumber}` : ""}
              </>
            ) : (
              "Lives Off-Campus"
            )}
          </p>
        </div>

        {/* Card 3: Mentors & Supervision */}
        <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#b4412c] flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" />
            Warden
          </span>
          <div className="space-y-1 text-[15px]">
            <p className="text-zinc-300">
              <span className="text-zinc-400">Warden: </span>
              <span className="font-medium text-zinc-100">
                {s.warden?.profile?.name || user.name}
              </span>
            </p>
            <p className="text-zinc-300 break-words">
              <span className="text-zinc-400">Assigned Mentors: </span>
              {mentorNames(s) ? (
                <span className="font-medium text-zinc-100">{mentorNames(s)}</span>
              ) : (
                <span className="text-zinc-500 italic">Unassigned</span>
              )}
            </p>
            {s.studentType === "HOSTELLER" && (
              <p className="text-zinc-300">
                <span className="text-zinc-400">Warden: </span>
                {s.warden?.profile?.name ? (
                  <span className="font-medium text-zinc-100">{s.warden.profile.name}</span>
                ) : (
                  <span className="text-zinc-500 italic">Unassigned</span>
                )}
              </p>
            )}
          </div>
        </div>

        {/* Card 4: Movement & Account Status */}
        <div className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#b4412c] flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5" />
            Campus & Account
          </span>
          <div className="flex items-center gap-2 pt-0.5">
            <Badge variant={s.profile.active ? "success" : "danger"}>
              {s.profile.active ? "Active" : "Disabled"}
            </Badge>
          </div>
        </div>
      </div>
    </div>
  );


  return (
    <>
      <div className="mx-auto max-w-7xl space-y-6 lg:space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-light tracking-tight text-zinc-100 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>My Students</span>
              <CountPill value={studentsTotal} label="Total" />
            </h1>
          </div>

          {/* Search bar */}
          {/* The portal's search box: full width on phones; from tablets up it fills the space beside the title; ✕ clears */}
          <div className="w-full min-w-0 sm:ml-6 sm:max-w-3xl sm:flex-1 [&>div]:w-full">
            <SearchBox
              value={search}
              onChange={(v) => {
                setSearch(v);
                setCurrentPage(1);
              }}
              placeholder="Search name, roll no, email or phone"
            />
          </div>
        </div>

        {/* Filters, in one toolbar card */}
        <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900 p-2.5 shadow-card">
        <StudentFilters
          value={filters}
          onChange={(next) => {
            setFilters(next);
            setCurrentPage(1);
          }}
          showType={false}
        />
        </div>

        {/* Success alert */}
        {success && (
          <Banner tone="success" onClose={() => setSuccess(null)}>{success}</Banner>
        )}

        {list.error && (
          <Banner
            tone="error"
            action={
              <Button size="sm" variant="outline" onClick={() => void list.reload()}>
                Try again
              </Button>
            }
          >
            {list.error}
          </Banner>
        )}

        {/* Students list (dimmed while the next page loads) */}
        <Card className="overflow-hidden">
          <TableFade busy={list.busy} empty={paginatedStudents.length === 0}>
          <CardContent className="p-0 sm:p-0">
            {/* Phones: two-line rows; a tap opens the details and actions */}
            <ul className="lg:hidden divide-y divide-zinc-800">
              {paginatedStudents.map((s: any) => (
                <TapRow
                  key={s.id}
                  head={<StudentHead s={s} />}
                  details={() => (
                    <div className="space-y-3 px-4 pb-4">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl bg-zinc-950 px-4 py-3 text-xs font-medium text-zinc-300">
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <Mail className="h-3.5 w-3.5 shrink-0 text-orange-500" aria-hidden="true" />
                          <span className="truncate">{s.profile.email}</span>
                        </span>
                        {s.profile.phone && (
                          <span className="inline-flex items-center gap-1.5 tabular-nums">
                            <Phone className="h-3.5 w-3.5 text-orange-500" aria-hidden="true" />
                            {s.profile.phone}
                          </span>
                        )}
                      </div>
                      {renderDetails(s)}
                    </div>
                  )}
                />
              ))}
            </ul>

            {/* Tablet and up: table */}
            <div className={`hidden lg:block ${dt.wrap}`}>
              <table className={dt.table}>
                <thead>
                  <tr>
                    <th className={dt.th}>Student</th>
                    <th className={dt.th}>Class</th>
                    <th className={dt.th}>Contact</th>
                    <th className={dt.th}>Status</th>
                    <th className={dt.thRight}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedStudents.map((s: any) => (
                    <TapTableRow
                      key={s.id}
                      colSpan={5}
                      details={() => renderDetails(s)}
                      cells={(isExpanded, toggle) => (
                        <>
                          <td className={dt.td}>
                            <PersonCell
                              name={s.profile.name}
                              chip={s.studentRoll ? <span className={`shrink-0 ${dt.chip}`}>{s.studentRoll}</span> : undefined}
                            />
                          </td>
                          <td className={`${dt.td} text-[13px] font-medium`}>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {s.year ? (
                                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${yearColorOf(s.year)?.pill ?? ""}`}>
                                  {ordinal(s.year)} Year
                                </span>
                              ) : null}
                              <span className="whitespace-nowrap">
                                {[getDepartmentCode(s.department) || s.department, s.section ? `Sec ${s.section}` : null]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </div>
                            {s.hostelBlock && (
                              <div className="mt-0.5 text-zinc-400">
                                {s.hostelBlock}
                                {s.roomNumber ? ` · Room ${s.roomNumber}` : ""}
                              </div>
                            )}
                          </td>
                          <td className={`${dt.td} text-[13px] font-medium`}>
                            <div className="max-w-[16rem] truncate whitespace-nowrap" title={s.profile.email}>{s.profile.email}</div>
                            {s.profile.phone && <div className="mt-0.5 tabular-nums text-zinc-400">{s.profile.phone}</div>}
                          </td>
                          <td className={dt.td}>
                            <Badge variant={s.profile.active ? "success" : "danger"}>
                              {s.profile.active ? "Active" : "Disabled"}
                            </Badge>
                          </td>
                          <td className={dt.tdActions} onClick={(e) => e.stopPropagation()}>
                            <RowActions>
                              <IconAction label="History" icon={<History />} href={`/warden/students/${s.profile.id}`} />
                              <IconAction label="Edit Details" icon={<PencilLine />} tone="coral" onClick={() => handleOpenEdit(s)} />
                              <IconAction
                                label={isExpanded ? "Collapse details" : "View full details"}
                                icon={<ChevronDown className={isExpanded ? "rotate-180" : ""} />}
                                active={isExpanded}
                                onClick={toggle}
                              />
                            </RowActions>
                          </td>
                        </>
                      )}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            {total === 0 && !list.error && (
              <EmptyState
                icon={<Users className="h-8 w-8" />}
                title="No students found"
                description={search ? "Try adjusting your search filter." : "You do not currently have any assigned students."}
              />
            )}
          </CardContent>
          </TableFade>
        </Card>

        <PagerBar
          page={currentPage}
          pageSize={pageSize}
          total={total}
          onPageChange={setCurrentPage}
          itemLabel="students"
        />
      </div>

      {/* Edit Student: the shared window, showing what a warden may change */}
      <UserEditModal
        user={editingUser}
        onClose={() => {
          setEditingUser(null);
          // Saved while it was open: the list is fetched again now (nothing moves behind the open window)
          if (savedWhileOpen.current) {
            savedWhileOpen.current = false;
            void list.reloadAll();
            refreshStore(true);
          }
        }}
        onSaved={(message) => {
          showToast({ id: "user-edit", message, tone: "success", durationMs: 4000 });
          savedWhileOpen.current = true;
        }}
        faculty={[]}
        wardens={wardens}
        gates={[]}
        canSetPassword
        viewer={{ role: user.role, profileId: user.profileId, email: user.email }}
      />
      {/* Batch Grant Modal */}
      <Modal
        open={showBatchModal}
        onClose={() => !batchLoading && setShowBatchModal(false)}
        title={`Grant Pass (${selectedStudents.size} Students)`}
        className="max-w-md"
      >
        <form onSubmit={handleBatchGrant} className="space-y-4">
          {batchError && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
              <AlertTriangle className="h-4 w-4 flex-shrink-0" />
              <span>{batchError}</span>
            </div>
          )}

          <Select label="Pass Type" name="type" required className="h-12">
            <option value="EXIT">Exit Pass</option>
            <option value="ENTRY">Entry Pass</option>
          </Select>

          <Input label="Purpose" name="purpose" required placeholder="E.g., Medical visit, Family event" />

          <Input label="Destination" name="destination" placeholder="Optional" />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Expected Exit" name="expectedExit" type="datetime-local" className="[color-scheme:light]" />
            <Input label="Expected Return" name="expectedReturn" type="datetime-local" className="[color-scheme:light]" />
          </div>

          <Input label="Contact Number" name="contactNumber" required placeholder="10-digit number" />

          <Input label="Remarks" name="remarks" placeholder="Optional notes" />

          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowBatchModal(false)}
              className="w-full sm:flex-1"
              disabled={batchLoading}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="w-full sm:flex-1"
              disabled={batchLoading}
            >
              {batchLoading ? "Granting..." : "Grant Pass"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
