import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * B8 ADAPTIVE RECOMMENDATIONS (migration 0008_recommendations). Owned by B8; no other phase writes these tables.
 * Every row is learner-owned and subject-scoped through the composite (subject_id, user_id) key. `concept_id` / `concept_ids` are SOFT
 * references (no foreign key): concepts can be merged or deleted, and the engine expires or resolves such rows at its next refresh.
 */

/** A learner-set goal: a set of confirmed concepts the learner wants to understand. Progress and the learning path are computed on read. */
export const learningGoals = pgTable(
  "learning_goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    title: text("title").notNull(),
    /** 1 to 30 concept ids (soft references, validated against the confirmed graph when the goal is created). */
    conceptIds: jsonb("concept_ids").$type<string[]>().notNull(),
    targetDate: date("target_date", { mode: "string" }),
    status: text("status").notNull().default("active"),
    achievedAt: ts("achieved_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "learning_goals_subject_owner_fk" }).onDelete("cascade"),
    index("learning_goals_subject_idx").on(t.userId, t.subjectId, t.status),
    check("learning_goals_title_chk", sql`char_length(${t.title}) between 1 and 120`),
    check("learning_goals_status_chk", sql`${t.status} in ('active','achieved','archived')`),
    check("learning_goals_concepts_chk", sql`jsonb_typeof(${t.conceptIds}) = 'array' and jsonb_array_length(${t.conceptIds}) between 1 and 30`),
    check("learning_goals_achieved_chk", sql`${t.status} <> 'achieved' or ${t.achievedAt} is not null`),
  ],
);

/**
 * What B8 offers. History is kept (rows are never deleted by the engine). At most one LIVE row (offered or accepted) per concept and rule,
 * enforced by the partial unique index. `facts_hash` is a hash of the inputs that made the row eligible, so a refresh with unchanged inputs
 * writes nothing.
 */
export const recommendations = pgTable(
  "recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    /** The concept's name when the row was written (a snapshot: the concept may later be renamed or removed). */
    conceptName: text("concept_name").notNull(),
    ruleCode: text("rule_code").notNull(),
    rank: integer("rank").notNull(),
    title: text("title").notNull(),
    /** { text, basis: 'deterministic' | 'ai', facts: string[] } */
    explanation: jsonb("explanation").notNull(),
    /** { type, label, href } built server-side from links.* */
    action: jsonb("action").notNull(),
    status: text("status").notNull().default("offered"),
    dismissedReason: text("dismissed_reason"),
    suppressUntil: ts("suppress_until"),
    factsHash: text("facts_hash").notNull(),
    policyVersion: integer("policy_version").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    actedAt: ts("acted_at"),
  },
  (t) => [
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "recommendations_subject_owner_fk" }).onDelete("cascade"),
    uniqueIndex("recommendations_live_uq").on(t.userId, t.conceptId, t.ruleCode).where(sql`${t.status} in ('offered','accepted')`),
    index("recommendations_subject_idx").on(t.userId, t.subjectId, t.status, t.rank),
    check("recommendations_rule_chk", sql`${t.ruleCode} in ('R0_get_started','R1_prerequisite','R2_partial','R3_repeated_difficulty','R4_revision_due','R5_ready_to_proceed')`),
    check("recommendations_status_chk", sql`${t.status} in ('offered','accepted','dismissed','completed','expired','superseded')`),
    check("recommendations_reason_chk", sql`${t.dismissedReason} is null or ${t.dismissedReason} in ('not_relevant','too_easy','already_know_this','not_now')`),
    check("recommendations_dismissed_chk", sql`(${t.status} = 'dismissed') = (${t.dismissedReason} is not null)`),
    check("recommendations_rank_chk", sql`${t.rank} >= 1`),
    check("recommendations_title_chk", sql`char_length(${t.title}) between 1 and 160`),
  ],
);

export type RecommendationRow = typeof recommendations.$inferSelect;
export type GoalRow = typeof learningGoals.$inferSelect;
