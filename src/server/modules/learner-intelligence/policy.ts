import { z } from "zod";
import { configHash } from "../../events/policy-store";

/**
 * The learner-state policy configuration (LEARNER_STATE_POLICY.md section 4, draft v1). One place for every number.
 * BLOCKED: PRODUCT DECISION REQUIRED (PD-1 = DR-04). The thresholds are an unapproved draft: Choice A (below the minimum evidence a
 * concept is NOT ASSESSED), sessionsDemo = 2. Changing a value creates policy version N+1 (PolicyStore); activation is the owner's act.
 */
export const policyConfigSchema = z
  .object({
    formatWeights: z.object({ multiple_choice: z.number().min(0), true_false: z.number().min(0), short_answer_deterministic: z.number().min(0), short_answer_ai: z.number().min(0) }),
    difficultyMultipliers: z.object({ easy: z.number().min(0), medium: z.number().min(0), hard: z.number().min(0) }),
    repeatDecay: z.number().gt(0).max(1),
    window: z.number().int().min(1).max(64),
    nMin: z.number().int().min(1),
    wMin: z.number().min(0),
    wDemo: z.number().min(0),
    sessionsDemo: z.number().int().min(1),
    sessionsGap: z.number().int().min(1),
    sDemo: z.number().min(0).max(1),
    sGapBelow: z.number().min(0).max(1),
    holdDemonstratedAtOrAbove: z.number().min(0).max(1),
    leaveGapAtOrAbove: z.number().min(0).max(1),
    /** Choice A: "not_assessed". Choice B: "partial". */
    belowMinimum: z.enum(["not_assessed", "partial"]),
    conflictScoreHigh: z.number().min(0).max(1),
    conflictScoreLow: z.number().min(0).max(1),
    conflictLookback: z.number().int().min(2),
    aiConfidenceFloor: z.number().min(0).max(1),
  })
  .strict();
export type PolicyConfig = z.infer<typeof policyConfigSchema>;

export const DEFAULT_POLICY: PolicyConfig = Object.freeze({
  formatWeights: { multiple_choice: 0.6, true_false: 0.4, short_answer_deterministic: 1.0, short_answer_ai: 0.7 },
  difficultyMultipliers: { easy: 0.8, medium: 1.0, hard: 1.2 },
  repeatDecay: 0.5,
  window: 8,
  nMin: 3,
  wMin: 1.5,
  wDemo: 2.4,
  sessionsDemo: 2,
  sessionsGap: 2,
  sDemo: 0.8,
  sGapBelow: 0.5,
  holdDemonstratedAtOrAbove: 0.7,
  leaveGapAtOrAbove: 0.55,
  belowMinimum: "not_assessed",
  conflictScoreHigh: 0.8,
  conflictScoreLow: 0.4,
  conflictLookback: 3,
  aiConfidenceFloor: 0.75,
}) as PolicyConfig;

/** Threshold comparisons tolerate floating point noise: four 0.6 weights sum to 2.4000000000000004, three to 1.7999999999999998. */
export const EPS = 1e-9;

/** Short stable hash of the thresholds, stored in every derivation so a classification can be reproduced (LS-20). */
export const thresholdsHash = (config: PolicyConfig): string => configHash(config);
