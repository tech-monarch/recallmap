import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * B9 RETENTION (migration 0009_retention). Every row is learner-owned and subject-scoped; the composite (subject_id, user_id) key makes
 * a cross-learner row impossible in the database, not only in code. concept_id, assessment_id and attempt_id are SOFT references (no
 * foreign key): concepts can be merged or deleted (B4) and assessments belong to another phase (B6).
 *
 * `due` is NEVER stored. A concept is due when it is scheduled and (force_due or due_at <= now); that is derived at read time, so no
 * sweep, cron or worker has to keep a column true.
 */
export const revisionStatus = pgTable(
  "revision_status",
  {
    userId: uuid("user_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** The name when last synced, so lists never need another phase's tables. */
    conceptName: text("concept_name").notNull(),
    status: text("status").notNull().default("not_scheduled"),
    /** auto: B9 enrolled it from a demonstrated state. manual: the learner added it. opted_out: the learner stopped it; never auto-enrolled again until opted in. */
    enrolment: text("enrolment").notNull().default("auto"),
    /** Step of the interval ladder, 0 to 6. */
    rung: integer("rung").notNull().default(0),
    intervalDays: integer("interval_days").notNull().default(0),
    dueAt: ts("due_at"),
    /** Set when a scheduled concept's state fell back to partial: it is reviewed now. Cleared by the next outcome. */
    forceDue: boolean("force_due").notNull().default(false),
    pausedReason: text("paused_reason"),
    lastReviewedAt: ts("last_reviewed_at"),
    lapses: integer("lapses").notNull().default(0),
    /** The retention policy version in force when the row was last written. */
    policyVersion: integer("policy_version").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.conceptId], name: "revision_status_pk" }),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "revision_status_subject_owner_fk" }).onDelete("cascade"),
    index("revision_status_due_idx").on(t.userId, t.subjectId, t.status, t.dueAt),
    check("revision_status_status_chk", sql`${t.status} in ('not_scheduled','scheduled')`),
    check("revision_status_enrolment_chk", sql`${t.enrolment} in ('auto','manual','opted_out')`),
    check("revision_status_paused_reason_chk", sql`${t.pausedReason} is null or ${t.pausedReason} in ('suspected_gap','concept_removed','opted_out')`),
    check("revision_status_rung_chk", sql`${t.rung} between 0 and 6`),
    check("revision_status_interval_chk", sql`${t.intervalDays} >= 0`),
    check("revision_status_lapses_chk", sql`${t.lapses} >= 0`),
    check("revision_status_policy_chk", sql`${t.policyVersion} >= 1`),
    check("revision_status_name_chk", sql`char_length(${t.conceptName}) between 1 and 200`),
    check("revision_status_scheduled_due_chk", sql`${t.status} <> 'scheduled' or ${t.dueAt} is not null`),
  ],
);

export const reviewSessions = pgTable(
  "review_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** B6's retention_check assessment and the attempt it created for this review. Soft ids. */
    assessmentId: uuid("assessment_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    /** The concepts the assessment covers (1 to 10), as ids. */
    conceptIds: jsonb("concept_ids").notNull(),
    status: text("status").notNull().default("open"),
    createdAt: ts("created_at").notNull().defaultNow(),
    completedAt: ts("completed_at"),
  },
  (t) => [
    unique("review_sessions_id_user_uq").on(t.id, t.userId),
    unique("review_sessions_assessment_uq").on(t.userId, t.assessmentId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "review_sessions_subject_owner_fk" }).onDelete("cascade"),
    index("review_sessions_subject_idx").on(t.userId, t.subjectId, t.status, t.createdAt.desc()),
    /** One open review per learner and subject, enforced by the database. */
    uniqueIndex("review_sessions_one_open_uq").on(t.userId, t.subjectId).where(sql`${t.status} = 'open'`),
    check("review_sessions_status_chk", sql`${t.status} in ('open','completed','closed')`),
    check("review_sessions_concepts_chk", sql`jsonb_typeof(${t.conceptIds}) = 'array' and jsonb_array_length(${t.conceptIds}) between 1 and 10`),
    check("review_sessions_completed_chk", sql`${t.status} <> 'completed' or ${t.completedAt} is not null`),
  ],
);

export const reviewOutcomes = pgTable(
  "review_outcomes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").notNull(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    outcome: text("outcome").notNull(),
    meanScore: numeric("mean_score", { precision: 4, scale: 3, mode: "number" }).notNull(),
    evidenceCount: integer("evidence_count").notNull(),
    rungBefore: integer("rung_before").notNull(),
    rungAfter: integer("rung_after").notNull(),
    dueBefore: ts("due_before"),
    nextDueAt: ts("next_due_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.sessionId, t.userId], foreignColumns: [reviewSessions.id, reviewSessions.userId], name: "review_outcomes_session_owner_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "review_outcomes_subject_owner_fk" }).onDelete("cascade"),
    unique("review_outcomes_session_concept_uq").on(t.sessionId, t.conceptId),
    index("review_outcomes_concept_idx").on(t.userId, t.subjectId, t.conceptId, t.createdAt),
    check("review_outcomes_outcome_chk", sql`${t.outcome} in ('recalled','partial','forgot')`),
    check("review_outcomes_score_chk", sql`${t.meanScore} between 0 and 1`),
    check("review_outcomes_count_chk", sql`${t.evidenceCount} >= 1`),
    check("review_outcomes_rung_chk", sql`${t.rungBefore} between 0 and 6 and ${t.rungAfter} between 0 and 6`),
  ],
);
