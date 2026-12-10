import { z } from "zod";
import { MAX_RUNG } from "./types";

/**
 * RETENTION POLICY v1 (DRAFT, uncalibrated: KI-60). BLOCKED - PRODUCT DECISION REQUIRED (PD-7): the ladder and the two thresholds.
 * The defaults below are the specification's recommended values; they live in this one place and are registered with the PolicyStore
 * (kind "retention") so a stored outcome can always be traced to the configuration that produced it. Changing a value creates a new
 * policy version; it never rewrites an old one.
 */
export const policyConfigSchema = z
  .object({
    /** Days until the next review after each rung (index = rung). */
    ladderDays: z.array(z.number().int().min(1).max(3650)).min(1).max(MAX_RUNG + 1),
    /** Mean score of a review at or above this is "recalled". */
    recalledAtOrAbove: z.number().min(0).max(1),
    /** Mean score of a review below this is "forgot" (shown to the learner as "we'll bring it back"). */
    forgotBelow: z.number().min(0).max(1),
    /** A partly remembered concept keeps its rung and waits this fraction of the rung's interval. */
    partialIntervalFactor: z.number().gt(0).max(1),
    minIntervalDays: z.number().int().min(1),
    maxSessionConcepts: z.number().int().min(1).max(10),
    /** When false, a review before the due date does not move the rung up (spacing needs time). */
    earlyReviewAdvances: z.boolean(),
    /** When true, a scheduled concept whose state falls back to partial is due now. */
    regressionForcesDue: z.boolean(),
  })
  .refine((p) => p.forgotBelow <= p.recalledAtOrAbove, { message: "forgotBelow must not exceed recalledAtOrAbove" });
export type PolicyConfig = z.infer<typeof policyConfigSchema>;

export const DEFAULT_POLICY: PolicyConfig = Object.freeze({
  ladderDays: Object.freeze([1, 3, 7, 14, 30, 60, 120]) as unknown as number[],
  recalledAtOrAbove: 0.8,
  forgotBelow: 0.5,
  partialIntervalFactor: 0.5,
  minIntervalDays: 1,
  maxSessionConcepts: 10,
  earlyReviewAdvances: false,
  regressionForcesDue: true,
});

export const maxRung = (p: PolicyConfig): number => p.ladderDays.length - 1;
export const intervalForRung = (p: PolicyConfig, rung: number): number => p.ladderDays[Math.min(Math.max(0, rung), maxRung(p))];
