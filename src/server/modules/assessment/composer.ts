import { composeAssessmentInputSchema, type AssessmentComposer, type ComposeAssessmentInput, type ComposeAssessmentResult } from "../../ports/ports";
import type { AssessmentService } from "./assessment-service";

/**
 * THE AssessmentComposer PORT PROVIDER (B6 -> B9). The same composition code as the HTTP endpoint (spec 9.3), with the caller's
 * origin recorded. Input is validated with the frozen schema. When nothing at all can be asked it THROWS (validation_failed with
 * details.reason no_validated_questions or concept_not_confirmed) and stores nothing: it never returns an empty assessment.
 * Concepts that could not be covered while others could appear in `skipped`.
 */
export class AssessmentComposerProvider implements AssessmentComposer {
  constructor(private readonly service: AssessmentService) {}
  async compose(input: ComposeAssessmentInput): Promise<ComposeAssessmentResult> {
    const v = composeAssessmentInputSchema.parse(input);
    const out = await this.service.compose(v.userId, { subjectId: v.subjectId, conceptIds: v.conceptIds, kind: v.kind, size: v.size, origin: { type: v.origin.type, id: v.origin.id ?? null } });
    return { assessmentId: out.assessmentId, attemptId: out.attemptId, questionCount: out.questionCount, skipped: out.skipped, kind: out.kind };
  }
}
