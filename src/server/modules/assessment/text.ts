import { createHash } from "node:crypto";

/**
 * Plain, deterministic text helpers for the assessment engine. No I/O, no randomness, no AI. Unit-tested without a database.
 */

/**
 * The normal form used to compare a typed answer with an accepted answer (spec 9.6): Unicode NFKC, lower case, diacritics removed,
 * punctuation turned to spaces (letters, digits and hyphens are kept), whitespace collapsed, leading articles a / an / the removed.
 */
export function normalise(s: string): string {
  const base = s
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return base.replace(/^(?:(?:a|an|the)\s+)+/, "");
}

/** Whole words of the normalised form. */
export const tokens = (s: string): string[] => (normalise(s) ? normalise(s).split(" ") : []);

/** Case-insensitive "contains this term as a whole word" (a word boundary is any character that is not a letter or digit). */
export function containsWholeWord(text: string, term: string): boolean {
  const t = term.trim();
  if (!t) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace every whole-word occurrence of any term by `with_`. Longer terms first, so "Boyce-Codd normal form" wins over "normal form". */
export function replaceWholeWords(text: string, terms: string[], with_: string): string {
  const ts = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!ts.length) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ts.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.replace(re, with_);
}

/** Give a replacement the capitalisation style of the text it replaces ("lock" -> "deadlock", "Lock" -> "Deadlock"); acronyms are left alone. */
export function matchCase(original: string, replacement: string): string {
  if (!replacement) return replacement;
  const first = original[0];
  const acronym = replacement.length > 1 && replacement[1] === replacement[1].toUpperCase() && /[A-Z]/.test(replacement[1]);
  if (first && first === first.toLowerCase() && first !== first.toUpperCase() && !acronym) return replacement[0].toLowerCase() + replacement.slice(1);
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

/**
 * Damerau-Levenshtein distance (optimal string alignment: insertion, deletion, substitution and transposition of two adjacent
 * characters each cost 1). Adequate for the typing tolerance of 1 or 2.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (!n) return m;
  if (!m) return n;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array<number>(m).fill(0)]);
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[n][m];
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** A stable number in [0, 2^32) from any string. The only source of "randomness" in generation: same input, same output. */
export const hash32 = (s: string): number => parseInt(sha256(s).slice(0, 8), 16);

/** Deterministic ordering by a seed string (not a Math.random shuffle). */
export function seededOrder<T>(items: readonly T[], seed: string, key: (t: T) => string): T[] {
  return [...items].sort((x, y) => hash32(`${seed}|${key(x)}`) - hash32(`${seed}|${key(y)}`) || key(x).localeCompare(key(y)));
}

/** Compare for grounding: lower case, NFKC, whitespace collapsed (punctuation kept, so a sentence stays a sentence). */
export const looseNorm = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Like replaceWholeWords, but the replacement may depend on the matched text (to keep capitalisation natural). */
export function replaceWholeWordsWith(text: string, terms: string[], fn: (matched: string) => string): string {
  const ts = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!ts.length) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ts.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  return text.replace(re, (m) => fn(m));
}
