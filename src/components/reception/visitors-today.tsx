"use client";

/** Reception: today's visitors (Visitors Book and Admission Book), read only. */
import { useState } from "react";
import { BookOpen, ClipboardList, Clock, DoorOpen, LogOut, Phone, UserRound, Users } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { LoadingPill } from "@/components/ui/loading-pill";
import { PagerBar } from "@/components/ui/pager-bar";
import { Card } from "@/components/ui/card";
import { dt, PersonCell } from "@/components/ui/data-table";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionVisitorRow } from "@/server/actions/reception-directory";
import { RECEPTION_LIVE } from "./warmup";
import { DetailModal, Tile, Val, rowOpen } from "./detail-parts";
import { EmptyLine, PhonePill, ErrorCard, StatusChip, TableSkeleton, clockOf, useHeld } from "./parts";

const PAGE_SIZE = 20;

type Result = { error: string } | { success: true; rows: ReceptionVisitorRow[]; counts: { total: number; inside: number; left: number } };

function PhoneLink({ phone }: { phone: string }) {
  if (!phone) return <span className="text-zinc-500">—</span>;
  return (
    <a href={`tel:${phone}`} onClick={(e) => e.stopPropagation()} className="font-medium tabular-nums text-orange-600 hover:underline">
      {phone}
    </a>
  );
}

function PassChips({ v }: { v: ReceptionVisitorRow }) {
  const t = useT();
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusChip compact tone={v.hasMeetingPass ? "info" : "calm"}>{v.hasMeetingPass ? t("Meeting pass") : t("No meeting pass")}</StatusChip>
      {v.book === "ADMISSION" && <StatusChip compact tone="calm">{t("Admission")}</StatusChip>}
    </span>
  );
}

function OutCell({ v }: { v: ReceptionVisitorRow }) {
  const t = useT();
  return v.inside ? <StatusChip compact tone="good">{t("Inside")}</StatusChip> : <span className="tabular-nums">{clockOf(v.outAt) || "—"}</span>;
}

export function VisitorsToday() {
  const t = useT();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<ReceptionVisitorRow | null>(null);
  const needle = useDebounced(q);
  const { data, error, loading, reload } = useGateData<Result>(
    `reception-visitors|${needle}`,
    () => callGate("getReceptionVisitorsToday", [needle], 15_000) as Promise<Result>,
    RECEPTION_LIVE
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;
  const shown = useHeld(res);
  const pending = !res && !problem && !!shown;
  const pageRows = shown ? shown.rows.slice((Math.min(page, Math.max(1, Math.ceil(shown.rows.length / PAGE_SIZE))) - 1) * PAGE_SIZE).slice(0, PAGE_SIZE) : [];

  return (
    <div className="space-y-4">
      {shown && (
        <div className="glass-card grid grid-cols-3 gap-2 rounded-3xl p-3 sm:p-4">
          {[
            { label: t("Visitors today"), value: shown.counts.total, icon: true },
            { label: t("Inside now"), value: shown.counts.inside },
            { label: t("Left"), value: shown.counts.left },
          ].map((m) => (
            <div key={m.label} className="flex min-w-0 items-center gap-3">
              {m.icon && (
                <span className="icon-tile hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl sm:flex">
                  <Users className="h-5 w-5" aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-[11px] font-bold uppercase tracking-[0.1em] text-[#b4412c]">{m.label}</p>
                <p className="text-2xl font-light tabular-nums text-zinc-100">{m.value}</p>
              </div>
            </div>
          ))}
        </div>
      )}
      <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder={t("Search name, phone, purpose…")} />
      <LoadingPill active={pending} />
      {loading && !shown && !problem ? (
        <TableSkeleton />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : shown && shown.rows.length === 0 && !pending ? (
        <EmptyLine>{t(needle ? "No visitor matches your search" : "No visitors today")}</EmptyLine>
      ) : shown ? (
        <div className={`space-y-4 transition-opacity ${pending ? "pointer-events-none opacity-60" : ""}`}>
        <Card className="overflow-hidden">
          <div className={`hidden md:block ${dt.wrap}`}>
            <table className={`${dt.table} table-fixed`}>
              <colgroup>
                <col className="w-[27%]" />
                <col className="w-[17%]" />
                <col className="w-[11%]" />
                <col className="w-[12%]" />
                <col className="w-[14%]" />
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th className={dt.th}>{t("Visitor")}</th>
                  <th className={dt.th}>{t("Came to meet")}</th>
                  <th className={dt.th}>{t("In")}</th>
                  <th className={dt.th}>{t("Out")}</th>
                  <th className={dt.th}>{t("Phone")}</th>
                  <th className={dt.th}>{t("Pass")}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((v) => (
                  <tr key={`${v.book}-${v.id}`} className={`${dt.trClickable} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40`} {...rowOpen(() => setSel(v))}>
                    <td className={dt.td}>
                      <PersonCell name={v.name || "—"} sub={v.purpose || undefined} />
                    </td>
                    <td className={`${dt.tdMuted} truncate`} title={v.personToMeet}>{v.personToMeet || "—"}</td>
                    <td className={`${dt.td} whitespace-nowrap tabular-nums`}>{clockOf(v.inAt) || "—"}</td>
                    <td className={`${dt.td} whitespace-nowrap`}>
                      <OutCell v={v} />
                    </td>
                    <td className={`${dt.td} whitespace-nowrap`}>
                      <PhoneLink phone={v.phone} />
                    </td>
                    <td className={dt.td}>
                      <PassChips v={v} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className={`md:hidden ${dt.mobileList}`}>
            {pageRows.map((v) => (
              <li key={`${v.book}-${v.id}`} className={`${dt.mobileRow} cursor-pointer flex-col`} {...rowOpen(() => setSel(v))}>
                <PersonCell name={v.name || "—"} sub={[v.purpose, v.personToMeet ? `${t("Came to meet")} ${v.personToMeet}` : ""].filter(Boolean).join(" · ") || undefined} className="w-full" />
                <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 pl-12 text-sm">
                  <span className="tabular-nums">{clockOf(v.inAt) || "—"} →</span>
                  <OutCell v={v} />
                  <PhoneLink phone={v.phone} />
                  <PassChips v={v} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <PagerBar page={page} pageSize={PAGE_SIZE} total={shown.rows.length} onPageChange={setPage} itemLabel="visitors" />
        </div>
      ) : null}
      <DetailModal
        open={!!sel}
        onClose={() => setSel(null)}
        name={sel?.name || "—"}
        line={sel ? (sel.book === "ADMISSION" ? t("Admission Book") : t("Visitors Book")) : ""}
        status={sel ? sel.inside ? <StatusChip compact tone="good">{t("Inside")}</StatusChip> : <StatusChip compact tone="calm">{t("Left")}</StatusChip> : null}
      >
        {sel && (
          <>
            <Tile icon={<Phone />} label={t("Phone")}>{sel.phone ? <PhonePill phone={sel.phone} /> : <Val>{""}</Val>}</Tile>
            <Tile icon={<ClipboardList />} label={t("Purpose")}><Val>{sel.purpose}</Val></Tile>
            <Tile icon={<UserRound />} label={t("Came to meet")}><Val>{sel.personToMeet}</Val></Tile>
            <Tile icon={<BookOpen />} label={t("Book")}><Val>{sel.book === "ADMISSION" ? t("Admission") : t("Visitors")}</Val></Tile>
            <Tile icon={<Clock />} label={t("In")}><Val>{clockOf(sel.inAt)}</Val></Tile>
            <Tile icon={<LogOut />} label={t("Out")}><Val>{sel.inside ? t("Inside") : clockOf(sel.outAt)}</Val></Tile>
            <Tile icon={<DoorOpen />} label={t("Meeting pass")}>
              <Val>{sel.hasMeetingPass ? t("Yes") : t("No meeting pass")}</Val>
              {sel.hasMeetingPass && sel.meeting && (
                <p className="text-sm font-medium text-zinc-300">{sel.meeting === "MET" ? t("Meeting completed") : sel.meeting === "EXITED" ? t("Left") : t("Inside")}</p>
              )}
            </Tile>
          </>
        )}
      </DetailModal>
    </div>
  );
}
