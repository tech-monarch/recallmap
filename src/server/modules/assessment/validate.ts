import { handlerFor, type VersionContent } from "./question-types";
import type { QuestionCandidate, StemGrounding } from "./generator";
import { containsWholeWord, escapeRe, looseNorm, normalise, sha256 } from "./text";

/**
 * THE SHARED VALIDATION PIPELINE. Every generator (rule-based now, AI later) goes through this before anything is stored. It is pure:
 * the facts it needs from the database (does the quote exist in the material now, does the false statement occur in the material, which
 * keys exist) are passed in, so each rule is unit-tested on its own. A candidate that fails ANY rule is not stored.
 */
export const REJECT_CODES = ["prompt_length", "shape", "answer_leak", "distractor_conflict", "not_grounded", "false_statement_found", "concept_not_confirmed", "duplicate"] as const;
export type RejectCode = (typeof REJECT_CODES)[number];

export type ValidationContext = {
  conceptConfirmed: boolean;
  /** Is this quote still in that material's current text? (verified by the caller with strpos, never from offsets) */
  quoteExists: (materialId: string, quote: string) => boolean;
  /** For a false statement: does it occur verbatim in the material (so it would in fact be true)? */
  falseStatementInMaterial: boolean;
  existingDedupeKeys: ReadonlySet<string>;
};
export type ValidationResult = { ok: boolean; checks: RejectCode[]; rejectedBecause: RejectCode[] };

export const dedupeKeyOf = (c: Pick<QuestionCandidate, "format" | "stem" | "conceptId">): string => sha256(`${c.format}|${normalise(c.stem)}|${c.conceptId}`);

export const contentOf = (c: QuestionCandidate): VersionContent => ({ format: c.format, difficulty: c.difficulty, prompt: c.prompt, options: c.options, answerKey: c.answerKey, explanation: c.explanation });

const BLANK = "_____";

/** Does the stem, with its blank(s) filled by one of the allowed terms (or the replaced distractor put back), occur in the quote? */
export function stemMatchesQuote(stem: string, g: StemGrounding, quote: string): boolean {
  const q = looseNorm(quote);
  if (g.kind === "statement" && g.truth) return q.includes(looseNorm(stem));
  if (g.kind === "free") return g.answerTexts.length > 0 && g.answerTexts.every((a) => normalise(a) !== "" && normalise(q).includes(normalise(a)));
  const terms = g.terms;
  const alt = `(?:${[...terms].sort((a, b) => b.length - a.length).map((t) => escapeRe(looseNorm(t))).join("|")})`;
  const s = looseNorm(stem);
  if (g.kind === "cloze") {
    if (!s.includes(BLANK)) return false;
    return new RegExp(s.split(BLANK).map(escapeRe).join(alt)).test(q);
  }
  // False statement: put each occurrence of the distractor back as one of the terms and compare with the quote.
  const d = looseNorm(g.replaced);
  const parts = s.split(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(d)}(?![\\p{L}\\p{N}])`, "gu"));
  if (parts.length < 2) return false;
  return new RegExp(parts.map(escapeRe).join(alt)).test(q);
}

export function validateCandidate(c: QuestionCandidate, ctx: ValidationContext): ValidationResult {
  const failed = new Set<RejectCode>();
  const names = [c.conceptName, ...c.aliases];

  if (c.prompt.length < 20 || c.prompt.length > 700) failed.add("prompt_length");

  const content = contentOf(c);
  if (handlerFor(c.format).validateShape(content).length) failed.add("shape");

  // answer_leak: the blank must really be blank, and the right answer must not sit in the question.
  if (c.grounding.kind === "cloze" && names.some((n) => containsWholeWord(c.stem, n))) failed.add("answer_leak");
  if (c.format === "short_answer") {
    const accepted = (c.answerKey as { accepted?: string[] }).accepted ?? [];
    if (accepted.some((a) => containsWholeWord(c.prompt, a))) failed.add("answer_leak");
  }
  if (c.format === "multiple_choice" && c.options) {
    const key = (c.answerKey as { optionKey?: string }).optionKey;
    const right = c.options.find((o) => o.key === key);
    if (right && containsWholeWord(c.prompt, right.text)) failed.add("answer_leak");
    // distractor_conflict: a wrong option that is a part of, or contains, the right one (or is its alias) is ambiguous.
    if (right) {
      const r = normalise(right.text);
      const aliasSet = new Set(c.aliases.map(normalise));
      for (const o of c.options) {
        if (o.key === right.key) continue;
        const n = normalise(o.text);
        if (!n || n.includes(r) || r.includes(n) || aliasSet.has(n)) failed.add("distractor_conflict");
      }
    }
  }

  // not_grounded: some source quote must exist in the material now, and the stem must be derivable from that quote.
  const live = c.sources.filter((s) => ctx.quoteExists(s.materialId, s.quote));
  const stemSource = live.find((s) => s.role === "stem") ?? live[0];
  if (!live.length || !stemSource || !stemMatchesQuote(c.stem, c.grounding, stemSource.quote)) failed.add("not_grounded");

  if (c.grounding.kind === "statement" && !c.grounding.truth && ctx.falseStatementInMaterial) failed.add("false_statement_found");
  if (!ctx.conceptConfirmed) failed.add("concept_not_confirmed");
  if (ctx.existingDedupeKeys.has(dedupeKeyOf(c))) failed.add("duplicate");

  const rejectedBecause = REJECT_CODES.filter((k) => failed.has(k));
  return { ok: rejectedBecause.length === 0, checks: REJECT_CODES.filter((k) => !failed.has(k)), rejectedBecause };
}
