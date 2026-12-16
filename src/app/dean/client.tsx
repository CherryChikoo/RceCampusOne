"use client";

import { SlideTabs } from "@/components/ui/slide-tabs";
import { useWarmMentorRequests } from "@/components/requests/mentor-request-card";
import { useState } from "react";
import Link from "next/link";
import { StatGroup, StatCard, StatusBadge, Modal, EmptyState } from "@/components/ui/primitives";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";
import { getDepartmentCode, DEPARTMENTS } from "@/lib/constants";
import {
  Users,
  CheckCircle2,
  XCircle,
  ClipboardCheck,
  ShieldAlert,
  ArrowRight,
  GraduationCap,
  Briefcase,
  Shield,
  History,
  Building2,
  Clock,
  DoorOpen,
  MapPin,
} from "lucide-react";
import { useAppStore } from "@/stores/app-store";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { RequestList, RequestPopup, RequestRow } from "@/components/requests/request-row";
import { GreetingHero } from "@/components/dashboard/greeting-hero";

interface Props {
  user?: { name: string; email: string; role: string; profileId: string };
}

export function DeanDashboardClient({ user, title }: Props & { title?: string }) {
  // Passes opens at once: its list is loaded quietly while this screen shows
  useWarmMentorRequests();
  const [selectedActivity, setSelectedActivity] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");

  const [activityCategory, setActivityCategory] = useState<"ALL" | "FACULTY" | "STUDENTS">("ALL");

  const isReady = useStoreReady();
  const dashboardData = useAppStore((s) => s.data.dashboard);
  const requests = useAppStore((s) => s.data.requests);
  const facultyDeptCountsData = useAppStore((s) => s.data.facultyDeptCounts) as Record<string, number> | undefined;
  // Students per department (counted on the server; the list itself is paged)
  const studentDeptCountsData = useAppStore((s) => s.data.studentDeptCounts) as Record<string, number> | undefined;
  const rawStudentPasses = useAppStore((s) => s.data.recentStudentPasses) || dashboardData?.recentStudentPasses || [];

  // Faculty per department (counted on the server; the directory itself is paged)
  const deptFacultyCounts: Record<string, number> = facultyDeptCountsData ?? {};

  // Student count by department
  const deptStudentCounts: Record<string, number> = studentDeptCountsData ?? {};

  if (!isReady || dashboardData === undefined) {
    return <DashboardSkeleton />;
  }

  const faculty = dashboardData?.faculty || {
    department: "All Departments",
    designation: "Dean",
  };

  const stats = dashboardData?.stats || {
    totalFaculty: 0,
    totalHODs: 0,
    totalStudents: 0,
    approvedToday: 0,
    rejectedToday: 0,
    exitsToday: 0,
    entriesToday: 0,
    pendingFacultyPasses: 0,
  };

  const rawFacultyPasses = requests || dashboardData?.recentActivity || [];

  // Combined passes with kind indicator
  const combinedActivity: any[] = [];
  if (activityCategory === "ALL" || activityCategory === "FACULTY") {
    rawFacultyPasses.forEach((p: any) => combinedActivity.push({ ...p, kind: "FACULTY" }));
  }
  if (activityCategory === "ALL" || activityCategory === "STUDENTS") {
    rawStudentPasses.forEach((p: any) => combinedActivity.push({ ...p, kind: "STUDENT" }));
  }

  combinedActivity.sort(
    (a: any, b: any) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  const filteredActivity = combinedActivity
    .filter((item: any) => {
      if (activeTab === "ALL") return true;
      if (activeTab === "PENDING") return item.status === "PENDING";
      if (activeTab === "APPROVED")
        return (
          item.status === "APPROVED" ||
          item.status === "COMPLETED" ||
          item.status === "EXITED"
        );
      if (activeTab === "REJECTED") return item.status === "REJECTED";
      return true;
    })
    .slice(0, 5);

  // The greeting shows the full name (with any title, e.g. "Dr.")
  const firstName = user?.name?.trim() || title || "Dean";
  const hour = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const todayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).format(new Date());

  const segBtn = (active: boolean) =>
    `inline-flex h-9 items-center gap-1.5 text-sm font-semibold px-3.5 rounded-full transition-colors whitespace-nowrap ${
      active ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" : "text-zinc-400 hover:text-zinc-100"
    }`;

  const quickLinks = [
    { href: "/dean/requests", label: "Faculty Passes", hint: "Review and authorize campus faculty gate pass requests", icon: <ClipboardCheck className="h-4 w-4" /> },
    { href: "/dean/students", label: "All Students", hint: "Campus-wide student registry, cohorts & hostel details", icon: <GraduationCap className="h-4 w-4" /> },
    { href: "/dean/hods", label: "All HODs", hint: "Heads of department directory and leadership records", icon: <Shield className="h-4 w-4" /> },
    { href: "/dean/faculty", label: "Faculty Directory", hint: "Campus-wide faculty directory across all academic departments", icon: <Users className="h-4 w-4" /> },
    { href: "/dean/activity", label: "Activity Logs", hint: "Track faculty pass approvals and recorded gate movements", icon: <History className="h-4 w-4" /> },
  ];

  return (
    <>
      <div className="mx-auto max-w-7xl space-y-6 lg:space-y-8">
        {/* Greeting */}
        <GreetingHero
          name={firstName}
          actions={[
            { href: "/dean/requests", label: "Faculty Passes", icon: ClipboardCheck, primary: true },
          ]}
        />

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 lg:gap-6">
          {/* Left: stats + recent passes */}
          <div className="xl:col-span-2 space-y-4 lg:space-y-6 min-w-0">
            <StatGroup title="Faculty passes" gridClassName="sm:grid-cols-3">
              <StatCard title="Pending" value={stats.pendingFacultyPasses} icon={<ClipboardCheck />} description="Awaiting Dean review" />
              <StatCard
                title="Approved Today"
                value={stats.approvedToday}
                icon={<CheckCircle2 />}
                description="Your faculty passes approved today"
              />
              <StatCard
                title="Rejected Today"
                value={stats.rejectedToday}
                icon={<XCircle />}
                description="Your faculty passes rejected today"
              />
            </StatGroup>
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 lg:gap-4">
              <StatGroup title="Gate today" className="lg:col-span-2">
                <StatCard title="Faculty Exits" value={stats.exitsToday} icon={<DoorOpen />} description="Exits on passes sent to you" />
                <StatCard title="Faculty Entries" value={stats.entriesToday} icon={<MapPin />} description="Returns on passes sent to you" />
              </StatGroup>
              <StatGroup title="People" className="lg:col-span-3" gridClassName="sm:grid-cols-3">
                <StatCard title="Faculty" value={stats.totalFaculty} icon={<Briefcase />} description="Active teaching faculty" />
                <StatCard title="HODs" value={stats.totalHODs} icon={<Shield />} description="Department heads" />
                <StatCard title="Students" value={stats.totalStudents} icon={<GraduationCap />} description="Campus enrolled" />
              </StatGroup>
            </div>

            {/* Recent gate passes */}
            <Card>
              <CardHeader className="pb-2 sm:pb-2">
                <div className="min-w-0">
                  <CardTitle className="font-medium">Recent Gate Passes</CardTitle>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {/* Category Filter: All / Faculty / Students */}
<div className="max-w-full overflow-x-auto scrollbar-none">
                    <SlideTabs
                      label="Filter by requester"
                      value={activityCategory}
                      onChange={setActivityCategory}
                      className="w-[300px]"
                      options={[
                        { id: "ALL", label: "All" },
                        { id: "FACULTY", label: "Faculty", pill: "from-[#5b8cff] to-[#2f5bd8] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(47,91,216,0.7)]" },
                        { id: "STUDENTS", label: "Students" },
                      ]}
                    />
</div>

                  {/* Status Tabs */}
<div className="max-w-full overflow-x-auto scrollbar-none">
                    <SlideTabs
                      label="Filter by status"
                      value={activeTab}
                      onChange={setActiveTab}
                      className="w-[440px]"
                      options={[
                        { id: "ALL", label: "All" },
                        { id: "PENDING", label: "Pending" },
                        { id: "APPROVED", label: "Approved" },
                        { id: "REJECTED", label: "Rejected" },
                      ]}
                    />
</div>
                </div>
              </CardHeader>
              <CardContent className="pt-2 sm:pt-2">
                {filteredActivity.length === 0 ? (
                  <EmptyState icon={<History />} title="No pass activity" description="Nothing matches the selected filter. Try another filter or day." />
                ) : (
                  <RequestList flat key={`${activityCategory}-${activeTab}`} className="animate-fade-in">
                    {filteredActivity.map((item: any) => (
                      <RequestRow key={item.id} req={item} onOpen={setSelectedActivity} />
                    ))}
                  </RequestList>
                )}
                <Link
                  href="/dean/activity"
                  className="mt-3 inline-flex h-11 items-center gap-1.5 rounded-full border border-orange-500/25 bg-white px-4 text-sm font-semibold text-[#b4412c] transition-colors hover:bg-orange-500/[0.06]"
                >
                  View all activity <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          </div>

          {/* Right: faculty passes (feature card) + quick links */}
          <div className="space-y-4 lg:space-y-6 min-w-0">
            <div
              className="relative overflow-hidden rounded-3xl border border-orange-500/20 p-5 sm:p-6 shadow-card"
              style={{ background: "linear-gradient(160deg, #fff3f0 0%, #ffe1d9 55%, #ffd2c7 100%)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-medium text-zinc-100">Faculty Passes</h2>
                <span className="shrink-0 rounded-full bg-white/80 px-3 py-1 text-xs font-medium text-zinc-300 border border-white">
                  {stats.pendingFacultyPasses} pending
                </span>
              </div>
              {stats.pendingFacultyPasses > 0 ? (
                <>
                  <p className="mt-3 text-sm font-medium text-zinc-200">
                    {stats.pendingFacultyPasses} Faculty Pass Request{stats.pendingFacultyPasses > 1 ? "s" : ""} Pending Approval
                  </p>
                  <p className="mt-1 text-sm text-zinc-300 leading-relaxed">
                    Faculty members from academic departments are awaiting Dean review.
                  </p>
                </>
              ) : (
                <p className="mt-3 text-sm text-zinc-300 leading-relaxed">
                  Review and authorize campus faculty gate pass requests
                </p>
              )}
              <Link
                href="/dean/requests"
                className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-zinc-100 text-sm font-medium text-zinc-900 hover:bg-zinc-200 transition-colors"
              >
                {stats.pendingFacultyPasses > 0 ? "Review Now" : "Faculty Passes"}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <Card>
              <CardContent className="p-5 sm:p-6 space-y-3">
                <h2 className="text-base font-medium text-zinc-100">Quick links</h2>
                {quickLinks.map((l) => (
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

        {/* Departments: people in each, at a glance */}
        <section className="glass-card rounded-3xl p-4 sm:p-6">
          <h2 className="flex items-center gap-2.5 text-lg font-semibold text-zinc-100">
            <span className="icon-tile flex h-9 w-9 items-center justify-center rounded-xl">
              <Building2 className="h-4 w-4" aria-hidden="true" />
            </span>
            Departments
          </h2>
          <ul className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {DEPARTMENTS.map((dept) => {
              const facCount = deptFacultyCounts[dept.name] || deptFacultyCounts[dept.code] || 0;
              const stuCount = deptStudentCounts[dept.name] || deptStudentCounts[dept.code] || 0;
              return (
                <li key={dept.code} className="min-w-0 rounded-2xl border border-orange-500/15 bg-white p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                  <div className="flex items-start gap-2.5">
                    <span className="shrink-0 rounded-lg bg-orange-500/10 px-2 py-0.5 text-xs font-bold text-[#b4412c]">{dept.code}</span>
                    <span className="min-w-0 text-[13px] font-semibold leading-snug text-zinc-100">{dept.name}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <span className="rounded-xl bg-zinc-950 px-3 py-2">
                      <span className="block text-lg font-semibold leading-none tabular-nums text-zinc-100">{facCount}</span>
                      <span className="mt-1 block text-xs font-medium text-zinc-500">Faculty</span>
                    </span>
                    <span className="rounded-xl bg-zinc-950 px-3 py-2">
                      <span className="block text-lg font-semibold leading-none tabular-nums text-zinc-100">{stuCount}</span>
                      <span className="mt-1 block text-xs font-medium text-zinc-500">Students</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* The pass in full */}
      <RequestPopup req={selectedActivity} onClose={() => setSelectedActivity(null)} />
    </>
  );
}
