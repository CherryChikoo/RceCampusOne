"use client";

import { useEffect, useRef, useState } from "react";
import { BedDouble, Building2, BookOpen, Check, GraduationCap, Layers, Loader2, UserCog, UserX, X } from "lucide-react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { FilterSelect } from "@/components/ui/filter-select";
import { Modal } from "@/components/ui/primitives";
import { PagerBar } from "@/components/ui/pager-bar";
import { SearchBox } from "@/components/ui/search-box";
import { SlideTabs } from "@/components/ui/slide-tabs";
import { RequestList } from "@/components/requests/request-row";
import { useT } from "@/components/providers/language-provider";
import { callList } from "@/lib/gate-call";
import { useDebounced, usePagedList } from "@/hooks/use-paged-list";
import { actionErrorMessage } from "@/lib/deployment";
import { DEPARTMENTS } from "@/lib/constants";
import { yearLabel } from "@/lib/students/study";
import { assignMentorsBulk, assignWardenBulk, type BulkFilters } from "@/server/actions/mentor-bulk";
import { cn } from "@/lib/utils";
import { IconBadge } from "@/components/ui/icon-badge";

const MAX_PICKED = 1000;
// The whole college (about 5,000 students) in one go: a few database steps whatever the number
const MAX_ALL = 6000;
const MAX_MENTORS_NEW = 3;

type Mode = "replace" | "add";
type Chosen = { id: string; name: string };

const TICK_ON = "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_4px_10px_-4px_rgba(210,52,32,0.7)]";
const TICK_OFF = "bg-white ring-[1.5px] ring-inset ring-zinc-700";

function Tick({ on }: { on: boolean }) {
  return (
    <span className={cn("flex h-5 w-5 items-center justify-center rounded-[7px] transition-[background-color,box-shadow]", on ? TICK_ON : TICK_OFF)}>
      {on && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />}
    </span>
  );
}

/** Bulk mentor assignment. `admin`: any department; otherwise the HOD's own department only (the server enforces it). */
export function BulkMentors({ admin }: { admin: boolean }) {
  const t = useT();
  const [department, setDepartment] = useState("ALL");
  const [course, setCourse] = useState("ALL");
  const [year, setYear] = useState("ALL");
  const [section, setSection] = useState("ALL");
  const [search, setSearch] = useState("");
  const [noMentor, setNoMentor] = useState(false);
  const [hostellers, setHostellers] = useState(false);
  const [changingWarden, setChangingWarden] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const q = useDebounced(search);

  // Ticks and filters are remembered in this browser tab: another page, a different filter, another
  // portal page or a refresh never loses them (cleared after Assign or with ✕)
  const storeKey = `bulk-mentors|${admin ? "admin" : "hod"}`;
  const restored = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storeKey) || "null");
      if (saved && typeof saved === "object") {
        if (Array.isArray(saved.selected)) setSelected(new Set(saved.selected.filter((x: unknown) => typeof x === "string").slice(0, MAX_PICKED)));
        if (typeof saved.department === "string") setDepartment(saved.department);
        if (typeof saved.course === "string") setCourse(saved.course);
        if (typeof saved.year === "string") setYear(saved.year);
        if (typeof saved.section === "string") setSection(saved.section);
        if (typeof saved.search === "string") setSearch(saved.search);
        if (typeof saved.noMentor === "boolean") setNoMentor(saved.noMentor);
        if (typeof saved.hostellers === "boolean") setHostellers(saved.hostellers);
        if (Number.isInteger(saved.page) && saved.page > 0) setPage(saved.page);
      }
    } catch {
      /* nothing saved, or storage blocked */
    }
    restored.current = true;
  }, [storeKey]);
  useEffect(() => {
    if (!restored.current) return;
    try {
      sessionStorage.setItem(storeKey, JSON.stringify({ selected: Array.from(selected), department, course, year, section, search, noMentor, hostellers, page }));
    } catch {
      /* storage full or blocked: only the remembering is lost */
    }
  }, [storeKey, selected, department, course, year, section, search, noMentor, hostellers, page]);

  const filters: BulkFilters = { department: admin ? department : "ALL", course, year, section, q, noMentor, hostellers: admin && hostellers };
  const params = { ...filters, page };
  const list = usePagedList("bulk-mentors", params, () => callList("listBulkStudents", [params], 20_000));
  const courses = usePagedList("bulk-courses", {}, () => callList("listBulkCourses", [], 15_000));
  const data = list.data;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const count = allMatching ? total : selected.size;
  // Mentors already assigned to every picked student (all on this page): they start ticked in the window
  const picked = rows.filter((r) => selected.has(r.id));
  const currentMentors: Chosen[] =
    !allMatching && picked.length > 0 && picked.length === selected.size
      ? picked[0].mentorIds
          .map((id, i) => ({ id, name: picked[0].mentors[i] ?? "" }))
          .filter((m) => picked.every((r) => r.mentorIds.includes(m.id)))
          .slice(0, MAX_MENTORS_NEW)
      : [];
  const pageAllOn = rows.length > 0 && rows.every((r) => selected.has(r.id));

  // A new filter starts at page 1; the students already ticked stay ticked
  function reset() {
    setPage(1);
    setAllMatching(false);
  }
  function toggle(id: string) {
    setAllMatching(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_PICKED) next.add(id);
      return next;
    });
  }
  function togglePage() {
    setAllMatching(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (pageAllOn) rows.forEach((r) => next.delete(r.id));
      else for (const r of rows) if (next.size < MAX_PICKED) next.add(r.id);
      return next;
    });
  }
  function clearSelection() {
    setSelected(new Set());
    setAllMatching(false);
  }

  return (
    <div className="relative mx-auto w-full max-w-7xl space-y-5 pb-32">
      <h1 className="text-2xl font-light tracking-tight text-zinc-100 sm:text-3xl">{t("Mentors")}</h1>

      {notice && (
        <Banner tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Banner>
      )}
      {list.error && (
        <Banner
          tone="error"
          action={
            <button type="button" onClick={() => void list.reload()} className="h-11 rounded-full px-4 text-sm font-semibold text-orange-600">
              {t("Try again")}
            </button>
          }
        >
          {list.error}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {admin && (
          <FilterSelect icon={<Building2 />} label={t("Department")} value={department} onChange={(v) => { setDepartment(v); reset(); }}>
            <option value="ALL">{t("All departments")}</option>
            {DEPARTMENTS.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code}
              </option>
            ))}
          </FilterSelect>
        )}
        <FilterSelect icon={<BookOpen />} label={t("Course")} value={course} onChange={(v) => { setCourse(v); reset(); }}>
          <option value="ALL">{t("All courses")}</option>
          {(courses.data?.courses ?? []).map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect icon={<GraduationCap />} label={t("Year")} value={year} onChange={(v) => { setYear(v); reset(); }}>
          <option value="ALL">{t("All years")}</option>
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={String(y)}>
              {yearLabel(y, t)}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect icon={<Layers />} label={t("Section")} value={section} onChange={(v) => { setSection(v); reset(); }}>
          <option value="ALL">{t("All sections")}</option>
          {["A", "B", "C"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </FilterSelect>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <SearchBox value={search} onChange={(v) => { setSearch(v); reset(); }} placeholder={t("Search name or roll number")} />
        <button
          type="button"
          role="switch"
          aria-checked={noMentor}
          onClick={() => { setNoMentor((v) => !v); reset(); }}
          className={cn(
            "inline-flex h-12 shrink-0 items-center justify-center gap-2.5 rounded-full border px-5 text-[15px] font-semibold transition-colors",
            noMentor ? "border-orange-500/60 bg-orange-50 text-[#b4412c] shadow-[0_0_0_3px_rgba(255,99,74,0.12)]" : "border-orange-500/25 bg-white text-zinc-300 hover:border-orange-500/40"
          )}
        >
          <UserX className="h-4 w-4" aria-hidden="true" />
          {t("Without mentor")}
        </button>
        {admin && (
          <button
            type="button"
            role="switch"
            aria-checked={hostellers}
            onClick={() => { setHostellers((v) => !v); reset(); }}
            className={cn(
              "inline-flex h-12 shrink-0 items-center justify-center gap-2.5 rounded-full border px-5 text-[15px] font-semibold transition-colors",
              hostellers ? "border-orange-500/60 bg-orange-50 text-[#b4412c] shadow-[0_0_0_3px_rgba(255,99,74,0.12)]" : "border-orange-500/25 bg-white text-zinc-300 hover:border-orange-500/40"
            )}
          >
            <BedDouble className="h-4 w-4" aria-hidden="true" />
            {t("Hostellers")}
          </button>
        )}
      </div>

      {data && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" role="checkbox" aria-checked={pageAllOn} onClick={togglePage} className="inline-flex h-11 items-center gap-3 rounded-full pr-3 text-sm font-semibold text-zinc-300">
            <span className="flex h-11 w-10 items-center justify-center pl-2">
              <Tick on={pageAllOn} />
            </span>
            {t("Select all on this page")}
          </button>
          {pageAllOn && total > rows.length && !allMatching && (
            <button
              type="button"
              disabled={total > MAX_ALL}
              onClick={() => setAllMatching(true)}
              className="h-11 rounded-full px-3 text-sm font-semibold text-orange-600 disabled:opacity-50"
            >
              {total > MAX_ALL ? t("Too many to select all ({n})", { n: total }) : t("Select all {n} matching", { n: total })}
            </button>
          )}
        </div>
      )}

      <div className={cn("transition-opacity", list.busy && "opacity-60")}>
        {data && rows.length === 0 ? (
          <p className="glass-card rounded-3xl px-4 py-12 text-center text-base font-semibold text-zinc-300">{t("No students found")}</p>
        ) : data ? (
          <RequestList>
            {rows.map((r) => {
              const on = allMatching || selected.has(r.id);
              return (
                <li key={r.id} className="flex items-center">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`${t("Select")} ${r.name}`}
                    onClick={() => toggle(r.id)}
                    disabled={allMatching}
                    className="flex min-h-14 w-full items-center gap-1 pr-4 text-left transition-colors hover:bg-orange-500/5 active:bg-orange-500/10"
                  >
                    <span className="flex h-14 w-10 shrink-0 items-center justify-center pl-2 sm:w-11 sm:pl-3">
                      <Tick on={on} />
                    </span>
                    <span className="min-w-0 flex-1 py-2.5">
                      <span className="block truncate text-[15px] font-semibold text-zinc-100">
                        {r.name} <span className="font-normal text-zinc-400">· {r.roll}</span>
                      </span>
                      <span className="block truncate text-sm text-zinc-400">
                        {[r.department, r.year ? yearLabel(r.year, t) : null, r.section].filter(Boolean).join(" · ")}
                        {admin && r.hosteller && (
                          <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-700 ring-1 ring-inset ring-sky-200">
                            <BedDouble className="h-3 w-3" aria-hidden="true" />
                            {r.warden ?? t("No warden")}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="max-w-[45%] shrink-0 text-right">
                      {r.mentors.length === 0 ? (
                        <span className="inline-flex items-center rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-700">{t("No mentor")}</span>
                      ) : (
                        <span className="block truncate text-sm font-medium text-zinc-300">{r.mentors.join(", ")}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </RequestList>
        ) : null}
      </div>

      <PagerBar page={data?.page ?? page} pageSize={data?.pageSize ?? 50} total={total} onPageChange={setPage} itemLabel={t("students")} />

      {/* Floats just above the page arrows at the bottom (never hidden behind them) */}
      {count > 0 && (
        <div className="fixed inset-x-0 z-40 flex justify-center px-4 animate-[toastDown_220ms_ease-out]" style={{ bottom: "calc(var(--bar-bottom, 0px) + 0.75rem)" }}>
          <div className="glass-card flex w-full max-w-2xl items-center gap-2 rounded-full p-2 pl-5 shadow-[0_18px_40px_-18px_rgba(16,24,40,0.45)]">
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-zinc-100">{t("{n} selected", { n: count })}</span>
            <button type="button" onClick={clearSelection} aria-label={t("Clear")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-100">
              <X className="h-5 w-5" />
            </button>
            {admin && (
              <Button variant="outline" className="h-11 px-5" onClick={() => setChangingWarden(true)}>
                <BedDouble className="h-4 w-4" />
                {t("Change warden")}
              </Button>
            )}
            <Button className="h-11 px-6" onClick={() => setAssigning(true)}>
              <UserCog className="h-4 w-4" />
              {t("Assign mentor")}
            </Button>
          </div>
        </div>
      )}

      {changingWarden && (
        <WardenModal
          count={count}
          studentIds={Array.from(selected)}
          allMatching={allMatching}
          filters={filters}
          onClose={() => setChangingWarden(false)}
          onDone={(text, skipped) => {
            setChangingWarden(false);
            clearSelection();
            setNotice({ tone: skipped > 0 ? "warning" : "success", text });
            void list.reloadAll();
          }}
        />
      )}

      {assigning && (
        <AssignModal
          admin={admin}
          startDepartment={department}
          count={count}
          studentIds={Array.from(selected)}
          initial={currentMentors}
          allMatching={allMatching}
          filters={filters}
          onClose={() => setAssigning(false)}
          onDone={(text, skipped) => {
            setAssigning(false);
            clearSelection();
            setNotice({ tone: skipped > 0 ? "warning" : "success", text });
            void list.reloadAll();
          }}
        />
      )}
    </div>
  );
}

function AssignModal({
  admin,
  startDepartment,
  count,
  studentIds,
  initial,
  allMatching,
  filters,
  onClose,
  onDone,
}: {
  admin: boolean;
  startDepartment: string;
  count: number;
  studentIds: string[];
  initial: Chosen[];
  allMatching: boolean;
  filters: BulkFilters;
  onClose: () => void;
  onDone: (text: string, skipped: number) => void;
}) {
  const t = useT();
  const [dept, setDept] = useState(startDepartment);
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<Chosen[]>(initial);
  // Mentors already ticked (the students' current ones): add by default, so nobody's other mentors are removed by mistake
  const [mode, setMode] = useState<Mode>(initial.length > 0 ? "add" : "replace");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(search);
  const params = { department: admin ? dept : "ALL", q };
  const choices = usePagedList("bulk-mentor-choices", params, () => callList("listBulkMentorChoices", [params], 15_000));
  // The already assigned mentors first (the order never changes while ticking)
  const rows = [...(choices.data?.rows ?? [])].sort((a, b) => Number(initial.some((c) => c.id === b.id)) - Number(initial.some((c) => c.id === a.id)));

  function pick(c: Chosen) {
    setChosen((prev) => (prev.some((p) => p.id === c.id) ? prev.filter((p) => p.id !== c.id) : prev.length < MAX_MENTORS_NEW ? [...prev, c] : prev));
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const res = await assignMentorsBulk({
        studentIds: allMatching ? undefined : studentIds,
        allMatching,
        filters,
        mentorIds: chosen.map((c) => c.id),
        mode,
      });
      if ("error" in res) {
        setError(res.error);
        return;
      }
      const text = t("Mentors assigned to {n} students", { n: res.updated });
      onDone(res.skipped > 0 ? `${text} · ${t("{n} skipped (too many mentors)", { n: res.skipped })}` : text, res.skipped);
    } catch (err) {
      setError(actionErrorMessage(err, t("Something went wrong. Please try again.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t("Assign mentor")}>
      <div className="space-y-4">
        {error && (
          <Banner tone="error" onClose={() => setError(null)}>
            {error}
          </Banner>
        )}

        <SlideTabs
          label={t("Mode")}
          value={mode}
          onChange={setMode}
          options={[
            { id: "replace", label: t("Replace") },
            { id: "add", label: t("Add") },
          ]}
          className="w-full"
        />

        {admin && (
          <FilterSelect icon={<Building2 />} label={t("Department")} value={dept} onChange={setDept}>
            <option value="ALL">{t("All departments")}</option>
            {DEPARTMENTS.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code}
              </option>
            ))}
          </FilterSelect>
        )}
        <SearchBox value={search} onChange={setSearch} placeholder={t("Search faculty")} />

        {chosen.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {chosen.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => pick(c)}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] pl-4 pr-3 text-sm font-semibold text-white"
              >
                {c.name}
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        <div className={cn("max-h-[40vh] overflow-y-auto rounded-3xl border border-zinc-800 bg-white transition-opacity", choices.busy && "opacity-60")}>
          {choices.data && rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-zinc-400">{t("No faculty found")}</p>
          ) : (
            <ul className="divide-y divide-zinc-800/70">
              {rows.map((f) => {
                const on = chosen.some((c) => c.id === f.id);
                return (
                  <li key={f.id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => pick({ id: f.id, name: f.name })}
                      className="flex min-h-14 w-full items-center gap-3 px-4 text-left transition-colors hover:bg-orange-500/5"
                    >
                      <Tick on={on} />
                      <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-zinc-100">{f.name}</span>
                      <span className="shrink-0 text-sm text-zinc-400">{f.department}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Button className="h-12 w-full" disabled={chosen.length === 0} loading={busy} onClick={() => void confirm()}>
          {t("Assign to {n} students", { n: count })}
        </Button>
      </div>
    </Modal>
  );
}

/** Admin: one warden for all the picked hostellers (day scholars in the pick are skipped) */
function WardenModal({
  count,
  studentIds,
  allMatching,
  filters,
  onClose,
  onDone,
}: {
  count: number;
  studentIds: string[];
  allMatching: boolean;
  filters: BulkFilters;
  onClose: () => void;
  onDone: (text: string, skipped: number) => void;
}) {
  const t = useT();
  const wardens = usePagedList("bulk-wardens", {}, () => callList("listBulkWardens", [], 15_000));
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list: { id: string; name: string; hostel: string | null; students: number }[] = (wardens.data as any) ?? [];

  async function save() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const res = await assignWardenBulk({ studentIds: allMatching ? [] : studentIds, allMatching, filters, wardenId: chosen });
      if ("error" in res) {
        setError(res.error);
        return;
      }
      const name = list.find((w) => w.id === chosen)?.name ?? "";
      const text =
        res.skipped > 0
          ? t("{n} hostellers now with {w} · {s} day scholars skipped", { n: res.updated, w: name, s: res.skipped })
          : t("{n} hostellers now with {w}", { n: res.updated, w: name });
      onDone(text, res.skipped);
    } catch (e) {
      setError(actionErrorMessage(e, t("Something went wrong. Please try again.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => !busy && onClose()} title={t("Change warden")}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-400">{t("{n} students selected · only hostellers are changed", { n: count })}</p>
        {!wardens.data ? (
          <p className="flex items-center justify-center gap-2 py-6 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("Loading…")}
          </p>
        ) : (
          <div role="radiogroup" aria-label={t("Warden")} className="space-y-2">
            {list.map((w) => {
              const on = chosen === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setChosen(w.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors",
                    on ? "border-orange-500/60 bg-orange-50 shadow-[0_0_0_3px_rgba(255,99,74,0.12)]" : "border-zinc-800 bg-white hover:border-orange-500/40"
                  )}
                >
                  <IconBadge size="sm" className="h-10 w-10 rounded-xl">
                    <BedDouble className="h-5 w-5" aria-hidden="true" />
                  </IconBadge>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-zinc-100">{w.name}</span>
                    <span className="block truncate text-sm text-zinc-400">
                      {[w.hostel, t("{n} students", { n: w.students })].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Tick on={on} />
                </button>
              );
            })}
          </div>
        )}
        {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700 ring-1 ring-inset ring-red-200">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!chosen || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BedDouble className="h-4 w-4" />}
            {t("Change warden")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
