import type { GradingMethod } from "../../../contracts/learning/evidence";
import { handlerFor, type ClientResponse, type GradeResult, type VersionContent } from "./question-types";

/**
 * GRADING. DeterministicGrader is the only grader that is wired (DR-18: no AI provider is approved). The AI RubricGrader lives in rubric-grader.ts (a separate file so this one provably imports nothing from the AI providers). Neither can change the other's result: the AI never grades an
 * objective format, and a question that needs the rubric and cannot get it is UNGRADABLE, never incorrect.
 */
export type GraderResult = { status: "graded"; result: GradeResult & { score: number }; method: GradingMethod; confidence: number } | { status: "skipped" } | { status: "ungradable"; reason: "needs_rubric_grader" | "low_confidence" | "grader_unavailable" };

export interface AnswerGrader {
  readonly method: GradingMethod;
  canGrade(v: VersionContent): boolean;
  grade(v: VersionContent, response: ClientResponse | null): Promise<GraderResult>;
}

export class DeterministicGrader implements AnswerGrader {
  readonly method = "deterministic" as const;
  canGrade(v: VersionContent): boolean {
    return !(v.format === "short_answer" && typeof (v.answerKey as { rubric?: unknown }).rubric === "string");
  }
  async grade(v: VersionContent, response: ClientResponse | null): Promise<GraderResult> {
    if (!this.canGrade(v)) return { status: "ungradable", reason: "needs_rubric_grader" };
    const handler = handlerFor(v.format);
    if (handler.isBlank(response)) return { status: "skipped" };
    const r = handler.grade(v, response);
    if (r.outcome === "skipped" || r.score === null) return { status: "skipped" };
    return { status: "graded", result: { ...r, score: r.score }, method: "deterministic", confidence: 1 };
  }
}
