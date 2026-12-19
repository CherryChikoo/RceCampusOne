"use client";
import { useT } from "@/components/providers/language-provider";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Mail, Lock, Eye, EyeOff, AlertCircle, Loader2, Clock3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { broadcastSessionEvent, hardNavigate, prefetchPreload } from "@/stores/app-store";
import { SigningInOverlay, type SigningInStep } from "@/components/ui/signing-in-overlay";
import { resetActivity } from "@/lib/signed-out";
import { timeoutSignal } from "@/lib/timeout-signal";
import { CampusOneLogo } from "@/components/ui/campus-one-logo";

/** Signed in but the dashboard has not opened after this long: open it as a full page */
const SIGNED_IN_FALLBACK_MS = 12_000;

type SignInResult = { error: string } | { redirectUrl: string };

/**
 * Signs in through /api/auth/login: a fixed address, so a sign-in page opened
 * before a new deployment still works on the first try (a server action's ID
 * changes with every deployment). A dropped connection or a server hiccup on
 * the first try (e.g. a sleeping server waking up) is tried once more.
 */
async function requestSignIn(email: string, password: string): Promise<SignInResult> {
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= 2;
    let res: Response;
    try {
      res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        cache: "no-store",
        signal: timeoutSignal(25_000),
      });
    } catch (err: any) {
      // Timed out: trying again would only double the wait
      if (last || err?.name === "TimeoutError") throw err;
      continue;
    }
    if (res.status >= 500 && !last) continue;
    const data = await res.json().catch(() => null);
    if (data && typeof data.redirectUrl === "string") return { redirectUrl: data.redirectUrl };
    if (data && typeof data.error === "string") return { error: data.error };
    if (!last) continue;
    throw new Error(`Sign-in failed (${res.status})`);
  }
}

export function LoginForm() {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // First visit on a slow phone: the page shows before its code has loaded. A tap
  // on Sign in then would only reload the page, so the button waits until ready.
  // The fields are left uncontrolled so anything typed meanwhile is kept.
  const [ready, setReady] = useState(false);
  // Why they are here (session ended / inactivity): a soft notice that leaves by itself
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 6_000);
    return () => clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    setReady(true);
    // Sent here because the login ended (not a first visit): say so
    const sp = new URLSearchParams(window.location.search);
    const why = sp.get("ended") === "1" ? "Your session has ended" : sp.get("idle") === "1" ? "Signed out after inactivity" : null;
    if (why) {
      setNotice(why);
      // A plain address again, so a reload does not show it again
      window.history.replaceState(null, "", "/login");
    }
    // Wake the server and its database connection while the person types, so
    // signing in does not wait for a sleeping server (free plan)
    fetch("/api/health", { cache: "no-store" }).catch(() => {});
  }, []);
  const [showPassword, setShowPassword] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  // "Signing in…" screen: shown at once while signing in, says which step
  const [step, setStep] = useState<SigningInStep>("checking");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setStep("checking");
    setError(null);
    const formData = new FormData(e.currentTarget);
    try {
      const result = await requestSignIn(String(formData.get("email") ?? ""), String(formData.get("password") ?? ""));
      if ("error" in result) {
        setError(result.error);
        setLoading(false);
        return;
      }
      const target = result.redirectUrl;
      // A fresh sign-in: the inactivity clock starts now (not from the last visit)
      resetActivity();
      // Stays on screen until the dashboard replaces this page
      setStep("opening");
      // The dashboard data is asked for now, alongside the dashboard page
      prefetchPreload();
      // Other open tabs switch to this user (one session per browser)
      broadcastSessionEvent("login");
      // In-app move: the scripts are already loaded, so the dashboard opens
      // without a full page reload (nothing from another user is cached here —
      // signing out always reloads the page)
      router.replace(target);
      // Still here a few seconds later (the move was lost): open it as a full page
      setTimeout(() => {
        if (window.location.pathname === "/login") hardNavigate(target);
      }, SIGNED_IN_FALLBACK_MS);
    } catch {
      setError(t("Could not sign in. Check your connection and try again."));
      setLoading(false);
    }
  }

  return (
    <>
    {loading && <SigningInOverlay step={step} />}
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#f2f2f3] flex items-center justify-center px-4 py-6 sm:py-10">
      {/* Soft grey page with a faint grid fading out from the centre */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(rgba(24,24,27,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(24,24,27,0.045) 1px, transparent 1px)",
          backgroundSize: "96px 96px",
          backgroundPosition: "center center",
          WebkitMaskImage: "radial-gradient(ellipse 60% 55% at 50% 50%, #000 30%, transparent 100%)",
          maskImage: "radial-gradient(ellipse 60% 55% at 50% 50%, #000 30%, transparent 100%)",
        }}
      />
      {/* Gentle coral glow behind the card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(38rem 30rem at 50% 50%, rgba(255,99,74,0.09), transparent 70%)" }}
      />

      <div className="relative w-full max-w-[440px] animate-scale-in">
        {/* Card: white, with a faint coral glow and grid behind the logo */}
        <div className="relative overflow-hidden rounded-[28px] sm:rounded-[32px] border border-[#ececee] bg-white px-5 py-7 sm:p-9 shadow-[0_24px_60px_-28px_rgba(16,24,40,0.18),0_1px_2px_rgba(16,24,40,0.04)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-64"
            style={{
              background: "radial-gradient(ellipse 70% 100% at 50% 0%, rgba(255,99,74,0.13), transparent 75%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-64"
            style={{
              backgroundImage:
                "linear-gradient(rgba(255,99,74,0.10) 1px, transparent 1px), linear-gradient(90deg, rgba(255,99,74,0.10) 1px, transparent 1px)",
              backgroundSize: "44px 44px",
              backgroundPosition: "center top",
              WebkitMaskImage: "radial-gradient(ellipse 60% 90% at 50% 0%, #000 20%, transparent 80%)",
              maskImage: "radial-gradient(ellipse 60% 90% at 50% 0%, #000 20%, transparent 80%)",
            }}
          />
          <div className="relative">
          {/* Full college logo */}
          <Image
            src="/brand/logo-full.webp"
            alt="Ramachandra College of Engineering (Autonomous)"
            width={900}
            height={192}
            priority
            sizes="(max-width: 640px) 85vw, 360px"
            className="mx-auto h-auto w-full max-w-[300px] sm:max-w-[340px]"
          />

          <div className="mt-6 sm:mt-7 text-center">
            <h1 className="text-zinc-100">
              <span className="sr-only">{t("Sign in to CampusOne")}</span>
              <CampusOneLogo className="text-[34px] sm:text-[40px]" />
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500">{t("Sign in to continue")}</p>
          </div>

          {notice && !error && (
            <div role="status" className="mt-6 flex items-center gap-2.5 rounded-2xl border border-orange-500/20 bg-orange-500/10 px-3.5 py-2.5 text-sm font-medium text-orange-600 animate-fade-in">
              <Clock3 className="h-4 w-4 flex-shrink-0" />
              <span className="min-w-0 flex-1">{t(notice)}</span>
            </div>
          )}
          {error && (
            <div role="alert" className="mt-6 flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{t(error)}</span>
            </div>
          )}

          <form method="post" onSubmit={handleSubmit} className="mt-6 sm:mt-7 flex flex-col gap-3">
            <label htmlFor="login-email" className="sr-only">{t("Email")}</label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-zinc-500" aria-hidden="true" />
              <input
                id="login-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                enterKeyHint="next"
                placeholder={t("Email")}
                required
                onKeyDown={(e) => {
                  // Enter in the email box goes to the password box only once an email is typed
                  // (empty: the box asks for it; both filled: signs in)
                  if (e.key !== "Enter" || !e.currentTarget.value.trim()) return;
                  const pw = document.getElementById("login-password") as HTMLInputElement | null;
                  if (pw && !pw.value) {
                    e.preventDefault();
                    pw.focus();
                  }
                }}
                className="h-12 w-full rounded-2xl border border-transparent bg-[#eef0f3] pl-11 pr-4 text-base sm:text-[15px] text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10"
              />
            </div>

            <label htmlFor="login-password" className="sr-only">{t("Password")}</label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-zinc-500" aria-hidden="true" />
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                enterKeyHint="go"
                placeholder={t("Password")}
                required
                className="h-12 w-full rounded-2xl border border-transparent bg-[#eef0f3] pl-11 pr-12 text-base sm:text-[15px] text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2.5 text-zinc-500 hover:bg-white hover:text-zinc-200"
                aria-label={showPassword ? t("Hide password") : t("Show password")}
              >
                {showPassword ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
              </button>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowForgot((v) => !v)}
                aria-expanded={showForgot}
                className="py-1 text-sm font-medium text-zinc-200 hover:text-orange-400 transition-colors"
              >
                {t("Forgot password?")}
              </button>
            </div>
            {showForgot && (
              <p className="rounded-2xl bg-white/80 border border-zinc-800 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-400 animate-fade-in">
                {t("Ask your HOD or the administrator to reset it. Students and faculty can get a new password from their HOD.")}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || !ready}
              aria-busy={loading}
              // Until the page's code is ready the button looks normal (no "Loading…"); it just
              // can't be pressed for that moment. Only a real sign-in shows the spinner.
              className={`mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-medium text-white transition-[transform,filter] active:scale-[0.99] hover:brightness-110 shadow-[0_10px_24px_-10px_rgba(16,24,40,0.55),inset_0_1px_0_rgba(255,255,255,0.15)] ${loading ? "opacity-70 cursor-wait" : ""}`}
              style={{ background: "linear-gradient(180deg, #3a3b40 0%, #17181b 100%)" }}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("Signing in…")}
                </>
              ) : (
                t("Sign in")
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-zinc-500">
            {t("Don't have an account? Contact your administrator.")}
          </p>
          </div>
        </div>
      </div>
    </div>
    </>
  );
}
