import { z } from "zod";
import { REVIEW_OUTCOMES, isoSchema, revisionStatusRowSchema, uuidSchema } from "./learning";

/**
 * B9 API CONTRACTS (Retention). OWNER: B9. The cross-phase contracts (RevisionStatusRow, REVIEW_OUTCOMES, review.completed) stay in
 * src/contracts/learning/retention.ts and are not redefined here. Fields marked ADDITIVE go beyond the specification's list
 * (section 7 of B9_RETENTION_ENGINE_SPEC.md); each is optional or extra, so a client written to the specification still works.
 */
export const reviewStateSchema = z.enum(["demonstrated", "partial"]);
export const reviewOutcomeSchema = z.enum(REVIEW_OUTCOMES);

export const dueConceptSchema = z.object({
  conceptId: uuidSchema,
  name: z.string(),
  dueAt: isoSchema,
  overdueDays: z.number().int().min(0),
  rung: z.number().int().min(0),
  intervalDays: z.number().int().min(0),
  lapses: z.number().int().min(0),
  state: reviewStateSchema,
  /** ADDITIVE: the result of the concept's latest review, so the list can say how it went last time. */
  lastOutcome: reviewOutcomeSchema.nullable(),
});
export type DueConceptDto = z.infer<typeof dueConceptSchema>;

export const upcomingSchema = z.object({ conceptId: uuidSchema, name: z.string(), dueAt: isoSchema, rung: z.number().int().min(0), intervalDays: z.number().int().min(0) });
export type UpcomingDto = z.infer<typeof upcomingSchema>;

/** Assessed, not scheduled, and the learner may add it. Suspected gaps are not offered: they are handled by recommendations, not by recall. */
export const eligibleSchema = z.object({ conceptId: uuidSchema, name: z.string(), state: reviewStateSchema });
export type EligibleDto = z.infer<typeof eligibleSchema>;

export const startSessionRequestSchema = z
  .object({
    conceptIds: z.array(uuidSchema).min(1).max(10).optional(),
    size: z.number().int().min(1).max(20).optional(),
  })
  .refine((r) => !r.conceptIds || new Set(r.conceptIds).size === r.conceptIds.length, { message: "conceptIds must be distinct" });
export type StartSessionRequest = z.infer<typeof startSessionRequestSchema>;

export const outcomeDtoSchema = z.object({
  conceptId: uuidSchema,
  name: z.string(),
  outcome: reviewOutcomeSchema,
  meanScore: z.number().min(0).max(1),
  rungBefore: z.number().int().min(0),
  rungAfter: z.number().int().min(0),
  nextDueAt: isoSchema.nullable(),
  /** Calm, plain wording built on the server so every client says the same thing. */
  text: z.string(),
});
export type OutcomeDto = z.infer<typeof outcomeDtoSchema>;

export const reviewSessionSchema = z.object({
  id: uuidSchema,
  assessmentId: uuidSchema,
  attemptId: uuidSchema,
  concepts: z.array(z.object({ id: uuidSchema, name: z.string() })),
  status: z.enum(["open", "completed", "closed"]),
  createdAt: isoSchema,
  completedAt: isoSchema.nullable(),
  /** ADDITIVE: an open session older than 24 hours is shown as unfinished and can be closed. */
  stale: z.boolean(),
  outcomes: z.array(outcomeDtoSchema),
  /** ADDITIVE, only on the response that starts a session: concepts the composer had no questions for. They stay due. */
  skipped: z.array(z.object({ id: uuidSchema, name: z.string() })).optional(),
});
export type ReviewSessionDto = z.infer<typeof reviewSessionSchema>;

export const reviewOverviewSchema = z.object({
  policy: z.object({ version: z.number().int().min(1), status: z.string() }),
  due: z.array(dueConceptSchema),
  upcoming: z.array(upcomingSchema),
  eligible: z.array(eligibleSchema),
  openSession: reviewSessionSchema.nullable(),
  counts: z.object({ due: z.number().int().min(0), scheduled: z.number().int().min(0), eligible: z.number().int().min(0) }),
  /** ADDITIVE: the last few completed reviews with their outcomes (the Review page history). */
  recentSessions: z.array(reviewSessionSchema),
  /** ADDITIVE: set when a dependency was unavailable and stored schedules are shown as they were (specification section 12). */
  notice: z.string().nullable(),
});
export type ReviewOverviewResponse = z.infer<typeof reviewOverviewSchema>;

export const scheduleResponseSchema = z.object({ items: z.array(revisionStatusRowSchema.extend({ name: z.string() })) });
export type ScheduleResponse = z.infer<typeof scheduleResponseSchema>;

/** The session is open for this long before it shows as unfinished. */
export const SESSION_STALE_HOURS = 24;
