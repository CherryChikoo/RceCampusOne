import { cn } from "@/lib/utils";

export type IconTone = "coral" | "amber" | "emerald" | "red" | "sky" | "violet" | "neutral";
export type IconSize = "sm" | "md" | "lg" | "xl" | "2xl";

// Literal class strings so Tailwind sees them.
// Outer: a soft halo of the tone (gradient, 1px ring, white top highlight, soft coloured shadow).
const HALO: Record<IconTone, string> = {
  coral: "bg-gradient-to-br from-orange-50 to-orange-100 ring-orange-500/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(255,99,74,0.55)]",
  amber: "bg-gradient-to-br from-amber-50 to-amber-100 ring-amber-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(217,119,6,0.5)]",
  emerald: "bg-gradient-to-br from-emerald-50 to-emerald-100 ring-emerald-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(5,150,105,0.5)]",
  red: "bg-gradient-to-br from-red-50 to-red-100 ring-red-500/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(220,38,38,0.5)]",
  sky: "bg-gradient-to-br from-sky-50 to-sky-100 ring-sky-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(2,132,199,0.5)]",
  violet: "bg-gradient-to-br from-violet-50 to-violet-100 ring-violet-500/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-14px_rgba(124,58,237,0.5)]",
  neutral: "bg-gradient-to-br from-white to-zinc-800 ring-zinc-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_12px_26px_-16px_rgba(16,24,40,0.4)]",
};

// Inside: a raised disc in the tone's gradient (like the coral buttons) with a white icon;
// a glossy top highlight and a small coloured shadow under it.
const CORE: Record<IconTone, string> = {
  coral: "bg-gradient-to-b from-[#ff7a63] to-[#dc3b24] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(150,30,10,0.25),0_6px_14px_-6px_rgba(207,62,37,0.8)]",
  amber: "bg-gradient-to-b from-amber-400 to-amber-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(120,60,0,0.25),0_6px_14px_-6px_rgba(217,119,6,0.8)]",
  emerald: "bg-gradient-to-b from-emerald-400 to-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(0,80,50,0.25),0_6px_14px_-6px_rgba(5,150,105,0.8)]",
  red: "bg-gradient-to-b from-red-400 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(120,10,10,0.25),0_6px_14px_-6px_rgba(220,38,38,0.8)]",
  sky: "bg-gradient-to-b from-sky-400 to-sky-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(0,60,110,0.25),0_6px_14px_-6px_rgba(2,132,199,0.8)]",
  violet: "bg-gradient-to-b from-violet-400 to-violet-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_4px_rgba(60,20,130,0.25),0_6px_14px_-6px_rgba(124,58,237,0.8)]",
  // Empty states stay quiet: a white raised disc with a grey icon
  neutral: "bg-gradient-to-b from-white to-zinc-900 text-zinc-500 ring-1 ring-zinc-700/70 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_14px_-8px_rgba(16,24,40,0.35)]",
};

const SIZE: Record<IconSize, string> = {
  sm: "h-10 w-10 p-[5px]",
  md: "h-12 w-12 p-1.5",
  lg: "h-14 w-14 p-[7px]",
  xl: "h-16 w-16 p-2",
  "2xl": "h-20 w-20 p-2.5",
};

/**
 * Premium icon holder for hero / status / empty-state / header icons: a soft halo with a raised
 * gradient disc inside and a white icon. Pass the icon as children — it is sized to the disc
 * automatically. Shape defaults to a circle (override the halo with e.g. rounded-2xl; the disc follows).
 */
export function IconBadge({
  tone = "coral",
  size = "md",
  className,
  children,
}: {
  tone?: IconTone;
  size?: IconSize;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center rounded-full ring-1", SIZE[size], HALO[tone], className)}
      aria-hidden="true"
    >
      <span
        className={cn(
          "flex h-full w-full items-center justify-center rounded-[inherit] [&>svg]:h-[52%] [&>svg]:w-[52%] [&>svg]:stroke-[2.2]",
          CORE[tone],
          // An icon passed in with its own grey colour stays white on the coloured disc
          tone !== "neutral" && "[&>svg]:text-white"
        )}
      >
        {children}
      </span>
    </span>
  );
}
