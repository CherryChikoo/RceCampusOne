"use client";
import { useState } from "react";
import Image from "next/image";
import { Lock, Eye, EyeOff, AlertCircle, Loader2, LogOut, ArrowLeft } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { hardNavigate, logoutAndClear } from "@/stores/app-store";
import { actionErrorMessage } from "@/lib/deployment";
import { resetActivity } from "@/lib/signed-out";
import { timeoutSignal } from "@/lib/timeout-signal";
import { passwordProblem } from "@/lib/auth/set-password";
import { CampusOneLogo } from "@/components/ui/campus-one-logo";

const INPUT =
  "h-12 w-full rounded-2xl border border-transparent bg-[#eef0f3] pl-11 pr-12 text-base sm:text-[15px] text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-orange-500/50 focus:bg-white focus:ring-4 focus:ring-orange-500/10";

export function SetPasswordForm({ home }: { home: string }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [leaving, setLeaving] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError("Passwords do not match");
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        cache: "no-store",
        signal: timeoutSignal(25_000),
      });
      const data = await res.json().catch(() => null);
      if (data && typeof data.redirectUrl === "string") {
        resetActivity();
        // The home screen says it is done
        try {
          sessionStorage.setItem("gp_pw_saved", "1");
        } catch {
          // ignore
        }
        // Full page load: the app starts fresh on the new login
        hardNavigate(data.redirectUrl);
        return;
      }
      setError(typeof data?.error === "string" ? data.error : "Could not change the password. Please try again.");
    } catch (err) {
      setError(actionErrorMessage(err, t("Could not change the password. Please try again.")));
    }
    setLoading(false);
  }

  async function logOut() {
    if (leaving) return;
    setLeaving(true);
    if (!(await logoutAndClear())) setLeaving(false);
  }

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#f2f2f3] flex items-center justify-center px-4 py-6 sm:py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(38rem 30rem at 50% 50%, rgba(255,99,74,0.09), transparent 70%)" }}
      />
      <div className="relative w-full max-w-[440px] animate-scale-in">
        <div className="relative overflow-hidden rounded-[28px] sm:rounded-[32px] border border-[#ececee] bg-white px-5 py-7 sm:p-9 shadow-[0_24px_60px_-28px_rgba(16,24,40,0.18),0_1px_2px_rgba(16,24,40,0.04)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-64"
            style={{ background: "radial-gradient(ellipse 70% 100% at 50% 0%, rgba(255,99,74,0.13), transparent 75%)" }}
          />
          <div className="relative">
            <Image
              src="/brand/logo-full.webp"
              alt="Ramachandra College of Engineering (Autonomous)"
              width={900}
              height={192}
              priority
              sizes="(max-width: 640px) 85vw, 360px"
              className="mx-auto h-auto w-full max-w-[300px] sm:max-w-[340px]"
            />
            <div className="mt-5 sm:mt-6 text-center text-zinc-100">
              <CampusOneLogo className="text-[30px] sm:text-[34px]" />
            </div>
            <h1 className="mt-3 text-center text-[19px] sm:text-[21px] font-semibold tracking-tight text-zinc-100">
              {t("Set your password")}
            </h1>

            {error && (
              <div role="alert" className="mt-6 flex items-center gap-2.5 rounded-2xl border border-red-500/25 bg-white px-4 py-3 text-sm font-semibold text-red-600 shadow-[0_10px_24px_-18px_rgba(217,45,32,0.55)]">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{t(error)}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 sm:mt-7 flex flex-col gap-3">
              <div className="relative">
                <label htmlFor="sp-new" className="sr-only">{t("New password")}</label>
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-zinc-500" aria-hidden="true" />
                <input
                  id="sp-new"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder={t("New password")}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className={INPUT}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-2.5 text-zinc-500 hover:bg-white hover:text-zinc-200"
                  aria-label={show ? t("Hide password") : t("Show password")}
                >
                  {show ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                </button>
              </div>
              <div className="relative">
                <label htmlFor="sp-confirm" className="sr-only">{t("Confirm password")}</label>
                <Lock className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-zinc-500" aria-hidden="true" />
                <input
                  id="sp-confirm"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder={t("Confirm password")}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  className={INPUT}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className={`mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-[15px] font-medium text-white transition-[transform,filter] active:scale-[0.99] hover:brightness-110 shadow-[0_10px_24px_-10px_rgba(210,52,32,0.55),inset_0_1px_0_rgba(255,255,255,0.2)] ${loading ? "opacity-70 cursor-wait" : ""}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t("Saving…")}
                  </>
                ) : (
                  t("Save password")
                )}
              </button>
            </form>

            <div className="mt-5 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => hardNavigate(home)}
                className="flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-zinc-300 hover:bg-white hover:text-orange-500 transition-colors"
              >
                <ArrowLeft className="h-4 w-4" />
                {t("Later")}
              </button>
              <button
                type="button"
                onClick={logOut}
                disabled={leaving}
                className="flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-medium text-zinc-400 hover:bg-white hover:text-orange-500 transition-colors"
              >
                <LogOut className="h-4 w-4" />
                {t("Log out")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
