import { z } from "zod";
import { assessmentKindSchema, isoSchema, knowledgeStateSchema, uuidSchema, type Phase } from "./common";
import { EXCLUSION_REASONS } from "./evidence";
import { reviewCompletedPayloadSchema } from "./retention";

/**
 * LEARNING EVENTS: how a phase tells another that something changed. OWNER: central (the registry); each event has one producing phase.
 *
 * Principle: an event is a TRIGGER, not the truth. Evidence and state tables are the truth; every consumer is idempotent (it may see
 * an event twice) and has a reconcile path that rebuilds its output from the tables, so a lost or dead event only delays, never corrupts.
 * Delivery is at-least-once, in id order per (learner, consumer), written in the producer's transaction (outbox).
 */
export const evidenceRecordedPayload = z.object({
  attemptId: uuidSchema,
  assessmentId: uuidSchema,
  assessmentKind: assessmentKindSchema,
  evidenceIds: z.array(uuidSchema).min(1).max(300),
  conceptIds: z.array(uuidSchema).min(1).max(300),
  maxSeq: z.number().int().positive(),
});
export const evidenceExclusionChangedPayload = z.object({ evidenceIds: z.array(uuidSchema).min(1).max(1000), conceptIds: z.array(uuidSchema).min(1).max(300), reason: z.enum(EXCLUSION_REASONS) });
export const learnerStateChangedPayload = z.object({
  /** Concepts recomputed because of new evidence, whether or not the state value moved. */
  touched: z.array(uuidSchema).max(300),
  /** Concepts whose state value moved. */
  changed: z.array(z.object({ conceptId: uuidSchema, from: knowledgeStateSchema.nullable(), to: knowledgeStateSchema })).max(300),
  policyVersion: z.number().int().min(1),
});

export const EVENT_TYPES = {
  "evidence.recorded": { owner: "b6" as Phase, consumers: ["b7", "b9"] as Phase[], payload: evidenceRecordedPayload },
  "evidence.exclusion_changed": { owner: "b6" as Phase, consumers: ["b7"] as Phase[], payload: evidenceExclusionChangedPayload },
  "learner_state.changed": { owner: "b7" as Phase, consumers: ["b8", "b9"] as Phase[], payload: learnerStateChangedPayload },
  "review.completed": { owner: "b9" as Phase, consumers: ["b8"] as Phase[], payload: reviewCompletedPayloadSchema },
} as const;
export type EventType = keyof typeof EVENT_TYPES;
export const EVENT_NAMES = Object.keys(EVENT_TYPES) as EventType[];

export type EventPayload<T extends EventType> = z.infer<(typeof EVENT_TYPES)[T]["payload"]>;
export type LearningEvent<T extends EventType = EventType> = { id: number; type: T; userId: string; subjectId: string; occurredAt: string; schemaVersion: 1; payload: EventPayload<T> };

export function parseEventPayload<T extends EventType>(type: T, raw: unknown): EventPayload<T> {
  return EVENT_TYPES[type].payload.parse(raw) as EventPayload<T>;
}
export const eventTypeSchema = z.enum(EVENT_NAMES as [EventType, ...EventType[]]);
export const eventEnvelopeSchema = z.object({ id: z.number().int().positive(), type: eventTypeSchema, userId: uuidSchema, subjectId: uuidSchema, occurredAt: isoSchema, schemaVersion: z.literal(1), payload: z.unknown() });
