"use client";

/** Reception: find a student by roll number or name: campus status, mentor, HOD, parents (read only). */
import { useEffect, useState } from "react";
import { useT } from "@/components/providers/language-provider";
import { Card } from "@/components/ui/card";
import { dt, PersonCell } from "@/components/ui/data-table";
import { LoadingPill } from "@/components/ui/loading-pill";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionPerson, ReceptionStudentRow } from "@/server/actions/reception-directory";
import { EmptyLine, ErrorCard, StatusChip, TableSkeleton, useHeld, whenOf } from "./parts";

type Result =
  | { error: string }
  | { success: true; rows: ReceptionStudentRow[]; total: number; page: number; pageSize: number; needsQuery: boolean };

function PhoneLink({ phone }: { phone: string }) {
  if (!phone) return <span className="text-zinc-500">—</span>;
  return (
    <a href={`tel:${phone}`} className="font-medium tabular-nums text-orange-600 hover:underline">
      {phone}
    </a>
  );
}

function Contacts({ people, empty }: { people: ReceptionPerson[]; empty: string }) {
  if (!people.length) return <span className="text-zinc-500">{empty}</span>;
  return (
    <div className="space-y-1">
      {people.map((p, i) => (
        <div key={i} className="min-w-0">
          <p className="truncate text-[13px] text-zinc-300">{p.name || "—"}</p>
          {p.phone && <PhoneLink phone={p.phone} />}
        </div>
      ))}
    </div>
  );
}

function classOf(s: ReceptionStudentRow, t: (k: string) => string) {
  const kind = s.studentType === "HOSTELLER" ? `${t("Hosteller")}${s.hostel ? ` · ${s.hostel}` : ""}` : t("Day scholar");
  return [s.department, s.year, s.section ? `${t("Section")} ${s.section}` : "", kind].filter(Boolean).join(" · ");
}

function CampusChip({ s }: { s: ReceptionStudentRow }) {
  const t = useT();
  return s.campus === "OUTSIDE" ? (
    <StatusChip compact tone="warn">
      {s.pass ? `${t("Out of campus")} · ${s.pass.label}${s.pass.backBy ? ` · ${t("back by")} ${whenOf(s.pass.backBy)}` : ""}` : t("Out of campus")}
    </StatusChip>
  ) : (
    <StatusChip compact tone="good">{t("On campus")}</StatusChip>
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
  const shown = useHeld(res);
  const pending = ready && !res && !problem && !!shown;

  // The next page is fetched ahead, so Next opens at once
  useEffect(() => {
    if (!res || res.page * res.pageSize >= res.total) return;
    const next = res.page + 1;
    prefetchGateData(`reception-students|${needle}|${next}`, () => callGate("getReceptionStudents", [needle, next], 15_000), []);
  }, [res, needle]);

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
      <LoadingPill active={pending} />
      {!ready ? (
        <EmptyLine>{t("Type a roll number or a name to find a student")}</EmptyLine>
      ) : loading && !shown && !problem ? (
        <TableSkeleton />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : shown && shown.rows.length === 0 && !pending ? (
        <EmptyLine>{t("No student matches your search")}</EmptyLine>
      ) : shown ? (
        <div className={`space-y-4 transition-opacity ${pending ? "pointer-events-none opacity-60" : ""}`}>
          <Card className="mt-1 overflow-hidden">
            <div className={`hidden md:block ${dt.wrap}`}>
              <table className={`${dt.table} table-fixed`}>
                <colgroup>
                  <col className="w-[27%]" />
                  <col className="w-[19%]" />
                  <col className="w-[14%]" />
                  <col className="w-[22%]" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th className={dt.th}>{t("Student")}</th>
                    <th className={dt.th}>{t("Status")}</th>
                    <th className={dt.th}>{t("Phone")}</th>
                    <th className={dt.th}>{t("Parents")}</th>
                    <th className={dt.th}>{t("Mentor / HOD")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((s) => (
                    <tr key={s.id} className={`${dt.tr} align-top`}>
                      <td className={dt.td}>
                        <PersonCell name={s.name} chip={<span className={dt.chip}>{s.roll}</span>} sub={classOf(s, t)} />
                      </td>
                      <td className={dt.td}>
                        <CampusChip s={s} />
                      </td>
                      <td className={`${dt.td} whitespace-nowrap`}>
                        <PhoneLink phone={s.phone} />
                      </td>
                      <td className={dt.tdMuted}>
                        <Contacts people={s.parents.map((p) => ({ ...p, name: `${p.relation ? `${t(p.relation)}: ` : ""}${p.name}` }))} empty={t("No parent details recorded")} />
                      </td>
                      <td className={dt.tdMuted}>
                        <Contacts people={[...s.mentors, ...(s.hod ? [{ ...s.hod, name: `${s.hod.name} (${t("HOD")})` }] : [])]} empty="—" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`md:hidden ${dt.mobileList}`}>
              {shown.rows.map((s) => (
                <li key={s.id} className={`${dt.mobileRow} flex-col`}>
                  <PersonCell name={s.name} chip={<span className={dt.chip}>{s.roll}</span>} sub={classOf(s, t)} className="w-full" />
                  <div className="flex w-full flex-col gap-1.5 pl-12 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <CampusChip s={s} />
                      <PhoneLink phone={s.phone} />
                    </div>
                    <Contacts people={s.parents.map((p) => ({ ...p, name: `${p.relation ? `${t(p.relation)}: ` : ""}${p.name}` }))} empty={t("No parent details recorded")} />
                    <Contacts people={[...s.mentors, ...(s.hod ? [{ ...s.hod, name: `${s.hod.name} (${t("HOD")})` }] : [])]} empty="" />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <PagerBar page={shown.page} pageSize={shown.pageSize} total={shown.total} onPageChange={setPage} itemLabel="students" />
        </div>
      ) : null}
    </div>
  );
}
