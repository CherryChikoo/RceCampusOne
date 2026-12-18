"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, MapPin, Search, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { groupMatches, type WorkForGroup } from "@/lib/registers/work-for-groups";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string; others: string[]; tone: "all" | "first" | "second" | "place" };

/**
 * "Work for" picker (office look): the pair's two sites first (their colour dots), then every
 * place / work with its other spellings under its name. Opens right under the button (phones too),
 * with a search that also finds Telugu by English sounds ("hostel" → హాస్టల్). Keyboard: ↑ ↓ Enter Esc.
 */
export function WorkForPicker({
  label,
  value,
  fixed,
  groups,
  sep,
  onChange,
}: {
  label: string;
  /** The filter's value: "" (all), one value, or a group's values joined by `sep` */
  value: string;
  fixed: WorkForGroup[];
  groups: WorkForGroup[];
  sep: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const toOption = (g: WorkForGroup, tone: Option["tone"]): Option => ({
    value: g.members.join(sep),
    label: g.label,
    others: g.members.filter((m) => m !== g.label),
    tone,
  });
  const allOptions = useMemo(
    () => [
      { value: "", label: "All", others: [], tone: "all" as const },
      ...fixed.map((g, i) => toOption(g, i === 0 ? "first" : "second")),
      ...groups.map((g) => toOption(g, "place")),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fixed, groups, sep]
  );
  const shown = useMemo(() => {
    const q = query.trim();
    if (!q) return allOptions;
    return allOptions.filter((o) => o.tone !== "all" && groupMatches({ label: o.label, members: [o.label, ...o.others] }, q));
  }, [allOptions, query]);
  // The chosen option (also when a new spelling arrived since: found by its first value)
  const first = value.split(sep)[0];
  const current = allOptions.find((o) => o.value === value) ?? allOptions.find((o) => o.value && o.value.split(sep).includes(first)) ?? null;
  const filtered = value !== "";

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    // Mouse / keyboard: straight into the search (phones: no keyboard popping up on its own)
    if (window.matchMedia("(pointer: fine)").matches) searchRef.current?.focus({ preventScroll: true });
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return setOpen(false);
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      e.preventDefault();
      return setOpen(true);
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter" && shown[active]) {
      e.preventDefault();
      pick(shown[active].value);
    }
  };

  const dot = (tone: Option["tone"]) =>
    tone === "first" ? "bg-violet-500" : tone === "second" ? "bg-teal-500" : tone === "all" ? "bg-zinc-400" : "bg-orange-400";
  const placesStart = shown.findIndex((o) => o.tone === "place");

  return (
    <div ref={wrap} className="relative flex w-full flex-wrap items-center gap-2.5" onKeyDown={onKey}>
      <span className="shrink-0 text-sm font-bold text-zinc-300">{t(label)}</span>
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => {
            setOpen((o) => !o);
            setActive(Math.max(0, allOptions.findIndex((o) => o.value === current?.value)));
          }}
          className={cn(
            "flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full border-[1.5px] pl-3.5 pr-3 text-left text-sm font-semibold shadow-[0_6px_16px_-12px_rgba(16,24,40,0.35)] transition-[border-color,background-color] sm:w-72 sm:flex-none",
            filtered ? "border-orange-500/70 bg-orange-50 text-orange-800" : "border-zinc-700 bg-white text-zinc-100 hover:border-orange-500/40",
            open && "border-orange-500 ring-4 ring-orange-500/10"
          )}
        >
          {current && current.tone !== "all" && current.tone !== "place" ? (
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dot(current.tone))} aria-hidden="true" />
          ) : (
            <MapPin className={cn("h-4 w-4 shrink-0", filtered ? "text-orange-600" : "text-zinc-500")} aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 truncate">{current ? (current.tone === "place" ? current.label : t(current.label)) : t("All")}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200", open && "rotate-180")} aria-hidden="true" />
        </button>
        {filtered && (
          <button
            type="button"
            aria-label={t("Clear")}
            onClick={() => pick("")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-800 bg-white text-zinc-400 transition-colors hover:border-orange-500/40 hover:text-orange-600"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 top-full z-40 mt-2 w-[min(calc(100vw-2rem),26rem)] origin-top animate-in fade-in-0 zoom-in-95 rounded-3xl border border-zinc-800 bg-white p-2 shadow-[0_24px_48px_-20px_rgba(16,24,40,0.4)] duration-150">
          <label className="flex h-11 items-center gap-2.5 rounded-2xl border border-zinc-800 bg-zinc-950 px-3.5 focus-within:border-orange-500/60 focus-within:ring-4 focus-within:ring-orange-500/10">
            <Search className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              aria-label={t("Search")}
              placeholder={t("Search…")}
              className="min-w-0 flex-1 bg-transparent text-[15px] text-zinc-100 outline-none placeholder:text-zinc-500"
            />
          </label>
          <ul ref={listRef} role="listbox" aria-label={t(label)} className="mt-2 max-h-[min(60vh,22rem)] space-y-0.5 overflow-y-auto overscroll-contain pr-0.5">
            {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-zinc-500">{t("No match")}</li>}
            {shown.map((o, i) => {
              const on = o.value === (current?.value ?? "");
              return (
                <li key={o.value || "all"} role="presentation">
                  {i === placesStart && (
                    <p className="px-3 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-zinc-500">{t("Places & work")}</p>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    data-i={i}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => pick(o.value)}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors",
                      on ? "bg-orange-50" : i === active ? "bg-zinc-950" : "bg-transparent"
                    )}
                  >
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", dot(o.tone))} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block break-words text-[15px] leading-snug", on ? "font-bold text-orange-800" : "font-semibold text-zinc-100")}>
                        {o.tone === "place" ? o.label : t(o.label)}
                      </span>
                      {/* The other spellings combined into this one */}
                      {o.others.length > 0 && <span className="mt-0.5 block truncate text-[12px] text-zinc-500">{o.others.join(" · ")}</span>}
                    </span>
                    {o.others.length > 0 && (
                      <span className="shrink-0 rounded-full bg-zinc-950 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-400">{o.others.length + 1}</span>
                    )}
                    {on && <Check className="h-4 w-4 shrink-0 text-orange-600" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
