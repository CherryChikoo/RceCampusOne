"use client";

/** Reception: faculty & staff directory with today's status (read only). */
import { useState } from "react";
import { Mail } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Card, CardContent } from "@/components/ui/card";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionFacultyRow, ReceptionFacultyStatus } from "@/server/actions/reception-directory";
import { Avatar, EmptyLine, ErrorCard, Loading, PhonePill, StatusChip, whenOf } from "./parts";

type Result = { error: string } | { success: true; rows: ReceptionFacultyRow[]; total: number; page: number; pageSize: number };

function StatusLine({ s }: { s: ReceptionFacultyStatus }) {
  const t = useT();
  if (s.kind === "OUT") {
    const back = s.backBy ? ` · ${t("back by")} ${whenOf(s.backBy)}` : "";
    return <StatusChip tone="warn">{`${t("Out on a pass")}${s.label ? ` (${s.label})` : ""}${back}`}</StatusChip>;
  }
  if (s.kind === "LEAVE") {
    return <StatusChip tone="bad">{s.label === "OD" ? t("On OD today") : t("On leave today")}{s.until && s.label !== "OD" ? ` · ${t("until")} ${new Date(s.until).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}</StatusChip>;
  }
  if (s.kind === "HALF_DAY") {
    return <StatusChip tone="info">{s.session ? `${t("Half-day CL")} (${t(s.session)})` : t("Half-day CL")}</StatusChip>;
  }
  return <StatusChip tone="good">{t("No pass today")}</StatusChip>;
}

export function FacultyDirectory() {
  const t = useT();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const needle = useDebounced(q);
  const { data, error, loading, reload } = useGateData<Result>(
    `reception-faculty|${needle}|${page}`,
    () => callGate("getReceptionFaculty", [needle, page], 15_000) as Promise<Result>,
    []
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;

  return (
    <div className="space-y-4">
      <SearchBox
        value={q}
        onChange={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t("Search name, department, phone…")}
      />
      {loading && !res && !problem ? (
        <Loading />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : res && res.rows.length === 0 ? (
        <EmptyLine>{t("No faculty or staff match your search")}</EmptyLine>
      ) : res ? (
        <>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {res.rows.map((f) => (
              <li key={f.id} className="min-w-0">
                <Card className="h-full">
                  <CardContent className="space-y-3 p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <Avatar name={f.name} src={f.photo} />
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-lg font-semibold leading-snug text-zinc-100">{f.name}</p>
                        <p className="break-words text-base text-zinc-400">{[f.department, f.designation].filter(Boolean).join(" · ") || "—"}</p>
                      </div>
                    </div>
                    <StatusLine s={f.status} />
                    <div className="flex flex-wrap items-center gap-2">
                      <PhonePill phone={f.phone} />
                    </div>
                    {f.email && (
                      <p className="flex min-w-0 items-start gap-2 text-sm text-zinc-300">
                        <Mail className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                        <span className="min-w-0 break-all">{f.email}</span>
                      </p>
                    )}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
          <PagerBar page={res.page} pageSize={res.pageSize} total={res.total} onPageChange={setPage} itemLabel="faculty and staff" />
        </>
      ) : null}
    </div>
  );
}
