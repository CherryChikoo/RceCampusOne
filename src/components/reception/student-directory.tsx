"use client";

/** Reception: find a student by roll number or name: campus status, mentor, HOD, parents (read only). */
import { useState } from "react";
import { useT } from "@/components/providers/language-provider";
import { Card, CardContent } from "@/components/ui/card";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionPerson, ReceptionStudentRow } from "@/server/actions/reception-directory";
import { Avatar, EmptyLine, ErrorCard, Loading, PhonePill, StatusChip, whenOf } from "./parts";

type Result =
  | { error: string }
  | { success: true; rows: ReceptionStudentRow[]; total: number; page: number; pageSize: number; needsQuery: boolean };

function PersonLine({ title, p }: { title: string; p: ReceptionPerson }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl bg-zinc-950 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{title}</p>
        <p className="break-words text-base font-semibold text-zinc-100">{p.name || "—"}</p>
      </div>
      <PhonePill phone={p.phone} />
    </div>
  );
}

export function StudentDirectory() {
  const t = useT();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const needle = useDebounced(q);
  const ready = needle.length >= 2;
  const { data, error, loading, reload } = useGateData<Result>(
    ready ? `reception-students|${needle}|${page}` : null,
    () => callGate("getReceptionStudents", [needle, page], 15_000) as Promise<Result>,
    []
  );
  const problem = ready ? (error ?? (data && "error" in data ? data.error : null)) : null;
  const res = ready && data && "success" in data ? data : null;

  return (
    <div className="space-y-4">
      <SearchBox
        value={q}
        onChange={(v) => {
          setQ(v);
          setPage(1);
        }}
        placeholder={t("Search by roll number or name…")}
      />
      {!ready ? (
        <EmptyLine>{t("Type a roll number or a name to find a student")}</EmptyLine>
      ) : loading && !res && !problem ? (
        <Loading />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : res && res.rows.length === 0 ? (
        <EmptyLine>{t("No student matches your search")}</EmptyLine>
      ) : res ? (
        <>
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {res.rows.map((s) => (
              <li key={s.id} className="min-w-0">
                <Card className="h-full">
                  <CardContent className="space-y-3 p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <Avatar name={s.name} src={s.photo} />
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-lg font-semibold leading-snug text-zinc-100">{s.name}</p>
                        <p className="text-base font-semibold tabular-nums text-orange-600">{s.roll}</p>
                        <p className="break-words text-base text-zinc-400">
                          {[s.department, s.year, s.section ? `${t("Section")} ${s.section}` : ""].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <StatusChip tone="info">{s.studentType === "HOSTELLER" ? `${t("Hosteller")}${s.hostel ? ` · ${s.hostel}` : ""}` : t("Day scholar")}</StatusChip>
                      {s.campus === "OUTSIDE" ? (
                        <StatusChip tone="warn">
                          {s.pass ? `${t("Out of campus")} · ${s.pass.label}${s.pass.backBy ? ` · ${t("back by")} ${whenOf(s.pass.backBy)}` : ""}` : t("Out of campus")}
                        </StatusChip>
                      ) : (
                        <StatusChip tone="good">{t("On campus")}</StatusChip>
                      )}
                    </div>
                    <div className="space-y-2">
                      {s.parents.length === 0 ? (
                        <p className="text-sm text-zinc-400">{t("No parent details recorded")}</p>
                      ) : (
                        s.parents.map((p, i) => <PersonLine key={i} title={p.relation ?? t("Parent")} p={p} />)
                      )}
                      {s.mentors.map((m, i) => (
                        <PersonLine key={`m${i}`} title={t("Mentor")} p={m} />
                      ))}
                      {s.hod && <PersonLine title={t("HOD")} p={s.hod} />}
                      {s.phone && (
                        <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl bg-zinc-950 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{t("Student")}</p>
                          <PhonePill phone={s.phone} />
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
          <PagerBar page={res.page} pageSize={res.pageSize} total={res.total} onPageChange={setPage} itemLabel="students" />
        </>
      ) : null}
    </div>
  );
}
