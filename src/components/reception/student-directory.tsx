"use client";

/** Reception: find a student by roll number or name: campus status, mentor, HOD, parents (read only). */
import { useEffect, useState } from "react";
import { useT } from "@/components/providers/language-provider";
import { Building2, GraduationCap, Home, IdCard, MapPin, UserRound, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { dt, PersonCell } from "@/components/ui/data-table";
import { LoadingPill } from "@/components/ui/loading-pill";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionPerson, ReceptionStudentRow } from "@/server/actions/reception-directory";
import { DetailModal, PersonTile, Tile, Val, rowOpen } from "./detail-parts";
import { EmptyLine, ErrorCard, PhoneRow, StatusChip, TableSkeleton, useHeld, whenOf } from "./parts";

type Result =
  | { error: string }
  | { success: true; rows: ReceptionStudentRow[]; total: number; page: number; pageSize: number; needsQuery: boolean };

function PhoneLink({ phone }: { phone: string }) {
  if (!phone) return <span className="text-zinc-500">—</span>;
  return (
    <a href={`tel:${phone}`} onClick={(e) => e.stopPropagation()} className="font-medium tabular-nums text-orange-600 hover:underline">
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

/** The short class line phones show: "CSE · 4th Yr · C · Day scholar" */
function shortClassOf(s: ReceptionStudentRow, t: (k: string) => string) {
  const kind = s.studentType === "HOSTELLER" ? t("Hosteller") : t("Day scholar");
  return [s.department, s.year, s.section, kind].filter(Boolean).join(" · ");
}

function CampusChip({ s, short }: { s: ReceptionStudentRow; short?: boolean }) {
  const t = useT();
  return s.campus === "OUTSIDE" ? (
    <StatusChip compact tone="warn">
      {s.pass && !short ? `${t("Out of campus")} · ${s.pass.label}${s.pass.backBy ? ` · ${t("back by")} ${whenOf(s.pass.backBy)}` : ""}` : t("Out of campus")}
    </StatusChip>
  ) : (
    <StatusChip compact tone="good">{t("On campus")}</StatusChip>
  );
}

export function StudentDirectory() {
  const t = useT();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<ReceptionStudentRow | null>(null);
  const needle = useDebounced(q);
  const ready = needle.length >= 2;
  const { data, error, loading, reload } = useGateData<Result>(
    ready ? `reception-students|${needle}|${page}` : null,
    () => callGate("getReceptionStudents", [needle, page], 15_000) as Promise<Result>,
    [], { keepPrevious: true }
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
                    <tr key={s.id} className={`${dt.trClickable} align-top focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40`} {...rowOpen(() => setSel(s))}>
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
                <li key={s.id} className={`${dt.mobileRow} min-h-[68px] cursor-pointer items-center!`} {...rowOpen(() => setSel(s))}>
                  <PhoneRow
                    name={s.name}
                    sub={
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`${dt.chip} shrink-0`}>{s.roll}</span>
                        <span className="truncate">{shortClassOf(s, t)}</span>
                      </span>
                    }
                    aside={<CampusChip s={s} short />}
                  />
                </li>
              ))}
            </ul>
          </Card>
          <PagerBar page={shown.page} pageSize={shown.pageSize} total={shown.total} onPageChange={setPage} itemLabel="students" />
        </div>
      ) : null}
      <DetailModal
        open={!!sel}
        onClose={() => setSel(null)}
        title={t("Student details")}
        name={sel?.name ?? ""}
        photo={sel?.photo}
        phone={sel?.phone || undefined}
        line={sel ? `${sel.roll} · ${classOf(sel, t)}` : ""}
        status={sel ? <CampusChip s={sel} /> : null}
      >
        {sel && (
          <>
            <Tile icon={<IdCard />} label={t("Roll number")}><Val>{sel.roll}</Val></Tile>
            <Tile icon={<Building2 />} label={t("Department")}><Val>{sel.department}</Val></Tile>
            <Tile icon={<GraduationCap />} label={t("Year / Section")}><Val>{[sel.year, sel.section ? `${t("Section")} ${sel.section}` : ""].filter(Boolean).join(" · ")}</Val></Tile>
            <Tile icon={<Home />} label={t("Stays")}>
              <Val>{sel.studentType === "HOSTELLER" ? t("Hosteller") : t("Day scholar")}</Val>
              {sel.studentType === "HOSTELLER" && (sel.hostel || sel.room) && (
                <p className="text-sm font-medium text-zinc-300">{[sel.hostel && `${t("Block")} ${sel.hostel}`, sel.room && `${t("Room")} ${sel.room}`].filter(Boolean).join(" · ")}</p>
              )}
            </Tile>
            <Tile icon={<MapPin />} label={t("On campus")}>
              <Val>{sel.campus === "OUTSIDE" ? t("Out of campus") : t("On campus")}</Val>
              {sel.pass && (
                <p className="text-sm font-medium text-zinc-300">{`${sel.pass.label}${sel.pass.backBy ? ` · ${t("back by")} ${whenOf(sel.pass.backBy)}` : ""}`}</p>
              )}
            </Tile>
            {sel.parents.map((p, i) => (
              <PersonTile key={`p${i}`} icon={<Users />} label={t(p.relation ?? "Parent")} name={p.name} phone={p.phone} />
            ))}
            {sel.parents.length === 0 && (
              <Tile icon={<Users />} label={t("Parents")}><Val>{t("No parent details recorded")}</Val></Tile>
            )}
            {sel.mentors.map((m, i) => (
              <PersonTile key={`m${i}`} icon={<UserRound />} label={t("Mentor")} name={m.name} phone={m.phone} />
            ))}
            {sel.hod && <PersonTile icon={<UserRound />} label={t("HOD")} name={sel.hod.name} phone={sel.hod.phone} />}
          </>
        )}
      </DetailModal>
    </div>
  );
}
