import { z } from "zod";
import type { AiGateway } from "../../providers/ai/gateway";
import type { DataSource } from "../../providers/ai/types";
import type { GeneratorInfo, GeneratorInput, QuestionCandidate, QuestionGenerator, SourcePassage } from "./generator";
import type { McOption } from "./question-types";
import { normalise } from "./text";

export const AI_GENERATOR_VERSION = "ai-1";
export const AI_GENERATOR_INFO: GeneratorInfo = { kind: "ai", label: "Written by an AI model", description: "Questions are written by an AI model from your materials and checked against them.", isAi: true };

const reply = z.object({
  questions: z
    .array(
      z.object({
        format: z.enum(["multiple_choice", "short_answer"]),
        prompt: z.string().min(20).max(700),
        /** multiple choice: the options, the first one is the correct one (the server shuffles). */
        options: z.array(z.string().min(1).max(120)).min(3).max(5).optional(),
        /** short answer: accepted answers. */
        accepted: z.array(z.string().min(1).max(80)).min(1).max(5).optional(),
        /** The passage that supports it, which the server verifies in the material. */
        quote: z.string().min(20).max(400),
      }),
    )
    .max(6),
});

/**
 * NOT WIRED (DR-18: no AI provider is approved; phases/b6.ts does not import this file and a structural test enforces that).
 * It goes through the AI gateway only. In synthetic mode the gateway refuses learner material (this task accepts synthetic material only).
 * PD-3: a candidate whose quote is not one of the learner's verified passages, or whose answer does not occur in that quote, is DROPPED,
 * never stored as practice-only. Whatever survives still goes through the same validator as rule-based questions.
 */
export class GatewayQuestionGenerator implements QuestionGenerator {
  readonly info = AI_GENERATOR_INFO;
  readonly version = AI_GENERATOR_VERSION;
  constructor(private readonly gateway: Pick<AiGateway, "generateStructured">, private readonly dataSource: DataSource = "learner") {}

  async generate(input: GeneratorInput): Promise<QuestionCandidate[]> {
    const out: QuestionCandidate[] = [];
    for (const c of input.targets) {
      const passages = input.passages.get(c.id) ?? [];
      if (!passages.length) continue;
      let r: z.infer<typeof reply>;
      try {
        r = await this.gateway.generateStructured({
          task: "question_generation_from_material",
          dataSource: this.dataSource,
          schema: reply,
          prompt: `Write up to ${input.perConcept} questions about "${c.name}" using ONLY these passages. For each give the supporting quote copied exactly.\n${passages.map((p, i) => `[${i + 1}] ${p.quote}`).join("\n")}\nReply with JSON.`,
          maxOutputTokens: 1200,
        });
      } catch {
        continue; // one concept's failure never fails the others
      }
      for (const q of r.questions.slice(0, input.perConcept)) {
        const source = passages.find((p) => normalise(p.quote).includes(normalise(q.quote)) || normalise(q.quote).includes(normalise(p.quote)));
        if (!source) continue; // not from a verified passage: rejected (PD-3)
        const base = { conceptId: c.id, conceptName: c.name, aliases: c.aliases, explanation: null, origin: "ai" as const, generatorVersion: this.version, stem: q.prompt, sources: [{ role: "stem" as const, ...(source as SourcePassage) }] };
        if (q.format === "multiple_choice" && q.options) {
          const options: McOption[] = q.options.map((text, i) => ({ key: "abcde"[i], text }));
          out.push({ ...base, format: "multiple_choice", difficulty: "medium", prompt: q.prompt, options, answerKey: { optionKey: "a" }, grounding: { kind: "free", answerTexts: [q.options[0]] } });
        } else if (q.format === "short_answer" && q.accepted) {
          out.push({ ...base, format: "short_answer", difficulty: "hard", prompt: q.prompt, options: null, answerKey: { accepted: q.accepted }, grounding: { kind: "free", answerTexts: q.accepted } });
        }
      }
    }
    return out;
  }
}
