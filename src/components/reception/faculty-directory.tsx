"use client";

/** Reception: faculty & staff directory with today's status (read only). */
import { useEffect, useState } from "react";
import { useT } from "@/components/providers/language-provider";
import { Briefcase, Building2, CalendarDays, IdCard, Mail, Phone } from "lucide-react";
import { Card } from "@/components/ui/card";
import { dt, PersonCell } from "@/components/ui/data-table";
import { LoadingPill } from "@/components/ui/loading-pill";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { useDebounced } from "@/hooks/use-paged-list";
import { prefetchGateData, useGateData } from "@/lib/gate-cache";
import { callGate } from "@/lib/gate-call";
import type { ReceptionFacultyRow, ReceptionFacultyStatus } from "@/server/actions/reception-directory";
import { DetailModal, Tile, Val, rowOpen } from "./detail-parts";
import { EmptyLine, PhonePill, ErrorCard, StatusChip, TableSkeleton, useHeld, whenOf } from "./parts";

type Result = { error: string } | { success: true; rows: ReceptionFacultyRow[]; total: number; page: number; pageSize: number };

const GROUPS = [
  { id: "ALL", label: "All" },
  { id: "LEADERSHIP", label: "Principal & Deans" },
  { id: "HOD", label: "HODs" },
  { id: "PROFESSOR", label: "Professors" },
  { id: "ASSOCIATE", label: "Associate Professors" },
  { id: "ASSISTANT", label: "Assistant Professors" },
  { id: "OTHER", label: "Other staff" },
];

function StatusLine({ s }: { s: ReceptionFacultyStatus }) {
  const t = useT();
  if (s.kind === "OUT") {
    const back = s.backBy ? ` · ${t("back by")} ${whenOf(s.backBy)}` : "";
    return <StatusChip compact tone="warn">{`${t("Out on a pass")}${s.label ? ` (${s.label})` : ""}${back}`}</StatusChip>;
  }
  if (s.kind === "LEAVE") {
    return <StatusChip compact tone="bad">{s.label === "OD" ? t("On OD today") : t("On leave today")}{s.until && s.label !== "OD" ? ` · ${t("until")} ${new Date(s.until).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}</StatusChip>;
  }
  if (s.kind === "HALF_DAY") {
    return <StatusChip compact tone="info">{s.session ? `${t("Half-day CL")} (${t(s.session)})` : t("Half-day CL")}</StatusChip>;
  }
  return <StatusChip compact tone="good">{t("No pass today")}</StatusChip>;
}

const ROLE_NAME: Record<string, string> = { FACULTY: "Faculty", FACULTY_ADMIN: "Head of Department", DEAN: "Dean", DIRECTOR: "Principal / Director" };

/** Today's status in words */
function statusWords(s: ReceptionFacultyStatus, t: (k: string) => string): string {
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  if (s.kind === "OUT") return `${t("Out on")} ${s.label || t("a pass")}${s.backBy ? ` · ${t("back by")} ${whenOf(s.backBy)}` : ""}`;
  if (s.kind === "LEAVE") return s.label === "OD" ? t("On OD today") : `${t("On leave")}${s.until ? ` ${t("until")} ${day(s.until)}` : ""}`;
  if (s.kind === "HALF_DAY") return s.session ? `${t("Half-day CL")} (${t(s.session)})` : t("Half-day CL");
  return t("No pass today");
}

function PhoneLink({ phone }: { phone: string }) {
  if (!phone) return <span className="text-zinc-500">—</span>;
  return (
    <a href={`tel:${phone}`} onClick={(e) => e.stopPropagation()} className="font-medium tabular-nums text-orange-600 hover:underline">
      {phone}
    </a>
  );
}

export function FacultyDirectory() {
  const t = useT();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [group, setGroup] = useState("ALL");
  const [sel, setSel] = useState<ReceptionFacultyRow | null>(null);
  const needle = useDebounced(q);
  const { data, error, loading, reload } = useGateData<Result>(
    `reception-faculty|${needle}|${page}|${group}`,
    () => callGate("getReceptionFaculty", [needle, page, group], 15_000) as Promise<Result>,
    []
  );
  const problem = error ?? (data && "error" in data ? data.error : null);
  const res = data && "success" in data ? data : null;
  const shown = useHeld(res);
  const pending = !res && !problem && !!shown;

  // The next page is fetched ahead, so Next opens at once
  useEffect(() => {
    if (!res || res.page * res.pageSize >= res.total) return;
    const next = res.page + 1;
    prefetchGateData(`reception-faculty|${needle}|${next}|${group}`, () => callGate("getReceptionFaculty", [needle, next, group], 15_000), []);
  }, [res, needle, group]);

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
      <div className="flex min-w-0 gap-2 overflow-x-auto pb-1 pt-0.5 scrollbar-none sm:flex-wrap sm:overflow-visible" role="tablist" aria-label={t("Filter by designation")}>
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={group === g.id}
            onClick={() => {
              setGroup(g.id);
              setPage(1);
            }}
            className={`inline-flex h-11 shrink-0 items-center rounded-full border px-5 text-sm font-semibold whitespace-nowrap transition-colors duration-150 ${
              group === g.id
                ? "border-transparent bg-gradient-to-b bg-origin-border from-[#ff6a55] to-[#d23420] text-white"
                : "border-zinc-800 bg-white text-zinc-300 hover:border-orange-500/40 hover:text-orange-600"
            }`}
          >
            {t(g.label)}
          </button>
        ))}
      </div>
      <LoadingPill active={pending} />
      {loading && !shown && !problem ? (
        <TableSkeleton />
      ) : problem && !res ? (
        <ErrorCard message={problem} onRetry={() => void reload()} />
      ) : shown && shown.rows.length === 0 && !pending ? (
        <EmptyLine>{t("No faculty or staff match your search")}</EmptyLine>
      ) : shown ? (
        <div className={`space-y-4 transition-opacity ${pending ? "pointer-events-none opacity-60" : ""}`}>
          <Card className="mt-1 overflow-hidden">
            <div className={`hidden md:block ${dt.wrap}`}>
              <table className={`${dt.table} table-fixed`}>
                <colgroup>
                  <col className="w-[30%]" />
                  <col className="w-[15%]" />
                  <col className="w-[20%]" />
                  <col className="w-[15%]" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    <th className={dt.th}>{t("Faculty")}</th>
                    <th className={dt.th}>{t("Department")}</th>
                    <th className={dt.th}>{t("Today")}</th>
                    <th className={dt.th}>{t("Phone")}</th>
                    <th className={dt.th}>{t("Email")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((f) => (
                    <tr key={f.id} className={`${dt.trClickable} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40`} {...rowOpen(() => setSel(f))}>
                      <td className={dt.td}>
                        <PersonCell name={f.name} sub={f.designation || undefined} />
                      </td>
                      <td className={dt.tdMuted}>{f.department || "—"}</td>
                      <td className={dt.td}>
                        <StatusLine s={f.status} />
                      </td>
                      <td className={`${dt.td} whitespace-nowrap`}>
                        <PhoneLink phone={f.phone} />
                      </td>
                      <td className={`${dt.tdMuted} truncate`} title={f.email}>
                        {f.email || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={`md:hidden ${dt.mobileList}`}>
              {shown.rows.map((f) => (
                <li key={f.id} className={`${dt.mobileRow} cursor-pointer flex-col`} {...rowOpen(() => setSel(f))}>
                  <PersonCell name={f.name} sub={[f.designation, f.department].filter(Boolean).join(" · ") || undefined} className="w-full" />
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 pl-12">
                    <StatusLine s={f.status} />
                    <PhoneLink phone={f.phone} />
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          <PagerBar page={shown.page} pageSize={shown.pageSize} total={shown.total} onPageChange={setPage} itemLabel="faculty and staff" />
        </div>
      ) : null}
      <DetailModal
        open={!!sel}
        onClose={() => setSel(null)}
        name={sel?.name ?? ""}
        photo={sel?.photo}
        line={sel ? sel.designation || t(ROLE_NAME[sel.role] ?? "Faculty") : ""}
        status={sel ? <StatusLine s={sel.status} /> : null}
      >
        {sel && (
          <>
            <Tile icon={<Building2 />} label={t("Department")}><Val>{sel.department}</Val></Tile>
            <Tile icon={<Briefcase />} label={t("Designation")}>
              <Val>{sel.designation || t(ROLE_NAME[sel.role] ?? "Faculty")}</Val>
              <p className="text-sm font-medium text-zinc-300">{t(ROLE_NAME[sel.role] ?? "Faculty")}</p>
            </Tile>
            <Tile icon={<IdCard />} label={t("Employee ID")}><Val>{sel.employeeId}</Val></Tile>
            <Tile icon={<CalendarDays />} label={t("Today")}><Val>{statusWords(sel.status, t)}</Val></Tile>
            <Tile icon={<Phone />} label={t("Phone")}>{sel.phone ? <PhonePill phone={sel.phone} /> : <Val>{""}</Val>}</Tile>
            <Tile icon={<Mail />} label={t("Email")}><p className="break-all text-base font-semibold text-zinc-100">{sel.email || "—"}</p></Tile>
          </>
        )}
      </DetailModal>
    </div>
  );
}
