"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, ShieldCheck, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { collapseAway } from "@/lib/ui/collapse-away";

const COOKIE = "gp_pw_notice";

type Notice = { role?: string; at?: string };

/** Who changed it, by authority only (never a person's name) */
function authority(role: string | undefined): string {
  if (role === "Administrator" || role === "ADMIN") return "the Administrator";
  if (role === "HOD" || role === "FACULTY_ADMIN") return "your HOD";
  if (role === "Warden" || role === "WARDEN") return "your Warden";
  return "the college";
}

/**
 * One-time notice after sign-in when the Administrator / HOD / Warden changed this user's
 * password. Read from a cookie set by the sign-in (no requests). Says only which authority
 * changed it and when — no names. Dismissing it clears the cookie.
 */
export function PasswordChangedNotice() {
  const t = useT();
  const [notice, setNotice] = useState<Notice | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const raw = document.cookie.split("; ").find((c) => c.startsWith(`${COOKIE}=`));
    if (!raw) return;
    try {
      setNotice(JSON.parse(decodeURIComponent(raw.slice(COOKIE.length + 1))));
    } catch {
      document.cookie = `${COOKIE}=; path=/; max-age=0`;
    }
  }, []);

  if (!notice) return null;

  // Leaves smoothly: fades out, then the page below glides up (GPU only, no stutter)
  const dismiss = () => {
    document.cookie = `${COOKIE}=; path=/; max-age=0`;
    collapseAway(boxRef.current, () => setNotice(null));
  };
  const when = notice.at
    ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(notice.at))
    : null;

  // Premium coral card (same family as the starting-password reminder): glowing key tile,
  // bold title with who / when under it, the coral pill and a soft ✕. Room under it for its shadow.
  return (
    <div ref={boxRef} className="mb-2 pb-3">
      <div
        role="status"
        data-keep
        className="relative flex items-center gap-2.5 overflow-hidden rounded-[20px] border border-orange-500/20 bg-gradient-to-r from-[#fff3ef] via-white to-white py-2.5 pl-2.5 pr-2 shadow-[inset_0_1px_0_#ffffff,0_14px_30px_-22px_rgba(207,62,37,0.6)] animate-in fade-in-0 slide-in-from-top-1 duration-200 sm:gap-3.5 sm:py-3 sm:pl-3"
      >
        {/* soft coral light behind the icon */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-12 -top-12 h-36 w-36 rounded-full bg-[radial-gradient(closest-side,rgba(255,99,74,0.18),transparent)]"
        />
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white ring-1 ring-inset ring-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-8px_rgba(207,62,37,0.75)] sm:h-11 sm:w-11">
          <ShieldCheck className="h-[18px] w-[18px] sm:h-5 sm:w-5" aria-hidden="true" />
        </span>
        <div className="relative min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold leading-snug tracking-tight text-zinc-100 sm:text-[15px]">{t("Your password was changed")}</p>
          <p className="mt-0.5 truncate text-xs text-zinc-500">
            {t("by {who}", { who: t(authority(notice.role)) })}
            {when ? ` · ${when}` : ""}
          </p>
        </div>
        <Link
          href="/settings"
          onClick={dismiss}
          className="relative inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-3.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_22px_-12px_rgba(207,62,37,0.75)] transition-[filter,transform] duration-200 hover:brightness-[1.06] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 sm:h-10 sm:pl-4 sm:pr-3 sm:text-[13px]"
        >
          <span className="sm:hidden">{t("Set my own")}</span>
          <span className="hidden sm:inline">{t("Set my own password")}</span>
          <ChevronRight className="hidden h-4 w-4 sm:block" aria-hidden="true" />
        </Link>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("Dismiss")}
          className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-950 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
