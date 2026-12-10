/**
 * Reason codes for cross-phase API errors. They go in `error.details.reason` of the standard error body (src/contracts/errors.ts);
 * the HTTP status still comes from the standard error code. OWNER: central; each reason names the phase that raises it.
 */
export const LEARNING_REASONS = {
  // B6
  concept_not_confirmed: "b6",
  no_validated_questions: "b6",
  attempt_not_in_progress: "b6",
  attempt_already_in_progress: "b6",
  question_retired: "b6",
  invalid_response: "b6",
  assessment_too_large: "b6",
  // B7
  policy_not_found: "b7",
  recompute_in_progress: "b7",
  // B8
  recommendation_not_actionable: "b8",
  goal_concept_not_confirmed: "b8",
  // B9
  concept_not_eligible_for_review: "b9",
  review_session_not_open: "b9",
  // central
  port_unavailable: "central",
} as const;
export type LearningReason = keyof typeof LEARNING_REASONS;
