"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, KeyRound, X } from "lucide-react";
import { Banner } from "@/components/ui/banner";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";

/** Set by the sign-in check (proxy) while the login still has its starting password */
export const STARTING_PASSWORD_COOKIE = "gp_pw_start";
const HIDDEN_KEY = "gp_pw_start_hidden";
/** Set by the password page just before it opens the home screen */
export const SAVED_KEY = "gp_pw_saved";

/**
 * A reminder on every screen while the person still signs in with the starting
 * password the college gave them: one tap opens the page to choose their own.
 * Read from a cookie (no requests). ✕ hides it for this visit; it comes back on
 * the next sign-in until the password is changed.
 * It leaves smoothly (fades and folds up), so the page below glides up instead of jumping.
 */
const LEAVE_MS = 320;
export function StartingPasswordAlert() {
  const t = useT();
  const [show, setShow] = useState(false);
  const [done, setDone] = useState(false);
  const [leaving, setLeaving] = useState(false);

  // Fold the strip away, then remove it
  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(() => {
      setShow(false);
      setLeaving(false);
    }, LEAVE_MS);
    return () => window.clearTimeout(id);
  }, [leaving]);

  useEffect(() => {
    const flagged = document.cookie.split("; ").some((c) => c === `${STARTING_PASSWORD_COOKIE}=1`);
    let hidden = false;
    try {
      hidden = sessionStorage.getItem(HIDDEN_KEY) === "1";
    } catch {
      // storage blocked: just show it
    }
    let saved = false;
    try {
      saved = sessionStorage.getItem(SAVED_KEY) === "1";
      if (saved) sessionStorage.removeItem(SAVED_KEY);
    } catch {
      // ignore
    }
    setDone(saved);
    setShow(flagged && !hidden && !saved);
    const changed = () => setLeaving(true);
    window.addEventListener("gp-password-changed", changed);
    return () => window.removeEventListener("gp-password-changed", changed);
  }, []);

  if (done)
    return (
      <Banner tone="success" float onClose={() => setDone(false)}>
        {t("Password changed")}
      </Banner>
    );
  if (!show) return null;
  const hide = () => {
    try {
      sessionStorage.setItem(HIDDEN_KEY, "1");
    } catch {
      // ignore
    }
    setLeaving(true);
  };
  // Premium coral card: glowing key tile, a bold line with a quiet second line,
  // the coral Change password pill and a soft ✕. Room under it for its shadow.
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity,margin,transform] duration-300 ease-[cubic-bezier(0.22,0.61,0.36,1)] motion-reduce:transition-none",
        leaving ? "mb-0 -translate-y-1 grid-rows-[0fr] opacity-0" : "mb-1 grid-rows-[1fr] opacity-100"
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="pb-3">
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
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white ring-1 ring-inset ring-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-8px_rgba(207,62,37,0.75)] sm:h-11 sm:w-11 max-sm:h-9 max-sm:w-9">
              <KeyRound className="h-[18px] w-[18px] sm:h-5 sm:w-5" aria-hidden="true" />
            </span>
            <div className="relative min-w-0 flex-1">
              <p className="line-clamp-2 text-[13px] font-semibold leading-snug tracking-tight text-zinc-100 sm:line-clamp-none sm:truncate sm:text-[15px]">
                <span className="sm:hidden">{t("Set your own password")}</span>
                <span className="hidden sm:inline">{t("Change your starting password")}</span>
              </p>
              <p className="mt-0.5 hidden truncate text-xs text-zinc-500 sm:block">{t("Choose your own password to keep your account safe")}</p>
            </div>
            <Link
              href="/set-password"
              className="relative inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-3.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_22px_-12px_rgba(207,62,37,0.75)] transition-[filter,transform] duration-200 hover:brightness-[1.06] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 sm:h-10 sm:pl-4 sm:pr-3 sm:text-[13px]"
            >
              <span className="sm:hidden">{t("Change")}</span>
              <span className="hidden sm:inline">{t("Change password")}</span>
              <ChevronRight className="hidden h-4 w-4 sm:block" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={hide}
              aria-label={t("Dismiss")}
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-950 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
