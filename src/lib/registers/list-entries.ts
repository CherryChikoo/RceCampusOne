/**
 * One page of an entry register's records (server-side only).
 *
 * Shared by the `listRegisterEntries` server action and the GET route
 * /api/registers/entries. The screens load lists through the route: server
 * actions are queued one at a time in the browser, so a list fetched that way
 * waits behind every other action (staff list, a save…), while plain GET
 * requests run in parallel and can be prefetched.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import type { AuthUser } from "@/lib/auth/helpers";
import { getRegisterAccess } from "./access";
import { MAX_CODE_TRIES, canOverrideVisitExit } from "@/lib/visits/passes";
import { getEntryRegister } from "./catalog";
import { hasInsideChoice } from "./inside-choice";
import { WORK_FOR_SEP } from "./work-for-groups";
import { MERGED_VIEWS, WORK_FOR_MAX, bookKeysOf, isMergedKey, pendingActions, type EntryRegister, type MergedKey } from "./definitions";
import { effectiveData, type RegisterData } from "./validate";
import { istDateString, istDayRangeFromParam, parseDateParam, parsePageParam } from "@/lib/time/ist";
import { everyWord } from "@/lib/search/words";

export const REGISTER_PAGE_SIZE = 10;
const PAGE_SIZE = REGISTER_PAGE_SIZE;

/** Roles that can open the registers */
export const REGISTER_VIEW_ROLES = ["SECURITY", "ADMIN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR", "ESTATE_MANAGER", "CIVIL_ENGINEER", "CIVIL_SUPERVISOR"] as const;

/** IST day range for a "YYYY-MM-DD" filter; null for "all" (no date filter). */
export function registerDayFilter(date?: string | null) {
  if (!date || date === "all") return null;
  const d = parseDateParam(date);
  return d ? istDayRangeFromParam(d) : istDayRangeFromParam(istDateString());
}

/** "Still inside": records not finished in the last this-many days (Admission Book: today and yesterday) */
export const OPEN_LOOKBACK_DAYS = 60;

/**
 * Records whose other side is not recorded yet and that are not closed, as the
 * database can check it (the exact rule, isStillInside, runs on what is left).
 * Null for registers without In / Out.
 */
export function openRecordWhere(def: Pick<EntryRegister, "movement">): Prisma.RegisterEntryWhereInput | null {
  const m = def.movement;
  if (!m || m.single) return null;
  const timeDone = (k: string): Prisma.RegisterEntryWhereInput => ({ data: { path: [k], string_contains: ":" } });
  // Only "no later recording finished it" here: a check on the record's own data
  // would leave out every record WITHOUT that value (the database reads a
  // missing value as "unknown"); the exact rule (isStillInside) runs afterwards
  return {
    NOT: { supplements: { some: { kind: "COMPLETION", OR: [timeDone(m.in.timeKey), timeDone(m.out.timeKey), { data: { path: ["oneWay"], equals: true } }] } } },
  };
}

export { hasInsideChoice };

/**
 * How many records of each such book are still inside (not marked Out, not
 * closed), from the last OPEN_LOOKBACK_DAYS days: one small counting query.
 */
export async function countStillInside(books: Pick<EntryRegister, "key" | "movement">[], end: Date): Promise<Record<string, number>> {
  const list = books.filter(hasInsideChoice);
  if (!list.length) return {};
  const since = new Date(end.getTime() - OPEN_LOOKBACK_DAYS * DAY_MS);
  const keys = Prisma.join(list.map((d) => Prisma.sql`(${d.key}, ${d.movement!.in.timeKey}, ${d.movement!.out.timeKey})`));
  // A missing value counts as "not filled" (COALESCE), so records without it are not lost
  const rows = await prisma.$queryRaw<{ register: string; n: number }[]>`
    SELECT e.register, COUNT(*)::int AS n
    FROM register_entries e
    JOIN (VALUES ${keys}) AS b(register, in_key, out_key) ON b.register = e.register
    WHERE e.kind = 'ORIGINAL'
      AND e.entry_date >= ${since} AND e.entry_date < ${end}
      AND COALESCE(e.data->>'oneWay', 'false') <> 'true'
      AND NOT (COALESCE(e.data->>b.in_key, '') LIKE '%:%' AND COALESCE(e.data->>b.out_key, '') LIKE '%:%')
      AND NOT EXISTS (
        SELECT 1 FROM register_entries s
        WHERE s.parent_id = e.id AND s.kind = 'COMPLETION'
          AND (COALESCE(s.data->>b.in_key, '') LIKE '%:%' OR COALESCE(s.data->>b.out_key, '') LIKE '%:%' OR COALESCE(s.data->>'oneWay', 'false') = 'true')
      )
    GROUP BY e.register`;
  return Object.fromEntries(rows.map((r) => [r.register, Number(r.n)]));
}

/** Value of the "Shift" filter: one of the register's shifts, or "OTHER" (any typed shift). */
const SHIFT_FILTER_OTHER = "OTHER";

export type RegisterListParams = { register: string; date?: string; q?: string; page?: number; shift?: string; id?: string; workFor?: string };

/**
 * The real books a list covers: a merged view (Coolie Book, Gate Stock Register) is both its books
 * that this login may see; any other key is that register alone. Empty when there is no access.
 */
async function booksOfList(user: AuthUser, key: unknown) {
  const merged = isMergedKey(key) ? key : null;
  const [def, access] = await Promise.all([getEntryRegister(merged ? bookKeysOf(merged)[0] : key), getRegisterAccess(user)]);
  if (!def) return { error: "Unknown register" as const };
  const books = (merged ? bookKeysOf(merged) : [def.key]).filter((k) => access.canView(k));
  if (!books.length) return { error: "You do not have access to this register" as const };
  return { def, merged, books };
}

const registerIn = (books: string[]): Prisma.RegisterEntryWhereInput => ({ register: books.length === 1 ? books[0] : { in: books } });

/**
 * The chooser filter of a merged view ("Work for", "Labour type"): the first value = the first book;
 * the second value = the other book, older records without a saved value included; a typed value = that value in the other book.
 */
function workForWhere(view: MergedKey, value: string): Prisma.RegisterEntryWhereInput {
  const { books, values, typed, field } = MERGED_VIEWS[view];
  const v = value.toLowerCase();
  if (v === values[0].toLowerCase()) return { register: books[0] };
  if (v === values[1].toLowerCase()) {
    return typed
      ? { register: books[1], OR: [{ data: { path: [field], equals: values[1] } }, { data: { path: [field], equals: Prisma.DbNull } }] }
      : { register: books[1] };
  }
  return typed ? { register: books[1], data: { path: [field], equals: value } } : { register: "none" };
}

export async function queryRegisterEntries(user: AuthUser, params: RegisterListParams) {
  // Register lookup and access check run together (one database trip, not two)
  const found = await booksOfList(user, params?.register);
  if ("error" in found) return { error: found.error };
  const { def, merged, books } = found;
  // One value, or a group of spellings of the same place (joined by new lines): records with any of them
  const workForValues =
    merged && typeof params.workFor === "string"
      ? [...new Set(params.workFor.split(WORK_FOR_SEP).map((v) => v.trim().slice(0, WORK_FOR_MAX)).filter((v) => v && v !== "all"))].slice(0, 40)
      : [];
  const workForFilter = !workForValues.length
    ? null
    : workForValues.length === 1
    ? workForWhere(merged!, workForValues[0])
    : { OR: workForValues.map((v) => workForWhere(merged!, v)) };

  const page = parsePageParam(String(params.page ?? 1));
  const range = registerDayFilter(params.date);
  const q = typeof params.q === "string" ? params.q.trim().toLowerCase().slice(0, 100) : "";

  // Shift filter (registers with a Shift field): matches the saved value, or an admin correction of it
  const shiftField = def.fields.find((f) => f.key === "shift" && f.type === "select");
  const shiftOptions = (shiftField?.options ?? []) as readonly string[];
  const shift = typeof params.shift === "string" ? params.shift : "";
  const shiftIs = (v: string): Prisma.RegisterEntryWhereInput => ({
    OR: [
      { data: { path: ["shift"], equals: v } },
      { supplements: { some: { kind: "CORRECTION", data: { path: ["shift"], equals: v } } } },
    ],
  });
  const shiftWhere: Prisma.RegisterEntryWhereInput | null = !shiftField
    ? null
    : shiftOptions.includes(shift)
    ? shiftIs(shift)
    : shift === SHIFT_FILTER_OTHER
    ? { AND: shiftOptions.map((o) => ({ NOT: { data: { path: ["shift"], equals: o } } })) }
    : null;

  const dateWhere: Prisma.RegisterEntryWhereInput | null = range ? { entryDate: { gte: range.start, lt: range.end } } : null;
  const qWhere: Prisma.RegisterEntryWhereInput | null = q
    ? everyWord(q, (w) => [
        { searchText: { contains: w, mode: "insensitive" as const } },
        { recordedByName: { contains: w, mode: "insensitive" as const } },
        { supplements: { some: { kind: "CORRECTION" as const, searchText: { contains: w, mode: "insensitive" as const } } } },
      ])
    : null;
  // One record by its id (opened from the Bills / Coolie payments lists): no day / search filters
  const oneId = typeof params.id === "string" && /^[0-9a-f-]{36}$/i.test(params.id) ? params.id : null;
  const where: Prisma.RegisterEntryWhereInput = oneId
    ? { ...registerIn(books), kind: "ORIGINAL", id: oneId }
    : {
        ...registerIn(books),
        kind: "ORIGINAL",
        AND: [dateWhere, shiftWhere, qWhere, workForFilter].filter((w): w is Prisma.RegisterEntryWhereInput => !!w),
      };

  const select = entrySelect(def);

  const findRows = () =>
    prisma.registerEntry.findMany({
      where,
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select,
    });
  // Rows and total together: one wait (a busy day no longer waits for the count after the rows)
  // The override check (Head Security / Admin) runs in the same wait
  const [rows, total, canOverrideVisit] = await Promise.all([
    findRows(),
    prisma.registerEntry.count({ where }),
    def.visitHost ? canOverrideVisitExit(user) : Promise.resolve(false),
  ]);

  return {
    success: true as const,
    page,
    pageSize: PAGE_SIZE,
    total,
    /** May this user let a visitor out without the exit code (Head Security / Main Admin) */
    canOverrideVisit,
    entries: rows.map((r) => toListEntry(def, r)),
  };
}

const RECORDER = {
  recordedByName: true, recordedByRole: true, recordedByEmployeeId: true, recordedAtGate: true, createdAt: true,
  // Who saved it can be called (the history shows their phone number)
  recordedBy: { select: { phone: true } },
} as const;

/** What a register list sends for each record */
function entrySelect(def: EntryRegister) {
  return {
    id: true, register: true, data: true, entryDate: true, ...RECORDER,
    supplements: {
      orderBy: { createdAt: "asc" },
      select: { id: true, kind: true, data: true, reason: true, ...RECORDER },
    },
    // Meeting a faculty / staff member (the code is read only to tell if one is needed; it is never sent on)
    ...(def.visitHost
      ? {
          visitPass: {
            select: {
              hostName: true, status: true, metAt: true, code: true, attempts: true, exitMethod: true, overrideReason: true, exitedByName: true,
              receptionOutcome: true, receptionNote: true, receptionByName: true, receptionAt: true,
            },
          },
        }
      : {}),
  } satisfies Prisma.RegisterEntrySelect;
}

type Recorded = { recordedByName: string; recordedByRole: string; recordedByEmployeeId: string | null; recordedAtGate: string | null; createdAt: Date; recordedBy?: { phone: string | null } | null };
type ListRow = Recorded & {
  id: string;
  register: string;
  data: Prisma.JsonValue;
  entryDate: Date;
  supplements: (Recorded & { id: string; kind: string; data: Prisma.JsonValue; reason: string | null })[];
  visitPass?: {
    hostName: string; status: string; metAt: Date | null; code: string; attempts: number; exitMethod: string | null; overrideReason: string | null; exitedByName: string | null;
    receptionOutcome: string | null; receptionNote: string | null; receptionByName: string | null; receptionAt: Date | null;
  } | null;
};

/** One record as the register screens show it */
function toListEntry(def: EntryRegister, r: ListRow) {
  const v = r.visitPass;
  return {
    id: r.id,
    /** The book the record is in (a merged list holds two books) */
    register: r.register,
    entryDate: istDateString(r.entryDate),
    createdAt: r.createdAt.toISOString(),
    recordedByName: r.recordedByName,
    recordedByRole: r.recordedByRole,
    recordedByEmployeeId: r.recordedByEmployeeId,
    recordedAtGate: r.recordedAtGate,
    recordedByPhone: r.recordedBy?.phone ?? null,
    original: r.data as RegisterData,
    visit: v
      ? {
          hostName: v.hostName,
          open: v.status !== "EXITED",
          met: v.status === "MET",
          metAt: v.metAt?.toISOString() ?? null,
          needsCode: v.status !== "EXITED" && !!v.code,
          locked: v.attempts >= MAX_CODE_TRIES,
          exitMethod: v.exitMethod,
          overrideReason: v.overrideReason,
          exitedByName: v.exitedByName,
          receptionOutcome: v.receptionOutcome,
          receptionNote: v.receptionNote,
          receptionByName: v.receptionByName,
          receptionAt: v.receptionAt?.toISOString() ?? null,
        }
      : null,
    current: effectiveData(def, r.data as RegisterData, r.supplements),
    supplements: r.supplements.map((s) => ({
      id: s.id,
      kind: s.kind,
      data: s.data as RegisterData,
      reason: s.reason,
      createdAt: s.createdAt.toISOString(),
      recordedByName: s.recordedByName,
      recordedByRole: s.recordedByRole,
      recordedByEmployeeId: s.recordedByEmployeeId,
      recordedAtGate: s.recordedAtGate,
      recordedByPhone: s.recordedBy?.phone ?? null,
    })),
  };
}

// ─── "Inside now" (Admission Book buttons) ───────────────────────────────────

/** Records per page on the Inside now screen */
export const INSIDE_PAGE_SIZE = 20;
/** Safety limit on the records checked (two days of one register) */
const INSIDE_MAX_CHECKED = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Came in and Out is still to be recorded (the register's own Record Out rule) */
/**
 * Still waiting for its other side: Out for those who came in (labour,
 * Admission), In for what went out (a key not returned yet).
 */
export function isStillInside(def: EntryRegister, current: Record<string, unknown>) {
  return !!pendingActions(def, current).next;
}

/**
 * One page (newest first) of an In / Out register's records from today and
 * yesterday whose Out is not recorded yet (someone let in late in the evening
 * must not vanish at midnight), with how many there are in all. Only the page
 * is sent to the phone.
 */
export async function queryInsideRegisterEntries(user: AuthUser, params: { register: string; page?: number }) {
  const found = await booksOfList(user, params?.register);
  if ("error" in found) return { error: found.error };
  const { def, books } = found;
  const m = def.movement;
  const requested = parsePageParam(String(params?.page ?? 1));
  const empty = { success: true as const, page: 1, pageSize: INSIDE_PAGE_SIZE, total: 0, canOverrideVisit: false, entries: [] as ReturnType<typeof toListEntry>[] };
  if (!m || m.single) return empty;

  const today = istDayRangeFromParam(istDateString());
  // Admission Book: today and yesterday; the other In / Out books: anything not finished lately
  const days = def.key === "ADMISSION" ? 2 : OPEN_LOOKBACK_DAYS;
  // Step 1 (light): every record of those days that may still be inside —
  // records whose other side (or "close") was saved later are left out by the database
  const [candidates, canOverrideVisit] = await Promise.all([
    prisma.registerEntry.findMany({
      where: {
        ...registerIn(books),
        kind: "ORIGINAL",
        entryDate: { gte: new Date(today.start.getTime() - (days - 1) * DAY_MS), lt: today.end },
        ...openRecordWhere(def),
      },
      orderBy: [{ entryDate: "desc" }, { createdAt: "desc" }],
      take: INSIDE_MAX_CHECKED,
      select: { id: true, data: true, supplements: { select: { kind: true, data: true, createdAt: true } } },
    }),
    def.visitHost ? canOverrideVisitExit(user) : Promise.resolve(false),
  ]);
  // The exact rule, on what is left (corrections, Out typed in with the record…)
  const insideIds = candidates
    .filter((r) => isStillInside(def, effectiveData(def, r.data as RegisterData, r.supplements)))
    .map((r) => r.id);

  const total = insideIds.length;
  // A page past the end (its last records just went out): the last page instead
  const page = Math.min(requested, Math.max(1, Math.ceil(total / INSIDE_PAGE_SIZE)));
  const ids = insideIds.slice((page - 1) * INSIDE_PAGE_SIZE, page * INSIDE_PAGE_SIZE);
  if (!ids.length) return { ...empty, canOverrideVisit };

  // Step 2: the full records of this page only
  const rows = await prisma.registerEntry.findMany({ where: { id: { in: ids } }, select: entrySelect(def) });
  const order = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return {
    success: true as const,
    page,
    pageSize: INSIDE_PAGE_SIZE,
    total,
    canOverrideVisit,
    entries: rows.map((r) => toListEntry(def, r)),
  };
}
