import { z } from "zod";
import { assessmentKindSchema, isoSchema, uuidSchema } from "./common";

/**
 * ASSESSMENT EVIDENCE: the one thing B6 hands to B7 and B9. OWNER: B6 (writes it, never changes a row's facts). CONSUMERS: B7, B9.
 *
 * One row is one OBSERVED, GRADED answer to one validated, source-grounded question about one concept. It says what the learner
 * did, never what it means: interpretation (demonstrated, partial, gap) is B7's job. Skipped questions, ungraded answers and
 * answers still waiting for grading produce NO evidence. A wrong answer is evidence of a wrong answer, not of a gap.
 */
export const QUESTION_FORMATS = ["multiple_choice", "true_false", "short_answer"] as const;
export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export const GRADING_METHODS = ["deterministic", "ai_rubric"] as const;
export const QUESTION_ORIGINS = ["rule_based", "ai", "manual"] as const;
export const OBSERVATIONS = ["correct", "incorrect", "partial"] as const;
/** Only these exclude evidence from learner-state derivation. A deleted source material does NOT (decision PD-2, default). */
export const EXCLUSION_REASONS = ["question_flagged", "question_invalid"] as const;

export type QuestionFormat = (typeof QUESTION_FORMATS)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];
export type GradingMethod = (typeof GRADING_METHODS)[number];
export type QuestionOrigin = (typeof QUESTION_ORIGINS)[number];
export type Observation = (typeof OBSERVATIONS)[number];
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export const evidenceResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("option"),
    optionKey: z.string().min(1).max(40),
    /** The text of the chosen option when it is short (a term, not a quoted passage), so B7 can say what was chosen without reading B6's tables. */
    optionText: z.string().max(120).optional(),
    /** When the chosen option is the name of another confirmed concept (rule-based "which term" questions), that concept: the basis of an observed "confused with" pattern. */
    chosenConceptId: uuidSchema.optional(),
  }),
  z.object({ kind: z.literal("boolean"), value: z.boolean() }),
  z.object({ kind: z.literal("text"), text: z.string().max(300) }),
]);

export const assessmentEvidenceSchema = z
  .object({
    id: uuidSchema,
    /** Strictly increasing across all evidence (database identity). The cursor for incremental reads. Safe as a JS number. */
    seq: z.number().int().positive(),
    userId: uuidSchema,
    subjectId: uuidSchema,
    /** The concept as recorded. It may since have been merged (resolve it) or deleted (the evidence stays, outside progress). */
    conceptId: uuidSchema,
    /** The sitting: one attempt is one sitting. "sessions" in the learner-state policy counts distinct attemptId values. */
    attemptId: uuidSchema,
    assessmentId: uuidSchema,
    answerId: uuidSchema,
    questionId: uuidSchema,
    /** Repeat detection: the n-th presentation of the same questionVersionId to the same learner. */
    questionVersionId: uuidSchema,
    observation: z.enum(OBSERVATIONS),
    /** 0..1. correct = 1, incorrect = 0, partial = strictly between. */
    score: z.number().min(0).max(1),
    format: z.enum(QUESTION_FORMATS),
    gradingMethod: z.enum(GRADING_METHODS),
    /** 1 for deterministic grading. AI-rubric grading below the confidence floor is never recorded as evidence. */
    gradingConfidence: z.number().min(0).max(1),
    difficulty: z.enum(DIFFICULTIES),
    /** 1 for the first time this learner saw this question version; the policy halves the weight each repeat. */
    presentationNumber: z.number().int().min(1),
    /** The kind of assessment the answer was given in. B9 treats retention_check as a review. */
    context: assessmentKindSchema,
    response: evidenceResponseSchema,
    provenance: z.object({
      origin: z.enum(QUESTION_ORIGINS),
      /** True only when a source quote was verified in the learner's material. Evidence from a question that is not grounded is never written. */
      sourceGrounded: z.boolean(),
      generatorVersion: z.string().min(1).max(60),
    }),
    observedAt: isoSchema,
    /** Null while the evidence counts. Set once, never cleared, by B6's question-retirement path. */
    exclusion: z.object({ reason: z.enum(EXCLUSION_REASONS), at: isoSchema }).nullable(),
  })
  .refine((e) => (e.observation === "correct" ? e.score === 1 : e.observation === "incorrect" ? e.score === 0 : e.score > 0 && e.score < 1), { message: "observation must agree with score" })
  .refine((e) => e.gradingMethod !== "deterministic" || e.gradingConfidence === 1, { message: "deterministic grading has confidence 1" });
export type AssessmentEvidence = z.infer<typeof assessmentEvidenceSchema>;

/** Query shapes of the EvidenceReader port (see src/server/ports/ports.ts). */
export const evidenceListQuerySchema = z.object({
  userId: uuidSchema,
  subjectId: uuidSchema,
  conceptIds: z.array(uuidSchema).min(1).max(200),
  /** Excluded evidence is hidden unless asked for (history screens). Derivation must leave it false. */
  includeExcluded: z.boolean().default(false),
  /** Newest N rows per request, returned oldest first by seq. */
  limit: z.number().int().min(1).max(2000).default(500),
});
export type EvidenceListQuery = z.input<typeof evidenceListQuerySchema>;

export const evidenceCountSchema = z.object({
  conceptId: uuidSchema,
  observed: z.number().int().min(0),
  distinctQuestions: z.number().int().min(0),
  sittings: z.number().int().min(0),
  lastObservedAt: isoSchema.nullable(),
});
export type EvidenceCount = z.infer<typeof evidenceCountSchema>;
