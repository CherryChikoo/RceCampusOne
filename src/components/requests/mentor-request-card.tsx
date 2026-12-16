"use client";

import { useEffect, useState } from "react";
import { BedDouble, CalendarDays, Check, CheckCircle2, Inbox, LogIn, LogOut, MapPin, Phone, XCircle, Zap } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/ui/banner";
import { Modal, Textarea, EmptyState } from "@/components/ui/primitives";
import { PagerBar } from "@/components/ui/pager-bar";
import { dt } from "@/components/ui/data-table";
import { callList } from "@/lib/gate-call";
import { prefetchGateData } from "@/lib/gate-cache";
import { usePagedList } from "@/hooks/use-paged-list";
import { useAppStore } from "@/stores/app-store";
import { handleMentorDecision } from "@/server/actions/approvals";
import { formatDate, formatDateTime, formatTime, cn } from "@/lib/utils";
import type { MentorRequestItem } from "@/lib/permissions/mentor-types";
import { IconBadge } from "@/components/ui/icon-badge";

/**
 * Loads the mentor's "To approve" list quietly in the background (from the home
 * screen), so opening Requests shows it at once. Same key as the list itself.
 */
export function useWarmMentorRequests() {
  useEffect(() => {
    const id = setTimeout(() => {
      const params = { view: "DECIDE" as const, who: "ALL", type: "ALL", result: "ALL", date: "", q: "", page: 1 };
      prefetchGateData(`passes|${JSON.stringify(params)}`, () => callList("getPassesFeed", [params], 20_000), ["requests"]);
    }, 800);
    return () => clearTimeout(id);
  }, []);
}

/** What each kind of request is called, with its icon */
export const MENTOR_KIND: Record<MentorRequestItem["kind"], { label: string; Icon: typeof LogOut }> = {
  EXIT: { label: "Going out", Icon: LogOut },
  ENTRY: { label: "Coming in", Icon: LogIn },
  HOSTEL: { label: "To hostel", Icon: BedDouble },
};

/** The coral "Short notice" tag (coming in, asked less than an hour ahead) */
export function ShortNoticeTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-orange-500/40 bg-orange-500/10 px-2.5 py-0.5 text-xs font-bold text-[#b4412c]",
        className
      )}
    >
      <Zap className="h-3.5 w-3.5" aria-hidden="true" />
      Short notice
    </span>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

function whenText(r: MentorRequestItem) {
  const day = formatDate(r.exitDate);
  if (r.kind === "ENTRY") return r.expectedExit ? `${day} · arriving ${formatTime(r.expectedExit)}` : day;
  const out = r.expectedExit ? `${day} · ${formatTime(r.expectedExit)}` : day;
  return r.expectedReturn ? `${out} to ${formatTime(r.expectedReturn)}` : out;
}

function studentLine(r: MentorRequestItem) {
  const s = r.student;
  const parts: string[] = [];
  if (s.year) parts.push(`Year ${s.year}`);
  if (s.section) parts.push(`Sec ${s.section}`);
  if (s.department) parts.push(s.department);
  return parts.join(" · ");
}

function kindOf(r: MentorRequestItem) {
  return MENTOR_KIND[r.kind] ?? MENTOR_KIND.EXIT;
}

/** One request waiting for the mentor: who, what, when, parents to call, then Approve / Reject */
export function MentorRequestCard({
  item,
  busy,
  onApprove,
  onReject,
  compact = false,
}: {
  item: MentorRequestItem;
  busy: boolean;
  onApprove: (item: MentorRequestItem) => void;
  onReject: (item: MentorRequestItem) => void;
  compact?: boolean;
}) {
  const [informed, setInformed] = useState(false);
  const s = item.student;
  const { label, Icon } = kindOf(item);
  return (
    <Card className={cn("overflow-hidden transition-colors", informed && "border-orange-500/40")}>
      <div className={cn("flex flex-col gap-3 px-4 lg:flex-row lg:items-center lg:gap-5 lg:px-5", compact ? "py-3" : "py-3.5")}>
        {/* Who */}
        <div className="flex min-w-0 items-center gap-3 lg:w-[30%] lg:shrink-0">
          <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold tracking-wide">{initials(s.name) || "?"}</span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[15px] font-semibold text-zinc-100">{s.name}</span>
              <span className={cn(dt.chip, "shrink-0")}>{s.roll}</span>
            </div>
            <p className="mt-0.5 truncate text-xs font-medium text-zinc-400">
              {[studentLine(item), s.studentType === "HOSTELLER" ? "Hosteller" : "Day scholar"].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        {/* What, when, why, and the parents to call */}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/10 px-2.5 py-0.5 text-xs font-bold text-[#b4412c]">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </span>
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-zinc-100">
              <CalendarDays className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
              {whenText(item)}
            </span>
            {item.shortNotice && <ShortNoticeTag />}
          </div>
          <p className="truncate text-sm text-zinc-300" title={[item.purpose, item.destination].filter(Boolean).join(" · ")}>
            <span className="font-semibold text-zinc-100">{item.purpose}</span>
            {item.destination && (
              <span className="text-zinc-400">
                {" · "}
                <MapPin className="mb-0.5 inline h-3 w-3" aria-hidden="true" /> {item.destination}
              </span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {s.parents.length === 0 ? (
              <span className="text-xs font-medium text-zinc-500">No parent phone number</span>
            ) : (
              s.parents.map((p, i) => (
                <a
                  key={`${p.phone}-${i}`}
                  href={`tel:${p.phone}`}
                  title={p.name ? `${p.label} · ${p.name}` : p.label}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-orange-500/30 bg-white px-3 text-xs font-semibold text-zinc-100 transition-colors hover:bg-orange-500/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  <Phone className="h-3.5 w-3.5 text-[#d23420]" aria-hidden="true" />
                  {p.label}
                  <span className="tabular-nums text-zinc-400">{p.phone}</span>
                </a>
              ))
            )}
          </div>
        </div>

        {/* Decide: parents informed, then Approve; or Reject */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-3 lg:border-0 lg:pt-0">
          <button
            type="button"
            role="checkbox"
            aria-checked={informed}
            disabled={busy}
            onClick={() => setInformed((v) => !v)}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors disabled:opacity-60",
              informed ? "border-orange-500/50 bg-orange-500/10 text-[#b4412c]" : "border-zinc-700 bg-white text-zinc-300 hover:border-orange-500/40"
            )}
          >
            <span className={cn("flex h-5 w-5 items-center justify-center rounded-md border-2", informed ? "border-[#d23420] bg-[#d23420] text-white" : "border-zinc-600")}>
              {informed && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            </span>
            Parents informed
          </button>
          <Button className="h-10 px-4" disabled={!informed || busy} onClick={() => onApprove(item)}>
            <CheckCircle2 className="h-4 w-4" />
            Approve
          </Button>
          <Button
            variant="outline"
            className="h-10 border-red-500/30 px-3.5 text-red-600 hover:border-red-500/50 hover:bg-red-500/10"
            disabled={busy}
            onClick={() => onReject(item)}
          >
            <XCircle className="h-4 w-4" />
            Reject
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** One decided request, compact: what was decided, when, and what the HOD did */
export function MentorDoneRow({ item }: { item: MentorRequestItem }) {
  const { label, Icon } = kindOf(item);
  const rejected = item.mentorStatus !== "APPROVED";
  const decidedAt = rejected ? item.rejectedAt : item.mentorApprovedAt;
  let hod = "";
  if (!rejected) {
    if (item.status === "APPROVED" || item.status === "COMPLETED" || item.status === "EXITED") hod = "HOD approved";
    else if (item.status === "REJECTED") hod = "HOD rejected";
    else if (item.status === "CANCELLED" || item.status === "EXPIRED") hod = item.status === "CANCELLED" ? "Cancelled" : "Expired";
    else hod = "Waiting for the HOD";
  }
  return (
    <div className={dt.mobileRow}>
      <IconBadge size="sm" className="h-10 w-10 rounded-xl">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </IconBadge>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-words text-[15px] font-semibold text-zinc-100">{item.student.name}</span>
          <span className={dt.chip}>{item.student.roll}</span>
          {item.shortNotice && <ShortNoticeTag />}
        </div>
        <p className="mt-0.5 break-words text-sm text-zinc-400">
          {label} · {whenText(item)}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-zinc-200">
          {rejected ? (
            <span className="inline-flex items-center gap-1 text-red-600">
              <XCircle className="h-4 w-4" aria-hidden="true" />
              You rejected{item.rejectionReason ? `: ${item.rejectionReason}` : ""}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[#b4412c]">
              <Check className="h-4 w-4" aria-hidden="true" />
              You approved · parents informed
            </span>
          )}
          {decidedAt && <span className="font-medium text-zinc-400">{formatDateTime(decidedAt)}</span>}
        </p>
        {hod && <p className="mt-0.5 text-sm font-medium text-zinc-400">{hod}</p>}
      </div>
    </div>
  );
}
