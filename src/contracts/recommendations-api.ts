import { z } from "zod";
import { DISMISSAL_REASONS, KNOWLEDGE_STATES, isoSchema, recommendationSchema, uuidSchema } from "./learning";

/**
 * B8 API CONTRACTS. OWNER: B8. The cross-phase recommendation contracts (RecommendationDto, rule codes, actions, statuses, dismissal reasons)
 * are frozen in src/contracts/learning/recommendations.ts; this file holds only B8's own request and response shapes.
 */
export const recommendationsResponseSchema = z.object({
  items: z.array(recommendationSchema).max(10),
  /** no_evidence: nothing answered yet (or nothing confirmed). nothing_needed: evidence exists and nothing needs attention. states: suggestions from the learner's states. */
  basis: z.enum(["states", "no_evidence", "nothing_needed"]),
  message: z.string().max(200).nullable(),
  policy: z.object({ version: z.number().int().min(1), status: z.enum(["draft", "active", "retired"]) }),
  generatedAt: isoSchema,
});
export type RecommendationsResponse = z.infer<typeof recommendationsResponseSchema>;

export const dismissRequestSchema = z.object({ reason: z.enum(DISMISSAL_REASONS) }).strict();
export type DismissRequest = z.infer<typeof dismissRequestSchema>;

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the form YYYY-MM-DD.")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "That is not a real date.");

export const createGoalRequestSchema = z
  .object({ title: z.string().trim().min(1).max(120), conceptIds: z.array(uuidSchema).min(1).max(30), targetDate: dateOnly.optional() })
  .strict();
export type CreateGoalRequest = z.infer<typeof createGoalRequestSchema>;

export const goalDtoSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  concepts: z.array(z.object({ id: uuidSchema, name: z.string() })).max(30),
  targetDate: dateOnly.nullable(),
  status: z.enum(["active", "achieved", "archived"]),
  /** How many of the goal's concepts are currently demonstrated. A count of concepts, never a percentage of knowledge. */
  progress: z.object({ demonstrated: z.number().int().min(0), total: z.number().int().min(0) }),
  achievedAt: isoSchema.nullable(),
});
export type GoalDto = z.infer<typeof goalDtoSchema>;
export const goalsResponseSchema = z.object({ items: z.array(goalDtoSchema) });
export type GoalsResponse = z.infer<typeof goalsResponseSchema>;

export const learningPathResponseSchema = z.object({
  steps: z.array(
    z.object({
      conceptId: uuidSchema,
      name: z.string(),
      state: z.enum(KNOWLEDGE_STATES),
      /** Ids of the steps this one builds on. */
      prerequisites: z.array(uuidSchema),
      isNext: z.boolean(),
      inGoal: z.boolean(),
    }),
  ),
  goalId: uuidSchema.nullable(),
});
export type LearningPathResponse = z.infer<typeof learningPathResponseSchema>;

export const MAX_ACTIVE_GOALS = 10;
