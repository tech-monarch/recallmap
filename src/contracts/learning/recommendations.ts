import { z } from "zod";
import { isoSchema, uuidSchema } from "./common";

/** RECOMMENDATIONS: what B8 offers. OWNER: B8. CONSUMERS: the dashboard and the B8 screens. */
export const RULE_CODES = ["R0_get_started", "R1_prerequisite", "R2_partial", "R3_repeated_difficulty", "R4_revision_due", "R5_ready_to_proceed"] as const;
export type RuleCode = (typeof RULE_CODES)[number];

export const ACTION_TYPES = ["study_material", "ask_companion", "take_assessment", "review_prerequisite", "retention_check"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** Every action is a link into a page another phase owns, built only with src/contracts/learning/routes.ts (no phase imports another's code). */
export const recommendedActionSchema = z.object({
  type: z.enum(ACTION_TYPES),
  label: z.string().min(1).max(80),
  href: z.string().startsWith("/dashboard/").max(600),
});

export const RECOMMENDATION_STATUSES = ["offered", "accepted", "dismissed", "completed", "expired", "superseded"] as const;
export const DISMISSAL_REASONS = ["not_relevant", "too_easy", "already_know_this", "not_now"] as const;

export const recommendationSchema = z.object({
  id: uuidSchema,
  subjectId: uuidSchema,
  conceptId: uuidSchema,
  conceptName: z.string(),
  ruleCode: z.enum(RULE_CODES),
  rank: z.number().int().min(1),
  title: z.string().max(160),
  /** Why, from the facts that made it eligible. basis "deterministic" is the template text; "ai" only ever rewords it. */
  explanation: z.object({ text: z.string().max(600), basis: z.enum(["deterministic", "ai"]), facts: z.array(z.string().max(200)).max(8) }),
  action: recommendedActionSchema,
  status: z.enum(RECOMMENDATION_STATUSES),
  createdAt: isoSchema,
});
export type RecommendationDto = z.infer<typeof recommendationSchema>;
