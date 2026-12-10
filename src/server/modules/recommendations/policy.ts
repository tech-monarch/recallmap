import { createHash } from "node:crypto";
import { z } from "zod";
import { DISMISSAL_REASONS, RULE_CODES } from "../../../contracts/learning/recommendations";

/**
 * The `recommendation` policy (v1 DRAFT). BLOCKED — PRODUCT DECISION REQUIRED (PD-8): the limits and cooldowns below are the specification's
 * defaults and live ONLY here. The configuration is registered with the shared PolicyStore (kind "recommendation"), which gives it an
 * immutable version number; changing a value here creates a new draft version, it never edits an old one. Nothing activates a policy
 * automatically: the owner approves that.
 */
const nonNegInt = z.number().int().min(0).max(1000);
const ruleRecord = z.object(Object.fromEntries(RULE_CODES.map((r) => [r, nonNegInt])) as Record<(typeof RULE_CODES)[number], typeof nonNegInt>);
const reasonRecord = z.object(Object.fromEntries(DISMISSAL_REASONS.map((r) => [r, z.number().int().min(0).max(365)])) as Record<(typeof DISMISSAL_REASONS)[number], z.ZodNumber>);

export const policyConfigSchema = z.object({
  maxActive: z.number().int().min(1).max(10),
  perConceptLimit: z.number().int().min(1).max(3),
  perTopicLimit: z.number().int().min(1).max(10),
  cooldownDays: reasonRecord,
  base: ruleRecord,
  goalBoost: nonNegInt,
  overdueBonusPerDay: nonNegInt,
  overdueBonusCap: nonNegInt,
  startConcepts: z.number().int().min(1).max(10),
  expireAfterDays: z.number().int().min(1).max(365),
});
export type PolicyConfig = z.infer<typeof policyConfigSchema>;

export const DEFAULT_POLICY: PolicyConfig = {
  maxActive: 5,
  perConceptLimit: 1,
  perTopicLimit: 2,
  cooldownDays: { not_relevant: 30, too_easy: 14, already_know_this: 14, not_now: 3 },
  base: { R4_revision_due: 80, R1_prerequisite: 70, R3_repeated_difficulty: 65, R2_partial: 55, R5_ready_to_proceed: 50, R0_get_started: 40 },
  goalBoost: 15,
  overdueBonusPerDay: 1,
  overdueBonusCap: 20,
  startConcepts: 3,
  expireAfterDays: 21,
};

/** A short, stable digest of the facts that made a recommendation eligible. Same inputs, same hash: that is what prevents churn. */
export const hashFacts = (parts: readonly unknown[]): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
