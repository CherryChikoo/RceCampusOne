/**
 * Server-side validation of register submissions, generated from the field
 * definitions. Never trust the browser: every value is re-checked here, and
 * dates / times are always set from the server clock (IST).
 */
import { firstDirection, isCoolieBook, pendingActions, type Direction, type EntryRegister, type FieldDef, isFieldRequired } from "./definitions";
import { istDateString } from "@/lib/time/ist";

export type RawPayload = {
  fields?: Record<string, unknown>;
  groups?: Record<string, unknown>;
  /** In / Out registers: the side this record starts with */
  direction?: unknown;
  /** In / Out registers: only that side happens (no return / no exit later) */
  oneWay?: unknown;
};

/** What a guard records later on a saved record. */
export type CompletionPayload = {
  /** Close the record without recording the other side */
  close?: unknown;
  /** Optional note for closing */
  note?: unknown;
  /** Record the other side (In or Out) now */
  markMovement?: unknown;
  /** Reading for that side (e.g. In Reading) */
  reading?: unknown;
  /** Going out: the reason (registers with movement.outReasonKey, e.g. Auto Book) */
  reason?: unknown;
  /** Out with counts by type (registers with movement.exitCounts), e.g. { Peddamestri: 1, Cooli: 4 } */
  exitCounts?: Record<string, unknown>;
  /** Group rows to mark out now, e.g. { workers: [0, 3] } */
  groupMarks?: Record<string, unknown>;
  /** Coolie books: why the ticked coolies go out now (optional for Security, required for the Civil Engineer) */
  workerRemark?: unknown;
  /** Security chose "Mark exit anyway": the host has not marked the meeting completed (registers with a "Meeting" picker) */
  /** Leaving after a meeting: the 4-digit exit code, or Head Security / Admin's reason to let out without it */
  visitCode?: unknown;
  visitOverride?: unknown;
};

export type StaffSnapshot = { id: string; name: string; employeeId: string | null };
export type StaffResolver = (id: string) => Promise<StaffSnapshot | null>;

type FieldValue = string | number | boolean | StaffSnapshot | string[] | null;
export type RegisterData = Record<string, FieldValue | Record<string, FieldValue>[]>;

const PHONE_RE = /^\+?[0-9][0-9\s-]{8,16}[0-9]$/;
/** Safety cap for unlimited groups (e.g. workers under one contractor) */
const HARD_GROUP_LIMIT = 500;

/** A reading as a number when it is just a number ("12450", "12,450", 12450), else null. */
function readingNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

/** Current IST wall-clock time, "HH:mm". */
export function istTimeNow(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 16);
}

/** Validates one value a guard typed. Dates and times never come from the browser. */
async function cleanValue(
  f: FieldDef,
  raw: unknown,
  resolveStaff: StaffResolver
): Promise<{ value: FieldValue } | { error: string }> {
  if (f.type === "yesno") {
    if (isBlank(raw)) return { value: null };
    if (raw === true || raw === "yes" || raw === "true") return { value: true };
    if (raw === false || raw === "no" || raw === "false") return { value: false };
    return { error: `${f.label}: choose Yes or No` };
  }
  // Several photos (e.g. the stock photos): a list of our own upload paths
  if (f.type === "photo" && f.maxPhotos) {
    const list = Array.isArray(raw) ? raw : isBlank(raw) ? [] : [raw];
    const paths: string[] = [];
    for (const p of list) {
      if (typeof p !== "string" || !/^registers\/[A-Za-z0-9_\-./]+$/.test(p) || p.includes("..")) return { error: `${f.label}: take the photo again` };
      if (!paths.includes(p)) paths.push(p);
    }
    if (paths.length > f.maxPhotos) return { error: `${f.label}: at most ${f.maxPhotos} photos` };
    return { value: paths.length ? paths : null };
  }
  if (isBlank(raw)) return { value: null };
  if (typeof raw !== "string" && typeof raw !== "number") return { error: `${f.label}: invalid value` };
  const s = String(raw).trim();

  switch (f.type) {
    case "text":
    case "person":
    case "keyHolder":
      if (s.length > 200) return { error: `${f.label}: at most 200 characters` };
      return { value: s };
    case "textarea":
      if (s.length > 1000) return { error: `${f.label}: at most 1000 characters` };
      return { value: s };
    case "phone":
      if (!PHONE_RE.test(s)) return { error: `${f.label}: enter a valid phone number (10–15 digits)` };
      return { value: s };
    case "number": {
      // Whole numbers, saved as numbers (an old record's numeric text, even "12.0", is read the same way)
      const n = Number(s.replace(/[,\s₹]/g, ""));
      if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) return { error: `${f.label}: enter a valid number` };
      return { value: Math.round(n) };
    }
    case "select":
      if (f.allowOther && !f.options?.includes(s)) {
        if (s.length > 60) return { error: `${f.label}: at most 60 characters` };
        return { value: s };
      }
      if (!f.options?.includes(s)) return { error: `${f.label}: choose one of the listed options` };
      return { value: s };
    case "department":
      if (s.length > 100) return { error: `${f.label}: at most 100 characters` };
      return { value: s };
    case "photo":
      // Only a path our own upload produced (registers/<register>/…)
      if (!/^registers\/[A-Za-z0-9_\-./]+$/.test(s) || s.includes("..")) return { error: `${f.label}: take the photo again` };
      return { value: s };
    case "staff": {
      const staff = await resolveStaff(s);
      if (!staff) return { error: `${f.label}: choose a security staff member from the list` };
      return { value: staff };
    }
    default:
      return { value: null };
  }
}

/** Validates a new value for an updatable field (status / remarks changed later from the record). */
export function validateFieldUpdate(f: FieldDef, raw: unknown): Promise<{ value: FieldValue } | { error: string }> {
  return cleanValue(f, raw, async () => null);
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Keys the server fills itself (time / date, and the movement readings handled separately). */
function serverKeys(def: EntryRegister): Set<string> {
  const keys = new Set<string>();
  for (const f of def.fields) if (f.type === "date" || f.type === "time") keys.add(f.key);
  const m = def.movement;
  if (m) {
    for (const side of [m.in, m.out]) if (side.readingKey) keys.add(side.readingKey);
    if (m.directionField) keys.add(m.directionField);
  }
  return keys;
}

/** Text used for search: names, numbers and other short fields. */
export function buildSearchText(def: EntryRegister, data: RegisterData): string {
  const parts: string[] = [];
  const push = (f: FieldDef, v: unknown) => {
    if (v === null || v === undefined) return;
    if (f.type === "staff" && typeof v === "object") {
      const s = v as StaffSnapshot;
      parts.push(s.name, s.employeeId ?? "");
    } else if (f.type !== "time" && f.type !== "date" && f.type !== "yesno" && f.type !== "photo") {
      parts.push(String(v));
    }
  };
  for (const f of def.fields) push(f, data[f.key]);
  for (const g of def.groups ?? []) {
    const rows = Array.isArray(data[g.key]) ? (data[g.key] as Record<string, FieldValue>[]) : [];
    for (const row of rows) for (const f of g.fields) push(f, row[f.key]);
  }
  return parts.join(" ").toLowerCase().replace(/\s+/g, " ").slice(0, 4000);
}

/**
 * Validates a new record. The important details of each register are
 * mandatory and everything else is optional. Dates are today; times are now; In / Out registers need a direction.
 */
export async function validateNewRecord(
  def: EntryRegister,
  payload: RawPayload,
  resolveStaff: StaffResolver,
  now: Date = new Date()
): Promise<{ data: RegisterData; entryDateStr: string } | { error: string }> {
  const fields = asRecord(payload?.fields);
  const groups = asRecord(payload?.groups);
  const today = istDateString(now);
  const time = istTimeNow(now);
  const m = def.movement;
  const skip = serverKeys(def);
  const data: RegisterData = {};
  let details = 0;

  let direction: Direction | null = null;
  if (m) {
    if (payload?.direction !== "IN" && payload?.direction !== "OUT") return { error: "Choose In or Out" };
    direction = payload.direction;
    if (!m.firstDirections.includes(direction)) {
      return { error: `A new record must start with ${m.firstDirections.map((d) => (d === "IN" ? m.in.label : m.out.label)).join(" or ")}` };
    }
  }

  for (const f of def.fields) {
    if (f.type === "date") {
      data[f.key] = today;
      continue;
    }
    if (f.type === "time") {
      // Movement times: only the chosen side, now. Any other time field: now.
      if (m && (f.key === m.in.timeKey || f.key === m.out.timeKey)) {
        const side = direction === "IN" ? m.in : m.out;
        data[f.key] = f.key === side.timeKey ? time : null;
      } else {
        data[f.key] = time;
      }
      continue;
    }
    if (skip.has(f.key)) continue;
    const res = await cleanValue(f, fields[f.key], resolveStaff);
    if ("error" in res) return { error: res.error };
    if (res.value === null && isFieldRequired(def, f.key, fields, direction)) return { error: `${f.label} is required` };
    data[f.key] = res.value;
    if (res.value !== null) details++;
  }

  if (m && direction) {
    const side = direction === "IN" ? m.in : m.out;
    const otherSide = direction === "IN" ? m.out : m.in;
    if (side.readingKey) {
      const f = def.fields.find((x) => x.key === side.readingKey)!;
      const res = await cleanValue(f, fields[side.readingKey], resolveStaff);
      if ("error" in res) return { error: res.error };
      data[side.readingKey] = res.value;
      if (res.value !== null) details++;
    }
    if (otherSide.readingKey && otherSide.readingKey !== side.readingKey) data[otherSide.readingKey] = null;
    if (m.directionField) data[m.directionField] = direction === "IN" ? "In" : "Out";
    data.direction = direction;
    if (payload?.oneWay === true && !m.single && !m.noOneWay) data.oneWay = true;
    // e.g. Non-Returnable: goes out, never comes back
    if (!m.single && m.oneWayWhen && data[m.oneWayWhen.field] === m.oneWayWhen.value) data.oneWay = true;
  }

  for (const g of def.groups ?? []) {
    const list = Array.isArray(groups[g.key]) ? (groups[g.key] as unknown[]) : [];
    const rows: Record<string, FieldValue>[] = [];
    for (const item of list) {
      const raw = asRecord(item);
      const typed = g.fields.filter((f) => f.type !== "time" && f.type !== "date");
      if (typed.every((f) => isBlank(raw[f.key]))) continue; // empty row
      const row: Record<string, FieldValue> = {};
      for (const f of g.fields) {
        if (f.type === "time") {
          row[f.key] = f.completion ? null : time;
          continue;
        }
        const res = await cleanValue(f, raw[f.key], resolveStaff);
        if ("error" in res) return { error: `${g.itemLabel} ${rows.length + 1} — ${res.error}` };
        if (res.value === null && g.required?.includes(f.key)) {
          return { error: `${g.itemLabel} ${rows.length + 1} — ${f.label} is required` };
        }
        row[f.key] = res.value;
      }
      rows.push(row);
    }
    const limit = g.max ?? HARD_GROUP_LIMIT;
    if (rows.length > limit) return { error: `At most ${limit} ${g.label.toLowerCase()} per record` };
    data[g.key] = rows;
    details += rows.length;
  }
  // Boxes hidden while their button is on (e.g. bill details after "No bill"): not saved
  for (const f of def.fields) if (f.hideWhen && data[f.hideWhen] === true) data[f.key] = null;
  // Boxes shown only after their button: ignored when the button is off, required while on (if so marked)
  for (const f of def.fields) {
    if (!f.showWhen) continue;
    if (data[f.showWhen] !== true) {
      data[f.key] = null;
      continue;
    }
    if (f.requiredWhenShown && (data[f.key] === null || data[f.key] === undefined || data[f.key] === "")) return { error: `${f.label} is required` };
  }
  // A button that also sets a status when on (e.g. "Bill taken now" → Bill taken)
  for (const f of def.fields) if (f.setsFlag && data[f.key] === true) data[f.setsFlag] = true;
  // Lists that need at least some rows (e.g. one worker)
  for (const g of def.groups ?? []) {
    const n = Array.isArray(data[g.key]) ? (data[g.key] as unknown[]).length : 0;
    if (g.minRows && n < g.minRows) return { error: `Add at least one ${g.itemLabel.toLowerCase()}` };
  }
  // College Daily Labour: total and types come from the workers list
  if ((def.key === "DAILY_LABOUR" || def.key === "LABOUR_CONTRACT") && Array.isArray(data.workers)) {
    const rows = data.workers as Record<string, unknown>[];
    let total = 0;
    const byType = new Map<string, number>();
    for (const [i, r] of rows.entries()) {
      const c = Number(r.count);
      if (!Number.isInteger(c) || c < 1 || c > 1000) return { error: `Worker ${i + 1} — Count must be a whole number (1 or more)` };
      total += c;
      const type = String(r.workerType ?? "");
      if (byType.has(type)) return { error: `${type}: add it only once` };
      byType.set(type, c);
    }
    data.workerCount = total;
    data.workerType = [...byType].map(([type, c]) => `${type} × ${c}`).join(", ");
  }
  // Siros Venture labour: the coolie count is the coolies added (never typed)
  if (isCoolieBook(def.key)) data.totalWorkers = Array.isArray(data.workers) ? (data.workers as unknown[]).length : 0;

  if (details === 0) return { error: "Enter at least one detail" };
  for (const anyOf of def.requiredAny ?? []) {
    if (anyOf.every((k) => data[k] === null || data[k] === undefined || data[k] === "")) {
      const names = anyOf.map((k) => def.fields.find((f) => f.key === k)?.label ?? k);
      return { error: `${names.join(" or ")} is required` };
    }
  }

  if (isCoolieBook(def.key)) {
    const total = typeof data.totalWorkers === "number" ? data.totalWorkers : null;
    const workers = Array.isArray(data.workers) ? data.workers.length : 0;
    if (total !== null && !Number.isInteger(total)) return { error: "Total workers must be a whole number" };
    if (total !== null && workers > total) return { error: `You listed ${workers} workers but the total under the contractor is ${total}` };
  }
  if ((def.key === "DAILY_LABOUR" || def.key === "LABOUR_CONTRACT") && typeof data.workerCount === "number" && !Number.isInteger(data.workerCount)) {
    return { error: "Worker count must be a whole number" };
  }

  return { data, entryDateStr: today };
}

/** Each group of workers that went out (College Daily Labour / Contract): when, how many of each, and in all */
export type ExitBatch = { time: string; total: number; counts: string; n: Record<string, number> };

/** The groups that went out so far (newest last) */
export function exitBatches(data: Record<string, unknown>): ExitBatch[] {
  return Array.isArray(data.exits) ? (data.exits as unknown as ExitBatch[]).filter((b) => b && typeof b === "object" && typeof b.time === "string") : [];
}

/** Workers by type: how many came in, how many went out so far, how many are still inside */
export function workersInside(def: EntryRegister, data: Record<string, unknown>): { type: string; came: number; out: number; inside: number }[] {
  const key = def.movement?.exitCounts;
  if (!key) return [];
  const came = new Map<string, number>();
  for (const r of Array.isArray(data[key]) ? (data[key] as Record<string, unknown>[]) : []) {
    const type = String(r.workerType ?? "");
    if (type) came.set(type, (came.get(type) ?? 0) + (Number(r.count) || 0));
  }
  const out = new Map<string, number>();
  for (const b of exitBatches(data)) for (const [type, n] of Object.entries(b.n ?? {})) out.set(type, (out.get(type) ?? 0) + (Number(n) || 0));
  return [...came].map(([type, c]) => {
    const o = Math.min(c, out.get(type) ?? 0);
    return { type, came: c, out: o, inside: c - o };
  });
}

/**
 * Validates what is recorded later on a saved record: the other side of an
 * In / Out register (time = now, plus its reading), and/or group rows marked out now.
 */
export async function validateCompletion(
  def: EntryRegister,
  current: RegisterData,
  payload: CompletionPayload,
  now: Date = new Date(),
  /** Who marks it (kept on coolies marked Out on their own) */
  by?: string
): Promise<{ data: RegisterData } | { error: string }> {
  const pending = pendingActions(def, current);
  const time = istTimeNow(now);
  const data: RegisterData = {};
  let provided = 0;

  // Close: only one side happened (e.g. the car went out and won't be logged back in)
  if (payload?.close === true) {
    if (!pending.next) return { error: "This record is already complete" };
    data.oneWay = true;
    const note = typeof payload.note === "string" ? payload.note.trim().slice(0, 200) : "";
    if (note) data.closeNote = note;
    return { data };
  }

  if (payload?.markMovement === true) {
    if (!pending.next) return { error: "This record has nothing more to record" };
    const side = pending.next;
    data[side.timeKey] = time;
    provided++;
    // Going out: the reason, every time (Auto Book)
    const reasonKey = def.movement?.outReasonKey;
    if (side.direction === "OUT" && reasonKey) {
      const reason = typeof payload.reason === "string" ? payload.reason.trim() : "";
      if (!reason) return { error: "Enter the reason for going out" };
      if (reason.length > 200) return { error: "Reason: at most 200 characters" };
      data[reasonKey] = reason;
    }
    // Labour books: some workers go out now (their own time); the record's Out
    // time is set when the last of them has gone
    const countsGroup = def.movement?.exitCounts;
    if (side.direction === "OUT" && countsGroup) {
      const raw = payload.exitCounts && typeof payload.exitCounts === "object" ? (payload.exitCounts as Record<string, unknown>) : {};
      const now = workersInside(def, current);
      let total = 0;
      const parts: string[] = [];
      const n: Record<string, number> = {};
      for (const w of now) {
        const c = Number(raw[w.type] ?? 0);
        if (!Number.isInteger(c) || c < 0) return { error: `${w.type}: enter a whole number` };
        if (c > w.inside) return { error: `${w.type}: only ${w.inside} still inside` };
        if (c === 0) continue;
        total += c;
        n[w.type] = c;
        parts.push(`${w.type} × ${c}`);
      }
      if (total === 0) return { error: "Enter how many are going out now" };
      data.exits = [{ time, total, counts: parts.join(", "), n }] as unknown as RegisterData[string];
      const stillInside = now.reduce((sum, w) => sum + w.inside, 0) - total;
      if (stillInside > 0) {
        // Not everyone yet: the record stays open for the rest
        delete data[side.timeKey];
      } else {
        // The last group: the Out time, and how many went out in all
        const all = [...exitBatches(current), { n }];
        const totals = new Map<string, number>();
        for (const b of all) for (const [type, c] of Object.entries(b.n ?? {})) totals.set(type, (totals.get(type) ?? 0) + (Number(c) || 0));
        data.outCounts = [...totals].map(([type, c]) => `${type} × ${c}`).join(", ");
        data.outTotal = [...totals.values()].reduce((a, b) => a + b, 0);
      }
    }
    // Siros Venture labour: Out is for everyone at once (the contractor and every coolie still in)
    if (side.direction === "OUT" && isCoolieBook(def.key)) {
      for (const { group, field, open } of pending.groups) {
        if (field && open.length) data[group.key] = open.map((index) => ({ index, [field.key]: time, ...(isCoolieBook(def.key) ? { final: true } : {}) }));
      }
    }
    if (side.readingKey && !isBlank(payload.reading)) {
      // Readings are free text (e.g. "12,450 km", "Full tank"); compared only when both are plain numbers
      const text = String(payload.reading).trim();
      if (text.length > 100) return { error: "Reading: at most 100 characters" };
      const otherReadingKey = side.direction === "IN" ? def.movement!.out.readingKey : def.movement!.in.readingKey;
      const n = readingNumber(text);
      const other = readingNumber(otherReadingKey ? current[otherReadingKey] : null);
      if (n !== null && other !== null) {
        if (side.direction === "IN" && n < other) return { error: "In reading cannot be less than the out reading" };
        if (side.direction === "OUT" && n > other) return { error: "Out reading cannot be more than the in reading" };
      }
      data[side.readingKey] = text;
    }
  }

  const marks = asRecord(payload?.groupMarks);
  const outNote = typeof payload?.workerRemark === "string" ? payload.workerRemark.trim() : "";
  if (outNote.length > 200) return { error: "Remark: at most 200 characters" };
  for (const { group, field, open } of pending.groups) {
    const raw = Array.isArray(marks[group.key]) ? (marks[group.key] as unknown[]) : [];
    const indices = [...new Set(raw.map(Number).filter((i) => Number.isInteger(i) && open.includes(i)))];
    if (indices.length === 0) continue;
    // Coolies marked Out on their own: who and why are kept on each row
    const alone = isCoolieBook(def.key)
      ? { ...(outNote ? { outRemark: outNote } : {}), ...(by ? { outBy: by } : {}) }
      : {};
    const already = data[group.key];
    if (Array.isArray(already)) {
      // The record's Out stamped everyone: the ticked ones also keep the remark
      for (const u of already as unknown as Record<string, unknown>[]) if (indices.includes(Number(u.index))) Object.assign(u, alone);
    } else {
      data[group.key] = indices.map((index) => ({ index, [field!.key]: time, ...alone }));
    }
    provided += indices.length;
  }

  if (provided === 0) return { error: "Nothing selected to record" };
  return { data };
}

/** Totals kept beside the workers list, counted again after rows were added (same rules as a new record) */
function setWorkerTotals(def: EntryRegister, data: RegisterData) {
  const rows = Array.isArray(data.workers) ? (data.workers as Record<string, unknown>[]) : [];
  if (isCoolieBook(def.key)) data.totalWorkers = rows.length;
  if (def.key === "DAILY_LABOUR" || def.key === "LABOUR_CONTRACT") {
    const byType = new Map<string, number>();
    for (const r of rows) byType.set(String(r.workerType ?? ""), (byType.get(String(r.workerType ?? "")) ?? 0) + (Number(r.count) || 0));
    data.workerCount = [...byType.values()].reduce((a, b) => a + b, 0);
    data.workerType = [...byType].map(([type, c]) => `${type} × ${c}`).join(", ");
  }
}

/**
 * Coolies / workers added to a saved record (Security): the new rows of one list,
 * checked like the same rows of a new record. In-time is now; a labour type already on
 * the record may be added again (its counts are summed).
 */
export async function validateAddedRows(
  def: EntryRegister,
  groupKey: string,
  raw: unknown,
  now: Date = new Date()
): Promise<{ rows: Record<string, FieldValue>[] } | { error: string }> {
  const g = (def.groups ?? []).find((x) => x.key === groupKey && (x.picker === "sirosCoolie" || x.picker === "typedRows"));
  if (!g) return { error: "This record cannot take more rows" };
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > 200) return { error: "Add at most 200 at a time" };
  const time = istTimeNow(now);
  const rows: Record<string, FieldValue>[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (g.fields.filter((f) => f.type !== "time" && f.type !== "date").every((f) => isBlank(r[f.key]))) continue;
    const row: Record<string, FieldValue> = {};
    for (const f of g.fields) {
      if (f.type === "time") {
        row[f.key] = f.completion ? null : time;
        continue;
      }
      const res = await cleanValue(f, r[f.key], async () => null);
      if ("error" in res) return { error: `${g.itemLabel} ${rows.length + 1} — ${res.error}` };
      if (res.value === null && g.required?.includes(f.key)) return { error: `${g.itemLabel} ${rows.length + 1} — ${f.label} is required` };
      row[f.key] = res.value;
    }
    rows.push(row);
  }
  if (rows.length === 0) return { error: `Add at least one ${g.itemLabel.toLowerCase()}` };
  if (g.picker === "typedRows") {
    const seen = new Set<string>();
    for (const [i, r] of rows.entries()) {
      const c = Number(r.count);
      if (!Number.isInteger(c) || c < 1 || c > 1000) return { error: `Worker ${i + 1} — Count must be a whole number (1 or more)` };
      const type = String(r.workerType ?? "");
      if (seen.has(type)) return { error: `${type}: add it only once` };
      seen.add(type);
    }
  }
  return { rows };
}

/**
 * The values to display for a record: the original with later recordings
 * filled in. The stored rows themselves never change.
 */
export function effectiveData(
  def: EntryRegister,
  original: RegisterData,
  supplements: { kind: string; data: unknown; createdAt: Date | string }[]
): RegisterData {
  const sorted = [...supplements].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  const corrections = sorted.filter((s) => s.kind === "CORRECTION");
  const base: RegisterData = structuredClone(
    (corrections.length ? (corrections[corrections.length - 1].data as RegisterData) : original) ?? {}
  );
  const groupKeys = new Set((def.groups ?? []).map((g) => g.key));
  // A correction already holds the groups that went out before it
  const lastCorrection = corrections.length ? +new Date(corrections[corrections.length - 1].createdAt) : -Infinity;
  let addedRows = false;
  for (const c of sorted.filter((s) => s.kind === "COMPLETION")) {
    // A coolie who came back in (Mark In) is saved as a full correction: earlier Out marks must not refill his cleared Out time
    if (base.reentry === true && +new Date(c.createdAt) <= lastCorrection) continue;
    const d = (c.data ?? {}) as RegisterData;
    for (const [k, v] of Object.entries(d)) {
      if (k === "exits") {
        // Workers going out in groups: every group is added to the list
        if (+new Date(c.createdAt) > lastCorrection && Array.isArray(v)) {
          base.exits = [...(Array.isArray(base.exits) ? (base.exits as unknown[]) : []), ...v] as RegisterData[string];
        }
      } else if (k === "addRows") {
        // Coolies / workers added later: appended to their list (a correction already holds the earlier ones)
        if (+new Date(c.createdAt) > lastCorrection) {
          for (const [gk, list] of Object.entries(d.addRows as unknown as Record<string, unknown>)) {
            if (!groupKeys.has(gk) || !Array.isArray(list)) continue;
            const before = Array.isArray(base[gk]) ? (base[gk] as Record<string, FieldValue>[]) : [];
            base[gk] = [...before, ...(structuredClone(list) as Record<string, FieldValue>[])];
            addedRows = true;
          }
        }
      } else if (groupKeys.has(k)) {
        const rows = Array.isArray(base[k]) ? (base[k] as Record<string, FieldValue>[]) : [];
        for (const u of Array.isArray(v) ? (v as Record<string, FieldValue>[]) : []) {
          const row = rows[Number(u.index)];
          if (!row) continue;
          for (const [rk, rv] of Object.entries(u)) {
            if (rk !== "index" && isBlank(row[rk])) row[rk] = rv;
          }
        }
      } else if (isBlank(base[k])) {
        base[k] = v as FieldValue;
      }
    }
  }
  if (addedRows) setWorkerTotals(def, base);
  // Older records: make sure the starting side is known
  if (def.movement && !base.direction) {
    const first = firstDirection(def, base);
    if (first) base.direction = first;
  }
  return base;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Main Admin editing a saved record: every value can be corrected, including
 * dates, times, readings and group rows. The register's mandatory details
 * still apply. Returns the full replacement data.
 */
export async function validateAdminEdit(
  def: EntryRegister,
  current: RegisterData,
  payload: RawPayload,
  resolveStaff: StaffResolver
): Promise<{ data: RegisterData; entryDateStr: string | null } | { error: string }> {
  const fields = asRecord(payload?.fields);
  const groups = asRecord(payload?.groups);
  const today = istDateString();
  const data: RegisterData = {};

  const cleanAny = async (f: FieldDef, raw: unknown): Promise<{ value: FieldValue } | { error: string }> => {
    if (f.type === "date") {
      if (isBlank(raw)) return { value: null };
      const s = String(raw).trim();
      if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return { error: `${f.label}: enter a valid date` };
      if (s > today) return { error: `${f.label} cannot be in the future` };
      return { value: s };
    }
    if (f.type === "time") {
      if (isBlank(raw)) return { value: null };
      const s = String(raw).trim();
      if (!TIME_RE.test(s)) return { error: `${f.label}: enter a valid time` };
      return { value: s };
    }
    return cleanValue(f, raw, resolveStaff);
  };

  for (const f of def.fields) {
    if (def.movement?.directionField === f.key) continue;
    const res = await cleanAny(f, fields[f.key]);
    if ("error" in res) return { error: res.error };
    if (res.value === null && isFieldRequired(def, f.key, fields)) return { error: `${f.label} is required` };
    data[f.key] = res.value;
  }

  // An admin correction keeps who attached the bill and who paid it
  for (const [k, v] of Object.entries(current)) if (/^bill(Attached|Paid)/.test(k)) data[k] = v as FieldValue;

  const m = def.movement;
  if (m) {
    const dir = payload?.direction === "IN" || payload?.direction === "OUT" ? payload.direction : current.direction;
    if (dir === "IN" || dir === "OUT") {
      data.direction = dir;
      if (m.directionField) data[m.directionField] = dir === "IN" ? "In" : "Out";
    }
    // An admin correction keeps the record one-way
    if (current.oneWay === true) data.oneWay = true;
    const o = readingNumber(m.out.readingKey ? data[m.out.readingKey] : null);
    const i = readingNumber(m.in.readingKey ? data[m.in.readingKey] : null);
    if (o !== null && i !== null && i < o) return { error: "In reading cannot be less than the out reading" };
  }

  for (const g of def.groups ?? []) {
    const list = Array.isArray(groups[g.key]) ? (groups[g.key] as unknown[]) : [];
    const rows: Record<string, FieldValue>[] = [];
    const currentRows = Array.isArray(current[g.key]) ? (current[g.key] as unknown[]) : [];
    for (let idx = 0; idx < list.length; idx++) {
      const raw = asRecord(list[idx]);
      if (g.fields.every((f) => isBlank(raw[f.key]))) continue;
      const row: Record<string, FieldValue> = {};
      for (const f of g.fields) {
        const res = await cleanAny(f, raw[f.key]);
        if ("error" in res) return { error: `${g.itemLabel} ${rows.length + 1} — ${res.error}` };
        if (res.value === null && g.required?.includes(f.key)) {
          return { error: `${g.itemLabel} ${rows.length + 1} — ${f.label} is required` };
        }
        row[f.key] = res.value;
      }
      // Coolie trip history (re-entries, who marked In/Out) is not editable here: keep it for the same coolie
      if (isCoolieBook(def.key)) {
        const old = asRecord(currentRows[idx]);
        if (String(old.no ?? "") === String(row.no ?? "") && String(old.name ?? "") === String(row.name ?? "")) {
          for (const k of ["trips", "final", "inBy", "outBy", "outRemark"]) {
            if (old[k] === undefined || old[k] === null) continue;
            const declared = g.fields.some((f) => f.key === k);
            if (declared ? raw[k] === undefined : row[k] === undefined) row[k] = old[k] as FieldValue;
          }
        }
      }
      rows.push(row);
    }
    const limit = g.max ?? HARD_GROUP_LIMIT;
    if (rows.length > limit) return { error: `At most ${limit} ${g.label.toLowerCase()} per record` };
    data[g.key] = rows;
  }
  if (isCoolieBook(def.key) && current.reentry === true) data.reentry = true;

  if (isCoolieBook(def.key)) {
    const total = typeof data.totalWorkers === "number" ? data.totalWorkers : null;
    const workers = Array.isArray(data.workers) ? data.workers.length : 0;
    if (total !== null && workers > total) return { error: `You listed ${workers} workers but the total under the contractor is ${total}` };
  }

  const dateField = def.fields.find((f) => f.type === "date");
  const entryDateStr = dateField && typeof data[dateField.key] === "string" ? (data[dateField.key] as string) : null;
  return { data, entryDateStr };
}
