"use client";

import Link from "next/link";
import { ArrowRight, CalendarClock, ClipboardCheck, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { AddGuardTile } from "@/components/registers/add-guard";

/** Each tile opens an existing screen (the same ones Head Security uses), inside the supervisor area */
const TILES = [
  { href: "/supervisor/registers/security-daily", icon: CalendarClock, title: "Duty plan & shifts", text: "Plan who is on duty, shift by shift" },
  { href: "/supervisor/registers/security-attendance", icon: ClipboardCheck, title: "Guard attendance", text: "Mark and correct the monthly attendance" },
  { href: "/supervisor/registers/guard-pins", icon: KeyRound, title: "Guard accounts & PINs", text: "Details, PIN reset, disable, sign out" },
  { href: "/supervisor/registers", icon: EyeOff, title: "Register switches", text: "Choose which registers Security can see" },
] as const;

/** Security Supervisor: Guards. Looks after the guards; makes no register entries and verifies nothing */
export function GuardsClient() {
  const t = useT();
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center gap-3 rounded-3xl border border-zinc-800/80 bg-white p-4 shadow-card sm:p-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_8px_16px_-10px_rgba(210,52,32,0.75)]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-zinc-100">{t("Guards")}</h1>
          <p className="text-sm text-zinc-500">{t("Look after the security guards: duty, attendance and accounts.")}</p>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {TILES.map(({ href, icon: Icon, title, text }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              className="flex h-full min-h-[8.5rem] flex-col gap-2 rounded-3xl border border-zinc-800/80 bg-white p-3.5 shadow-card transition-[background-color,transform] hover:bg-zinc-950 active:scale-[0.98]"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-600">
                <Icon className="h-6 w-6" aria-hidden="true" />
              </span>
              <span className="text-balance break-words text-base font-bold leading-snug text-zinc-100 sm:text-lg">{t(title)}</span>
              <span className="flex items-end justify-between gap-2 text-sm text-zinc-500">
                <span className="min-w-0">{t(text)}</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
            </Link>
          </li>
        ))}
        <AddGuardTile />
      </ul>
    </div>
  );
}
