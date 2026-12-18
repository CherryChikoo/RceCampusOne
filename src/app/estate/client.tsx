"use client";

import { Banner } from "@/components/ui/banner";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BookOpen, CheckCircle2, ChevronRight, Clock, Eye, HardHat, Package, Truck, X, type LucideIcon } from "lucide-react";
import { GreetingHero } from "@/components/dashboard/greeting-hero";
import { useT } from "@/components/providers/language-provider";
import { REGISTER_ICON } from "@/components/registers/register-pages";
import { slugForKey } from "@/lib/registers/custom";
import { BILL_BOOKS, COOLIE_BOOKS, ESTATE_BOOKS, MERGED_VIEWS, REGISTER_BY_KEY, mergedKeyOfBook, type MergedKey, type RegisterKey } from "@/lib/registers/definitions";
import { prefetchGateData, seedGateData, useGateData } from "@/lib/gate-cache";
import { ESTATE_REMINDER_TOPICS } from "@/lib/estate-reminders";
import { VEHICLE_BOOK } from "@/lib/registers/work-vehicle";
import { callGate } from "@/lib/gate-call";
import { useLiveTopics } from "@/lib/realtime/live";
import { cn } from "@/lib/utils";
import { CoolieReminderCards } from "@/app/estate/coolies/client";
import { EstateBulkActions } from "./bulk-actions";
import type { VehicleBoard } from "@/server/actions/registers";

type Counts = { success?: true; counts?: Record<string, number>; books?: string[]; viewOnly?: string[]; error?: string };

// Any save in one of the books (by Security) or a verification refreshes the counts
const LIVE = [...ESTATE_BOOKS.map((k) => `reg:${k}`), "estate"];

const COUNTS_KEY = "estate-counts";
const fetchCounts = () => callGate("getEstateCounts", [], 15_000) as Promise<Counts>;
const VEHICLES_KEY = "estate-vehicles|1|||";
const fetchVehicles = () => callGate("getVehicleBoard", [1, "", "", false], 15_000) as Promise<VehicleBoard>;

/** Estate home: the Civil Supervisor gets two big sections; the Estate Manager and Civil Engineer their office home */
export function EstateHome({ name, role, initial }: { name: string; role?: string; initial?: { counts: unknown; reminders: unknown; at: number } }) {
  // The server already loaded the counts and reminders: keep them so the first screen is filled at once
  useState(() => {
    if (!initial) return 0;
    if (initial.counts && !(initial.counts as Counts).error) seedGateData(COUNTS_KEY, initial.counts, initial.at, LIVE);
    if (initial.reminders && "success" in (initial.reminders as object)) seedGateData("estate-reminders", initial.reminders, initial.at, ESTATE_REMINDER_TOPICS);
    return 0;
  });
  const first = initial?.counts && !(initial.counts as Counts).error ? (initial.counts as Counts) : undefined;
  return role === "CIVIL_SUPERVISOR" ? <SupervisorHome name={name} /> : <OfficeHome name={name} role={role} first={first} />;
}

function OfficeHome({ name, role, first }: { name: string; role?: string; first?: Counts }) {
  const t = useT();
  const hasSections = true;
  const live = useGateData<Counts>(COUNTS_KEY, fetchCounts, LIVE);
  const data = live.data ?? first;
  const error = live.error;
  // Keeps the live connection open on this screen (the counts refresh by themselves)
  useLiveTopics(LIVE, () => {});
  const counts = data?.counts ?? {};
  // The books this login checks (every estate book, for the Estate Manager and the Civil Engineer)
  const books = data?.books ?? [];
  const viewOnly = data?.viewOnly ?? [];
  const total = books.reduce((n, k) => n + (counts[k] ?? 0), 0);

  // The other sections (Bills, Work vehicles, Coolies) load quietly once this screen is shown,
  // so opening them is instant (same keys and live topics as those screens use)
  useEffect(() => {
    if (!hasSections) return;
    const warm = () => {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      prefetchGateData(`estate-bills|NONE|1||${today}`, () => callGate("listEstateBills", ["NONE", 1, "", today], 15_000), [...BILL_BOOKS.map((k) => `reg:${k}`), "estate"]);
      prefetchGateData(VEHICLES_KEY, fetchVehicles, [`reg:${VEHICLE_BOOK}`]);
      prefetchGateData(`estate-coolies|${today}`, () => callGate("getCoolieDay", [today], 15_000), COOLIE_BOOKS.map((k) => `reg:${k}`));
    };
    const id = setTimeout(warm, 600);
    return () => clearTimeout(id);
  }, [hasSections]);

  // Alert when new entries arrive while this screen is open
  const last = useRef<number | null>(null);
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    if (!data?.counts) return;
    if (last.current !== null && total > last.current) {
      setFresh((n) => n + (total - last.current!));
      try {
        navigator.vibrate?.(200);
      } catch {}
    }
    last.current = total;
  }, [data, total]);

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 sm:space-y-6">
      <GreetingHero name={name} />

      {/* Title, with the total still to verify */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Books to verify")}</h1>
        {data?.counts &&
          (total > 0 ? (
            <span className="inline-flex items-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] px-4 py-1.5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(224,68,42,0.7)]">
              {t("{count} to verify", { count: total })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] px-4 py-1.5 text-sm font-semibold">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("All verified")}
            </span>
          ))}
      </div>

      {/* Verify every waiting record / mark every coolie paid, at once (asks first, with the counts) */}
      {data?.counts && <EstateBulkActions counts={counts} books={books.filter((k) => !viewOnly.includes(k))} canPay={role === "CIVIL_ENGINEER" || role === "CIVIL_SUPERVISOR"} />}

      {hasSections && <CoolieReminderCards />}

      {fresh > 0 && (
        <div role="alert" className="glass-card-hot flex items-center gap-3 rounded-2xl px-4 py-3">
          <span className="icon-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
            <Bell className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 text-base font-semibold text-zinc-100">{t("{count} new entries to verify", { count: fresh })}</p>
          <button
            type="button"
            onClick={() => setFresh(0)}
            aria-label={t("Close")}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-950 hover:text-zinc-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      {error && !data && <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>}

      <EstateBookGrid data={data} />
      <p className="px-1 text-[13px] text-zinc-500">{t("Counts show the last 60 days.")}</p>
    </div>
  );
}

/** One card per book: icon, name, and how many are waiting (like the portal's count cards) */
const MERGED_ICON: Record<MergedKey, LucideIcon> = { COOLIES: HardHat, STOCK: Package, LABOUR: HardHat };

/**
 * The tiles: each pair of merged books (Coolie Book, Gate Stock Register, Daily Labour & Labour
 * Contract Book) as ONE tile, the same as Security sees them — the records inside are filtered by
 * Work for / Labour type. Its count is both books' "to verify" (only the books this login acts on).
 */
function estateTiles(data: Counts | undefined) {
  const counts = data?.counts ?? {};
  const books = data?.books ?? [];
  const viewOnly = data?.viewOnly ?? [];
  const out: { key: string; title: string; href: string; Icon?: LucideIcon; n: number; view: boolean }[] = [];
  const done = new Set<string>();
  for (const key of books) {
    const merged = mergedKeyOfBook(key);
    if (merged) {
      if (done.has(merged)) continue;
      done.add(merged);
      const pair = MERGED_VIEWS[merged].books.filter((k) => books.includes(k));
      out.push({
        key: merged,
        title: MERGED_VIEWS[merged].title,
        href: `/estate/registers/${merged.toLowerCase()}`,
        Icon: MERGED_ICON[merged],
        n: pair.reduce((sum, k) => sum + (viewOnly.includes(k) ? 0 : counts[k] ?? 0), 0),
        view: pair.every((k) => viewOnly.includes(k)),
      });
      continue;
    }
    const def = REGISTER_BY_KEY[key as RegisterKey];
    if (!def) continue;
    out.push({ key, title: def.title, href: `/estate/registers/${slugForKey(key)}`, Icon: REGISTER_ICON[key as RegisterKey], n: counts[key] ?? 0, view: viewOnly.includes(key) });
  }
  return out;
}

export function EstateBookGrid({ data }: { data: Counts | undefined }) {
  const t = useT();
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
      {estateTiles(data).map(({ key, title, href, Icon, n, view }) => {
        return (
          <li key={key} className="min-w-0">
            <Link
              href={href}
              prefetch={true}
              className={cn(
                "glass-card group flex h-full min-w-0 flex-col gap-4 rounded-3xl p-5 transition-transform duration-200 active:scale-[0.98]",
                n > 0 && !view && "glass-card-hot"
              )}
            >
              {/* Top: the icon on the left, the count in its own box at the card's right end */}
              <span className="flex items-start justify-between gap-3">
                <span className={cn("icon-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", !n && data?.counts && "opacity-45 saturate-[0.85]")}>
                  {Icon && <Icon className="h-5 w-5" aria-hidden="true" />}
                </span>
                {data?.counts &&
                  (view ? (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl border-[1.5px] border-zinc-300 bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-500">
                      <Eye className="h-4 w-4" aria-hidden="true" /> {t("View")}
                    </span>
                  ) : n ? (
                    <span className="inline-flex shrink-0 items-center gap-2 rounded-2xl border-[1.5px] border-amber-500/50 bg-amber-50 py-1.5 pl-3 pr-1.5 shadow-[0_8px_18px_-14px_rgba(217,119,6,0.7)]">
                      <span className="text-3xl font-bold leading-none tracking-tight tabular-nums text-zinc-100">{n}</span>
                      {/* Clear, solid "to verify" tag */}
                      <span className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-b from-[#fbbf24] to-[#d97706] px-2.5 py-1 text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]">
                        <Clock className="h-4 w-4" aria-hidden="true" /> {t("to verify")}
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-2xl border border-emerald-500/40 bg-gradient-to-b from-white to-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 shadow-[inset_0_1px_0_#fff,0_8px_18px_-12px_rgba(5,150,105,0.55)]">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("All verified")}
                    </span>
                  ))}
              </span>
              {/* The book's name, with the arrow at the end */}
              <span className="mt-auto flex items-center gap-3">
                <span className="min-w-0 flex-1 break-words text-base font-semibold leading-snug text-zinc-100">{t(title)}</span>
                <ChevronRight className="h-5 w-5 shrink-0 text-orange-500 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The Registers tab (Civil Supervisor): every book to check, with what waits in each */
export function EstateRegistersView() {
  const t = useT();
  const { data, error } = useGateData<Counts>(COUNTS_KEY, fetchCounts, LIVE);
  useLiveTopics(LIVE, () => {});
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">{t("Registers")}</h1>
      {error && !data && <Banner tone="error" keep>{t("Could not load. Please try again.")}</Banner>}
      <EstateBookGrid data={data} />
    </div>
  );
}

/**
 * Civil Supervisor home: two big sections, Work vehicles and Registers, each
 * saying in plain words what needs doing.
 */
function SupervisorHome({ name }: { name: string }) {
  const t = useT();
  const counts = useGateData<Counts>(COUNTS_KEY, fetchCounts, LIVE);
  const board = useGateData<VehicleBoard>(VEHICLES_KEY, fetchVehicles, [`reg:${VEHICLE_BOOK}`]);
  useLiveTopics([...LIVE, `reg:${VEHICLE_BOOK}`], () => {});
  const c = counts.data?.counts ?? {};
  const toVerify = (counts.data?.books ?? []).reduce((n, k) => n + (c[k] ?? 0), 0);
  const v = board.data && "success" in board.data ? board.data.counts : null;
  const working = v ? v.working - (v.waiting ?? 0) : null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <GreetingHero name={name} />
      {/* Work vehicles: one big tile across the top */}
        <SectionTile
          href="/estate/vehicles"
          icon={<Truck />}
          title={t("Work vehicles")}
          big
          lines={
            v
              ? [
                  { text: t("{n} working", { n: working ?? 0 }), tone: "main" as const },
                  ...(v.waiting ? [{ text: t("{n} not started", { n: v.waiting }), tone: "warn" as const }] : []),
                  ...(v.photoDue ? [{ text: t("{n} photo due", { n: v.photoDue }), tone: "alert" as const }] : []),
                ]
              : null
          }
        />
      {/* The registers, right here */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-zinc-100">
          <BookOpen className="h-6 w-6 text-orange-500" aria-hidden="true" /> {t("Registers")}
        </h2>
        {counts.data?.counts &&
          (toVerify > 0 ? (
            <span className="inline-flex items-center rounded-full bg-amber-500/15 px-4 py-1.5 text-base font-semibold text-amber-800">{t("{count} to verify", { count: toVerify })}</span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-b from-[#34d399] to-[#059669] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_20px_-12px_rgba(5,150,105,0.7)] px-4 py-1.5 text-base font-semibold"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {t("All verified")}</span>
          ))}
      </div>
      <EstateBookGrid data={counts.data} />
    </div>
  );
}

function SectionTile({
  href,
  icon,
  title,
  lines,
  big = false,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  lines: { text: string; tone: "main" | "warn" | "alert" | "ok" }[] | null;
  /** Full width, larger */
  big?: boolean;
}) {
  return (
    <Link
      href={href}
      prefetch={true}
      className={cn(
        "group flex flex-col gap-5 rounded-[28px] border border-zinc-800 bg-white p-6 shadow-card transition-transform duration-200 active:scale-[0.99] sm:p-7",
        big ? "min-h-[200px] border-orange-500/25 bg-gradient-to-br from-white to-[#fff4f0] sm:p-8" : "min-h-[230px]"
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="icon-tile flex h-16 w-16 shrink-0 items-center justify-center rounded-3xl [&>svg]:h-8 [&>svg]:w-8">{icon}</span>
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-orange-500/10 text-orange-600 transition-transform duration-200 group-hover:translate-x-0.5">
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </span>
      </span>
      <span className="mt-auto space-y-3">
        <span className={cn("block font-semibold tracking-tight text-zinc-100", big ? "text-3xl sm:text-4xl" : "text-2xl sm:text-3xl")}>{title}</span>
        <span className="flex min-h-9 flex-wrap gap-2">
          {lines?.map((l) => (
            <span
              key={l.text}
              className={cn(
                "inline-flex items-center rounded-full px-3.5 py-1.5 text-base font-semibold tabular-nums",
                l.tone === "main" && "bg-orange-500/10 text-orange-700",
                l.tone === "warn" && "bg-amber-500/15 text-amber-800",
                l.tone === "alert" && "bg-red-500/10 text-red-600",
                l.tone === "ok" && "bg-zinc-950 text-zinc-300"
              )}
            >
              {l.text}
            </span>
          ))}
        </span>
      </span>
    </Link>
  );
}
