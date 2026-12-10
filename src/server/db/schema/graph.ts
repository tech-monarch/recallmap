import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, real, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * The knowledge graph (B4). Every row is learner-owned. Composite (id, subject_id, user_id) keys make a cross-user or
 * cross-subject concept, edge or piece of evidence impossible at the database level, not only in application code.
 *
 * Two switches matter everywhere downstream: origin (ai | learner) and review_status (proposed | confirmed | rejected).
 * Later stages (questions, progress, tutor) must read CONFIRMED data only.
 */
export const concepts = pgTable(
  "concepts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    name: text("name").notNull(),
    /** Lower-cased, accent- and punctuation-free form used for exact matching. Never for fuzzy merging. */
    normalizedName: text("normalized_name").notNull(),
    summary: text("summary").notNull().default(""),
    topic: text("topic"),
    origin: text("origin").notNull(),
    reviewStatus: text("review_status").notNull(),
    /** Fields the learner has set by hand (name, summary, topic). The AI never overwrites a locked field. */
    lockedFields: text("locked_fields").array().notNull().default(sql`'{}'::text[]`),
    /** Set on the losing concept of a merge. The row stays so older references still resolve. */
    mergedIntoId: uuid("merged_into_id"),
    posX: real("pos_x"),
    posY: real("pos_y"),
    createdRunId: uuid("created_run_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    reviewedAt: ts("reviewed_at"),
  },
  (t) => [
    unique("concepts_id_user_uq").on(t.id, t.userId),
    unique("concepts_id_subject_user_uq").on(t.id, t.subjectId, t.userId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "concepts_subject_owner_fk" }).onDelete("cascade"),
    // A rejected concept keeps its row (a tombstone) so regeneration cannot propose it again.
    uniqueIndex("concepts_name_uq").on(t.userId, t.subjectId, t.normalizedName).where(sql`${t.mergedIntoId} is null`),
    index("concepts_subject_idx").on(t.userId, t.subjectId, t.reviewStatus),
    check("concepts_origin_chk", sql`${t.origin} in ('ai','learner')`),
    check("concepts_review_chk", sql`${t.reviewStatus} in ('proposed','confirmed','rejected')`),
    check("concepts_learner_chk", sql`${t.origin} <> 'learner' or ${t.reviewStatus} = 'confirmed'`),
    check("concepts_name_chk", sql`char_length(${t.name}) between 2 and 80`),
    check("concepts_merge_chk", sql`${t.mergedIntoId} is null or ${t.mergedIntoId} <> ${t.id}`),
  ],
);

export const conceptAliases = pgTable(
  "concept_aliases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conceptId: uuid("concept_id").notNull(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    alias: text("alias").notNull(),
    normalizedAlias: text("normalized_alias").notNull(),
    /** ai: suggested by the extractor (weak); rename and merge: a name the learner retired (strong). */
    source: text("source").notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.conceptId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "concept_aliases_owner_fk" }).onDelete("cascade"),
    uniqueIndex("concept_aliases_uq").on(t.userId, t.subjectId, t.normalizedAlias),
    check("concept_aliases_source_chk", sql`${t.source} in ('ai','rename','merge')`),
  ],
);

export const conceptEdges = pgTable(
  "concept_edges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    /** For a prerequisite: from is the prerequisite and to is the concept that needs it. A related edge stores the pair once (from < to). */
    fromConceptId: uuid("from_concept_id").notNull(),
    toConceptId: uuid("to_concept_id").notNull(),
    relation: text("relation").notNull(),
    origin: text("origin").notNull(),
    reviewStatus: text("review_status").notNull(),
    /** stated: a quoted passage supports it. inferred: reasoned across passages, no single quote. learner: drawn by the learner. */
    basis: text("basis").notNull(),
    rationale: text("rationale").notNull().default(""),
    confidence: real("confidence"),
    /** Set when rejecting a concept rejected this edge with it, so restoring the concept can restore the edge. */
    cascadeFromConceptId: uuid("cascade_from_concept_id"),
    statusBeforeCascade: text("status_before_cascade"),
    createdRunId: uuid("created_run_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    reviewedAt: ts("reviewed_at"),
  },
  (t) => [
    unique("concept_edges_id_user_uq").on(t.id, t.userId),
    foreignKey({ columns: [t.fromConceptId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "concept_edges_from_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.toConceptId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "concept_edges_to_fk" }).onDelete("cascade"),
    unique("concept_edges_pair_uq").on(t.userId, t.subjectId, t.fromConceptId, t.toConceptId, t.relation),
    index("concept_edges_subject_idx").on(t.userId, t.subjectId, t.reviewStatus),
    check("concept_edges_relation_chk", sql`${t.relation} in ('prerequisite','related')`),
    check("concept_edges_origin_chk", sql`${t.origin} in ('ai','learner')`),
    check("concept_edges_review_chk", sql`${t.reviewStatus} in ('proposed','confirmed','rejected')`),
    check("concept_edges_basis_chk", sql`${t.basis} in ('stated','inferred','learner')`),
    check("concept_edges_learner_chk", sql`${t.origin} <> 'learner' or ${t.reviewStatus} <> 'proposed'`),
    check("concept_edges_noloop_chk", sql`${t.fromConceptId} <> ${t.toConceptId}`),
    check("concept_edges_related_order_chk", sql`${t.relation} <> 'related' or ${t.fromConceptId} < ${t.toConceptId}`),
    check("concept_edges_confidence_chk", sql`${t.confidence} is null or (${t.confidence} >= 0 and ${t.confidence} <= 1)`),
  ],
);

/**
 * Evidence: where a concept or edge came from. Three states:
 *  verified      the quote was found in the current extracted text at these offsets (can be highlighted)
 *  unverifiable  the source still exists but re-processing changed its text so the quote can no longer be located;
 *                the old quote is shown as history, never as current proof
 *  source_removed the material was deleted: the quote, offsets and ids are ERASED (database check below), only a
 *                title snapshot is kept so the learner can see what the evidence used to be
 */
export const graphEvidence = pgTable(
  "graph_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id"),
    edgeId: uuid("edge_id"),
    /** No foreign key on purpose: materials can be deleted, and the deletion path rewrites these rows in the same transaction. */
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
    createdRunId: uuid("created_run_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.conceptId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "graph_evidence_concept_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.edgeId, t.userId], foreignColumns: [conceptEdges.id, conceptEdges.userId], name: "graph_evidence_edge_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "graph_evidence_subject_fk" }).onDelete("cascade"),
    index("graph_evidence_concept_idx").on(t.userId, t.conceptId),
    index("graph_evidence_edge_idx").on(t.userId, t.edgeId),
    index("graph_evidence_material_idx").on(t.userId, t.materialId),
    uniqueIndex("graph_evidence_concept_uq").on(t.conceptId, t.materialId, t.charStart, t.charEnd).where(sql`${t.conceptId} is not null and ${t.state} <> 'source_removed'`),
    uniqueIndex("graph_evidence_edge_uq").on(t.edgeId, t.materialId, t.charStart, t.charEnd).where(sql`${t.edgeId} is not null and ${t.state} <> 'source_removed'`),
    check("graph_evidence_target_chk", sql`(${t.conceptId} is not null)::int + (${t.edgeId} is not null)::int = 1`),
    check("graph_evidence_state_chk", sql`${t.state} in ('verified','unverifiable','source_removed')`),
    check("graph_evidence_verified_chk", sql`${t.state} <> 'verified' or (${t.quote} is not null and ${t.charStart} is not null and ${t.charEnd} is not null and ${t.materialId} is not null)`),
    // The deletion guarantee: a removed source leaves no content behind.
    check("graph_evidence_removed_chk", sql`${t.state} <> 'source_removed' or (${t.quote} is null and ${t.charStart} is null and ${t.charEnd} is null and ${t.materialId} is null and ${t.chunkId} is null and ${t.sectionHeading} is null)`),
  ],
);

/** A possible duplicate for the learner to decide on. Fuzzy name similarity only ever produces one of these, never a merge. */
export const mergeSuggestions = pgTable(
  "merge_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id").notNull(),
    candidateId: uuid("candidate_id").notNull(),
    score: real("score").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("open"),
    createdRunId: uuid("created_run_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [
    foreignKey({ columns: [t.conceptId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "merge_suggestions_concept_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.candidateId, t.subjectId, t.userId], foreignColumns: [concepts.id, concepts.subjectId, concepts.userId], name: "merge_suggestions_candidate_fk" }).onDelete("cascade"),
    unique("merge_suggestions_pair_uq").on(t.userId, t.subjectId, t.conceptId, t.candidateId),
    check("merge_suggestions_status_chk", sql`${t.status} in ('open','dismissed','merged')`),
    check("merge_suggestions_distinct_chk", sql`${t.conceptId} <> ${t.candidateId}`),
  ],
);

/**
 * One extraction run. Proposals the run could not add (a cap was reached) are kept in `pending`, and input it did not get
 * to is kept in `cursor`, so nothing is silently discarded and a continuation can pick it up (`continues_run_id`).
 * `pending` holds quotes from the learner's material, so the material-removal path scrubs it.
 */
export const extractionRuns = pgTable(
  "extraction_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    status: text("status").notNull().default("queued"),
    scopeMaterialIds: uuid("scope_material_ids").array().notNull().default(sql`'{}'::uuid[]`),
    provider: text("provider"),
    dataSource: text("data_source").notNull(),
    promptVersion: integer("prompt_version").notNull().default(1),
    continuesRunId: uuid("continues_run_id"),
    /** A partial run that has been continued is resolved: it cannot be continued twice. */
    resolved: boolean("resolved").notNull().default(false),
    cursor: jsonb("cursor"),
    pending: jsonb("pending"),
    report: jsonb("report"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    batchesDone: integer("batches_done").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    unique("extraction_runs_id_user_uq").on(t.id, t.userId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "extraction_runs_subject_fk" }).onDelete("cascade"),
    uniqueIndex("extraction_runs_continues_uq").on(t.continuesRunId).where(sql`${t.continuesRunId} is not null`),
    index("extraction_runs_subject_idx").on(t.userId, t.subjectId, t.createdAt),
    check("extraction_runs_status_chk", sql`${t.status} in ('queued','running','succeeded','partial','failed')`),
    check("extraction_runs_source_chk", sql`${t.dataSource} in ('synthetic','learner')`),
  ],
);

/** Append-only history of who changed what (learner or ai). Provenance, not undo. No foreign keys to concepts so history outlives a deleted concept. */
export const graphRevisions = pgTable(
  "graph_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    conceptId: uuid("concept_id"),
    edgeId: uuid("edge_id"),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    change: jsonb("change"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "graph_revisions_subject_fk" }).onDelete("cascade"),
    index("graph_revisions_concept_idx").on(t.userId, t.conceptId, t.createdAt),
    check("graph_revisions_actor_chk", sql`${t.actor} in ('learner','ai')`),
  ],
);
