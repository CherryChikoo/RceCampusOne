"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * The CampusOne word logo: "Campus" in the text colour, "One" in a red gradient
 * with a red arc over it. Size it with a font-size class (text-[17px], …):
 * everything is measured in em, and the box already holds the arc, so a parent
 * with overflow-hidden never cuts it.
 *
 * The arc and "One" use the same left-to-right gradient over the same width, so
 * their colours line up. On a dark background (onDark) the red is brighter and
 * softly glows, so it does not turn dull. Each logo gets its own gradient id: a gradient inside a
 * hidden copy (phone / desktop) would otherwise leave the others without colour.
 */
const LIGHT = ["#CF2A22", "#DC3527", "#EC4A30"] as const;
const DARK = ["#F04A36", "#FF5E43", "#FF7A55"] as const;

export function CampusOneLogo({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  const STOPS = onDark ? DARK : LIGHT;
  const id = `c1arc${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap pt-[0.46em] pr-[0.1em] font-brand font-extrabold leading-none tracking-[-0.05em]",
        className
      )}
    >
      Campus
      <span
        className="relative inline-block"
        style={onDark ? { filter: "drop-shadow(0 0 0.18em rgba(255, 80, 50, 0.35))" } : undefined}
      >
        <span
          className="-mx-[0.1em] -mb-[0.1em] -mt-[0.08em] inline-block bg-clip-text px-[0.1em] pb-[0.1em] pt-[0.08em] text-transparent"
          style={{ backgroundImage: `linear-gradient(90deg, ${STOPS[0]} 0%, ${STOPS[1]} 45%, ${STOPS[2]} 100%)` }}
        >
          One
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 100 30"
          preserveAspectRatio="none"
          className="pointer-events-none absolute -left-[0.1em] -top-[0.42em] h-[0.5em] w-[calc(100%+0.2em)] overflow-visible"
        >
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
              <stop offset="0" stopColor={STOPS[0]} />
              <stop offset="0.45" stopColor={STOPS[1]} />
              <stop offset="1" stopColor={STOPS[2]} />
            </linearGradient>
          </defs>
          <path
            d="M6 26 Q50 -6 94 22"
            fill="none"
            stroke={`url(#${id})`}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="[stroke-width:max(2.4px,0.08em)]"
          />
        </svg>
      </span>
    </span>
  );
}
