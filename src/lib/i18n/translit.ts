/**
 * Telugu ↔ English name matching: typing "ramana" finds "N. రమణ", typing "రమణ" finds "Ramana".
 * Telugu letters are spelled out in English sounds, then both sides are reduced to a loose
 * "sound key" (sh = s, ee = i, w = v, doubled letters once, no h…), so everyday spellings match.
 */

const VOWELS: Record<string, string> = {
  "అ": "a", "ఆ": "aa", "ఇ": "i", "ఈ": "ii", "ఉ": "u", "ఊ": "uu", "ఋ": "ru", "ౠ": "ruu",
  "ఎ": "e", "ఏ": "ee", "ఐ": "ai", "ఒ": "o", "ఓ": "oo", "ఔ": "au",
};
const SIGNS: Record<string, string> = {
  "ా": "aa", "ి": "i", "ీ": "ii", "ు": "u", "ూ": "uu", "ృ": "ru", "ౄ": "ruu",
  "ె": "e", "ే": "ee", "ై": "ai", "ొ": "o", "ో": "oo", "ౌ": "au",
};
const CONSONANTS: Record<string, string> = {
  "క": "k", "ఖ": "kh", "గ": "g", "ఘ": "gh", "ఙ": "n",
  "చ": "ch", "ఛ": "chh", "జ": "j", "ఝ": "jh", "ఞ": "n",
  "ట": "t", "ఠ": "th", "డ": "d", "ఢ": "dh", "ణ": "n",
  "త": "t", "థ": "th", "ద": "d", "ధ": "dh", "న": "n",
  "ప": "p", "ఫ": "ph", "బ": "b", "భ": "bh", "మ": "m",
  "య": "y", "ర": "r", "ఱ": "r", "ల": "l", "ళ": "l", "వ": "v",
  "శ": "sh", "ష": "sh", "స": "s", "హ": "h",
};
const VIRAMA = "్";

/** Telugu text in English letters ("రమణ" → "ramana"); other characters are kept */
export function teluguToLatin(text: string): string {
  let out = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (VOWELS[c]) out += VOWELS[c];
    else if (CONSONANTS[c]) {
      out += CONSONANTS[c];
      const next = chars[i + 1];
      if (next === VIRAMA) i++; // no vowel after it
      else if (next && SIGNS[next]) {
        out += SIGNS[next];
        i++;
      } else out += "a"; // the built-in "a"
    } else if (c === "ం") out += "n";
    else if (c === "ః") out += "h";
    else if (c === "‌" || c === "‍") continue;
    else out += c;
  }
  return out;
}

/** A loose sound key for matching names across spellings and scripts */
export function soundKey(text: string): string {
  return teluguToLatin(text)
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/sh|zh/g, "s")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ph|f/g, "p")
    // "-aiah" / "-ayya" / "-aiya" (య్య) are the same ending
    .replace(/aiah|aiyya|aiya|ayyah|ayya/g, "aya")
    // "rao" / "ravu" (రావు) are the same ending
    .replace(/aavu|avu|aao/g, "ao")
    // Vowel length and e/i, o/u are written every which way in names: one each
    .replace(/[ei]+/g, "i")
    .replace(/[ou]+/g, "u")
    .replace(/a+/g, "a")
    .replace(/ck|q/g, "k")
    .replace(/c(?!h)/g, "k")
    .replace(/x/g, "ks")
    .replace(/h/g, "")
    .replace(/(.)\1+/g, "$1")
    .replace(/a$/, ""); // "Ramana" / "Raman" / "రమణ"
}

/** Does `query` (English or Telugu) find `text` (English or Telugu)? */
export function nameMatches(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return true;
  const lower = text.toLowerCase();
  let key: string | null = null;
  // Every word must match, in any order
  return words.every((w) => {
    if (lower.includes(w)) return true;
    const k = soundKey(w);
    if (k.length < 2) return false;
    key ??= soundKey(text);
    return key.includes(k);
  });
}
