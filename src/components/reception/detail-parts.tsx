"use client";

/** Reception detail pop-up pieces: header (photo / initials, name, line, status) and the detail tiles. */
import type { KeyboardEvent, ReactNode } from "react";
import { useT } from "@/components/providers/language-provider";
import { Modal } from "@/components/ui/primitives";
import { PhonePill } from "./parts";

const tileCls = "min-w-0 space-y-2 rounded-2xl border border-zinc-800 bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
const labelCls = "flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#b4412c]";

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
    <div className={`${tileCls} ${className ?? ""}`}>
      <span className={labelCls}>
        <span className="text-orange-400 [&>svg]:h-3.5 [&>svg]:w-3.5">{icon}</span>
        {label}
      </span>
      {children}
    </div>
  );
}

export function Val({ children }: { children: ReactNode }) {
  return <p className="break-words text-base font-semibold text-zinc-100">{children || "—"}</p>;
}

/** A person with a tap-to-call number (parent, mentor, HOD) */
export function PersonTile({ icon, label, name, phone }: { icon: ReactNode; label: string; name: string; phone: string }) {
  return (
    <Tile icon={icon} label={label}>
      <Val>{name}</Val>
      {phone ? <PhonePill phone={phone} /> : null}
    </Tile>
  );
}

export function DetailModal({
  open,
  onClose,
  name,
  photo,
  line,
  status,
  children,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  photo?: string | null;
  line?: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const initials = name.replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  return (
    <Modal open={open} onClose={onClose} title={t("Details")} anchor="top" className="max-w-2xl">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          {photo ? (
            <img src={photo} alt="" className="h-14 w-14 shrink-0 rounded-2xl object-cover" />
          ) : (
            <span className="icon-tile flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-base font-semibold">{initials}</span>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-words text-xl font-semibold leading-snug text-zinc-100">{name}</p>
            {line && <p className="break-words text-sm font-medium text-zinc-300">{line}</p>}
            {status}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
      </div>
    </Modal>
  );
}
