import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * SHARED LEARNING KIT TABLES (B5.5, migration 0005_learning_kit). Central: no phase edits this file.
 *
 * learning_events is a transactional OUTBOX: a producer inserts the event in the same transaction as the facts it announces, so an event
 * exists if and only if the change committed. learning_event_deliveries tracks each consumer's progress, which is what makes delivery
 * at-least-once, ordered per learner per consumer, retryable and inspectable.
 */
export const learningEvents = pgTable(
  "learning_events",
  {
    /** Identity doubles as the global order. */
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    type: text("type").notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    payload: jsonb("payload").notNull(),
    /** Optional producer-chosen key; a second emit with the same key is ignored (idempotent producers, e.g. a re-submitted attempt). */
    dedupeKey: text("dedupe_key"),
    occurredAt: ts("occurred_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "learning_events_subject_owner_fk" }).onDelete("cascade"),
    index("learning_events_user_idx").on(t.userId, t.id),
    unique("learning_events_dedupe_uq").on(t.userId, t.dedupeKey),
    check("learning_events_type_chk", sql`char_length(${t.type}) between 3 and 60`),
  ],
);

export const learningEventDeliveries = pgTable(
  "learning_event_deliveries",
  {
    eventId: bigint("event_id", { mode: "number" }).notNull().references(() => learningEvents.id, { onDelete: "cascade" }),
    /** The consumer phase: b7, b8 or b9. */
    consumer: text("consumer").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    /** A lease so two drains never handle one delivery at once. */
    lockedUntil: ts("locked_until"),
    /** An error CODE only, never a message that could hold learner content. */
    lastError: text("last_error"),
    doneAt: ts("done_at"),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.consumer], name: "learning_event_deliveries_pk" }),
    index("learning_event_deliveries_due_idx").on(t.consumer, t.status, t.nextAttemptAt),
    check("learning_event_deliveries_status_chk", sql`${t.status} in ('pending','done','dead')`),
    check("learning_event_deliveries_consumer_chk", sql`${t.consumer} in ('b7','b8','b9')`),
  ],
);

/**
 * Immutable snapshots of rule configuration, one family per kind (learner_state for B7, recommendation for B8, retention for B9), so any
 * past classification, recommendation or schedule can be reproduced. A row is never updated except status draft -> active -> retired.
 */
export const policyVersions = pgTable(
  "policy_versions",
  {
    kind: text("kind").notNull(),
    version: integer("version").notNull(),
    config: jsonb("config").notNull(),
    configHash: text("config_hash").notNull(),
    status: text("status").notNull().default("draft"),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.version], name: "policy_versions_pk" }),
    unique("policy_versions_hash_uq").on(t.kind, t.configHash),
    check("policy_versions_kind_chk", sql`${t.kind} in ('learner_state','recommendation','retention')`),
    check("policy_versions_status_chk", sql`${t.status} in ('draft','active','retired')`),
    check("policy_versions_version_chk", sql`${t.version} >= 1`),
  ],
);
