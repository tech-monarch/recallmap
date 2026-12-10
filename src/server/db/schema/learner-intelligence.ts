import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * B7 LEARNER INTELLIGENCE (migration 0007_learner_intelligence). Every row is learner-owned and subject-scoped; the composite
 * (subject_id, user_id) key to subjects makes a cross-learner row impossible in the database and cascades a subject's deletion.
 * concept_id is a SOFT reference (no foreign key): concepts can be merged or hard-deleted, and history must survive both.
 * No cross-phase foreign keys, no alteration of an existing table.
 */
const STATES = sql.raw(`'not_assessed','partial','demonstrated','suspected_gap'`);

/** A derived cache, rebuildable from evidence. ABSENCE OF A ROW MEANS not_assessed with nothing recorded: such concepts get no row. */
export const learnerConceptStates = pgTable(
  "learner_concept_states",
  {
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    conceptName: text("concept_name").notNull(),
    state: text("state").notNull(),
    policyVersion: integer("policy_version").notNull(),
    /** A StateDerivation: the rule, the evidence ids used with their weights, W, S, n, sittings and the thresholds hash. */
    derivation: jsonb("derivation").notNull(),
    explanation: jsonb("explanation").notNull(),
    conflicting: boolean("conflicting").notNull().default(false),
    observedAnswers: integer("observed_answers").notNull().default(0),
    evidenceSeqThrough: bigint("evidence_seq_through", { mode: "number" }).notNull().default(0),
    lastEvidenceAt: ts("last_evidence_at"),
    computedAt: ts("computed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.conceptId], name: "learner_concept_states_pk" }),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "learner_concept_states_subject_owner_fk" }).onDelete("cascade"),
    index("learner_concept_states_subject_idx").on(t.userId, t.subjectId, t.state),
    check("learner_concept_states_state_chk", sql`${t.state} in (${STATES})`),
    check("learner_concept_states_observed_chk", sql`${t.observedAnswers} >= 0`),
    check("learner_concept_states_policy_chk", sql`${t.policyVersion} >= 1`),
  ],
);

/** APPEND-ONLY history of every change of state (a trigger refuses UPDATE; DELETE only happens by cascade from the subject). */
export const learnerStateTransitions = pgTable(
  "learner_state_transitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    conceptName: text("concept_name").notNull(),
    fromState: text("from_state"),
    toState: text("to_state").notNull(),
    policyVersion: integer("policy_version").notNull(),
    reason: text("reason").notNull(),
    evidenceSeq: bigint("evidence_seq", { mode: "number" }).notNull().default(0),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "learner_state_transitions_subject_owner_fk" }).onDelete("cascade"),
    index("learner_state_transitions_subject_idx").on(t.userId, t.subjectId, t.at.desc()),
    index("learner_state_transitions_concept_idx").on(t.userId, t.conceptId, t.at.desc()),
    check("learner_state_transitions_from_chk", sql`${t.fromState} is null or ${t.fromState} in (${STATES})`),
    check("learner_state_transitions_to_chk", sql`${t.toState} in (${STATES})`),
    check("learner_state_transitions_reason_chk", sql`${t.reason} in ('new_evidence','policy_recompute','question_retired','concept_changed','reconcile')`),
    check("learner_state_transitions_policy_chk", sql`${t.policyVersion} >= 1`),
  ],
);

/** OBSERVED, deterministic patterns (not AI, not a diagnosis; they feed no state). Rebuilt with the concept's state. */
export const misconceptionPatterns = pgTable(
  "misconception_patterns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    patternKey: text("pattern_key").notNull(),
    kind: text("kind").notNull(),
    conceptId: uuid("concept_id").notNull(),
    relatedConceptId: uuid("related_concept_id"),
    questionId: uuid("question_id"),
    occurrences: integer("occurrences").notNull(),
    sittings: integer("sittings").notNull(),
    firstSeenAt: ts("first_seen_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull(),
    /** At most 10 evidence ids, newest first. */
    evidenceIds: jsonb("evidence_ids").notNull(),
    status: text("status").notNull().default("active"),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [
    unique("misconception_patterns_key_uq").on(t.userId, t.patternKey),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "misconception_patterns_subject_owner_fk" }).onDelete("cascade"),
    index("misconception_patterns_subject_idx").on(t.userId, t.subjectId, t.status),
    check("misconception_patterns_kind_chk", sql`${t.kind} in ('repeated_wrong_question','confused_with')`),
    check("misconception_patterns_status_chk", sql`${t.status} in ('active','resolved')`),
    check("misconception_patterns_counts_chk", sql`${t.occurrences} >= 1 and ${t.sittings} >= 1`),
    check("misconception_patterns_evidence_chk", sql`jsonb_typeof(${t.evidenceIds}) = 'array' and jsonb_array_length(${t.evidenceIds}) <= 10`),
  ],
);
