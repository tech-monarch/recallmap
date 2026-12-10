import { z } from "zod";
import { isoSchema, knowledgeStateSchema, revisionStatusSchema, uuidSchema, type KnowledgeState, type RevisionStatus } from "./common";

/**
 * LEARNER STATE: what B7 concludes from evidence. OWNER: B7. CONSUMERS: B8, B9 (and the B7 screens).
 * Knowledge state and revision status are separate. "Needs review" is NEVER a stored state; it is a label from displayLabel().
 */
export const revisionDtoSchema = z.object({
  status: revisionStatusSchema,
  dueAt: isoSchema.nullable(),
  /** Whole days past dueAt, 0 when not due. Derived at read time. */
  overdueDays: z.number().int().min(0),
});
export type RevisionDto = z.infer<typeof revisionDtoSchema>;

export const DERIVATION_RULES = ["insufficient_evidence", "demonstrated", "suspected_gap", "partial", "hold_demonstrated", "hold_suspected_gap"] as const;
export const stateDerivationSchema = z.object({
  rule: z.enum(DERIVATION_RULES),
  /** Evidence rows used (the window), oldest first, with the weight each carried. */
  items: z.array(z.object({ evidenceId: uuidSchema, weight: z.number().min(0) })).max(64),
  /** Total weight W, weighted score S (null when W is 0), distinct questions n, sittings. */
  W: z.number().min(0),
  S: z.number().min(0).max(1).nullable(),
  n: z.number().int().min(0),
  sittings: z.number().int().min(0),
  /** Hash of the policy thresholds used, so the classification can be reproduced. */
  thresholdsHash: z.string().min(8).max(80),
});
export type StateDerivation = z.infer<typeof stateDerivationSchema>;

export const learnerConceptStateSchema = z.object({
  subjectId: uuidSchema,
  conceptId: uuidSchema,
  conceptName: z.string(),
  state: knowledgeStateSchema,
  policyVersion: z.number().int().min(1),
  derivation: stateDerivationSchema,
  /** Plain-language reasons built deterministically from the derivation ("Based on 5 answers across 2 sittings"). */
  explanation: z.array(z.string().max(300)).max(8),
  flags: z.object({ conflictingEvidence: z.boolean() }),
  /** Learners see "early evidence" while the state is still not_assessed: something was recorded, it is just not a classification. */
  observedAnswers: z.number().int().min(0),
  lastEvidenceAt: isoSchema.nullable(),
  computedAt: isoSchema,
  /** Filled by the reader from B9's RevisionStatusReader when available; null otherwise. */
  revision: revisionDtoSchema.nullable(),
});
export type LearnerConceptStateDto = z.infer<typeof learnerConceptStateSchema>;

export const TRANSITION_REASONS = ["new_evidence", "policy_recompute", "question_retired", "concept_changed", "reconcile"] as const;
export const stateTransitionSchema = z.object({
  id: uuidSchema,
  subjectId: uuidSchema,
  conceptId: uuidSchema,
  from: knowledgeStateSchema.nullable(),
  to: knowledgeStateSchema,
  policyVersion: z.number().int().min(1),
  reason: z.enum(TRANSITION_REASONS),
  at: isoSchema,
});
export type StateTransitionDto = z.infer<typeof stateTransitionSchema>;

/**
 * The visible label, computed by ONE pure function (LEARNER_STATE_POLICY section 2). due + demonstrated or partial shows
 * "needs review" as a badge on the state; a suspected gap already implies review; not_assessed is never relabelled.
 */
export type DisplayLabel = { state: KnowledgeState; needsReview: boolean; mixedResults: boolean };
export function displayLabel(state: KnowledgeState, revision: RevisionStatus | null, conflictingEvidence = false): DisplayLabel {
  const needsReview = revision === "due" && (state === "demonstrated" || state === "partial");
  return { state, needsReview, mixedResults: conflictingEvidence };
}

export const STATE_LABEL: Record<KnowledgeState, string> = { demonstrated: "Demonstrated", partial: "Partial", suspected_gap: "Suspected gap", not_assessed: "Not assessed" };
