import { DEPARTMENTS } from "@/lib/constants";
import type { Translate } from "@/lib/i18n";

/**
 * A visit's host name for the screen. A department request reads "CSE department" until someone
 * meets the visitor (saved in English); in Telugu it shows "CSE విభాగం". Any other name is unchanged.
 */
export function hostNameLabel(name: string | null | undefined, t: Translate): string {
  const n = (name ?? "").trim();
  const m = /^(\S+) department$/.exec(n);
  return m && DEPARTMENTS.some((d) => d.code === m[1]) ? t("{dept} department", { dept: m[1] }) : n;
}

/** Notification texts the server saves in English (visitor alerts), shown in the screen's language */
export function noteBodyLabel(body: string, t: Translate): string {
  let m = /^(.*) came to meet you$/.exec(body);
  if (m) return t("{name} came to meet you", { name: m[1] === "A visitor" ? t("A visitor") : m[1] });
  m = /^(.*) came to meet someone in (\S+)$/.exec(body);
  if (m) return t("{name} came to meet someone in {dept}", { name: m[1] === "A visitor" ? t("A visitor") : m[1], dept: m[2] });
  m = /^(.*?): (Met another staff member|Faculty busy – message left|Faculty not in college|Didn't meet anyone – closed by Reception|Other)(?: — (.*))?$/.exec(body);
  if (m) return `${m[1] === "A visitor" ? t("A visitor") : m[1]}: ${t(m[2])}${m[3] ? ` — ${m[3]}` : ""}`;
  return body;
}
