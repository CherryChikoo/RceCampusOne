"use client";

import { lockPageScroll } from "@/lib/ui/scroll-lock";
import { useEffect, type ReactNode } from "react";
import { useT } from "@/components/providers/language-provider";
import { createPortal } from "react-dom";
import { useSecurityLook } from "@/lib/ui/security-look";
import { AlertCircle, CheckCircle2, XCircle, Info, X } from "lucide-react";

interface AlertDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  type?: "info" | "success" | "warning" | "error";
  confirmText?: string;
  cancelText?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
  showCancel?: boolean;
  /** Extra content under the description (a short list, times…) — drawn in a soft card */
  children?: ReactNode;
}

export function AlertDialog({
  open,
  onClose,
  title,
  description,
  type = "info",
  confirmText = "OK",
  cancelText = "Cancel",
  onConfirm,
  onCancel,
  showCancel = false,
  children,
}: AlertDialogProps) {
  const solid = useSecurityLook();
  const t = useT();
  useEffect(() => {
    if (!open) return;
    return lockPageScroll();
  }, [open]);

  if (!open) return null;

  const handleConfirm = () => {
    onConfirm?.();
    onClose();
  };

  const handleCancel = () => {
    onCancel?.();
    onClose();
  };

  const iconMap = {
    info: <Info className="h-7 w-7" />,
    success: <CheckCircle2 className="h-7 w-7" />,
    warning: <AlertCircle className="h-7 w-7" />,
    error: <XCircle className="h-7 w-7" />,
  };

  // Icon tile: a glossy gradient per kind, on a soft halo; the top of the card is tinted to match
  const tileMap = {
    info: "from-[#ff7a66] to-[#d6331f] shadow-[0_12px_24px_-12px_rgba(232,73,46,0.7)]",
    success: "from-[#34d399] to-[#059669] shadow-[0_12px_24px_-12px_rgba(5,150,105,0.7)]",
    warning: "from-[#fbbf24] to-[#d97706] shadow-[0_12px_24px_-12px_rgba(217,119,6,0.7)]",
    error: "from-[#ff6b5e] to-[#d92d20] shadow-[0_12px_24px_-12px_rgba(217,45,32,0.7)]",
  };
  const haloMap = { info: "bg-orange-500/10", success: "bg-emerald-500/10", warning: "bg-amber-500/15", error: "bg-red-500/10" };
  const topMap = { info: "from-[#fff1ec]", success: "from-emerald-50", warning: "from-amber-50", error: "from-red-50" };
  // Main button: the portal's coral (red to delete / cancel, green to confirm good news) — never amber
  const buttonMap = {
    info: "from-[#ff6a55] to-[#d23420] shadow-[0_12px_24px_-14px_rgba(210,52,32,0.85)]",
    warning: "from-[#ff6a55] to-[#d23420] shadow-[0_12px_24px_-14px_rgba(210,52,32,0.85)]",
    success: "from-emerald-500 to-emerald-700 shadow-[0_12px_24px_-14px_rgba(4,120,87,0.85)]",
    error: "from-[#ef4444] to-[#b91c1c] shadow-[0_12px_24px_-14px_rgba(185,28,28,0.85)]",
  };
  const solidButton = {
    info: "bg-blue-600 hover:bg-blue-500",
    success: "bg-green-600 hover:bg-green-500",
    warning: "bg-amber-600 hover:bg-amber-500",
    error: "bg-red-700 hover:bg-red-800",
  };
  const gloss = "shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]";

  // Drawn on top of the whole page (never cut off by a card or list it was opened from)
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className={solid || document.documentElement.classList.contains("no-blur") ? "absolute inset-0 bg-black/40 animate-in fade-in duration-200" : "absolute inset-0 bg-black/30 backdrop-blur-[3px] animate-in fade-in duration-200"}
        onClick={handleCancel}
      />

      {/* Dialog */}
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full overflow-hidden rounded-[28px] border border-white bg-white shadow-[0_30px_70px_-24px_rgba(16,24,40,0.45)] animate-in zoom-in-95 fade-in duration-200 ${children ? "max-w-md" : "max-w-sm"}`}
      >
        {/* Soft tint at the top, fading into white */}
        {!solid && <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b to-transparent ${topMap[type]}`} />}
        {/* Close button */}
        <button
          type="button"
          onClick={handleCancel}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-800/60 hover:text-zinc-200"
          aria-label={t("Close")}
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative flex flex-col items-center px-5 pb-5 pt-8 text-center sm:px-6 sm:pb-6">
          {/* Icon on a soft halo */}
          <div className={`flex h-[76px] w-[76px] items-center justify-center rounded-full ${solid ? "" : haloMap[type]}`}>
            <div className={`flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b text-white ${tileMap[type]} ${gloss}`}>
              {iconMap[type]}
            </div>
          </div>

          {/* Content */}
          <h3 className="mt-3 text-[19px] font-semibold leading-snug tracking-tight text-zinc-100">{t(title)}</h3>
          {description && <p className="mt-1.5 max-w-[34ch] text-[15px] font-medium leading-relaxed text-zinc-400">{t(description)}</p>}
          {children && <div className="mt-4 w-full text-left">{children}</div>}

          {/* Actions */}
          <div className="mt-6 flex w-full flex-col-reverse gap-2.5 sm:flex-row">
            {showCancel && (
              <button
                type="button"
                onClick={handleCancel}
                className={
                  solid
                    ? "min-h-12 flex-1 rounded-2xl border-2 border-zinc-500 bg-white px-4 text-sm font-bold text-zinc-200 transition-colors hover:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-zinc-400"
                    : "min-h-12 flex-1 rounded-full border border-zinc-800 bg-white px-4 text-[15px] font-semibold text-zinc-200 transition-[background-color,transform] duration-150 hover:bg-zinc-950 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40"
                }
              >
                {t(cancelText)}
              </button>
            )}
            <button
              type="button"
              onClick={handleConfirm}
              className={`min-h-12 flex-1 px-4 py-2.5 text-[15px] font-semibold leading-snug text-white transition-[filter,transform] duration-150 hover:brightness-105 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40 ${
                solid ? `rounded-2xl ${solidButton[type]}` : `rounded-full bg-gradient-to-b ${buttonMap[type]} ${gloss}`
              }`}
            >
              {t(confirmText)}
            </button>
          </div>
        </div>
      </div>
    </div>
    ,
    document.body
  );
}

// Confirmation dialog variant
interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void;
  variant?: "danger" | "warning" | "info" | "success";
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Cancel",
  onConfirm,
  variant = "warning",
  children,
}: ConfirmDialogProps) {
  const type = variant === "danger" ? "error" : variant === "warning" ? "warning" : variant === "success" ? "success" : "info";

  return (
    <AlertDialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      type={type}
      confirmText={confirmText}
      cancelText={cancelText}
      onConfirm={onConfirm}
      onCancel={onClose}
      showCancel={true}
    >
      {children}
    </AlertDialog>
  );
}
