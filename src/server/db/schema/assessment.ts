import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * THE ASSESSMENT ENGINE (B6, migration 0006_assessment). Every row is learner-owned and subject-scoped: each table carries user_id and
 * subject_id with the composite (subject_id, user_id) foreign key to subjects, so deleting a subject deletes everything beneath it, and a
 * cross-learner row is impossible at the database level. Children also reference their parent by the composite (parent_id, user_id) key.
 *
 * Cross-phase and cross-baseline references are SOFT (a plain uuid, no foreign key): concept ids (concepts can be merged or deleted and
 * evidence must survive both) and material ids (a deleted material erases what was derived from it, but the evidence stays: PD-2).
 *
 * Three guarantees live in the database, not only in code (hand-written triggers appended to the migration):
 *   assessment_question_versions  immutable; the only change allowed is live -> scrubbed with the content cleared
 *   assessment_evidence           immutable; the only change allowed is a one-way exclusion; direct deletes are refused (subject cascade only)
 *   erased sources                a source of a deleted material keeps no quote, offsets or ids (check constraint)
 */

/** The identity of a question. Content lives in versions so that a question can change without losing what was answered. */
export const assessmentQuestions = pgTable(
  "assessment_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** Soft reference: the concept as recorded. It may since have been merged (resolve it) or deleted. */
    conceptId: uuid("concept_id").notNull(),
    conceptName: text("concept_name").notNull(),
    origin: text("origin").notNull(),
    generatorVersion: text("generator_version").notNull(),
    /** Only validated or retired are stored: a candidate that fails validation is never stored. */
    status: text("status").notNull().default("validated"),
    retiredReason: text("retired_reason"),
    /** What the learner said when flagging (a small B6 addition to the specified columns; null unless flagged). */
    flagReason: text("flag_reason"),
    retiredAt: ts("retired_at"),
    currentVersionNo: integer("current_version_no").notNull().default(1),
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("assessment_questions_id_user_uq").on(t.id, t.userId),
    unique("assessment_questions_dedupe_uq").on(t.userId, t.subjectId, t.dedupeKey),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_questions_subject_owner_fk" }).onDelete("cascade"),
    index("assessment_questions_concept_idx").on(t.userId, t.subjectId, t.conceptId, t.status),
    check("assessment_questions_origin_chk", sql`${t.origin} in ('rule_based','ai','manual')`),
    check("assessment_questions_status_chk", sql`${t.status} in ('validated','retired')`),
    check("assessment_questions_reason_chk", sql`${t.retiredReason} is null or ${t.retiredReason} in ('quality_flag','invalid','source_removed','source_changed','concept_removed','superseded')`),
    check("assessment_questions_retired_chk", sql`(${t.status} = 'retired') = (${t.retiredReason} is not null)`),
    check("assessment_questions_flag_chk", sql`${t.flagReason} is null or ${t.flagReason} in ('incorrect','unclear','not_in_materials','other')`),
    check("assessment_questions_version_chk", sql`${t.currentVersionNo} >= 1`),
  ],
);

/** The content of a question. Immutable (trigger). Scrubbed, not deleted, when its only source material is deleted. */
export const assessmentQuestionVersions = pgTable(
  "assessment_question_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    questionId: uuid("question_id").notNull(),
    versionNo: integer("version_no").notNull(),
    format: text("format").notNull(),
    difficulty: text("difficulty").notNull(),
    prompt: text("prompt").notNull(),
    /** [{key, text, conceptId?}] for multiple choice (3 to 5). conceptId is internal: the confirmed concept an option names, never sent to the learner. */
    options: jsonb("options"),
    /** {optionKey} | {value} | {accepted: string[], keywords?: {required: string[]}}. Never sent before grading. */
    answerKey: jsonb("answer_key").notNull(),
    explanation: text("explanation"),
    contentState: text("content_state").notNull().default("live"),
    /** The validation checks that passed, for audit. */
    validation: jsonb("validation").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("assessment_question_versions_id_user_uq").on(t.id, t.userId),
    unique("assessment_question_versions_no_uq").on(t.questionId, t.versionNo),
    foreignKey({ columns: [t.questionId, t.userId], foreignColumns: [assessmentQuestions.id, assessmentQuestions.userId], name: "assessment_question_versions_owner_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_question_versions_subject_fk" }).onDelete("cascade"),
    check("assessment_question_versions_format_chk", sql`${t.format} in ('multiple_choice','true_false','short_answer')`),
    check("assessment_question_versions_difficulty_chk", sql`${t.difficulty} in ('easy','medium','hard')`),
    check("assessment_question_versions_state_chk", sql`${t.contentState} in ('live','scrubbed')`),
    check("assessment_question_versions_no_chk", sql`${t.versionNo} >= 1`),
    check("assessment_question_versions_live_chk", sql`${t.contentState} <> 'live' or char_length(${t.prompt}) between 1 and 2000`),
    // The deletion guarantee: a scrubbed version leaves no question text behind.
    check("assessment_question_versions_scrubbed_chk", sql`${t.contentState} <> 'scrubbed' or (${t.prompt} = '' and ${t.options} is null and ${t.answerKey} = '{}'::jsonb and ${t.explanation} is null)`),
  ],
);

/**
 * What grounds a version. Same provenance rules as graph evidence and message sources:
 *  verified        the quote was found in the material's current text at these offsets
 *  unverifiable    re-processing changed the text so the quote can no longer be located
 *  source_removed  the material was deleted: quote, offsets and ids are ERASED (database check), only a title snapshot stays
 */
export const assessmentQuestionSources = pgTable(
  "assessment_question_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    versionId: uuid("version_id").notNull(),
    role: text("role").notNull(),
    /** No foreign keys on purpose: materials can be deleted, and the deletion hook rewrites these rows in the same transaction. */
    materialId: uuid("material_id"),
    chunkId: uuid("chunk_id"),
    materialTitle: text("material_title").notNull(),
    sectionHeading: text("section_heading"),
    page: integer("page"),
    quote: text("quote"),
    charStart: integer("char_start"),
    charEnd: integer("char_end"),
    state: text("state").notNull(),
    stateChangedAt: ts("state_changed_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.versionId, t.userId], foreignColumns: [assessmentQuestionVersions.id, assessmentQuestionVersions.userId], name: "assessment_question_sources_owner_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_question_sources_subject_fk" }).onDelete("cascade"),
    uniqueIndex("assessment_question_sources_role_uq").on(t.versionId, t.role),
    index("assessment_question_sources_material_idx").on(t.userId, t.materialId),
    check("assessment_question_sources_role_chk", sql`${t.role} in ('stem','answer_support')`),
    check("assessment_question_sources_state_chk", sql`${t.state} in ('verified','unverifiable','source_removed')`),
    check("assessment_question_sources_verified_chk", sql`${t.state} <> 'verified' or (${t.quote} is not null and ${t.charStart} is not null and ${t.charEnd} is not null and ${t.materialId} is not null)`),
    check("assessment_question_sources_removed_chk", sql`${t.state} <> 'source_removed' or (${t.quote} is null and ${t.charStart} is null and ${t.charEnd} is null and ${t.materialId} is null and ${t.chunkId} is null and ${t.sectionHeading} is null)`),
  ],
);

/** A fixed set of questions that can be sat more than once. */
export const assessments = pgTable(
  "assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    kind: text("kind").notNull(),
    originType: text("origin_type").notNull().default("learner"),
    /** Soft reference to a B8 recommendation or a B9 review session. */
    originId: uuid("origin_id"),
    title: text("title").notNull(),
    size: integer("size").notNull(),
    /** [{id, name}] snapshot of the concepts the assessment covers. */
    concepts: jsonb("concepts").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("assessments_id_user_uq").on(t.id, t.userId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessments_subject_owner_fk" }).onDelete("cascade"),
    index("assessments_subject_idx").on(t.userId, t.subjectId, t.createdAt),
    check("assessments_kind_chk", sql`${t.kind} in ('practice','check','follow_up','retention_check')`),
    check("assessments_origin_chk", sql`${t.originType} in ('learner','recommendation','review_session')`),
    check("assessments_size_chk", sql`${t.size} between 1 and 20`),
    check("assessments_title_chk", sql`char_length(${t.title}) between 1 and 200`),
  ],
);

export const assessmentItems = pgTable(
  "assessment_items",
  {
    assessmentId: uuid("assessment_id").notNull(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    position: integer("position").notNull(),
    questionId: uuid("question_id").notNull(),
    questionVersionId: uuid("question_version_id").notNull(),
    /** Soft snapshot of the question's concept at composition time. */
    conceptId: uuid("concept_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.assessmentId, t.position], name: "assessment_items_pk" }),
    foreignKey({ columns: [t.assessmentId, t.userId], foreignColumns: [assessments.id, assessments.userId], name: "assessment_items_assessment_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.questionId, t.userId], foreignColumns: [assessmentQuestions.id, assessmentQuestions.userId], name: "assessment_items_question_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.questionVersionId, t.userId], foreignColumns: [assessmentQuestionVersions.id, assessmentQuestionVersions.userId], name: "assessment_items_version_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_items_subject_fk" }).onDelete("cascade"),
    check("assessment_items_position_chk", sql`${t.position} >= 1`),
  ],
);

/** One sitting. At most one is open per assessment (partial unique index). */
export const assessmentAttempts = pgTable(
  "assessment_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    assessmentId: uuid("assessment_id").notNull(),
    attemptNo: integer("attempt_no").notNull(),
    status: text("status").notNull().default("in_progress"),
    seed: integer("seed").notNull(),
    startedAt: ts("started_at").notNull().defaultNow(),
    submittedAt: ts("submitted_at"),
    gradedAt: ts("graded_at"),
    summary: jsonb("summary"),
  },
  (t) => [
    unique("assessment_attempts_id_user_uq").on(t.id, t.userId),
    unique("assessment_attempts_no_uq").on(t.assessmentId, t.attemptNo),
    uniqueIndex("assessment_attempts_open_uq").on(t.assessmentId).where(sql`${t.status} = 'in_progress'`),
    foreignKey({ columns: [t.assessmentId, t.userId], foreignColumns: [assessments.id, assessments.userId], name: "assessment_attempts_assessment_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_attempts_subject_fk" }).onDelete("cascade"),
    index("assessment_attempts_subject_idx").on(t.userId, t.subjectId, t.startedAt),
    check("assessment_attempts_status_chk", sql`${t.status} in ('in_progress','graded','abandoned')`),
    check("assessment_attempts_no_chk", sql`${t.attemptNo} >= 1`),
    check("assessment_attempts_graded_chk", sql`${t.status} <> 'graded' or (${t.summary} is not null and ${t.gradedAt} is not null)`),
  ],
);

export const assessmentAnswers = pgTable(
  "assessment_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    position: integer("position").notNull(),
    questionId: uuid("question_id").notNull(),
    questionVersionId: uuid("question_version_id").notNull(),
    /** Option keys in the order shown, fixed when the attempt is created (multiple choice only). */
    optionOrder: jsonb("option_order"),
    /** What the learner chose or typed (the evidence response without server-added fields). Null: nothing yet. */
    response: jsonb("response"),
    status: text("status").notNull().default("draft"),
    gradingMethod: text("grading_method"),
    observation: text("observation"),
    score: numeric("score", { precision: 4, scale: 3 }),
    gradingConfidence: numeric("grading_confidence", { precision: 3, scale: 2 }),
    /** {fuzzyMatch?, reason?} only. Never a quote or question text: those are rebuilt on every read from live sources (erasure on deletion). */
    feedback: jsonb("feedback"),
    presentationNumber: integer("presentation_number"),
    answeredAt: ts("answered_at"),
    gradedAt: ts("graded_at"),
  },
  (t) => [
    unique("assessment_answers_id_user_uq").on(t.id, t.userId),
    unique("assessment_answers_position_uq").on(t.attemptId, t.position),
    foreignKey({ columns: [t.attemptId, t.userId], foreignColumns: [assessmentAttempts.id, assessmentAttempts.userId], name: "assessment_answers_attempt_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.questionId, t.userId], foreignColumns: [assessmentQuestions.id, assessmentQuestions.userId], name: "assessment_answers_question_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.questionVersionId, t.userId], foreignColumns: [assessmentQuestionVersions.id, assessmentQuestionVersions.userId], name: "assessment_answers_version_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_answers_subject_fk" }).onDelete("cascade"),
    index("assessment_answers_question_idx").on(t.userId, t.questionId),
    check("assessment_answers_status_chk", sql`${t.status} in ('draft','skipped','graded','ungradable')`),
    check("assessment_answers_observation_chk", sql`${t.observation} is null or ${t.observation} in ('correct','incorrect','partial')`),
    check("assessment_answers_method_chk", sql`${t.gradingMethod} is null or ${t.gradingMethod} in ('deterministic','ai_rubric')`),
    check("assessment_answers_position_chk", sql`${t.position} >= 1`),
    check(
      "assessment_answers_graded_chk",
      sql`(${t.status} = 'graded') = (${t.observation} is not null and ${t.score} is not null and ${t.gradingMethod} is not null) and (${t.status} <> 'graded' or ((${t.observation} = 'correct' and ${t.score} = 1) or (${t.observation} = 'incorrect' and ${t.score} = 0) or (${t.observation} = 'partial' and ${t.score} > 0 and ${t.score} < 1)))`,
    ),
  ],
);

/**
 * THE CONTRACT TABLE (src/contracts/learning/evidence.ts, AssessmentEvidence). One row per graded answer. Observation, never interpretation.
 * Immutable except a one-way exclusion (trigger). Survives deletion of the source material (PD-2) and of the concept.
 */
export const assessmentEvidence = pgTable(
  "assessment_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The global order and the cursor for incremental reads. */
    seq: bigint("seq", { mode: "number" }).notNull().generatedAlwaysAsIdentity(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    conceptName: text("concept_name").notNull(),
    attemptId: uuid("attempt_id").notNull(),
    assessmentId: uuid("assessment_id").notNull(),
    answerId: uuid("answer_id").notNull(),
    questionId: uuid("question_id").notNull(),
    questionVersionId: uuid("question_version_id").notNull(),
    observation: text("observation").notNull(),
    score: numeric("score", { precision: 4, scale: 3 }).notNull(),
    format: text("format").notNull(),
    gradingMethod: text("grading_method").notNull(),
    gradingConfidence: numeric("grading_confidence", { precision: 3, scale: 2 }).notNull(),
    difficulty: text("difficulty").notNull(),
    presentationNumber: integer("presentation_number").notNull(),
    context: text("context").notNull(),
    response: jsonb("response").notNull(),
    origin: text("origin").notNull(),
    /** Always true: evidence from an ungrounded question is never written (PD-3). The column exists so the contract can state it and a check can enforce it. */
    sourceGrounded: boolean("source_grounded").notNull(),
    generatorVersion: text("generator_version").notNull(),
    observedAt: ts("observed_at").notNull().defaultNow(),
    excludedReason: text("excluded_reason"),
    excludedAt: ts("excluded_at"),
  },
  (t) => [
    unique("assessment_evidence_seq_uq").on(t.seq),
    unique("assessment_evidence_answer_uq").on(t.answerId),
    foreignKey({ columns: [t.attemptId, t.userId], foreignColumns: [assessmentAttempts.id, assessmentAttempts.userId], name: "assessment_evidence_attempt_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.assessmentId, t.userId], foreignColumns: [assessments.id, assessments.userId], name: "assessment_evidence_assessment_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.answerId, t.userId], foreignColumns: [assessmentAnswers.id, assessmentAnswers.userId], name: "assessment_evidence_answer_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "assessment_evidence_subject_fk" }).onDelete("cascade"),
    index("assessment_evidence_concept_idx").on(t.userId, t.subjectId, t.conceptId, t.seq),
    index("assessment_evidence_subject_idx").on(t.userId, t.subjectId, t.seq),
    index("assessment_evidence_question_idx").on(t.questionId),
    check("assessment_evidence_observation_chk", sql`${t.observation} in ('correct','incorrect','partial')`),
    check("assessment_evidence_score_chk", sql`(${t.observation} = 'correct' and ${t.score} = 1) or (${t.observation} = 'incorrect' and ${t.score} = 0) or (${t.observation} = 'partial' and ${t.score} > 0 and ${t.score} < 1)`),
    check("assessment_evidence_format_chk", sql`${t.format} in ('multiple_choice','true_false','short_answer')`),
    check("assessment_evidence_method_chk", sql`${t.gradingMethod} in ('deterministic','ai_rubric')`),
    check("assessment_evidence_confidence_chk", sql`${t.gradingConfidence} between 0 and 1 and (${t.gradingMethod} <> 'deterministic' or ${t.gradingConfidence} = 1)`),
    check("assessment_evidence_difficulty_chk", sql`${t.difficulty} in ('easy','medium','hard')`),
    check("assessment_evidence_presentation_chk", sql`${t.presentationNumber} >= 1`),
    check("assessment_evidence_context_chk", sql`${t.context} in ('practice','check','follow_up','retention_check')`),
    check("assessment_evidence_origin_chk", sql`${t.origin} in ('rule_based','ai','manual')`),
    check("assessment_evidence_grounded_chk", sql`${t.sourceGrounded} = true`),
    check("assessment_evidence_exclusion_reason_chk", sql`${t.excludedReason} is null or ${t.excludedReason} in ('question_flagged','question_invalid')`),
    check("assessment_evidence_exclusion_pair_chk", sql`(${t.excludedReason} is null) = (${t.excludedAt} is null)`),
  ],
);
