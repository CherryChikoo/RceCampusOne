"use client";
import { MovementDetails } from "@/components/registers/derived-views";

import { useAppStore } from "@/stores/app-store";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { useStoreReady } from "@/components/providers/store-hydrator";

import React, { useState } from "react";
import Link from "next/link";
import { StatCard, StatusBadge, Modal } from "@/components/ui/primitives";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";
import {
  Users,
  GraduationCap,
  BookOpen,
  Shield,
  Clock,
  CheckCircle2,
  XCircle,
  DoorOpen,
  DoorClosed,
  ClipboardList,
  History,
  LogOut,
  Briefcase,
  AlertTriangle,
  Hourglass,
  Ticket,
  UserCheck,
  UserX,
  Home,
  Building2,
  UsersRound,
} from "lucide-react";
import { GreetingHero } from "@/components/dashboard/greeting-hero";

interface Props {
  user: { name: string; email: string; role: string; profileId: string };
}

export function AdminDashboardClient({ user }: Props) {
  const isReady = useStoreReady();
  const dashboardData = useAppStore((s) => s.data.dashboard);
  const [selectedRecord, setSelectedRecord] = useState<any>(null);

  if (!isReady || dashboardData === undefined) {
    return <DashboardSkeleton />;
  }

  const { stats, recentMovements } = dashboardData || { stats: {}, recentMovements: [] };
  const n = (v: unknown) => Number(v ?? 0) || 0;

  // The greeting shows the full name (with any title, e.g. "Dr.")
  const firstName = user.name?.trim() || "Admin";
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const todayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).format(new Date());

  return (
    <>
      <div className="mx-auto max-w-7xl space-y-6 lg:space-y-8">
        {/* Greeting */}
        <GreetingHero
          name={firstName}
          actions={[
            { href: "/admin/activity", label: "Activity Logs", icon: History, primary: true },
            { href: "/admin/users", label: "User Management", icon: UsersRound },
          ]}
        />

        {/* People */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">People</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
            <StatCard
              title="Students"
              href="/admin/users?role=STUDENT"
              value={n(stats.totalStudents)}
              icon={<GraduationCap />}
              description={`${n(stats.boysHostellers)} boys · ${n(stats.ladiesHostellers)} girls · ${n(stats.dayScholars)} day`}
            />
            <StatCard
              title="Faculty"
              href="/admin/users?role=FACULTY"
              value={n(stats.facultyOnly)}
              icon={<BookOpen />}
              description="Teaching staff"
            />
            <StatCard title="Wardens" href="/admin/users?role=WARDEN" value={n(stats.totalWardens)} icon={<Home />} description="Hostel wardens" />
            <StatCard title="Security" href="/admin/users?role=SECURITY" value={n(stats.totalSecurity)} icon={<Shield />} description={`+ ${n(stats.supervisors)} supervisor${n(stats.supervisors) === 1 ? "" : "s"}`} />
            <StatCard title="HODs" href="/admin/users?role=FACULTY_ADMIN" value={n(stats.hods)} icon={<Building2 />} description={`+ ${n(stats.deansDirectors)} Dean / Director`} />
            <StatCard
              title="Disabled"
              href={`/admin/users?role=${(stats as any).disabledRole || "ALL"}&status=DISABLED`}
              value={n(stats.disabledAccounts)}
              icon={<UserX />}
              description="Can't sign in"
            />
          </div>
        </section>

        {/* Right now: who is out, waiting or late */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">Right now</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
            <StatCard
              title="Students out"
              href="/admin/users?role=STUDENT&status=OUT"
              value={n(stats.studentsOut)}
              icon={<LogOut />}
              description={`${n(stats.hostellersOut)} hostellers · ${n(stats.dayScholarsOut)} day scholars`}
            />
            <StatCard title="Faculty out" href="/admin/users?role=FACULTY&status=OUT" value={n(stats.facultyOut)} icon={<Briefcase />} description="On an exit pass" />
            <StatCard title="Visitors inside" value={n(stats.visitorsInside)} icon={<Users />} description="Not checked out" />
            <StatCard
              title="Overdue"
              value={n(stats.overdue)}
              icon={<AlertTriangle />}
              description="Past their return time"
              className={n(stats.overdue) > 0 ? "border-red-500/40 bg-red-500/5" : undefined}
            />
            <StatCard
              title="Pending requests"
              value={n(stats.pending)}
              icon={<Hourglass />}
              description="Waiting for approval"
              className={n(stats.pending) > 0 ? "border-amber-500/40" : undefined}
            />
            <StatCard title="Unused passes" value={n(stats.approvedUnused)} icon={<Ticket />} description="Approved, not scanned" />
          </div>
        </section>

        {/* Today */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">Today</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <StatCard title="Requests" value={n(stats.requestsToday)} icon={<ClipboardList />} description="Pass requests made" />
            <StatCard title="Approved" value={n(stats.approvedToday)} icon={<CheckCircle2 />} description="Passes approved" />
            <StatCard title="Rejected" value={n(stats.rejectedToday)} icon={<XCircle />} description="Requests rejected" />
            <StatCard title="Gate exits" value={n(stats.exitToday)} icon={<DoorOpen />} description="Scanned out" />
            <StatCard title="Gate entries" value={n(stats.entryToday)} icon={<DoorClosed />} description="Scanned in" />
            <StatCard title="Visitor visits" value={n(stats.outsidersCount)} icon={<Users />} description="Registered today" />
            <StatCard title="Register entries" value={n(stats.registerToday)} icon={<BookOpen />} description="All gate registers" />
            <StatCard
              title="Attendance"
              value={`${n(stats.attendanceMarked)} / ${n(stats.activeSecurity)}`}
              icon={<UserCheck />}
              description={n(stats.attendanceMarked) < n(stats.activeSecurity) ? "Security · not all marked" : "Security · all marked"}
            />
          </div>
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 lg:gap-6">
          {/* Live movement feed */}
          <Card className="xl:col-span-2 self-start">
            <CardHeader className="pb-2 sm:pb-2">
              <CardTitle className="font-medium">Live Movement Feed</CardTitle>
            </CardHeader>
            <CardContent className="pt-2 sm:pt-2">
              {recentMovements.length === 0 ? (
                <div className="flex flex-col items-center py-12 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-950 text-zinc-500">
                    <Clock className="h-5 w-5" />
                  </span>
                  <p className="mt-3 text-sm text-zinc-500">No movements recorded today.</p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {recentMovements.map((mov: any) => {
                    const out = mov.type === "EXIT";
                    return (
                      <li key={mov.id}>
                        {/* One premium card per scan: gradient door tile, name + roll chip, gate, then Out / In and the time */}
                        <button
                          type="button"
                          onClick={() => setSelectedRecord(mov)}
                          className="group flex w-full items-center gap-3 rounded-2xl border border-zinc-800/80 bg-white px-3 py-3 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-[border-color,box-shadow,transform] duration-200 hover:border-orange-500/30 hover:shadow-[0_12px_26px_-18px_rgba(207,62,37,0.45)] active:scale-[0.995] sm:gap-4 sm:px-4"
                        >
                          <span
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white ${
                              out
                                ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[0_8px_16px_-10px_rgba(210,52,32,0.75)]"
                                : "bg-gradient-to-b from-[#34d399] to-[#059669] shadow-[0_8px_16px_-10px_rgba(5,150,105,0.7)]"
                            }`}
                          >
                            {out ? <DoorOpen className="h-[18px] w-[18px]" /> : <DoorClosed className="h-[18px] w-[18px]" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-sm font-semibold text-zinc-100">{mov.student?.profile?.name || "Unknown person"}</span>
                              {mov.student?.studentRoll && (
                                <span className="hidden shrink-0 rounded-md bg-orange-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#b4412c] ring-1 ring-inset ring-orange-200 sm:inline">
                                  {mov.student.studentRoll}
                                </span>
                              )}
                              {mov.student?.isFaculty && (
                                <span className="shrink-0 rounded-full bg-[#2f5bd8]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#2f5bd8]">Faculty</span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-xs font-medium text-zinc-500">
                              {mov.student?.studentRoll && <span className="sm:hidden">{mov.student.studentRoll} · </span>}
                              {mov.gate?.name || "—"}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <StatusBadge status={mov.type} />
                            <span className="text-[11px] font-medium tabular-nums text-zinc-500">{formatDateTime(mov.createdAt)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Right: feature card + quick links */}
          <div className="space-y-4 lg:space-y-6 min-w-0">
            <div
              className="relative overflow-hidden rounded-3xl border border-orange-500/20 p-5 sm:p-6 shadow-card"
              style={{ background: "linear-gradient(160deg, #fff3f0 0%, #ffe1d9 55%, #ffd2c7 100%)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-medium text-zinc-100">At the gates today</h2>
                <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-medium text-zinc-300 border border-white">
                  {Number(stats.entryToday || 0) + Number(stats.exitToday || 0)} scans
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-white/70 border border-white px-4 py-3">
                  <p className="text-xs text-zinc-400">Entries</p>
                  <p className="mt-1 text-3xl font-light tracking-tight text-zinc-100">{stats.entryToday ?? 0}</p>
                </div>
                <div className="rounded-2xl bg-white/70 border border-white px-4 py-3">
                  <p className="text-xs text-zinc-400">Exits</p>
                  <p className="mt-1 text-3xl font-light tracking-tight text-zinc-100">{stats.exitToday ?? 0}</p>
                </div>
              </div>
              <Link
                href="/admin/activity"
                className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-zinc-100 text-sm font-medium text-zinc-900 hover:bg-zinc-200 transition-colors"
              >
                <History className="h-4 w-4" />
                Open activity log
              </Link>
            </div>

            <Card>
              <CardContent className="p-5 sm:p-6 space-y-3">
                <h2 className="text-base font-medium text-zinc-100">Quick links</h2>
                {[
                  { href: "/admin/users", label: "Users", hint: "Create and manage user accounts", icon: <Users className="h-4 w-4" /> },
                  { href: "/admin/activity", label: "Activity", hint: "Entries, exits and visitors by date", icon: <History className="h-4 w-4" /> },
                  { href: "/admin/gates", label: "Gates", hint: "Add, edit and switch gates on or off", icon: <DoorOpen className="h-4 w-4" /> },
                  { href: "/admin/registers", label: "Registers", hint: "Gate registers and records", icon: <ClipboardList className="h-4 w-4" /> },
                ].map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    className="flex items-center gap-3 rounded-2xl border border-zinc-800 px-3 py-3 hover:bg-zinc-950 transition-colors"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-zinc-400">{l.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-zinc-100">{l.label}</span>
                      <span className="block text-xs text-zinc-500 truncate">{l.hint}</span>
                    </span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* Record Details Modal */}
      <Modal open={!!selectedRecord} onClose={() => setSelectedRecord(null)} title="Movement Details" className="max-w-xl">
        {selectedRecord && <MovementDetails id={selectedRecord.id} />}
      </Modal>
    </>
  );
}
