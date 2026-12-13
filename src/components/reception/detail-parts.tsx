"use client";

/** Reception detail pop-up pieces: header (photo / initials, name, line, status) and the detail tiles. */
import type { KeyboardEvent, ReactNode } from "react";
import { useT } from "@/components/providers/language-provider";
import { Modal } from "@/components/ui/primitives";
import { Phone } from "lucide-react";

/** One cell of the details panel (the panel draws hairlines between cells) */
const cellCls = "flex min-w-0 items-start gap-3 bg-white p-4";

/** Row props that make a whole table row / stacked row open on click, Enter or Space */
export function rowOpen(open: () => void) {
  return {
    tabIndex: 0,
    role: "button" as const,
    onClick: open,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    },
  };
}

export function Tile({ icon, label, children, className }: { icon: ReactNode; label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`${cellCls} ${className ?? ""}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-orange-600 [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-zinc-400">{label}</p>
        {children}
      </div>
    </div>
  );
}

export function Val({ children }: { children: ReactNode }) {
  return <p className="break-words text-[15px] font-semibold leading-snug text-zinc-100">{children || "—"}</p>;
}

/** A small coral call button (a parent, mentor or HOD) */
export function CallChip({ phone }: { phone: string }) {
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone}`}
      onClick={(e) => e.stopPropagation()}
      className="mt-1 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-orange-500/25 bg-orange-500/[0.07] px-3 text-sm font-semibold tabular-nums text-orange-700 transition-colors hover:bg-orange-500/15 active:scale-[0.98]"
    >
      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
      {phone}
    </a>
  );
}

/** A person with a tap-to-call number (parent, mentor, HOD) */
export function PersonTile({ icon, label, name, phone }: { icon: ReactNode; label: string; name: string; phone: string }) {
  return (
    <Tile icon={icon} label={label}>
      <Val>{name}</Val>
      <CallChip phone={phone} />
    </Tile>
  );
}

export function DetailModal({
  open,
  onClose,
  title,
  name,
  photo,
  line,
  status,
  phone,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Pop-up title, e.g. "Visitor details" */
  title?: string;
  name: string;
  photo?: string | null;
  line?: string;
  status?: ReactNode;
  /** The person's own number: a big Call button in the header */
  phone?: string;
  children: ReactNode;
}) {
  const t = useT();
  const initials = name.replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  return (
    <Modal open={open} onClose={onClose} title={title ?? t("Details")} anchor="top" className="max-w-2xl">
      <div className="space-y-4">
        {/* Who: soft coral card with the photo / initials, name, line and status, and Call */}
        <div className="rounded-3xl border border-orange-500/15 bg-gradient-to-br from-[#fff3ee] via-white to-white p-4 shadow-[0_16px_32px_-26px_rgba(207,62,37,0.55)] sm:p-5">
          <div className="flex items-center gap-4">
            {photo ? (
              <img src={photo} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover ring-4 ring-white shadow-[0_8px_18px_-10px_rgba(16,24,40,0.35)]" />
            ) : (
              <span className="icon-tile flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-lg font-semibold ring-4 ring-white">{initials}</span>
            )}
            <div className="min-w-0 flex-1">
              <p className="break-words text-xl font-semibold leading-snug tracking-tight text-zinc-100 sm:text-2xl">{name}</p>
              {line && <p className="mt-0.5 break-words text-sm font-medium text-zinc-300">{line}</p>}
              {status && <div className="mt-2 flex flex-wrap gap-2">{status}</div>}
            </div>
            {phone && (
              <a
                href={`tel:${phone}`}
                className="hidden h-12 shrink-0 items-center gap-2 rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-5 text-[15px] font-semibold tabular-nums text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_22px_-12px_rgba(210,52,32,0.85)] transition-transform active:scale-[0.98] sm:inline-flex"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                {phone}
              </a>
            )}
          </div>
          {phone && (
            <a
              href={`tel:${phone}`}
              className="mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-[15px] font-semibold tabular-nums text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_22px_-12px_rgba(210,52,32,0.85)] active:scale-[0.98] sm:hidden"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              {t("Call")} {phone}
            </a>
          )}
        </div>
        {/* The details: one panel, hairlines between cells; an odd last cell spans the row */}
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-800 sm:grid-cols-2 [&>*:last-child:nth-child(odd)]:sm:col-span-2">
          {children}
        </div>
      </div>
    </Modal>
  );
}
