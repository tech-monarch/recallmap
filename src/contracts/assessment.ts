import { z } from "zod";
import { ASSESSMENT_KINDS } from "./learning/common";
import { DIFFICULTIES, OBSERVATIONS, QUESTION_FORMATS, QUESTION_ORIGINS } from "./learning/evidence";

/**
 * B6 API CONTRACTS (owned by B6; the frozen cross-phase contracts are in src/contracts/learning/). Request bodies are strict: an unknown
 * field is a 400. Response schemas are used by the client, the component tests and the database tests, so the three cannot drift.
 * Nothing here ever carries an answer key, a grading result or a source quote while an attempt is in progress.
 */
const uuid = z.string().uuid();
const iso = z.string();

export const ASSESSMENT_LIMITS = { maxSize: 20, defaultSize: 8, defaultPerConcept: 3, maxPerConcept: 6, maxConcepts: 40, maxText: 300, pageDefault: 20, pageMax: 50 } as const;
export const GENERATOR_STATEMENT = "Questions are built by rule from your confirmed concepts and your own materials. They are not written by AI.";

export const generatorInfoSchema = z.object({ kind: z.enum(["rule_based", "ai"]), label: z.string(), description: z.string(), isAi: z.boolean() });
export type GeneratorInfoDto = z.infer<typeof generatorInfoSchema>;

export const generateQuestionsRequest = z.object({ conceptIds: z.array(uuid).min(1).max(ASSESSMENT_LIMITS.maxConcepts).optional(), perConcept: z.number().int().min(1).max(ASSESSMENT_LIMITS.maxPerConcept).default(ASSESSMENT_LIMITS.defaultPerConcept) }).strict();
export const generateQuestionsResponse = z.object({
  generated: z.number().int(),
  validated: z.number().int(),
  rejected: z.number().int(),
  /** Candidates that already existed (a repeat): neither new nor rejected. */
  existing: z.number().int(),
  concepts: z.array(z.object({ conceptId: uuid, name: z.string(), validated: z.number().int(), rejected: z.number().int(), existing: z.number().int(), reasons: z.array(z.string()) })),
  generator: generatorInfoSchema,
});
export type GenerateQuestionsResponse = z.infer<typeof generateQuestionsResponse>;

export const questionSummarySchema = z.object({
  id: uuid, conceptId: uuid, conceptName: z.string(), format: z.enum(QUESTION_FORMATS), difficulty: z.enum(DIFFICULTIES), status: z.enum(["validated", "retired"]), retiredReason: z.string().nullable(), origin: z.enum(QUESTION_ORIGINS),
  promptPreview: z.string(), source: z.object({ materialTitle: z.string(), state: z.enum(["verified", "unverifiable", "source_removed"]) }).nullable(), createdAt: iso,
});
export type QuestionSummaryDto = z.infer<typeof questionSummarySchema>;

export const sourceDtoSchema = z.object({ materialTitle: z.string(), sectionHeading: z.string().nullable(), page: z.number().nullable(), quote: z.string().nullable(), state: z.enum(["verified", "unverifiable", "source_removed"]), href: z.string().nullable() });
export type SourceDto = z.infer<typeof sourceDtoSchema>;
export const questionDetailSchema = questionSummarySchema.extend({ prompt: z.string(), options: z.array(z.object({ text: z.string() })).nullable(), sourceDetail: sourceDtoSchema.nullable(), checks: z.array(z.string()) });
export type QuestionDetailDto = z.infer<typeof questionDetailSchema>;
export const questionListSchema = z.object({ items: z.array(questionSummarySchema), nextCursor: z.string().nullable() });

export const FLAG_REASONS = ["incorrect", "unclear", "not_in_materials", "other"] as const;
export const flagQuestionRequest = z.object({ reason: z.enum(FLAG_REASONS) }).strict();
export const flagQuestionResponse = z.object({ questionId: uuid, status: z.literal("retired"), excludedEvidence: z.number().int() });

export const coverageSchema = z.object({
  generator: generatorInfoSchema,
  proposedConcepts: z.number().int(),
  readyMaterials: z.number().int(),
  concepts: z.array(z.object({
    conceptId: uuid, name: z.string(),
    validated: z.object({ total: z.number().int(), byFormat: z.record(z.string(), z.number().int()), byDifficulty: z.record(z.string(), z.number().int()) }),
    answers: z.number().int(), sittings: z.number().int(),
  })),
});
export type CoverageDto = z.infer<typeof coverageSchema>;

/** The HTTP API creates practice, check and follow_up assessments only. A retention_check is created by B9 through the AssessmentComposer port. */
export const composeRequest = z.object({ kind: z.enum(["practice", "check", "follow_up"]), conceptIds: z.array(uuid).min(1).max(ASSESSMENT_LIMITS.maxConcepts), size: z.number().int().min(1).max(500).default(ASSESSMENT_LIMITS.defaultSize) }).strict();

/** The response a learner sends. optionText and chosenConceptId are added by the server when evidence is recorded. */
export const saveResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("option"), optionKey: z.string().min(1).max(40) }).strict(),
  z.object({ kind: z.literal("boolean"), value: z.boolean() }).strict(),
  z.object({ kind: z.literal("text"), text: z.string().max(10_000) }).strict(),
]);
export const saveAnswerRequest = z.object({ response: saveResponseSchema.nullable() }).strict();

/** A response as shown back (the evidence response union). */
export const responseDtoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("option"), optionKey: z.string(), optionText: z.string().optional(), chosenConceptId: uuid.optional() }),
  z.object({ kind: z.literal("boolean"), value: z.boolean() }),
  z.object({ kind: z.literal("text"), text: z.string() }),
]);
export type ResponseDto = z.infer<typeof responseDtoSchema>;

const conceptRef = z.object({ id: uuid, name: z.string() });
export const servedItemSchema = z.object({
  position: z.number().int(), questionId: uuid, concept: conceptRef, format: z.enum(QUESTION_FORMATS), difficulty: z.enum(DIFFICULTIES), prompt: z.string(),
  options: z.array(z.object({ key: z.string(), text: z.string() })).nullable(), response: responseDtoSchema.nullable(), removed: z.boolean(),
});
export type ServedItemDto = z.infer<typeof servedItemSchema>;

export const OUTCOMES = ["correct", "partial", "incorrect", "skipped", "ungradable", "removed"] as const;
export const resultItemSchema = z.object({
  position: z.number().int(), questionId: uuid, concept: conceptRef, format: z.enum(QUESTION_FORMATS), difficulty: z.enum(DIFFICULTIES), prompt: z.string(),
  options: z.array(z.object({ key: z.string(), text: z.string(), isCorrect: z.boolean(), wasChosen: z.boolean() })).nullable(),
  yourResponse: responseDtoSchema.nullable(), outcome: z.enum(OUTCOMES), score: z.number().nullable(), correctAnswer: z.string().nullable(),
  feedback: z.object({ fuzzyMatch: z.boolean().optional(), note: z.string().optional(), source: sourceDtoSchema.nullable().optional() }),
  canFlag: z.boolean(),
});
export type ResultItemDto = z.infer<typeof resultItemSchema>;

export const attemptSummarySchema = z.object({ total: z.number().int(), answered: z.number().int(), skipped: z.number().int(), correct: z.number().int(), partial: z.number().int(), incorrect: z.number().int(), ungraded: z.number().int(), earned: z.number(), possible: z.number().int() });
export type AttemptSummary = z.infer<typeof attemptSummarySchema>;
export const ATTEMPT_STATUSES = ["in_progress", "graded", "abandoned"] as const;

export const attemptBriefSchema = z.object({ id: uuid, attemptNo: z.number().int(), status: z.enum(ATTEMPT_STATUSES), startedAt: iso, submittedAt: iso.nullable(), summary: attemptSummarySchema.nullable() });
export type AttemptBriefDto = z.infer<typeof attemptBriefSchema>;

export const assessmentSchema = z.object({
  id: uuid, subjectId: uuid, kind: z.enum(ASSESSMENT_KINDS), title: z.string(), size: z.number().int(), concepts: z.array(conceptRef),
  origin: z.object({ type: z.enum(["learner", "recommendation", "review_session"]), id: uuid.nullable() }), createdAt: iso, attempts: z.array(attemptBriefSchema),
});
export type AssessmentDto = z.infer<typeof assessmentSchema>;
export const assessmentListSchema = z.object({ items: z.array(assessmentSchema), nextCursor: z.string().nullable() });

/** Exactly one of items (in progress) or results (graded) is non-null; an abandoned attempt has neither. */
export const attemptSchema = z.object({
  id: uuid, assessmentId: uuid, subjectId: uuid, kind: z.enum(ASSESSMENT_KINDS), title: z.string(), attemptNo: z.number().int(), status: z.enum(ATTEMPT_STATUSES), startedAt: iso, submittedAt: iso.nullable(),
  summary: attemptSummarySchema.nullable(), items: z.array(servedItemSchema).nullable(), results: z.array(resultItemSchema).nullable(),
});
export type AttemptDto = z.infer<typeof attemptSchema>;

export const composeResponse = z.object({ assessment: assessmentSchema, attempt: attemptSchema, generated: z.number().int(), skipped: z.array(z.object({ conceptId: uuid, reason: z.enum(["concept_not_confirmed", "no_validated_questions"]) })) });
export type ComposeResponse = z.infer<typeof composeResponse>;

export const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(ASSESSMENT_LIMITS.pageMax).default(ASSESSMENT_LIMITS.pageDefault), cursor: z.string().max(300).optional() });
export const questionListQuery = listQuery.extend({ conceptId: uuid.optional(), status: z.enum(["validated", "retired"]).optional() });
export { OBSERVATIONS };
