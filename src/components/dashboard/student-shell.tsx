"use client";

import { StartingPasswordAlert } from "@/components/users/starting-password-alert";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Loader2, Settings as SettingsIcon } from "lucide-react";
import { PAGE_FOOTER_SLOT_ID } from "@/components/ui/pager-bar";
import { PasswordChangedNotice } from "@/components/users/password-changed-notice";
import { logoutAndClear } from "@/stores/app-store";
import { SigningOutOverlay } from "@/components/ui/signing-out-overlay";
import { useT } from "@/components/providers/language-provider";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { useGlassSupport } from "@/lib/ui/bar-space";
import { CampusOneLogo } from "@/components/ui/campus-one-logo";

/**
 * Minimal student layout: a slim top bar (brand, student, sign out) and the
 * page content. No sidebar or section navigation — the student dashboard is a
 * single screen (request form → pending status → QR pass).
 */
export function StudentShell({
  userName,
  userEmail,
  avatarUrl = null,
  children,
}: {
  userName: string;
  userEmail: string;
  /** Profile photo address (null: show the initial) */
  avatarUrl?: string | null;
  onLogout: () => Promise<unknown> | void;
  children: React.ReactNode;
}) {
  const t = useT();
  const pathname = usePathname();
  // Frosted header only where the phone keeps scrolling smooth
  useGlassSupport();
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    // Success leaves for the sign-in page; a failure says so and lets the person try again
    if (!(await logoutAndClear())) setSigningOut(false);
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-zinc-950 text-zinc-100">
      <header className="sticky top-0 z-30 px-3 pt-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 min-[420px]:gap-3 rounded-[22px] glass shadow-card px-3 sm:px-4 py-2.5">
          <Link href="/student" className="flex min-w-0 items-center gap-3 rounded-2xl">
            {/* Small phones: the four buttons leave room for the CampusOne name only, so the college mark hides */}
            <span className="flex h-10 w-10 shrink-0 max-[419px]:hidden items-center justify-center rounded-2xl bg-zinc-900 border border-zinc-800 shadow-card">
              <Image src="/brand/logo-mark.webp" alt="Ramachandra College of Engineering" width={28} height={28} priority />
            </span>
            <div className="min-w-0">
              <CampusOneLogo className="block text-[16px] text-zinc-100" />
              {/* First and middle name only (the full name and email on hover) */}
              <p className="truncate text-xs text-zinc-500" title={[userName, userEmail].filter(Boolean).join(" · ")}>
                {(userName || "").trim().split(/\s+/).slice(0, 2).join(" ")}
              </p>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 min-[420px]:gap-2">
          <NotificationBell listenOnly />
          {/* Settings: its own button */}
          <Link
            href="/settings"
            aria-label={t("Settings")}
            aria-current={pathname === "/settings" ? "page" : undefined}
            className={
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors " +
              (pathname === "/settings" ? "border-orange-500/20 bg-orange-500/10 text-orange-600" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200")
            }
          >
            <SettingsIcon className="h-[18px] w-[18px]" aria-hidden="true" />
          </Link>
          {/* Their photo once uploaded, else initials: a fixed picture */}
          <span className="shrink-0 rounded-full">
            {avatarUrl ? (
               
              <img src={avatarUrl} alt="" width={40} height={40} className="block h-10 w-10 rounded-full object-cover ring-2 ring-white shadow-[0_6px_14px_-8px_rgba(207,62,37,0.6)]" />
            ) : (
              <span className="icon-tile flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold tracking-wide">
                {/* Two letters, without a title: "Dr. G Chamundeswari" → "GC" */}
                {(() => {
                  const w = (userName || "?").replace(/^(dr|prof|mr|mrs|ms|sri|smt)\.?\s+/i, "").split(/\s+/).filter(Boolean);
                  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
                })()}
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            disabled={signingOut}
            aria-busy={signingOut}
            aria-label={t("Sign out")}
            className="flex shrink-0 items-center gap-2 rounded-full border border-zinc-800 bg-white/80 py-1 pl-1 pr-1 sm:pr-3.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-60 disabled:cursor-wait"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#f87171] to-[#dc2626] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_14px_-8px_rgba(220,38,38,0.6)]">
              {signingOut ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogOut className="h-4 w-4" aria-hidden="true" />}
            </span>
            <span className="hidden sm:inline">{signingOut ? t("Signing out…") : t("Sign out")}</span>
          </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <PasswordChangedNotice />
        <StartingPasswordAlert />
        {children}
      </main>

      {/* Pagination bars (PagerBar) dock here: stays at the bottom of the screen */}
      <div
        id={PAGE_FOOTER_SLOT_ID}
        className="sticky bottom-0 z-30 mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] empty:hidden"
      />

      {signingOut && <SigningOutOverlay />}
    </div>
  );
}
