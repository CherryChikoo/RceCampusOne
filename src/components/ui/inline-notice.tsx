"use client";

import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { showToast } from "@/lib/toast";
import { useSecurityLook } from "@/lib/ui/security-look";
import { cn } from "@/lib/utils";

const LEAVE_MS = 340;

/**
 * A "done" message right where the person is working (e.g. above the search box): a clear green
 * strip that slides in, and slides and folds away when `message` goes back to null (the page's
 * own timer clears it). Nothing is drawn while there is no message.
 */
export function InlineNotice({ message }: { message: string | null | undefined }) {
  const [shown, setShown] = useState<string | null>(message || null);
  const [leaving, setLeaving] = useState(false);
  // Security: bold green strip. Every other login: the portal's premium white notice
  const security = useSecurityLook();
  // A new message: shown at once (also replacing one that is leaving)
  if (message && (message !== shown || leaving)) {
    setShown(message);
    setLeaving(false);
  }
  // Cleared: slides away first
  if (!message && shown && !leaving) setLeaving(true);
  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, LEAVE_MS);
    return () => clearTimeout(id);
  }, [leaving]);

  // Every other login: the floating notice at the top of the screen, nothing drawn here
  useEffect(() => {
    if (!security && message) showToast({ id: "inline-notice", message, tone: "success", place: "top", durationMs: 5000 });
  }, [security, message]);
  if (!security || !shown) return null;
  return (
    <div
      role="status"
      data-keep=""
      // Leaving: folds its height, fades and lifts, and the page gap under it closes with it (mb-0
      // overrides the parent's space-y gap), so the list below glides up instead of jumping
      className={`grid transition-[grid-template-rows,opacity,margin,transform] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${leaving ? "grid-rows-[0fr] !mb-0 -translate-y-1 opacity-0" : "grid-rows-[1fr] translate-y-0 opacity-100"}`}
    >
      <div className="min-h-0 overflow-hidden">
        <div
          key={shown}
          className={cn(
            "flex items-center gap-3 rounded-2xl px-3.5 py-3 animate-[toastDown_260ms_cubic-bezier(0.22,1,0.36,1)]",
            security
              ? "border-[1.5px] border-emerald-500/70 bg-emerald-50 shadow-[0_10px_24px_-16px_rgba(5,150,105,0.6)]"
              : "border border-emerald-500/25 bg-white shadow-[0_12px_28px_-20px_rgba(16,24,40,0.35)]"
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[0_6px_14px_-8px_rgba(5,150,105,0.7)]">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className={cn("min-w-0 flex-1 break-words leading-snug", security ? "text-base font-bold text-emerald-900" : "text-[15px] font-semibold text-zinc-100")}>{shown}</p>
        </div>
      </div>
    </div>
  );
}
