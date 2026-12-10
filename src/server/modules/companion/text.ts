import type { Intent } from "../../../contracts/companion";

/**
 * Plain, deterministic text helpers for the companion: search terms, sentence splitting with offsets, intent detection.
 * No I/O and no AI. Everything here is unit-tested without a database.
 */

const STOPWORDS = new Set(
  (
    "a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing don down during each few for from further had has have having he her here hers him his how i if in into is it its itself just let me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours " +
    "explain explained explaining tell show give make please simple simply simpler easier easy example examples instance steps step detail details deeper deep understand understanding confused lost stuck struggling help way mean means meaning want need know like thing things"
  ).split(" "),
);

/** A light stemmer: enough to match "functions"/"function" and "dependencies"/"dependency". Not linguistics. */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(?:ches|shes|sses|xes|zes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  return w;
}

const words = (s: string): string[] => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+/g) ?? [];

/** Content words of a question, in order, without repeats. Safe to pass to a Postgres tsquery (letters and digits only). */
export function searchTerms(text: string): string[] {
  const out: string[] = [];
  for (const w of words(text)) {
    if (STOPWORDS.has(w)) continue;
    if (w.length < 3 && !/\d/.test(w)) continue;
    if (w.length > 30) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out.slice(0, 12);
}

export const stems = (terms: string[]): string[] => [...new Set(terms.map(stem))];

/** How many of the given stems appear in the text (as whole stemmed words). */
export function overlap(text: string, termStems: string[]): number {
  if (!termStems.length) return 0;
  const present = new Set(words(text).map(stem));
  return termStems.filter((t) => present.has(t)).length;
}

export type Sentence = { start: number; end: number; text: string };

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|fig|eq|no|dr|mr|mrs|ms|prof|approx|cf|al)\.|\b[A-Z]\.)$/i;

/** Sentences of `text` with offsets into it. Headings (# lines) are skipped; lines are boundaries; abbreviations do not end a sentence. */
export function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const lineEnd = lineStart + line.length;
    if (line.trim() && !/^\s{0,3}#{1,6}\s/.test(line)) {
      const pieces: Array<[number, number]> = [];
      let from = 0;
      const re = /[.!?]["”')\]]*\s+(?=[A-Z0-9"“(])/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line))) {
        const cut = m.index + m[0].replace(/\s+$/, "").length;
        if (ABBREVIATION.test(line.slice(from, cut))) continue;
        pieces.push([from, cut]);
        from = m.index + m[0].length;
      }
      pieces.push([from, line.length]);
      for (const [a, b] of pieces) {
        const raw = line.slice(a, b);
        const lead = raw.length - raw.trimStart().length;
        const trimmed = raw.trim();
        if (trimmed.length < 3) continue;
        out.push({ start: lineStart + a + lead, end: lineStart + a + lead + trimmed.length, text: trimmed });
      }
    }
    lineStart = lineEnd + 1;
  }
  return out;
}

const EXAMPLE_MARKER = /\b(?:for example|for instance|e\.g\.|such as|consider|suppose|imagine|worked example|example:)/i;
export const looksLikeExample = (s: string): boolean => EXAMPLE_MARKER.test(s);

/** What the learner is asking for, read from their words. A quick action sets the intent directly and skips this. */
export function detectIntent(text: string): { intent: Intent; struggling: boolean } {
  const t = text.toLowerCase();
  const struggling = /\b(?:don'?t|do not|didn'?t|cannot|can'?t) (?:understand|get|follow)\b|\bconfus(?:ed|ing)\b|\bi'?m lost\b|\bstuck\b|\bstruggl(?:e|ing)\b|\btoo (?:hard|difficult)\b|\bmakes no sense\b/.test(t);
  let intent: Intent = "ask";
  if (/\b(?:prerequisites?|pre-?reqs?|need to know first|know before|learn first|before (?:i|we) (?:can )?(?:learn|study|understand))\b/.test(t)) intent = "prerequisites";
  else if (/\b(?:simpler|simply|simple terms|plain (?:english|words)|easier|eli5|like i'?m (?:five|5)|in simple)\b/.test(t) || struggling) intent = "simpler";
  else if (/\b(?:analogy|analogies|compare (?:it )?to|metaphor)\b/.test(t)) intent = "analogy";
  else if (/\b(?:step by step|step-by-step|walk me through|break (?:it|this) down)\b/.test(t)) intent = "steps";
  else if (/\b(?:example|examples|for instance|illustrate)\b/.test(t)) intent = "example";
  else if (/\b(?:deeper|more detail|in depth|in-depth|elaborate|go further|tell me more)\b/.test(t)) intent = "deeper";
  else if (/\b(?:related to|connected to|connection|relationship|how does .{1,40} relate|what depends on|builds? on)\b/.test(t)) intent = "related";
  return { intent, struggling };
}

/** A short title for a conversation, from its first question. */
export function titleFrom(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (!one) return "New conversation";
  return one.length <= 60 ? one : `${one.slice(0, 59).replace(/\s+\S*$/, "")}…`;
}
