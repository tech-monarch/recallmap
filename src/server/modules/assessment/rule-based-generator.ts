import { containsWholeWord, hash32, matchCase, normalise, replaceWholeWords, replaceWholeWordsWith, seededOrder } from "./text";
import type { GeneratorConcept, GeneratorInfo, GeneratorInput, QuestionCandidate, QuestionGenerator, SourcePassage } from "./generator";
import type { McOption } from "./question-types";

export const RULE_GENERATOR_VERSION = "rule-1";
export const RULE_GENERATOR_INFO: GeneratorInfo = {
  kind: "rule_based",
  label: "Built by rule from your materials",
  description: "Questions are built by rule from your confirmed concepts and your own materials. They are not written by AI.",
  isAi: false,
};
const BLANK = "_____";
export const MIN_PASSAGE = 40;
export const MAX_PASSAGE = 300;

/**
 * THE RULE-BASED GENERATOR (spec 9.1). Local, deterministic, not AI: it imports nothing from the AI providers and makes no network call
 * (a structural test enforces both). It never invents text: every prompt is the learner's own sentence with one term masked or replaced.
 * The same input always gives the same questions (the only "randomness" is a hash of ids).
 */
export class RuleBasedGenerator implements QuestionGenerator {
  readonly info = RULE_GENERATOR_INFO;
  readonly version = RULE_GENERATOR_VERSION;

  async generate(input: GeneratorInput): Promise<QuestionCandidate[]> {
    return input.targets.flatMap((c) => this.forConcept(c, input));
  }

  private forConcept(c: GeneratorConcept, input: GeneratorInput): QuestionCandidate[] {
    const names = [c.name, ...c.aliases];
    const usable = (input.passages.get(c.id) ?? []).filter((p) => p.quote.length >= MIN_PASSAGE && p.quote.length <= MAX_PASSAGE && names.some((n) => containsWholeWord(p.quote, n))).slice(0, 2);
    const out: QuestionCandidate[] = [];
    const room = () => out.length < input.perConcept;
    const base = { conceptId: c.id, conceptName: c.name, aliases: c.aliases, explanation: null, origin: "rule_based" as const, generatorVersion: this.version };
    usable.forEach((p, i) => {
      const stem = replaceWholeWords(p.quote, names, BLANK);
      const sources = [{ role: "stem" as const, ...p }];
      // 1. cloze multiple choice
      if (room()) {
        const ds = this.distractors(c, input, p.quote).slice(0, 3);
        if (ds.length === 3) {
          const sameTopic = ds.filter((d) => c.topic && d.topic === c.topic).length;
          const pool: McOption[] = seededOrder([{ key: "", text: c.name, conceptId: c.id }, ...ds.map((d) => ({ key: "", text: d.name, conceptId: d.id }))], c.id, (o) => o.conceptId!);
          const options = pool.map((o, k) => ({ ...o, key: "abcde"[k] }));
          out.push({ ...base, format: "multiple_choice", difficulty: sameTopic >= 2 ? "medium" : "easy", prompt: `Which term completes this statement from your materials? ${stem}`, options, answerKey: { optionKey: options.find((o) => o.conceptId === c.id)!.key }, stem, grounding: { kind: "cloze", terms: names }, sources });
        }
      }
      // 2. cloze short answer
      if (room()) out.push({ ...base, format: "short_answer", difficulty: "hard", prompt: `Fill in the blank: ${stem}`, options: null, answerKey: { accepted: names.slice(0, 4) }, stem, grounding: { kind: "cloze", terms: names }, sources });
      // 3. true or false, one per concept, from the first passage
      if (room() && i === 0) {
        const truth = hash32(c.id) % 2 === 0;
        if (truth) out.push({ ...base, format: "true_false", difficulty: "easy", prompt: `True or false, according to your materials: ${p.quote}`, options: null, answerKey: { value: true }, stem: p.quote, grounding: { kind: "statement", truth: true }, sources });
        else {
          const d = this.falseDistractor(c, input, p);
          if (d) {
            const statement = replaceWholeWordsWith(p.quote, names, (m) => matchCase(m, d.name));
            out.push({ ...base, format: "true_false", difficulty: "easy", prompt: `True or false, according to your materials: ${statement}`, options: null, answerKey: { value: false }, stem: statement, grounding: { kind: "statement", truth: false, replaced: d.name, terms: names }, sources });
          }
        }
      }
    });
    return out;
  }

  /** Other confirmed concept names that cannot be mistaken for this concept, same topic first, in a stable order. */
  private eligible(c: GeneratorConcept, input: GeneratorInput, passage: string): GeneratorConcept[] {
    const mine = [c.name, ...c.aliases].map(normalise);
    return input.universe.filter((d) => {
      if (d.id === c.id) return false;
      const n = normalise(d.name);
      if (!n) return false;
      if (mine.some((m) => m === n || m.includes(n) || n.includes(m))) return false;
      return !containsWholeWord(passage, d.name);
    });
  }
  private ordered(c: GeneratorConcept, pool: GeneratorConcept[]): GeneratorConcept[] {
    const same = pool.filter((d) => c.topic && d.topic === c.topic);
    const other = pool.filter((d) => !(c.topic && d.topic === c.topic));
    return [...seededOrder(same, c.id, (d) => d.id), ...seededOrder(other, c.id, (d) => d.id)];
  }
  private distractors(c: GeneratorConcept, input: GeneratorInput, passage: string): GeneratorConcept[] {
    return this.ordered(c, this.eligible(c, input, passage));
  }
  /** For a false statement the replacement must also be unconnected to the concept by any edge. */
  private falseDistractor(c: GeneratorConcept, input: GeneratorInput, p: SourcePassage): GeneratorConcept | null {
    const linked = new Set(input.edges.flatMap((e) => (e.from === c.id ? [e.to] : e.to === c.id ? [e.from] : [])));
    return this.ordered(c, this.eligible(c, input, p.quote).filter((d) => !linked.has(d.id)))[0] ?? null;
  }
}
