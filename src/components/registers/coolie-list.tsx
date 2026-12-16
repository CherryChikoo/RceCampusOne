"use client";

/**
 * Coolie list (Security): everyone registered as a coolie or contractor, by number. Add coolie /
 * Add contractor register a new one (photo, name, gender or phone; the number is given at once). Search by
 * name or number; Coming to work | Not working. A tap opens the person: edit details, or mark
 * Not working (doesn't want to work now) and working again.
 *
 * Free plan: reuses the people list the coolie books already load (cached, refreshed by a live
 * ping), so this page adds no new reads; marking is one small write.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Ban, ChevronRight, FileText, HardHat, Plus, UserPlus, UserRound, Users } from "lucide-react";
import { Modal } from "@/components/ui/primitives";
import { useT } from "@/components/providers/language-provider";
import { GoBackButton } from "@/components/ui/go-back-button";
import { SearchBox } from "@/components/ui/search-box";
import { cn } from "@/lib/utils";
import { nameMatches } from "@/lib/i18n/translit";
import { coolieKey } from "@/lib/registers/inside-key";
import { NewSirosPersonDialog, NoBadge, SirosPersonDialog, prefetchSirosPerson, useSirosPeople } from "./siros-people";
import type { SirosPerson } from "@/server/actions/siros-people";
import { PhotoInput } from "./register-form";
import { rememberOpenedRegister } from "@/lib/registers/last-opened";

const PAGE = 60;

export function CoolieListPage() {
  const t = useT();
  const data = useSirosPeople(true);
  const [tab, setTab] = useState<"working" | "off">("working");
  const [q, setQ] = useState("");
  // Coolies or contractors (or both)
  const [kind, setKind] = useState<"ALL" | "COOLIE" | "CONTRACTOR">("ALL");
  const [limit, setLimit] = useState(PAGE);
  const [openNo, setOpenNo] = useState<number | null>(null);
  // "+": Coolie or Contractor, then the same new-person form as the coolie books
  const [adding, setAdding] = useState(false);
  const people = data?.people ?? [];
  const off = people.filter((p) => p.notWorking);
  const working = people.filter((p) => !p.notWorking);
  const needle = q.trim().toLowerCase();
  const inTab = tab === "off" ? off : working;
  const base = kind === "ALL" ? inTab : inTab.filter((p) => p.kind === kind);
  const list = needle
    ? base.filter((p) => String(p.no).startsWith(needle) || nameMatches(p.name, needle) || (!!p.nameEnglish && nameMatches(p.nameEnglish, needle)))
    : base;
  const shown = list.slice(0, limit);
  const inside = (no: number, kind: string, name: string) =>
    kind === "COOLIE" ? !!data?.inside.coolies.includes(coolieKey("SIROS", no)) : !!data?.inside.contractors.includes(name.trim().toLowerCase());

  return (
    <div className="space-y-4">
      <GoBackButton />
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-600">
          <Users className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold leading-tight text-zinc-100 sm:text-2xl">{t("Coolie details")}</h1>
          <p className="text-sm text-zinc-500">{t("Tap a name for details.")}</p>
        </div>
        <button type="button" onClick={() => setAdding(true)} aria-label={t("Add coolie or contractor")} className={plusCls}>
          <Plus className="h-5 w-5" />
        </button>
      </div>

      <div role="tablist" className="grid grid-cols-2 gap-2 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-950 p-1.5">
        {(
          [
            { id: "working" as const, label: t("Coming to work"), n: working.length },
            { id: "off" as const, label: t("Not working"), n: off.length },
          ]
        ).map((x) => {
          const on = tab === x.id;
          return (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                setTab(x.id);
                setLimit(PAGE);
              }}
              className={cn(
                "flex min-h-14 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-1.5 text-[15px] font-bold leading-tight transition-colors sm:gap-2 sm:px-2.5 sm:text-base",
                on ? (x.id === "working" ? "bg-emerald-600 text-white shadow-sm" : "bg-red-600 text-white shadow-sm") : x.id === "working" ? "text-emerald-800" : "text-red-700"
              )}
            >
              {x.id === "working" ? <HardHat className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" /> : <Ban className="h-5 w-5 shrink-0 max-[419px]:hidden" aria-hidden="true" />}
              <span className="min-w-0 text-center [overflow-wrap:normal]">{x.label}</span>
              <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-white/25" : "bg-white text-zinc-500")}>{data ? x.n : "…"}</span>
            </button>
          );
        })}
      </div>

      {/* Coolies / Contractors */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-950 p-1.5">
        {(
          [
            { id: "ALL" as const, label: t("All"), n: inTab.length },
            { id: "COOLIE" as const, label: t("Coolies"), n: inTab.filter((p) => p.kind === "COOLIE").length },
            { id: "CONTRACTOR" as const, label: t("Contractors"), n: inTab.filter((p) => p.kind === "CONTRACTOR").length },
          ]
        ).map((x) => {
          const on = kind === x.id;
          return (
            <button
              key={x.id}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setKind(x.id);
                setLimit(PAGE);
              }}
              className={cn(
                "flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-center text-[15px] font-bold leading-tight transition-colors sm:min-h-12 sm:flex-row sm:gap-1.5 sm:text-base",
                on ? "bg-orange-600 text-white shadow-sm" : "text-zinc-200 hover:bg-zinc-900"
              )}
            >
              <span className="min-w-0 [overflow-wrap:normal]">{x.label}</span>
              <span className={cn("shrink-0 rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-white/25" : "bg-white text-zinc-500")}>{data ? x.n : "…"}</span>
            </button>
          );
        })}
      </div>

      <SearchBox
        value={q}
        onChange={(v) => {
          setQ(v);
          setLimit(PAGE);
        }}
        placeholder={t("Name or number")}
      />

      {!data ? (
        <ul className="space-y-2" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="h-[72px] animate-pulse rounded-2xl bg-zinc-900 shadow-card" />
          ))}
        </ul>
      ) : shown.length === 0 ? (
        <p className="rounded-[22px] border border-zinc-800 bg-white px-5 py-8 text-center text-base text-zinc-400 shadow-card">
          {needle ? t("Nothing matches.") : tab === "off" ? t("No one is marked not working.") : t("No one here.")}
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {shown.map((p) => {
              const isIn = inside(p.no, p.kind, p.name);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onPointerDown={() => prefetchSirosPerson(p.no)}
                    onClick={() => setOpenNo(p.no)}
                    className={cn(
                      "flex min-h-[72px] w-full items-center gap-3 rounded-2xl border-[1.5px] bg-zinc-900 px-3 py-2.5 text-left shadow-card transition-colors hover:bg-zinc-950 active:scale-[0.99]",
                      p.notWorking ? "border-red-300" : "border-zinc-700"
                    )}
                  >
                    <NoBadge no={p.no} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-lg font-bold leading-snug text-zinc-100">{p.name}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-medium text-zinc-500">{p.kind === "CONTRACTOR" ? t("Contractor") : p.gender ? t(p.gender) : t("Coolie")}</span>
                        {p.notWorking ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 font-semibold text-red-700">
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" /> {t("Not working")}
                          </span>
                        ) : isIn ? (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-700">{t("Inside now")}</span>
                        ) : null}
                      </span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          {list.length > shown.length && (
            <button
              type="button"
              onClick={() => setLimit((n) => n + PAGE)}
              className="flex h-12 w-full items-center justify-center rounded-2xl border-[1.5px] border-zinc-600 bg-white text-base font-bold text-zinc-100 shadow-card hover:bg-zinc-950"
            >
              {t("Show more")} <span className="ml-1.5 font-normal text-zinc-500 tabular-nums">({list.length - shown.length})</span>
            </button>
          )}
        </>
      )}

      <AddSirosPerson
        open={adding}
        onClose={() => setAdding(false)}
        onRegistered={(p) => {
          // Show the new person in the list (it reloads by itself from the live update)
          setTab("working");
          setKind("ALL");
          setQ(String(p.no));
          setLimit(PAGE);
        }}
      />
      <SirosPersonDialog
        no={openNo}
        onClose={() => setOpenNo(null)}
        renderPhoto={(v, onPhoto) => <PhotoInput id="cl-siros-edit-photo" value={v} onChange={onPhoto} registerKey="SIROS_DAILY_LABOUR" label={t("Photo")} required />}
      />
    </div>
  );
}

const plusCls =
  "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(210,52,32,0.75)] transition-transform active:scale-95";

const choiceCls =
  "flex min-h-[5.5rem] w-full items-center gap-4 rounded-3xl border-2 px-5 text-left shadow-card transition-transform active:scale-[0.98]";

/** "+": Coolie or Contractor first, then the new-person form (photo, name, gender or phone; the number at once) */
function AddSirosPerson({ open, onClose, onRegistered }: { open: boolean; onClose: () => void; onRegistered?: (p: SirosPerson) => void }) {
  const t = useT();
  const [kind, setKind] = useState<"COOLIE" | "CONTRACTOR" | null>(null);
  return (
    <>
      <Modal open={open && !kind} onClose={onClose} title={t("Add coolie or contractor")} className="max-w-md">
        <div className="grid grid-cols-1 gap-3">
          <button type="button" onClick={() => setKind("COOLIE")} className={cn(choiceCls, "border-orange-500/60 bg-orange-500/10")}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
              <UserRound className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-xl font-bold leading-tight text-[#b4321f]">{t("Coolie")}</span>
          </button>
          <button type="button" onClick={() => setKind("CONTRACTOR")} className={cn(choiceCls, "border-sky-500/60 bg-sky-500/10")}>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-sky-400 to-sky-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
              <HardHat className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-xl font-bold leading-tight text-sky-800">{t("Contractor")}</span>
          </button>
        </div>
      </Modal>
      <NewSirosPersonDialog
        kind={open ? kind : null}
        renderPhoto={(v, onPhoto) => <PhotoInput id="cl-siros-new-photo" value={v} onChange={onPhoto} registerKey="SIROS_DAILY_LABOUR" label={t("Photo")} required />}
        onClose={() => {
          setKind(null);
          onClose();
        }}
        onRegistered={(p) => onRegistered?.(p)}
      />
    </>
  );
}

/** Registers screen (Labour): a tap asks Add new or Old records (the Coolie list); "+" adds straight away */
export function CoolieListTile() {
  const t = useT();
  const router = useRouter();
  const [choice, setChoice] = useState(false);
  const [adding, setAdding] = useState(false);
  // The count shows once the choice is open (the same cached list the coolie books use)
  const data = useSirosPeople(choice);
  return (
    <li data-register-row="COOLIE_LIST" className="relative min-w-0 rounded-3xl transition-colors duration-700 [contain:layout]">
      <Link
        href="/security/coolies"
        prefetch={true}
        onClick={(e) => {
          e.preventDefault();
          rememberOpenedRegister("COOLIE_LIST");
          setChoice(true);
        }}
        className="flex h-full min-h-[8.5rem] flex-col gap-2 rounded-3xl border-2 border-teal-500/70 bg-gradient-to-b from-teal-50/70 to-teal-100/60 p-3.5 shadow-[0_12px_26px_-16px_rgba(13,148,136,0.65)] ring-4 ring-teal-500/[0.07] transition-[background-color,transform] hover:from-teal-50 hover:to-teal-100 active:scale-[0.98]"
      >
        {/* The same card size as the Security registers, in teal with its own strong border (people, not a book) */}
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-teal-500 to-teal-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_6px_14px_-8px_rgba(13,148,136,0.8)]">
          <Users className="h-6 w-6" aria-hidden="true" />
        </span>
        <span className="text-balance break-words text-base font-bold leading-snug text-zinc-100 [hyphens:manual] sm:text-lg">{t("Coolie details")}</span>
      </Link>
      <button
        type="button"
        onClick={() => setAdding(true)}
        aria-label={`${t("Add coolie or contractor")} — ${t("Coolie details")}`}
        className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-orange-600 text-white shadow-[0_4px_10px_-6px_rgba(207,62,37,0.6)] transition-[background-color,transform] hover:bg-orange-700 active:scale-95"
      >
        <Plus className="h-5 w-5" />
      </button>

      <Modal open={choice} onClose={() => setChoice(false)} title={t("Coolie details")} className="max-w-md">
        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={() => {
              setChoice(false);
              setAdding(true);
            }}
            className={cn(choiceCls, "border-orange-500/60 bg-orange-500/10")}
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
              <UserPlus className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-xl font-bold leading-tight text-[#b4321f]">{t("Add new")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setChoice(false);
              router.push("/security/coolies");
            }}
            className={cn(choiceCls, "border-zinc-600 bg-zinc-900")}
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-600">
              <FileText className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-xl font-bold leading-tight text-zinc-100">{t("Old records")}</span>
            {data && <span className="shrink-0 rounded-full bg-orange-600 px-3 py-1 text-lg font-bold tabular-nums text-white">{data.people.length}</span>}
          </button>
        </div>
      </Modal>
      <AddSirosPerson open={adding} onClose={() => setAdding(false)} />
    </li>
  );
}
