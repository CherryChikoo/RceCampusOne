"use client";

/** Reception: today's visitors (Visitors Book and Admission Book), read only. */
import { useState } from "react";
import { DoorOpen, LogIn, LogOut, Users } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Card, CardContent } from "@/components/ui/card";
import { StatCard } from "@/components/ui/primitives";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionVisitorRow } from "@/server/actions/reception-directory";
import { RECEPTION_LIVE } from "./warmup";
import { EmptyLine, ErrorCard, Loading, PhonePill, StatusChip, clockOf } from "./parts";

type Result = { error: string } | { success: true; rows: ReceptionVisitorRow[]; counts: { total: number; inside: number; left: number } };

export function VisitorsToday() {
  const t = useT();
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const { data, error, loading, reload } = useGateData<Result>(
    `reception-visitors|${needle}`,
    () => callGate("getReceptionVisitorsToday", [needle], 15_000) as Promise<Result>,
    RECEPTION_LIVE
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;

  return (
    <div className="space-y-4">
      {res && (
        <div className="grid grid-cols-3 gap-3">
          <StatCard title={t("Visitors today")} value={res.counts.total} icon={<Users />} />
          <StatCard title={t("Inside now")} value={res.counts.inside} icon={<LogIn />} />
          <StatCard title={t("Left")} value={res.counts.left} icon={<LogOut />} />
        </div>
      )}
      <SearchBox value={q} onChange={setQ} placeholder={t("Search name, phone, purpose…")} />
      {loading && !res && !problem ? (
        <Loading />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : res && res.rows.length === 0 ? (
        <EmptyLine>{t(needle ? "No visitor matches your search" : "No visitors today")}</EmptyLine>
      ) : res ? (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {res.rows.map((v) => (
            <li key={`${v.book}-${v.id}`} className="min-w-0">
              <Card className="h-full">
                <CardContent className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-lg font-semibold leading-snug text-zinc-100">{v.name || "—"}</p>
                    {v.inside ? <StatusChip tone="good">{t("Inside")}</StatusChip> : <StatusChip tone="calm">{t("Left")}</StatusChip>}
                  </div>
                  {v.purpose && <p className="break-words text-base text-zinc-300">{v.purpose}</p>}
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-base">
                    <div>
                      <dt className="text-sm font-semibold text-zinc-400">{t("In")}</dt>
                      <dd className="font-semibold tabular-nums text-zinc-100">{clockOf(v.inAt) || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-sm font-semibold text-zinc-400">{t("Out")}</dt>
                      <dd className="font-semibold tabular-nums text-zinc-100">{v.inside ? t("Inside") : clockOf(v.outAt) || "—"}</dd>
                    </div>
                    <div className="col-span-2 min-w-0">
                      <dt className="text-sm font-semibold text-zinc-400">{t("Person to meet")}</dt>
                      <dd className="break-words font-semibold text-zinc-100">{v.personToMeet || "—"}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-2">
                    {v.phone && <PhonePill phone={v.phone} />}
                    <StatusChip tone={v.hasMeetingPass ? "info" : "calm"}>
                      <DoorOpen className="mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      {v.hasMeetingPass ? t("Meeting pass") : t("No meeting pass")}
                    </StatusChip>
                    {v.book === "ADMISSION" && <StatusChip tone="calm">{t("Admission")}</StatusChip>}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
