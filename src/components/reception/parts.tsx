"use client";

/** Small shared pieces of the Reception screens: page header, status chip, tappable phone, avatar. */
import type { ReactNode } from "react";
import { Loader2, Phone } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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

export function StatusChip({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={cn("inline-flex min-h-8 max-w-full items-center rounded-full px-3 py-1 text-sm font-bold leading-snug", TONES[tone])}>{children}</span>;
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

export function PageIntro({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="min-w-0">
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{title}</h1>
      <p className="mt-1 text-base text-zinc-400">{subtitle}</p>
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
