/**
 * Name normalisation and similarity. Exact normalised equality may match automatically. Similarity is only ever used to
 * SUGGEST a possible duplicate to the learner, never to merge (owner decision: no merging on superficial similarity).
 */
export function normalizeName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^(?:the|a|an) /, "")
    .trim();
}

const ORDINALS = new Set(["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"]);
const isDistinguisher = (t: string) => /\d/.test(t) || ORDINALS.has(t);

const tokens = (n: string) => n.split(" ").filter(Boolean);
const bigrams = (s: string) => {
  const c = s.replace(/ /g, "");
  const out = new Map<string, number>();
  for (let i = 0; i < c.length - 1; i++) out.set(c.slice(i, i + 2), (out.get(c.slice(i, i + 2)) ?? 0) + 1);
  return out;
};
const dice = (a: Map<string, number>, b: Map<string, number>) => {
  let inter = 0;
  let total = 0;
  for (const v of a.values()) total += v;
  for (const v of b.values()) total += v;
  for (const [k, v] of a) inter += Math.min(v, b.get(k) ?? 0);
  return total === 0 ? 0 : (2 * inter) / total;
};

export type Similarity = { score: number; reason: string };

/**
 * 0 to 1, with a plain reason for the learner. Names that differ only by an ordinal or number ("first normal form" and
 * "second normal form") are different concepts and score 0, however similar the strings are.
 */
export function similarity(aName: string, bName: string): Similarity {
  const a = normalizeName(aName);
  const b = normalizeName(bName);
  if (!a || !b) return { score: 0, reason: "" };
  if (a === b) return { score: 1, reason: "same name" };
  const ta = tokens(a);
  const tb = tokens(b);
  const onlyA = ta.filter((t) => !tb.includes(t));
  const onlyB = tb.filter((t) => !ta.includes(t));
  if ((onlyA.length > 0 || onlyB.length > 0) && [...onlyA, ...onlyB].every(isDistinguisher) && (onlyA.length > 0 || onlyB.length > 0)) {
    return { score: 0, reason: "differs only by a number or ordinal" };
  }
  const sa = new Set(ta);
  const sb = new Set(tb);
  const shared = [...sa].filter((t) => sb.has(t)).length;
  const tokenDice = (2 * shared) / (sa.size + sb.size);
  const contained = shared === Math.min(sa.size, sb.size) && Math.min(sa.size, sb.size) >= 1 ? 0.75 : 0;
  const score = Math.max(tokenDice, contained, dice(bigrams(a), bigrams(b)) * 0.95);
  if (score < 0.01) return { score: 0, reason: "" };
  return { score, reason: contained && score === contained ? "one name contains the other" : "similar wording" };
}

/**
 * Finds a quote in text ignoring differences in whitespace, curly versus straight quotes and dash types (models often
 * normalise these). Matching is otherwise exact and case-sensitive. Returns offsets into the ORIGINAL text.
 */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  const fold = (ch: string) => {
    if (/\s/.test(ch)) return " ";
    if (ch === "\u2019" || ch === "\u2018") return "'";
    if (ch === "\u201c" || ch === "\u201d") return '"';
    if (ch === "\u2013" || ch === "\u2014") return "-";
    return ch;
  };
  const norm = (s: string) => {
    let out = "";
    const map: number[] = [];
    let prevSpace = true; // collapses runs of whitespace and trims the left edge
    for (let i = 0; i < s.length; i++) {
      const c = fold(s[i]);
      if (c === " ") {
        if (prevSpace) continue;
        prevSpace = true;
      } else prevSpace = false;
      out += c;
      map.push(i);
    }
    if (out.endsWith(" ")) {
      out = out.slice(0, -1);
      map.pop();
    }
    return { out, map };
  };
  const t = norm(text);
  const q = norm(quote);
  if (q.out.length < 8) return null;
  const at = t.out.indexOf(q.out);
  if (at < 0) return null;
  return { start: t.map[at], end: t.map[at + q.out.length - 1] + 1 };
}

/** Shortest path of ids from `from` to `to` following `adj`, or null. Used to refuse prerequisite cycles and to show the cycle. */
export function findPath(adj: Map<string, string[]>, from: string, to: string): string[] | null {
  if (from === to) return [from];
  const prev = new Map<string, string>([[from, ""]]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (prev.has(next)) continue;
      prev.set(next, cur);
      if (next === to) {
        const path = [to];
        for (let p = cur; p; p = prev.get(p)!) path.unshift(p);
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}
