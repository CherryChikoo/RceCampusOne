"use client";

/** Small shared pieces of the Reception screens: page header, status chip, tappable phone, avatar. */
import { useState, type ReactNode } from "react";
import { ChevronRight, Loader2, Phone } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

/** "3:10 PM" (IST) */
export function clockOf(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();
}

/** "3:10 PM" today, else "14 Dec, 3:10 PM" */
export function whenOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const d = new Date(iso);
  if (day(d) === day(new Date())) return clockOf(iso);
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}, ${clockOf(iso)}`;
}

const TONES = {
  good: "bg-emerald-500/10 text-emerald-700",
  warn: "bg-amber-500/15 text-amber-800",
  bad: "bg-rose-500/10 text-rose-700",
  info: "bg-sky-500/10 text-sky-800",
  calm: "bg-zinc-800 text-zinc-300",
} as const;

export function StatusChip({ tone, children, compact }: { tone: keyof typeof TONES; children: ReactNode; compact?: boolean }) {
  return (
    <span className={cn("inline-flex max-w-full items-center rounded-full font-bold leading-snug", compact ? "px-2.5 py-0.5 text-xs" : "min-h-8 px-3 py-1 text-sm", TONES[tone])}>{children}</span>
  );
}

/** A phone number as a tappable call pill (44px high) */
export function PhonePill({ phone, label }: { phone: string; label?: string }) {
  const t = useT();
  if (!phone) return <span className="text-sm text-zinc-500">{t("No phone number")}</span>;
  return (
    <a
      href={`tel:${phone}`}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-4 text-base font-bold tabular-nums text-orange-700 transition-colors active:scale-[0.98] hover:bg-orange-500/15"
    >
      <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
      {label ? <span className="text-sm font-semibold text-zinc-300">{label}</span> : null}
      {phone}
    </a>
  );
}

export function Avatar({ name, src }: { name: string; src?: string | null }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return src ? (
    <img src={src} alt="" className="h-12 w-12 shrink-0 rounded-2xl object-cover" />
  ) : (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/10 text-base font-semibold text-orange-600">{initials || "?"}</span>
  );
}

/** Page title; the intro line shows from tablets up (phones keep the screen for the list) */
export function PageIntro({ title, subtitle }: { title: string; subtitle: string }) {
  const t = useT();
  return (
    <div className="min-w-0">
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t(title)}</h1>
      <p className="mt-1 hidden text-base text-zinc-400 sm:block">{t(subtitle)}</p>
    </div>
  );
}

/**
 * One stacked phone row (below md): avatar initials, name (+ chip), one muted line, then the
 * right side (`aside`: a status chip / time), an optional `action` (call button) and a chevron.
 * The parent <li> carries rowOpen(...) so the whole row opens the details pop-up.
 */
export function PhoneRow({
  name,
  chip,
  sub,
  aside,
  action,
  chevron = true,
}: {
  name: string;
  chip?: ReactNode;
  sub?: ReactNode;
  aside?: ReactNode;
  action?: ReactNode;
  chevron?: boolean;
}) {
  const initials =
    name
      .replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";
  return (
    <div className="flex w-full min-w-0 items-center gap-3">
      <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold tracking-wide" aria-hidden="true">
        {initials}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[15px] font-semibold leading-tight text-zinc-100">{name}</span>
          {chip ? <span className="shrink-0">{chip}</span> : null}
        </div>
        {sub ? <p className="mt-1 truncate text-[13px] leading-tight text-zinc-300">{sub}</p> : null}
      </div>
      {aside ? <div className="flex shrink-0 flex-col items-end gap-1">{aside}</div> : null}
      {action}
      {chevron ? <ChevronRight className="-mr-1 h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" /> : null}
    </div>
  );
}

/** Round coral call button for phone rows (44px tap target; does not open the row) */
export function CallIcon({ phone }: { phone: string }) {
  const t = useT();
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone}`}
      onClick={(e) => e.stopPropagation()}
      aria-label={`${t("Call")} ${phone}`}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-orange-500/25 bg-orange-500/[0.08] text-orange-600 transition-colors hover:bg-orange-500/15 active:scale-95"
    >
      <Phone className="h-[18px] w-[18px]" aria-hidden="true" />
    </a>
  );
}

/** Chip row: scrolls sideways on phones (no scrollbar, snaps, soft fade at the right edge); wraps from tablets up */
export function ChipScroller({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="relative -mx-3 sm:mx-0">
      <div className="scrollbar-none flex min-w-0 snap-x gap-2 overflow-x-auto px-3 py-0.5 sm:flex-wrap sm:overflow-visible sm:px-0" role="tablist" aria-label={label}>
        {children}
      </div>
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-zinc-950 to-transparent sm:hidden" />
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-10">
      <Loader2 className="h-7 w-7 animate-spin text-orange-500" aria-hidden="true" />
    </div>
  );
}

export function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <Card>
      <CardContent className="space-y-3 p-4 sm:p-5">
        <p role="alert" className="text-base font-semibold text-red-600">{t(message)}</p>
        <Button type="button" variant="outline" className="h-12" onClick={onRetry}>
          {t("Try again")}
        </Button>
      </CardContent>
    </Card>
  );
}

export function EmptyLine({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="p-5 text-center text-base text-zinc-400">{children}</CardContent>
    </Card>
  );
}

/** The last loaded result: stays on screen while the next page / filter / search loads */
export function useHeld<T>(value: T | null): T | null {
  const [held, setHeld] = useState<T | null>(value);
  if (value && value !== held) setHeld(value);
  return value ?? held;
}

/** Table-shaped placeholder for the very first load */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Card className="overflow-hidden" aria-busy="true">
      <div className="space-y-2 p-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    </Card>
  );
}
