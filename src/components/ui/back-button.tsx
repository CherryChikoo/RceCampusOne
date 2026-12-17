"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

interface BackButtonProps {
  href: string;
  label?: string;
  className?: string;
}

/** "Back to …": a white pill with a coral arrow button, a soft coral shadow and a small lift on hover */
export function BackButton({ href, label = "Back to Dashboard", className }: BackButtonProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group mb-3 inline-flex h-11 max-w-full items-center gap-2.5 rounded-full border border-orange-500/15 bg-white py-1 pl-1 pr-5 text-sm font-semibold text-zinc-100 shadow-[0_10px_24px_-18px_rgba(207,62,37,0.55),0_1px_2px_rgba(16,24,40,0.05)] transition-[border-color,transform] duration-200 hover:-translate-y-px hover:border-orange-500/35 hover:shadow-[0_14px_28px_-18px_rgba(207,62,37,0.65),0_1px_2px_rgba(16,24,40,0.05)] active:translate-y-0 active:scale-[0.98]",
        className
      )}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_12px_-6px_rgba(210,52,32,0.7)] transition-transform duration-200 group-hover:-translate-x-0.5">
        <ArrowLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
      </span>
      <span className="truncate">{label}</span>
    </Link>
  );
}
