/**
 * Search by words, the same on every screen: "lohit charan" finds "LOHITH CHARAN MOLUGU".
 * The text is split into words; EVERY word must appear in at least one of the searched
 * fields (any order, part of a word, any letter case). One word behaves as before.
 * Server and client safe (no database code here).
 */

/** "  Lohit   Charan " -> ["lohit", "charan"] (at most 6 words, each at most 40 letters) */
export function searchWords(query: unknown): string[] {
  if (typeof query !== "string") return [];
  // Initials: "K.S.S. Joseph" -> "k s s joseph" (matches "K S S Joseph" and "K.S.S Joseph").
  // Two passes: neighbouring initials share a dot (no lookbehind: older tablet browsers lack it)
  const INITIAL = /(^|[\s.])([a-z\u0C00-\u0C7F])\.(?=[a-z\u0C00-\u0C7F\s]|$)/g;
  let text = query.trim().toLowerCase();
  text = text.replace(INITIAL, "$1$2 ").replace(INITIAL, "$1$2 ");
  return text
    // Commas / semicolons separate words too ("Kumar, Ravi")
    .split(/[\s,;]+/)
    .map((w) => (/^\+91\d{6,}/.test(w) ? w.slice(3) : w)) // "+919876543210" -> "9876543210"
    .filter((w) => w && w !== "+91")
    .slice(0, 6)
    .map((w) => w.slice(0, 40));
}

/**
 * Texts to try on a phone field for one word: the word itself, and (when it is mostly
 * digits, e.g. "98765-43210") the digits only. Use: `phoneWords(w).map((v) => ({ phone: { contains: v } }))`
 */
export function phoneWords(word: string): string[] {
  const digits = word.replace(/\D/g, "");
  if (digits.length >= 3 && digits.length >= word.length * 0.7 && digits !== word) return [word, digits];
  return [word];
}

/**
 * Prisma `where` part: every word matches one of the fields built by `fieldsFor(word)`.
 * No words -> {} (no filter). Put it inside an AND with the screen's other filters, e.g.
 *   where: { AND: [otherFilters, everyWord(q, (w) => [{ name: { contains: w, mode: "insensitive" } }, …])] }
 */
export function everyWord<T>(query: unknown, fieldsFor: (word: string) => T[]): { AND: { OR: T[] }[] } | Record<string, never> {
  const words = searchWords(query);
  if (!words.length) return {};
  return { AND: words.map((w) => ({ OR: fieldsFor(w) })) };
}

/** In the browser: every word appears somewhere in the given texts */
export function matchesEveryWord(query: unknown, ...texts: (string | null | undefined)[]): boolean {
  const words = searchWords(query);
  if (!words.length) return true;
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}
