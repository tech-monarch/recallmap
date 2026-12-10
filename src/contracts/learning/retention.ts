import { z } from "zod";
import { isoSchema, revisionStatusSchema, uuidSchema } from "./common";

/** RETENTION: what B9 schedules. OWNER: B9. CONSUMERS: B7 (revision label), B8 (rule R4). */
export const REVIEW_OUTCOMES = ["recalled", "partial", "forgot"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export const revisionStatusRowSchema = z.object({
  subjectId: uuidSchema,
  conceptId: uuidSchema,
  status: revisionStatusSchema,
  dueAt: isoSchema.nullable(),
  lastReviewedAt: isoSchema.nullable(),
  /** The current step of the interval ladder (0 = first interval). */
  rung: z.number().int().min(0),
  intervalDays: z.number().int().min(0),
  lapses: z.number().int().min(0),
  overdueDays: z.number().int().min(0),
});
export type RevisionStatusRow = z.infer<typeof revisionStatusRowSchema>;

export const reviewCompletedPayloadSchema = z.object({
  sessionId: uuidSchema,
  assessmentId: uuidSchema,
  outcomes: z.array(z.object({ conceptId: uuidSchema, outcome: z.enum(REVIEW_OUTCOMES), nextDueAt: isoSchema.nullable() })).max(100),
});
