"use client";

import { SlideTabs } from "@/components/ui/slide-tabs";
import { PassFullDetails } from "@/components/passes/pass-full-details";
import { StatGroup, StatCard, StatusBadge } from "@/components/ui/primitives";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/utils";
import { Users, Clock, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, Hourglass, LogIn, LogOut, QrCode } from "lucide-react";
import { isAwayOnLeave } from "@/app/faculty/apply/parts";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { prefetchLiveQr } from "@/lib/passes/live-qr-prefetch";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import Link from "next/link";
import { Modal } from "@/components/ui/primitives";
import { useState } from "react";
import { useAppStore } from "@/stores/app-store";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { useStoreReady } from "@/components/providers/store-hydrator";
import { GreetingHero } from "@/components/dashboard/greeting-hero";
import { useWarmMentorRequests } from "@/components/requests/mentor-request-card";

/**
 * Phones: the four counts in ONE card, 2 × 2 with thin dividers (icon, number, label) — the separate
 * tall cards with their own headings took a whole screen. Tablets and laptops keep the stat cards.
 */
function PhoneStats({ items }: { items: { label: string; value: number; icon: React.ReactNode; sub?: string }[] }) {
  const t = useT();
  return (
    <section aria-label={t("Overview")} className="glass-card rounded-3xl p-1 sm:hidden">
      <div className="grid grid-cols-2">
        {items.map((it, i) => {
          const zero = it.value === 0;
          return (
            <div
              key={it.label}
              className={cn(
                "flex min-w-0 items-center gap-2.5 px-3 py-3.5",
                i % 2 === 0 && "border-r border-orange-500/10",
                i < 2 && "border-b border-orange-500/10"
              )}
            >
              <span
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#ff7a66] via-[#f4503c] to-[#d6331f] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_18px_-10px_rgba(232,73,46,0.55)] [&>svg]:h-[18px] [&>svg]:w-[18px]",
                  zero && "opacity-45 saturate-[0.85]"
                )}
                aria-hidden="true"
              >
                {it.icon}
              </span>
              <span className="min-w-0">
                <span className={cn("stat-number block text-[26px] font-normal leading-none tabular-nums", zero ? "text-zinc-500" : "text-zinc-100")}>{it.value}</span>
                {/* Wraps to a second line rather than being cut ("Approved today" on a 360px phone) */}
                <span className="mt-1 block break-words text-[13px] font-medium leading-tight text-zinc-400">{t(it.label)}</span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

interface Props {
  user: { name: string; email: string; role: string; profileId: string };
}

export function FacultyDashboardClient({ user }: Props) {
  const t = useT();
  // Requests opens instantly: its list is loaded quietly while this screen shows
  useWarmMentorRequests();
  const [selectedActivity, setSelectedActivity] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<"ALL" | "PENDING" | "ACCEPTED" | "REJECTED">("ALL");
  
  const isReady = useStoreReady();
  const dashboardData = useAppStore((s) => s.data.dashboard);
  const myPasses = useAppStore((s) => s.data.myPasses) as any[] | undefined;

  if (!isReady || dashboardData === undefined) {
    return <DashboardSkeleton />;
  }

  if (!dashboardData) {
    return (
        <p className="text-zinc-500">Faculty record not found.</p>
    );
  }

  const { faculty, stats, recentActivity } = dashboardData;

  const filteredActivity = recentActivity?.filter((item: any) => {
    if (activeTab === "ALL") return true;
    if (activeTab === "PENDING") return item.status === "PENDING";
    if (activeTab === "ACCEPTED") return item.status === "APPROVED" || item.status === "COMPLETED" || item.status === "EXITED";
    if (activeTab === "REJECTED") return item.status === "REJECTED";
    return true;
  }).slice(0, 10) || [];

  // The faculty member's own pass right now (for the feature card)
  const passes: any[] = myPasses || [];
  const pendingPass = passes.find((p) => p.status === "PENDING");
  const approvedPass = passes.find(
    (p) => p.status === "APPROVED" && p.qr?.active && (!p.qr?.expiresAt || new Date(p.qr.expiresAt) > new Date())
  );
  // Out on an exit pass: the same QR is scanned again at the gate for the return
  const outPass = passes.find(
    (p) => p.status === "EXITED" && p.type !== "ENTRY" && !(p.movements ?? []).some((m: any) => m.type === "ENTRY")
  );
  // The greeting shows the full name (with any title, e.g. "Dr.")
  const firstName = user.name?.trim() || "";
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
            { href: "/faculty/requests", label: "Requests", icon: ClipboardCheck, primary: true },
          ]}
        />

        {/* My pass, one tap away: ready (QR), out (return QR) or waiting — straight to the pass screen */}
        {(outPass || approvedPass || pendingPass) && (() => {
          const p = outPass ?? approvedPass ?? pendingPass;
          // On leave at home: no QR to show (it opens on the pass screen after "I came to college")
          const away = !outPass && !!approvedPass && isAwayOnLeave(approvedPass);
          const ready = !away && !!(outPass || approvedPass);
          const when = [t(facultyRequestTypeLabel(p.requestType) || "Pass"), facultyWindowText(p)].filter(Boolean).join(" · ");
          return (
            <Link
              href="/faculty/apply"
              // The QR is asked for the moment the finger touches the bar (ready when the pass screen opens)
              onPointerDown={() => {
                if (ready) prefetchLiveQr(p.id);
              }}
              className={cn(
                "flex min-h-[76px] items-center gap-3.5 rounded-3xl p-3.5 pr-4 text-white transition-[filter,transform] active:scale-[0.99] sm:p-4",
                away
                  ? "bg-gradient-to-b from-[#34446e] to-[#1d2747] shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_14px_28px_-16px_rgba(29,39,71,0.9)] hover:brightness-110"
                  : ready
                  ? "bg-gradient-to-b from-emerald-500 to-emerald-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_14px_28px_-16px_rgba(4,120,87,0.9)] hover:brightness-105"
                  : "bg-gradient-to-b from-amber-500 to-amber-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_14px_28px_-16px_rgba(180,83,9,0.9)] hover:brightness-105"
              )}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/20">
                {away ? <CalendarDays className="h-6 w-6" aria-hidden="true" /> : ready ? <QrCode className="h-6 w-6" aria-hidden="true" /> : <Hourglass className="h-6 w-6" aria-hidden="true" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-bold leading-snug">{outPass ? t("Show return QR") : away ? t("On leave") : approvedPass ? t("Show my QR pass") : t("Waiting for approval")}</span>
                <span className="block truncate text-[14px] font-medium text-white/90">{when}</span>
              </span>
              <ChevronRight className="h-6 w-6 shrink-0" aria-hidden="true" />
            </Link>
          );
        })()}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 lg:gap-6">
          {/* Left: stats + students */}
          <div className="xl:col-span-2 space-y-4 lg:space-y-6 min-w-0">
            <PhoneStats
              items={[
                { label: "My Students", value: stats.totalStudents, icon: <Users /> },
                { label: "Approved today", value: stats.approvedToday, icon: <CheckCircle2 /> },
                { label: "Exits today", value: stats.exitsToday, icon: <LogOut /> },
                { label: "Entries today", value: stats.entriesToday, icon: <LogIn /> },
              ]}
            />
            <div className="hidden grid-cols-1 gap-6 sm:grid lg:grid-cols-4 lg:gap-4">
              <StatGroup title="Your students" gridClassName="grid-cols-1">
                <StatCard title="My Students" value={stats.totalStudents} icon={<Users />} description="Assigned to you" />
              </StatGroup>
              <StatGroup title="Today" className="lg:col-span-3" gridClassName="sm:grid-cols-3">
                <StatCard
                  title="Approved"
                  className="col-span-2 sm:col-span-1"
                  value={stats.approvedToday}
                  icon={<CheckCircle2 />}
                  description={`${stats.rejectedToday} rejected today`}
                />
                <StatCard title="Exits" value={stats.exitsToday} icon={<LogOut />} description="Gate scans" />
                <StatCard title="Entries" value={stats.entriesToday} icon={<LogIn />} description="Gate scans" />
              </StatGroup>
            </div>

            <Card>
              <CardHeader className="pb-2 sm:pb-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <CardTitle className="font-medium">My students&apos; recent passes</CardTitle>
<div className="min-w-0">
                    <SlideTabs
                      label="Filter requests"
                      value={activeTab}
                      onChange={setActiveTab}
                      // Phones: the card's full width (a fixed 440px was cut at the edge)
                      className="w-full sm:w-[440px]"
                      options={[
                        { id: "ALL", label: "All" },
                        { id: "PENDING", label: "Pending" },
                        { id: "ACCEPTED", label: "Approved" },
                        { id: "REJECTED", label: "Rejected" },
                      ]}
                    />
</div>
                </div>
              </CardHeader>
              <CardContent className="pt-2 sm:pt-2">
                {filteredActivity.length === 0 ? (
                  <p className="text-center text-sm text-zinc-500 py-10">
                    No {activeTab === "ALL" ? "recent" : activeTab === "ACCEPTED" ? "approved" : activeTab.toLowerCase()} passes.
                  </p>
                ) : (
                  <ul key={activeTab} className="divide-y divide-zinc-800/70 animate-fade-in">
                    {filteredActivity.map((item: any) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedActivity(item)}
                          className="w-full flex items-center gap-3 sm:gap-4 py-3 text-left rounded-2xl px-2 -mx-2 hover:bg-zinc-950 transition-colors"
                        >
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-orange-400 font-semibold">
                            {(item.student?.profile?.name || "S").charAt(0).toUpperCase()}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm font-medium text-zinc-100 truncate">
                              {item.student?.profile?.name || "Student"}
                              <span className="text-zinc-500 font-normal"> · {item.student?.studentRoll || ""}</span>
                            </span>
                            <span className="block text-xs text-zinc-500 truncate">{item.purpose}</span>
                          </span>
                          <span className="flex flex-col items-end gap-1 shrink-0">
                            <StatusBadge status={item.status} pass={item} />
                            <span className="text-[11px] text-zinc-500">{formatDateTime(item.createdAt)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right: my gate pass (feature card) + quick links */}
          <div className="space-y-4 lg:space-y-6 min-w-0">
            <div
              className="relative overflow-hidden rounded-3xl border border-orange-500/20 p-5 sm:p-6 shadow-card"
              style={{ background: "linear-gradient(160deg, #fff3f0 0%, #ffe1d9 55%, #ffd2c7 100%)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-medium text-zinc-100">My gate pass</h2>
                <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-medium text-zinc-300 border border-white">
                  {outPass ? "You're out" : pendingPass ? "Pending" : approvedPass ? "Approved" : "No active pass"}
                </span>
              </div>
              <p className="mt-3 text-sm text-zinc-300 leading-relaxed">
                {outPass
                  ? "You're out on your pass. When you come back, show the same QR at the gate so security records your return."
                  : pendingPass
                  ? `Your ${facultyRequestTypeLabel(pendingPass.requestType) || "pass"} request is waiting for approval.`
                  : approvedPass
                  ? "Your pass is approved. Open it and show the QR code at the gate."
                  : "Need to step out? Request a pass. Your HOD or Dean approves it, and the QR is ready for the gate."}
              </p>
              <Link
                href="/faculty/apply"
                className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-zinc-100 text-sm font-medium text-zinc-900 hover:bg-zinc-200 transition-colors"
              >
                {approvedPass || outPass ? <QrCode className="h-4 w-4" /> : <ClipboardCheck className="h-4 w-4" />}
                {outPass ? "Show return QR" : approvedPass ? "View my QR pass" : pendingPass ? "View request" : "Apply for a pass"}
              </Link>
            </div>

            <Card>
              <CardContent className="p-5 sm:p-6 space-y-3">
                <h2 className="text-base font-medium text-zinc-100">Quick links</h2>
                {[
                  { href: "/faculty/students", label: "My students", hint: "Profiles and pass history", icon: <Users className="h-4 w-4" /> },
                  { href: "/faculty/activity", label: "Activity", hint: "Your students' passes, by date", icon: <Clock className="h-4 w-4" /> },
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

      {/* Pass details: the same full view as the Passes page (who, pass type, exit / back-in times, request, approvals) */}
      <Modal
        open={!!selectedActivity}
        anchor="top"
        className="max-w-2xl"
        onClose={() => setSelectedActivity(null)}
        title="Pass Details"
      >
        {selectedActivity?.id && <PassFullDetails permissionId={selectedActivity.id} preview={selectedActivity} />}
      </Modal>
    
    </>
  );
}
