/**
 * Coolie books (Siros Venture and College): who is inside right now — the
 * coolies (by list and number) and contractors (by name) on entries not yet
 * marked Out. A coolie marked Out on his own (his row has an Out time) is no
 * longer inside. Nobody can be put on another entry while inside; the check
 * spans both books, so one person can't be inside twice.
 *
 * The window is the same as the "Still inside" count on the Registers screen
 * (3 days, INSIDE_BLOCK_DAYS: an Out forgotten long ago never blocks the gate).
 */
import { prisma } from "@/lib/db/prisma";
import { COOLIE_BOOKS, REGISTER_BY_KEY, coolieListOfRow, isEntryRegister, type EntryRegister } from "@/lib/registers/definitions";
import { isStillInside, openRecordWhere } from "@/lib/registers/list-entries";

/** How far back an open entry still blocks its coolies / contractor */
const INSIDE_BLOCK_DAYS = 3;
import { effectiveData, type RegisterData } from "@/lib/registers/validate";
import { coolieKey } from "@/lib/registers/inside-key";
import { istDateString, istDateToInstant } from "@/lib/time/ist";

export type InsideNow = { coolies: string[]; contractors: string[] };


export async function sirosInside(): Promise<InsideNow> {
  // Entries from the last 3 days: an Out forgotten long ago never blocks a coolie at the gate
  // (it still shows in "Still inside" so it can be closed)
  const since = new Date(istDateToInstant(istDateString()).getTime() - (INSIDE_BLOCK_DAYS - 1) * 86_400_000);
  const base = REGISTER_BY_KEY[COOLIE_BOOKS[0] as keyof typeof REGISTER_BY_KEY];
  const rows = await prisma.registerEntry.findMany({
    where: {
      register: { in: [...COOLIE_BOOKS] },
      kind: "ORIGINAL",
      entryDate: { gte: since },
      ...(isEntryRegister(base) ? openRecordWhere(base) : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: { register: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
  });
  const coolies = new Set<string>();
  const contractors = new Set<string>();
  for (const r of rows) {
    const def = REGISTER_BY_KEY[r.register as keyof typeof REGISTER_BY_KEY] as EntryRegister | undefined;
    if (!def || !isEntryRegister(def)) continue;
    const current = effectiveData(def, (r.data ?? {}) as RegisterData, r.supplements);
    // Marked Out (or closed): everyone on it has left
    if (!isStillInside(def, current)) continue;
    const name = current.contractorName;
    if (typeof name === "string" && name.trim()) contractors.add(name.trim().toLowerCase());
    for (const w of Array.isArray(current.workers) ? (current.workers as Record<string, unknown>[]) : []) {
      if (w?.no === undefined || w.no === null || !String(w.no).trim()) continue;
      // Marked Out on his own: gone
      if (typeof w.outTime === "string" && w.outTime) continue;
      coolies.add(coolieKey(coolieListOfRow(r.register, w), String(w.no)));
    }
  }
  return { coolies: [...coolies], contractors: [...contractors] };
}

/** A new entry with someone already inside: the message to show, else null. */
export async function sirosAlreadyInside(
  data: Record<string, unknown>,
  /** The book this entry is for (its own list for rows without one) */
  bookKey: string,
  /** Already started (read in parallel with the other checks) */
  insideNow?: Promise<InsideNow>
): Promise<string | null> {
  const inside = await (insideNow ?? sirosInside());
  const name = typeof data.contractorName === "string" ? data.contractorName.trim() : "";
  if (name && inside.contractors.includes(name.toLowerCase())) {
    return `${name} is already inside on another entry. Mark that entry Out first.`;
  }
  for (const w of Array.isArray(data.workers) ? (data.workers as Record<string, unknown>[]) : []) {
    const no = w?.no !== undefined && w.no !== null ? String(w.no).trim() : "";
    if (no && inside.coolies.includes(coolieKey(coolieListOfRow(bookKey, w), no))) {
      return `Coolie ${no} (${String(w.name ?? "")}) is already inside on another entry. Mark that entry Out first.`;
    }
  }
  // Marked Not working (doesn't want to work now): not on a new entry until marked working again
  const nos = [
    ...new Set(
      (Array.isArray(data.workers) ? (data.workers as Record<string, unknown>[]) : [])
        .map((w) => (w?.no !== undefined && w.no !== null ? String(w.no).trim() : ""))
        .filter((no) => /^\d+$/.test(no))
    ),
  ];
  if (nos.length) {
    const people = await prisma.registerEntry.findMany({
      where: { register: "SIROS_PERSON", clientToken: { in: nos.map((no) => `siros-person-${no}`) } },
      select: { data: true },
    });
    const off = people.map((p) => (p.data ?? {}) as { no?: number; name?: string; notWorking?: unknown }).find((d) => !!d.notWorking);
    if (off) return `Coolie ${off.no} (${off.name ?? ""}) is marked Not working.`;
  }
  return null;
}
