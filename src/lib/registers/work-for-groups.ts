/**
 * "Work for" values typed by different guards for the same place or work: Telugu or English,
 * any capitals, with little extra words ("గారు", "వద్ద", "near"). They are read as sounds
 * (Telugu letters → Latin, then only the consonants), so "న్యూ బాయ్స్ హాస్టల్", "New boys hostel"
 * and "New Boys hostel" are one place. A longer value that holds a place ("న్యూ బాయ్స్ హాస్టల్
 * వద్ద మట్టి పని") joins that place. Used by the filter (browser) and the list query (server).
 * No imports: safe on both sides.
 */

const TE_CONSONANT: Record<string, string> = {
  క: "k", ఖ: "k", గ: "g", ఘ: "g", ఙ: "n", చ: "c", ఛ: "c", జ: "j", ఝ: "j", ఞ: "n",
  ట: "t", ఠ: "t", డ: "d", ఢ: "d", ణ: "n", త: "t", థ: "t", ద: "d", ధ: "d", న: "n",
  ప: "p", ఫ: "f", బ: "b", భ: "b", మ: "m", య: "y", ర: "r", ఱ: "r", ల: "l", ళ: "l",
  వ: "v", శ: "s", ష: "s", స: "s", హ: "h",
};

/** Telugu letters → rough Latin sounds (vowels as "a": only the consonants count later) */
function teluguToLatin(word: string): string {
  let out = "";
  for (const ch of word) {
    if (TE_CONSONANT[ch]) out += TE_CONSONANT[ch];
    else if (ch === "ం") out += "n";
    else if (ch >= "\u0C00" && ch <= "\u0C7F") out += ch === "్" ? "" : "a";
    else out += ch;
  }
  return out;
}

/** One word as its consonant sound: "hostel" / "హాస్టల్" → "stl". One-letter words stay ("A block"). */
function wordKey(raw: string): string {
  const w = raw.toLowerCase();
  if (/^[a-z0-9]$/.test(w)) return w;
  let s = teluguToLatin(w)
    .replace(/ph/g, "f")
    .replace(/([bgjkdt])h/g, "$1")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/ck/g, "k")
    .replace(/c/g, "k")
    .replace(/q/g, "k")
    .replace(/z/g, "j")
    .replace(/x/g, "ks")
    .replace(/[^a-z0-9]/g, "")
    .replace(/[aeiouyhw]/g, "")
    .replace(/(.)\1+/g, "$1");
  // Girls hostel = Ladies hostel
  if (s === "grls" || s === "grl") s = "lds";
  return s;
}

/** Little words that do not change the place: honorifics and "near / at" (Telugu and English) */
const STOP = new Set(["గారు", "garu", "gaaru", "sir", "madam", "వద్ద", "vadda", "దగ్గర", "daggara", "near", "at", "the", "side", "లో"].map(wordKey));

/** A value as its sound words, little words left out */
export function workForWords(value: string): string[] {
  return value
    .split(/[\s,./()-]+/)
    .filter(Boolean)
    .map(wordKey)
    .filter((k) => k && !STOP.has(k));
}

/** "Siros", "Siros Venture", "శిరోష్", "సిరోస్ వెంచర్"…: the Siros Venture site */
export function isSirosWords(words: string[]): boolean {
  return words[0] === "srs" && (words.length === 1 || (words.length === 2 && words[1].startsWith("vn")));
}

export type WorkForGroup = {
  /** What the option shows */
  label: string;
  /** Every typed value in it (the label too); the filter sends these */
  members: string[];
};

const isLatin = (s: string) => /[a-z]/i.test(s) && !/[\u0C00-\u0C7F]/.test(s);
const capitals = (s: string) => (s.match(/[A-Z]/g) ?? []).length;

/**
 * The typed values in groups. `fixed` are the pair's own values (e.g. "Siros Venture", "General"):
 * values that mean one of them join it. Groups come in the order their newest value was typed.
 */
export function groupWorkFor(values: string[], fixed: readonly string[]): { fixed: WorkForGroup[]; groups: WorkForGroup[] } {
  const fixedGroups: WorkForGroup[] = fixed.map((f) => ({ label: f, members: [f] }));
  const fixedKeys = fixed.map((f) => workForWords(f).join(" "));
  const seen = new Set<string>();
  const items: { value: string; words: string[]; key: string }[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    const words = workForWords(value);
    const key = words.join(" ");
    // Means the first fixed value (Siros Venture), or exactly a fixed value
    const fi = isSirosWords(words) && fixed.length ? 0 : fixedKeys.indexOf(key);
    if (fi >= 0) {
      if (!fixedGroups[fi].members.includes(value)) fixedGroups[fi].members.push(value);
      continue;
    }
    items.push({ value, words, key: key || value.toLowerCase() });
  }
  // Same sound = same group
  const byKey = new Map<string, { words: string[]; members: string[] }>();
  for (const it of items) {
    const g = byKey.get(it.key);
    if (g) g.members.push(it.value);
    else byKey.set(it.key, { words: it.words, members: [it.value] });
  }
  // A longer value that holds a whole place (2+ words) joins the longest such place
  const bases = [...byKey.entries()].filter(([, g]) => g.words.length >= 2);
  const parentOf = new Map<string, string>();
  for (const [key, g] of byKey) {
    const set = new Set(g.words);
    let best: string | null = null;
    let bestLen = 0;
    for (const [bk, b] of bases) {
      if (bk === key || b.words.length >= g.words.length || b.words.length <= bestLen) continue;
      if (b.words.every((w) => set.has(w))) {
        best = bk;
        bestLen = b.words.length;
      }
    }
    if (best) parentOf.set(key, best);
  }
  const rootOf = (k: string) => {
    let r = k;
    for (let i = 0; i < 5 && parentOf.has(r); i++) r = parentOf.get(r)!;
    return r;
  };
  const out = new Map<string, WorkForGroup>();
  for (const [key, g] of byKey) {
    if (parentOf.has(key)) continue;
    // The name: an English spelling (the one with most capitals), else the shortest
    const label = [...g.members].sort((a, b) => Number(isLatin(b)) - Number(isLatin(a)) || capitals(b) - capitals(a) || a.length - b.length)[0];
    out.set(key, { label, members: [...g.members] });
  }
  for (const [key, g] of byKey) {
    if (!parentOf.has(key)) continue;
    out.get(rootOf(key))?.members.push(...g.members);
  }
  // Newest first: the order the values arrived in
  const order = new Map(items.map((it, i) => [it.value, i]));
  const groups = [...out.values()].sort((a, b) => Math.min(...a.members.map((m) => order.get(m) ?? 0)) - Math.min(...b.members.map((m) => order.get(m) ?? 0)));
  return { fixed: fixedGroups, groups };
}

/** Typed search words match a group by letters or by sound ("hostel" finds "హాస్టల్") */
export function groupMatches(group: WorkForGroup, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = group.members.join(" ").toLowerCase();
  const qWords = q.split(/\s+/).filter(Boolean);
  if (qWords.every((w) => text.includes(w))) return true;
  const sounds = group.members.flatMap(workForWords);
  return qWords.every((w) => {
    const k = wordKey(w);
    // Short sounds must match a whole word ("uma" is "m": not every word starting with m)
    return !!k && sounds.some((s) => (k.length >= 3 ? s.startsWith(k) : s === k));
  });
}

/** The filter's value: one typed value, or a group's values joined by new lines */
export const WORK_FOR_SEP = "\n";
