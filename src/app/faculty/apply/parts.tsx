import type { ReactNode } from "react";
import { cn, formatDate } from "@/lib/utils";

export type FacultyApproverOptions = {
  canChoose: boolean;
  hod: { id: string; name: string } | null;
  dean: { id: string; name: string } | null;
  principal?: { id: string; name: string } | null;
};

/** Out on an exit pass with no return recorded yet: the same QR is scanned again to come back. */
export function isOutOnPass(p: any): boolean {
  return p?.status === "EXITED" && p?.type !== "ENTRY" && !(p?.movements ?? []).some((m: any) => m.type === "ENTRY");
}

/**
 * On leave and not in college: an approved Full / Multiple-Day CL not used at the gate, and they have
 * not said they came in (Came to college → "VISIT", or were in college when it began → "IN_COLLEGE").
 * No QR is shown for it: it opens only after "I came to college", for the exit scan.
 */
export function isAwayOnLeave(p: any): boolean {
  return (
    p?.status === "APPROVED" &&
    p?.type !== "ENTRY" &&
    (p?.requestType === "FULL_DAY_CL" || p?.requestType === "MULTI_DAY_CL") &&
    !(p?.movements ?? []).length &&
    !p?.qr?.usedForExit &&
    p?.passKind !== "VISIT" &&
    p?.passKind !== "IN_COLLEGE"
  );
}

/** "12 Oct 2026" or "12 Oct 2026 – 14 Oct 2026" */
export function passDates(p: { exitDate?: string | Date | null; endDate?: string | Date | null }): string {
  if (!p.exitDate) return "—";
  const start = formatDate(p.exitDate);
  const end = p.endDate ? formatDate(p.endDate) : start;
  return end === start ? start : `${start} – ${end}`;
}

/** Who approves the pass: "Dr Rao (HOD)", "Dr Rao (HOD) + Dr Sen (Dean)" */
export function approverText(p: any, options: FacultyApproverOptions | undefined, t: (s: string) => string): string {
  const one = (label: string, name?: string | null) => (name ? `${name} (${label})` : label);
  if (p.approvalMode === "BOTH") {
    return `${one(t("HOD"), options?.hod?.name)}${p.hodApprovedAt ? " ✓" : ""} + ${one(t("Dean"), options?.dean?.name)}${p.deanApprovedAt ? " ✓" : ""}`;
  }
  if (p.approverType === "DIRECTOR") return one(t("Principal"), options?.principal?.name);
  return p.approverType === "DEAN" ? one(t("Dean"), options?.dean?.name) : one(t("HOD"), options?.hod?.name);
}

/** A labelled info box (the portal's record cells) */
export function Cell({ icon, label, value, className }: { icon: ReactNode; label: string; value: string; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-2xl bg-zinc-950 px-3 py-2.5 sm:px-4", className)}>
      <dt className="flex items-center gap-1.5 text-[13px] font-medium text-zinc-500 [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:shrink-0 [&>svg]:text-orange-500">
        {icon}
        {label}
      </dt>
      <dd className="mt-1 break-words text-[15px] font-semibold leading-snug text-zinc-100">{value || "—"}</dd>
    </div>
  );
}
