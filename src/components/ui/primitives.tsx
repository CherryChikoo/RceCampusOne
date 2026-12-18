import * as React from "react";
import { cn } from "@/lib/utils";
import { ThemedSelect, type ThemedSelectProps } from "./themed-select";
import { usePathname } from "next/navigation";
import { T } from "@/components/providers/language-provider";
import { createPortal } from "react-dom";
import { lockPageScroll } from "@/lib/ui/scroll-lock";
import { Ban, CheckCheck, CheckCircle2, ChevronRight, Clock, Hourglass, LogIn, LogOut, XCircle, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { IconBadge, type IconTone } from "./icon-badge";

// ──────────────────────────────────────────────────────────────
// Badge
// ──────────────────────────────────────────────────────────────

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "success" | "warning" | "danger" | "info" | "outline";
}

function Badge({
  className,
  variant = "default",
  ...props
}: BadgeProps) {
  const variants: Record<string, string> = {
    default: "bg-zinc-950 text-zinc-300 border-zinc-800",
    success: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
    warning: "bg-amber-500/10 text-amber-300 border-amber-500/25",
    danger: "bg-red-500/10 text-red-300 border-red-500/20",
    info: "bg-blue-500/10 text-blue-300 border-blue-500/20",
    outline: "border-zinc-800 text-zinc-500 bg-zinc-900",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide transition-colors",
        // Status badges lead with a small dot in their colour
        variant !== "default" && variant !== "outline" && "before:mr-1.5 before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-current before:content-['']",
        variants[variant],
        className
      )}
      {...props}
    />
  );
}

export { Badge };

// ──────────────────────────────────────────────────────────────
// Select
// ──────────────────────────────────────────────────────────────

export interface SelectProps extends ThemedSelectProps {
  label?: string;
  error?: string;
  icon?: React.ReactNode;
}

/** Labelled dropdown in the portal's own style (see ThemedSelect). */
function Select({ className, label, error, id, children, icon: _icon, ...props }: SelectProps) {
  const selectId = id || label?.toLowerCase().replace(/\s+/g, "-");
  return (
    <div className="space-y-1.5 min-w-0">
      {label && (
        <label htmlFor={selectId} className="field-label block text-xs sm:text-sm font-medium text-zinc-300">
          {label}
        </label>
      )}
      <ThemedSelect id={selectId} className={cn(error && "border-red-500/50", className)} {...props}>
        {children}
      </ThemedSelect>
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </div>
  );
}
Select.displayName = "Select";

export { Select };

// ──────────────────────────────────────────────────────────────
// Textarea
// ──────────────────────────────────────────────────────────────

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, id, ...props }, ref) => {
    const textareaId = id || label?.toLowerCase().replace(/\s+/g, "-");
    return (
      <div className="space-y-1.5 min-w-0">
        {label && (
          <label
            htmlFor={textareaId}
            className="field-label block text-xs sm:text-sm font-medium text-zinc-300"
          >
            {label}
          </label>
        )}
        <textarea
          id={textareaId}
          className={cn(
            "field-box flex min-h-[80px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500",
            "focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-500/50",
            "hover:border-zinc-700",
            "disabled:cursor-not-allowed disabled:opacity-50",
            "resize-none",
            error && "border-red-500/50",
            className
          )}
          ref={ref}
          {...props}
        />
        {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
      </div>
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };

// ──────────────────────────────────────────────────────────────
// Status Badge (auto-colored from status string)
// ──────────────────────────────────────────────────────────────

/**
 * Pass / movement status, told apart at a glance: each has its own colour, icon and word
 * (Approved green, Rejected red, Cancelled purple with a strike-through sign, Expired grey…).
 */
const STATUS_LOOK: Record<string, { label: string; icon: LucideIcon; cls: string }> = {
  // Soft tinted pills with a hairline ring; the icon sits in a small filled dot of the same colour
  PENDING: { label: "Pending", icon: Clock, cls: "bg-amber-50 text-amber-800 ring-amber-300/70 [--dot:#d97706]" },
  APPROVED: { label: "Approved", icon: CheckCircle2, cls: "bg-emerald-50 text-emerald-800 ring-emerald-300/70 [--dot:#059669]" },
  REJECTED: { label: "Rejected", icon: XCircle, cls: "bg-red-50 text-red-700 ring-red-300/70 [--dot:#dc2626]" },
  CANCELLED: { label: "Cancelled", icon: Ban, cls: "bg-slate-50 text-slate-700 ring-slate-300/80 [--dot:#64748b]" },
  EXPIRED: { label: "Expired", icon: Hourglass, cls: "bg-slate-50 text-slate-600 ring-slate-300/80 [--dot:#94a3b8]" },
  EXITED: { label: "Out", icon: LogOut, cls: "bg-orange-50 text-[#b4412c] ring-orange-300/70 [--dot:#e8492e]" },
  COMPLETED: { label: "Completed", icon: CheckCheck, cls: "bg-emerald-50 text-emerald-800 ring-emerald-300/70 [--dot:#059669]" },
  INSIDE: { label: "Inside", icon: LogIn, cls: "bg-emerald-50 text-emerald-800 ring-emerald-300/70 [--dot:#059669]" },
  OUTSIDE: { label: "Outside", icon: LogOut, cls: "bg-orange-50 text-[#b4412c] ring-orange-300/70 [--dot:#e8492e]" },
  EXIT: { label: "Exit", icon: LogOut, cls: "bg-orange-50 text-[#b4412c] ring-orange-300/70 [--dot:#e8492e]" },
  ENTRY: { label: "Entry", icon: LogIn, cls: "bg-emerald-50 text-emerald-800 ring-emerald-300/70 [--dot:#059669]" },
};

/** Who asked for the pass (and so who cancelled it): from the pass itself */
function requesterOf(pass: any): "student" | "faculty" | null {
  if (!pass || typeof pass !== "object") return null;
  if (pass.faculty || pass.facultyId || pass.requesterType === "FACULTY") return "faculty";
  if (pass.student || pass.studentId || pass.rollNumber || pass.requesterType === "STUDENT") return "student";
  return null;
}

export function StatusBadge({
  status,
  className,
  pass,
  by,
}: {
  status: string;
  className?: string;
  /** The pass: tells who cancelled it ("Cancelled by student" / "by faculty") */
  pass?: unknown;
  /** Or say it directly (e.g. a list of only student passes) */
  by?: "student" | "faculty";
}) {
  const look = STATUS_LOOK[status];
  const who = status === "CANCELLED" ? by ?? requesterOf(pass) : null;
  if (!look) {
    return (
      <Badge variant="default" className={className}>
        <T>{status}</T>
      </Badge>
    );
  }
  const Icon = look.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full py-1 pl-1 pr-2.5 text-xs font-semibold ring-1 ring-inset",
        look.cls,
        className
      )}
    >
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--dot)] text-white">
        <Icon className="h-3 w-3" aria-hidden="true" />
      </span>
      <T>{who === "student" ? "Cancelled by student" : who === "faculty" ? "Cancelled by faculty" : look.label}</T>
    </span>
  );
}

// ──────────────────────────────────────────────────────────────
// Stat Card (for dashboards)
// ──────────────────────────────────────────────────────────────

/** What a count means (all counts share the coral look; "alert" / "waiting" above 0 stand out) */
export type StatTone = "alert" | "waiting" | "done" | "rejected" | "exit" | "entry" | "people" | "info" | "neutral";

interface StatCardProps {
  title: string;
  value: string | number;
  icon: React.ReactNode;
  trend?: string;
  trendUp?: boolean;
  /** Kept for older callers: shown as a hover hint only (no grey line under the number) */
  description?: string;
  /** Meaning; when left out it is worked out from the title */
  tone?: StatTone;
  className?: string;
  /** Tap the card to open that list (already filtered) */
  href?: string;
  /** Phones: a small card (on by default, every login) — smaller tile and number, the title on up to two lines. false: the big card */
  compact?: boolean;
}

/** A titled group of StatCards, so a dashboard's counts read in sections (Today, Gate, People…). */
export function StatGroup({
  title,
  children,
  className,
  gridClassName,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  /** Column classes for the cards (default: 2 per row) */
  gridClassName?: string;
}) {
  return (
    <section aria-label={title} className={cn("min-w-0 space-y-3", className)}>
      <h2 className="text-xs font-semibold uppercase tracking-wider text-orange-400">{title}</h2>
      <div className={cn("grid grid-cols-2 gap-3 sm:gap-4", gridClassName)}>{children}</div>
    </section>
  );
}

/** The colour a count gets from its title, when the caller does not say */
function toneFromTitle(title: string): StatTone {
  const x = title.toLowerCase();
  if (/overdue|disabled/.test(x)) return "alert";
  if (/reject|denied/.test(x)) return "rejected";
  if (/pending|unused|waiting/.test(x)) return "waiting";
  if (/approv|accepted|completed|handled|attendance/.test(x)) return "done";
  if (/exit|out/.test(x)) return "exit";
  if (/entr|inside|on campus|in/.test(x)) return "entry";
  if (/student|faculty|visitor|hod|head|warden|staff|security|resident|hostel|enrolled|leader|account|scholar|studying|graduat/.test(x))
    return x.includes("graduat") ? "info" : "people";
  if (/request|register|course|movement|total|division|pass/.test(x)) return "info";
  return "neutral";
}

/**
 * One brand look for every count (coral, like the rest of the portal): the
 * icon tile and the sheen of the glass card. Counts that need action (Overdue,
 * Pending… above 0) get a coral edge, a warmer corner and a coral number.
 */
// Icon tile: a solid orange gradient with a white icon, a light top edge and a soft orange glow
const CORAL = {
  tile: "bg-gradient-to-br from-[#ff7a66] via-[#f4503c] to-[#d6331f] text-white ring-1 ring-inset ring-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_18px_-10px_rgba(232,73,46,0.55)]",
  number: "text-orange-600",
};
const NEEDS_ACTION: readonly StatTone[] = ["alert", "waiting"];

export function StatCard({
  title,
  value,
  icon,
  trend,
  trendUp,
  description,
  tone,
  className,
  href,
  compact = true,
}: StatCardProps) {
  const kind = tone ?? toneFromTitle(title);
  const look = CORAL;
  const count = typeof value === "number" ? value : /^\d[\d,]*$/.test(String(value).trim()) ? Number(String(value).replace(/,/g, "")) : null;
  // Zero: calm and faded. Needs action (e.g. Overdue above 0): the whole card is tinted.
  const zero = count === 0;
  const attention = NEEDS_ACTION.includes(kind) && count !== null && count > 0;
  const card = (
    <div
      title={description}
      className={cn(
        "glass-card relative min-w-0 overflow-hidden rounded-3xl p-4 sm:p-5 flex flex-col gap-4 sm:gap-5",
        compact && "max-sm:gap-2.5 max-sm:rounded-2xl max-sm:p-3",
        attention && "glass-card-hot",
        href && "h-full transition-[transform] duration-200 group-hover:-translate-y-0.5 group-active:scale-[0.99]",
        className
      )}
    >
      {href && (
        <ChevronRight
          className="absolute right-4 top-4 h-5 w-5 text-orange-400 opacity-60 transition-[opacity,transform] duration-200 group-hover:translate-x-0.5 group-hover:opacity-100 sm:right-5 sm:top-5"
          aria-hidden="true"
        />
      )}
      <span
        className={cn(
          "stat-tile flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl transition-opacity [&>svg]:h-[18px] [&>svg]:w-[18px] sm:[&>svg]:h-5 sm:[&>svg]:w-5",
          look.tile,
          compact && "max-sm:h-8 max-sm:w-8 max-sm:rounded-xl max-sm:[&>svg]:h-4 max-sm:[&>svg]:w-4",
          // Zero: a soft tile (the active counts stand out)
          zero && "opacity-45 saturate-[0.85]"
        )}
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p
          className={cn(
            "stat-number text-3xl sm:text-4xl md:text-[42px] leading-none font-normal tracking-tight tabular-nums truncate",
            compact && "max-sm:text-2xl",
            zero ? "text-zinc-500" : attention ? look.number : "text-zinc-100"
          )}
        >
          {value}
        </p>
        <p className={cn("stat-title mt-2 text-sm sm:text-[15px] font-medium text-zinc-400 leading-snug", compact ? "max-sm:mt-1 max-sm:line-clamp-2 max-sm:text-[12px] sm:truncate" : "truncate")}>{title}</p>
        {trend && (
          <p className={cn("mt-1.5 text-xs font-semibold truncate", trendUp ? "text-emerald-600" : "text-red-500")}>
            {trendUp ? "+" : "−"} {trend}
          </p>
        )}
      </div>
    </div>
  );
  if (!href) return card;
  return (
    <Link href={href} className="group block min-w-0 rounded-3xl outline-none focus-visible:ring-4 focus-visible:ring-orange-500/25">
      {card}
    </Link>
  );
}

// ──────────────────────────────────────────────────────────────
// Empty State
// ──────────────────────────────────────────────────────────────

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  /** The badge colour (coral by default: the portal's premium raised disc) */
  tone?: IconTone;
}

export function EmptyState({ icon, title, description, action, tone = "coral" }: EmptyStateProps) {
  return (
    <div className="flex animate-[fadeIn_260ms_cubic-bezier(0.22,1,0.36,1)_both] flex-col items-center justify-center py-12 sm:py-16 px-4 text-center">
      <IconBadge tone={tone} size="xl" className="mb-3 sm:mb-4">
        {icon}
      </IconBadge>
      <h3 className="text-base sm:text-lg font-semibold text-zinc-200 mb-1">{title}</h3>
      <p className="text-xs sm:text-sm text-zinc-500 text-center max-w-sm mb-4">
        {description}
      </p>
      {action}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// Loading Skeleton
// ──────────────────────────────────────────────────────────────

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-xl bg-zinc-800/50",
        className
      )}
    />
  );
}

// ──────────────────────────────────────────────────────────────
// Modal / Dialog
// ──────────────────────────────────────────────────────────────

const noopSubscribe = () => () => {};

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
  /** When this changes (e.g. a form reset after saving), the popup scrolls back to the top */
  scrollTopKey?: string | number;
  /**
   * Soft look for cards: a solid warm-white popup (white / coloured cards with shadows stand out on it)
   * and a light blur of the page behind — only on phones that handle it (no blur on low-memory phones).
   */
  frosted?: boolean;
  /**
   * "top": opens at a fixed place near the top and grows downward — for pop-ups whose
   * details load after opening (a centred one would jump as it grows). Default: centred.
   */
  anchor?: "center" | "top";
}

export function Modal({ open, onClose, title, children, className, scrollTopKey, frosted = false, anchor = "center" }: ModalProps) {
  // On Security screens the dialog closes with a labelled "Go Back" button
  const goBackStyle = (usePathname() ?? "").startsWith("/security");
  const bodyRef = React.useRef<HTMLDivElement>(null);
  // The page is only reachable in the browser (server render: nothing)
  const mounted = React.useSyncExternalStore(noopSubscribe, () => true, () => false);
  React.useEffect(() => {
    if (!open) return;
    return lockPageScroll();
  }, [open]);
  // Keyboard open where the browser only overlays it: the popup takes the space above the keyboard
  const [visible, setVisible] = React.useState<{ top: number; height: number } | null>(null);
  React.useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!open || !vv) return;
    // Only a keyboard counts: a text box has the focus and the page is not pinch-zoomed
    // (zooming with two fingers also makes the visible area smaller — the popup must not follow it)
    const typing = () => {
      const a = document.activeElement;
      return !!a && a.matches("input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]), textarea, [contenteditable=true]");
    };
    const sync = () =>
      setVisible(vv.scale <= 1.01 && typing() && vv.height < window.innerHeight - 80 ? { top: vv.offsetTop, height: vv.height } : null);
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [open]);
  // A tapped box under the keyboard: scrolled up into view once the keyboard is out
  const focusTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(focusTimer.current), []);
  const onFocusIn = (e: React.FocusEvent) => {
    const el = e.target as HTMLElement;
    if (!el.matches("input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea, select")) return;
    clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => {
      const body = bodyRef.current;
      if (!body || !body.contains(el)) return;
      const r = el.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      const vv = window.visualViewport;
      // Zoomed in with two fingers: leave the page where the person put it
      if (vv && vv.scale > 1.01) return;
      const bottom = Math.min(b.bottom, vv ? vv.offsetTop + vv.height : window.innerHeight);
      if (r.bottom > bottom - 12 || r.top < b.top) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 350);
  };
  // Back to the top quickly (about a quarter second, smooth): the browser's own smooth scroll is slow on long forms
  React.useEffect(() => {
    const el = bodyRef.current;
    if (!el || el.scrollTop === 0) return;
    const from = el.scrollTop;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 240);
      el.scrollTop = from * (1 - (1 - (1 - p) ** 3)); // ease-out
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [scrollTopKey]);

  if (!open || !mounted) return null;
  // Blur behind the popup: other logins only. Security (tablets at the gate) gets a plain dim
  // backdrop — a full-screen blur is redrawn on every scroll of the popup and overloads tablets.
  // ...and not on a device the portal measured as struggling with blur (html.no-blur): plain dim there
  const lightBlur =
    !goBackStyle &&
    (((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) > 4) &&
    !document.documentElement.classList.contains("no-blur");

  // Drawn over the whole page (not inside the page's scroll area), so only the
  // popup scrolls while it is open and the page is free again once it closes.
  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-50 flex justify-center",
        anchor === "top" ? "items-start p-3 py-[max(0.75rem,5vh)] sm:p-6 sm:py-[8vh]" : "items-center p-3 sm:p-6"
      )}
      style={visible ? { top: visible.top, height: visible.height, bottom: "auto" } : undefined}
      onFocus={onFocusIn}
    >
      {/* Backdrop */}
      <div
        className={lightBlur ? "absolute inset-0 bg-black/30 backdrop-blur-[3px]" : "absolute inset-0 bg-black/40"}
        onClick={onClose}
      />
      {/* Content */}
      <div
        className={cn(
          // As tall as the visible screen at most (above the keyboard when it is open)
          "relative z-10 w-full max-w-lg rounded-3xl border border-zinc-800/80 bg-zinc-900 shadow-[0_24px_60px_-20px_rgba(16,24,40,0.35)] flex flex-col max-h-full",
          "animate-in fade-in-0 zoom-in-95 duration-200",
          // Solid (no blur inside: smooth scrolling on every phone)
          frosted && "bg-[#f7f4f1]",
          className
        )}
      >
        {title && (
          <div className="flex items-center justify-between border-b border-zinc-800 p-4 sm:p-5 flex-shrink-0">
            <h2 className="min-w-0 flex-1 break-words pr-2 text-base font-semibold leading-snug text-zinc-100 line-clamp-2 sm:text-lg">{title}</h2>
            {goBackStyle ? (
              // Security screens: a clear "Go Back" instead of a small ✕
              <button
                onClick={onClose}
                className="inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-orange-50 pl-1.5 pr-3.5 min-[420px]:gap-2.5 min-[420px]:pr-4 text-base font-bold text-[#b4412c] ring-1 ring-inset ring-orange-300/80 transition-colors hover:bg-orange-100 active:scale-[0.98] -mr-1"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_4px_10px_-4px_rgba(210,52,32,0.7)]">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden="true">
                    <path d="M19 12H5M12 19l-7-7 7-7" />
                  </svg>
                </span>
                {/* Small phones: the short word, so the title keeps its room */}
                <span className="min-[420px]:hidden">
                  <T>Go back</T>
                </span>
                <span className="max-[419px]:hidden">
                  <T>Go Back</T>
                </span>
              </button>
            ) : (
              <button
                onClick={onClose}
                className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-950 hover:text-zinc-200 transition-colors shrink-0 -mr-1"
                aria-label="Close dialog"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        )}
        {/* The scrolling area is solid (same colour as the popup) and its own GPU layer: a see-through
            scroller can not be scrolled on the graphics card, so every scroll step repainted all of its
            content (tiles, shadows, photos) on the main processor — the lag in long popups */}
        <div
          ref={bodyRef}
          // No title bar: the body rounds all four corners itself
          className={cn("min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-inherit p-4 scroll-pb-32 will-change-scroll sm:p-6", title ? "rounded-b-3xl" : "rounded-3xl")}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
