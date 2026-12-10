import { z } from "zod";
import type { AiGateway } from "../../providers/ai/gateway";
import type { AnswerGrader, GraderResult } from "./graders";
import { handlerFor, type ClientResponse, type VersionContent } from "./question-types";

/** The AI-assisted grader. Kept apart from graders.ts so the wired grader provably imports nothing from the AI providers. */
/** Below this the AI's own confidence is too low to record as evidence (spec 14). */
export const RUBRIC_CONFIDENCE_FLOOR = 0.75;
const rubricReply = z.object({ score: z.number().min(0).max(1), confidence: z.number().min(0).max(1) });

/** NOT WIRED. Grades only a short answer whose key carries a rubric, through the gateway (which refuses learner content in synthetic mode). */
export class RubricGrader implements AnswerGrader {
  readonly method = "ai_rubric" as const;
  constructor(private readonly gateway: Pick<AiGateway, "generateStructured">) {}
  canGrade(v: VersionContent): boolean {
    return v.format === "short_answer" && typeof (v.answerKey as { rubric?: unknown }).rubric === "string";
  }
  async grade(v: VersionContent, response: ClientResponse | null): Promise<GraderResult> {
    if (!this.canGrade(v)) return { status: "ungradable", reason: "needs_rubric_grader" };
    if (handlerFor(v.format).isBlank(response) || response?.kind !== "text") return { status: "skipped" };
    try {
      const out = await this.gateway.generateStructured({
        task: "short_answer_grading",
        dataSource: "learner",
        schema: rubricReply,
        prompt: `Grade the answer against the rubric. Reply with JSON {"score": 0..1, "confidence": 0..1}.\nQuestion: ${v.prompt}\nRubric: ${(v.answerKey as { rubric: string }).rubric}\nAnswer: ${response.text}`,
        maxOutputTokens: 100,
      });
      if (out.confidence < RUBRIC_CONFIDENCE_FLOOR) return { status: "ungradable", reason: "low_confidence" };
      const score = Math.round(out.score * 1000) / 1000;
      const outcome = score >= 1 ? "correct" : score <= 0 ? "incorrect" : "partial";
      return { status: "graded", result: { outcome, score }, method: "ai_rubric", confidence: Math.round(out.confidence * 100) / 100 };
    } catch {
      return { status: "ungradable", reason: "grader_unavailable" };
    }
  }
}
