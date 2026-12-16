"use client";

/**
 * "Meeting (faculty / staff)": a plain dropdown of the portal's faculty / staff
 * (grouped by department or role). Optional — left empty when the visitor came
 * for a student or other work, and then no meeting code is made. The value is
 * the picked person's profile id.
 */
import { ThemedSelect } from "@/components/ui/themed-select";
import { useEffect, useMemo, useState } from "react";
import { useT } from "@/components/providers/language-provider";
import type { VisitHostOption } from "@/server/actions/visits";
import { callGate } from "@/lib/gate-call";
import { DEPARTMENTS, departmentBadgeClass, departmentLabel, listedDepartmentCode } from "@/lib/constants";

// Shared by every picker; fetched again when over 30 s old (staff added elsewhere show up).
// The last list shows at once meanwhile, so opening the form again never waits.
let hostsCache: { at: number; list: Promise<VisitHostOption[]> } | null = null;
let lastHosts: VisitHostOption[] | null = null;
export function loadHosts(): Promise<VisitHostOption[]> {
  if (!hostsCache || Date.now() - hostsCache.at > 30_000) {
    hostsCache = {
      at: Date.now(),
      list: callGate("getVisitHostOptions", [], 15_000)
        .then((list: VisitHostOption[]) => {
          if (Array.isArray(list)) lastHosts = list;
          return Array.isArray(list) ? list : lastHosts ?? [];
        })
        .catch(() => {
          hostsCache = null;
          return lastHosts ?? [];
        }),
    };
  }
  return hostsCache.list;
}

const selectCls =
  "flex h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base sm:text-sm text-zinc-100 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10 [&>option]:bg-zinc-900 [&_optgroup]:bg-zinc-900";

const linkCls = "min-h-11 text-left text-sm font-semibold text-orange-500 underline-offset-2 hover:underline";

/**
 * `department` + `onDepartmentChange` (both given) add "Don't know whom to meet? Choose the department":
 * a department list instead of the names; choosing one clears the person (onChange("")) and the other way round.
 */
export function HostPicker({
  id,
  value,
  onChange,
  department = "",
  onDepartmentChange,
}: {
  id: string;
  value: string;
  onChange: (profileId: string) => void;
  department?: string;
  onDepartmentChange?: (code: string) => void;
}) {
  const t = useT();
  const [hosts, setHosts] = useState<VisitHostOption[] | null>(lastHosts);
  const [byDept, setByDept] = useState(!!department);

  useEffect(() => {
    let alive = true;
    loadHosts().then((list) => alive && setHosts(list));
    return () => {
      alive = false;
    };
  }, []);

  // Department (faculty, HODs) or role (Dean, Director, Warden…) groups, A-Z
  const groups = new Map<string, VisitHostOption[]>();
  for (const h of hosts ?? []) {
    const g = h.department || h.title;
    groups.set(g, [...(groups.get(g) ?? []), h]);
  }
  const sorted = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  // Departments that have at least one person to meet
  const depts = useMemo(() => {
    const codes = new Set((hosts ?? []).map((h) => listedDepartmentCode(h.department)).filter(Boolean));
    return DEPARTMENTS.filter((d) => codes.has(d.code));
  }, [hosts]);
  const canDept = !!onDepartmentChange && depts.length > 0;

  if (canDept && byDept) {
    return (
      <div className="space-y-2">
        <ThemedSelect id={id} value={department} clearable onChange={(e) => { onChange(""); onDepartmentChange?.(e.target.value); }} className={selectCls}>
          <option value="">{t("— Select —")}</option>
          {depts.map((d) => (
            <option key={d.code} value={d.code} data-badge={d.code} data-badge-class={departmentBadgeClass(d.code)}>
              {departmentLabel(d, t)}
            </option>
          ))}
        </ThemedSelect>
        <button type="button" className={linkCls} onClick={() => { setByDept(false); onDepartmentChange?.(""); }}>
          {t("Choose a person instead")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ThemedSelect id={id} value={value} clearable onChange={(e) => onChange(e.target.value)} disabled={hosts === null} className={selectCls}>
        <option value="">{hosts === null ? t("Loading…") : t("— Not meeting faculty / staff —")}</option>
        {sorted.map(([group, people]) => (
          <optgroup key={group} label={group}>
            {people.map((h) => {
              const code = listedDepartmentCode(h.department);
              return (
                <option key={h.id} value={h.id} {...(code ? { "data-badge": code, "data-badge-class": departmentBadgeClass(code) } : {})}>
                  {h.name}
                  {h.department && h.title ? ` — ${h.title}` : ""}
                </option>
              );
            })}
          </optgroup>
        ))}
      </ThemedSelect>
      {canDept && (
        <button type="button" className={linkCls} onClick={() => { onChange(""); setByDept(true); }}>
          {t("Don't know whom to meet? Choose the department")}
        </button>
      )}
    </div>
  );
}
