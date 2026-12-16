"use client";

import { AlertCircle, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";
import { IconBadge, type IconTone } from "@/components/ui/icon-badge";

type Tone = "wait" | "ok" | "bad" | "info";

const TONE: Record<Tone, IconTone> = { wait: "amber", ok: "emerald", bad: "red", info: "coral" };

/** One big message on the phone: a round icon, a heading and a few words. */
export function StateCard({
  tone,
  icon,
  title,
  children,
  className,
}: {
  tone: Tone;
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("p-6 text-center", className)}>
      <IconBadge tone={TONE[tone]} size="2xl" className="mx-auto">{icon}</IconBadge>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-zinc-100">{title}</h1>
      {children && <div className="mt-2 space-y-3 text-base leading-relaxed text-zinc-400">{children}</div>}
    </Card>
  );
}

/** Loading the page's first answer */
export function PhoneLoading({ label }: { label?: string }) {
  const t = useT();
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-3 py-20 text-zinc-500">
      <Loader2 className="h-8 w-8 animate-spin text-orange-500" aria-hidden="true" />
      <p className="text-base">{label ?? t("Loading…")}</p>
    </div>
  );
}

/** A problem under a form or a card (server message already translated) */
export function PhoneAlert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border-2 border-red-500 bg-red-50 px-4 py-3.5 text-red-700">
      <AlertCircle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
      <p className="text-base font-bold leading-snug">{children}</p>
    </div>
  );
}

/** Big full-width button / link look for the phone */
export const bigButtonCls =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-6 text-base font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_14px_28px_-14px_rgba(207,62,37,0.8)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60";

export const plainButtonCls =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-zinc-500 bg-white px-6 text-base font-semibold text-zinc-100 shadow-[0_8px_20px_-16px_rgba(16,24,40,0.45)] transition-[border-color,color,transform] hover:border-orange-500/60 hover:text-orange-600 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50";
