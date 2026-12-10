import { z } from "zod";
import { assessmentKindSchema, isoSchema, uuidSchema } from "./learning/common";
import { DIFFICULTIES, OBSERVATIONS, QUESTION_FORMATS } from "./learning/evidence";
import { learnerConceptStateSchema, stateTransitionSchema } from "./learning/learner-state";

/**
 * B7 API CONTRACTS (owned by B7; may change during parallel work as long as nothing in src/contracts/learning/ changes).
 * Everything here describes what the five learner-state endpoints return. No percentage, level, grade, streak or XP exists anywhere.
 */
export const policyInfoSchema = z.object({ version: z.number().int().min(1), status: z.enum(["draft", "active", "retired"]), thresholdsHash: z.string().min(8).max(80) });
export type PolicyInfo = z.infer<typeof policyInfoSchema>;

export const progressSummarySchema = z.object({
  totalConcepts: z.number().int().min(0),
  demonstrated: z.number().int().min(0),
  partial: z.number().int().min(0),
  suspectedGap: z.number().int().min(0),
  notAssessed: z.number().int().min(0),
  /** not_assessed concepts with observedAnswers > 0 ("early evidence"). */
  earlyEvidence: z.number().int().min(0),
  needsReview: z.number().int().min(0),
  mixedResults: z.number().int().min(0),
});
export type ProgressSummary = z.infer<typeof progressSummarySchema>;

export const subjectStateResponseSchema = z.object({
  policy: policyInfoSchema,
  summary: progressSummarySchema,
  concepts: z.array(learnerConceptStateSchema),
  /** True when the evidence service was unavailable and stored states are shown ("may be out of date"). */
  stale: z.boolean(),
  generatedAt: isoSchema,
});
export type SubjectStateResponse = z.infer<typeof subjectStateResponseSchema>;

export const PATTERN_KINDS = ["repeated_wrong_question", "confused_with"] as const;
export const patternDtoSchema = z.object({
  id: uuidSchema,
  kind: z.enum(PATTERN_KINDS),
  conceptId: uuidSchema,
  conceptName: z.string(),
  relatedConceptId: uuidSchema.nullable(),
  relatedConceptName: z.string().nullable(),
  occurrences: z.number().int().min(1),
  sittings: z.number().int().min(1),
  firstSeenAt: isoSchema,
  lastSeenAt: isoSchema,
  status: z.enum(["active", "resolved"]),
  /** A factual sentence. A pattern is an observation, not a diagnosis, and it changes no state. */
  text: z.string().max(300),
});
export type PatternDto = z.infer<typeof patternDtoSchema>;

export const windowEvidenceSchema = z.object({
  id: uuidSchema,
  observation: z.enum(OBSERVATIONS),
  score: z.number().min(0).max(1),
  format: z.enum(QUESTION_FORMATS),
  difficulty: z.enum(DIFFICULTIES),
  presentationNumber: z.number().int().min(1),
  context: assessmentKindSchema,
  observedAt: isoSchema,
  weight: z.number().min(0).nullable(),
});
export type WindowEvidence = z.infer<typeof windowEvidenceSchema>;

export const conceptStateResponseSchema = z.object({
  state: learnerConceptStateSchema,
  /** Newest first, at most 50. */
  transitions: z.array(stateTransitionSchema).max(50),
  evidence: z.array(windowEvidenceSchema).max(64),
  patterns: z.array(patternDtoSchema),
  policy: policyInfoSchema,
});
export type ConceptStateResponse = z.infer<typeof conceptStateResponseSchema>;

export const historyItemSchema = stateTransitionSchema.extend({ conceptName: z.string() });
export const historyResponseSchema = z.object({ items: z.array(historyItemSchema), nextCursor: z.string().nullable() });
export type HistoryResponse = z.infer<typeof historyResponseSchema>;

export const misconceptionsResponseSchema = z.object({ items: z.array(patternDtoSchema) });
export type MisconceptionsResponse = z.infer<typeof misconceptionsResponseSchema>;

export const recomputeResponseSchema = z.object({ recomputed: z.number().int().min(0), changed: z.number().int().min(0), policy: policyInfoSchema });
export type RecomputeResponse = z.infer<typeof recomputeResponseSchema>;

export const historyQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().max(200).optional() }).strict();
