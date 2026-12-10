import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/* ------------------------------------------------------------------------------------------------
 * Curriculum templates (shared, versioned, NOT user-owned).
 * Deliberately generic: audience, region, level and period are data, not code. A template may describe a school
 * year, a university course outline, or any other structure. Nothing here is tied to one country or exam board.
 * Published versions are immutable (database trigger in migration 0002); learners only ever copy from them.
 * ---------------------------------------------------------------------------------------------- */
export const curriculumTemplates = pgTable(
  "curriculum_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** Who the outline is for. "general" is for structures that suit any learner. */
    audience: text("audience").notNull(),
    /** Optional ISO-style region code, informational only (for example "NG"). */
    region: text("region"),
    /** Honest provenance, shown to learners: what this outline is and is not. */
    sourceNote: text("source_note").notNull().default(""),
    status: text("status").notNull().default("published"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("curriculum_templates_slug_uq").on(t.slug),
    check("curriculum_templates_audience_chk", sql`${t.audience} in ('school','tertiary','general')`),
    check("curriculum_templates_status_chk", sql`${t.status} in ('published','retired')`),
  ],
);

export const curriculumVersions = pgTable(
  "curriculum_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id").notNull().references(() => curriculumTemplates.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status").notNull().default("draft"),
    publishedAt: ts("published_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("curriculum_versions_template_version_uq").on(t.templateId, t.version),
    check("curriculum_versions_status_chk", sql`${t.status} in ('draft','published')`),
  ],
);

export const curriculumNodes = pgTable(
  "curriculum_nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id").notNull().references(() => curriculumVersions.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => curriculumNodes.id, { onDelete: "cascade" }),
    /** level: a year/grade/academic level grouping. course: a higher-education course. module: a block inside a course. */
    kind: text("kind").notNull(),
    code: text("code"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** Free-text labels, for example "JSS 2", "Year 1", "200 Level". Never an enum: systems differ. */
    levelLabel: text("level_label"),
    /** For example "First term", "Semester 2". */
    periodLabel: text("period_label"),
    position: integer("position").notNull().default(0),
  },
  (t) => [
    index("curriculum_nodes_version_idx").on(t.versionId, t.parentId, t.position),
    check("curriculum_nodes_kind_chk", sql`${t.kind} in ('level','subject','course','module','topic','objective')`),
  ],
);

/* ------------------------------------------------------------------------------------------------
 * Learner-owned: subjects, materials, sections, chunks. Every row carries user_id. Composite foreign keys
 * (id, user_id) make a cross-user row impossible at the database level, not only in application code.
 * ---------------------------------------------------------------------------------------------- */
export const subjects = pgTable(
  "subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** How the learner is studying this. "independent" needs no template, level or institution. */
    context: text("context").notNull().default("independent"),
    levelLabel: text("level_label"),
    periodLabel: text("period_label"),
    /** Optional: the template version and node this subject was started from (a copy, never a live link). */
    curriculumVersionId: uuid("curriculum_version_id").references(() => curriculumVersions.id),
    curriculumNodeId: uuid("curriculum_node_id").references(() => curriculumNodes.id),
    status: text("status").notNull().default("active"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("subjects_id_user_uq").on(t.id, t.userId),
    uniqueIndex("subjects_user_title_uq").on(t.userId, sql`lower(${t.title})`),
    index("subjects_user_idx").on(t.userId, t.createdAt),
    check("subjects_context_chk", sql`${t.context} in ('school','tertiary','independent')`),
    check("subjects_status_chk", sql`${t.status} in ('active','archived')`),
    check("subjects_title_chk", sql`char_length(${t.title}) between 1 and 120`),
  ],
);

export const materials = pgTable(
  "materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    kind: text("kind").notNull(),
    /** learner: the learner's own content (never sent to an AI provider without explicit owner approval). synthetic: sample content shipped with the app. */
    dataSource: text("data_source").notNull().default("learner"),
    title: text("title").notNull(),
    originalFilename: text("original_filename"),
    declaredMime: text("declared_mime"),
    detectedMime: text("detected_mime"),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256"),
    /** Server-generated from ids (see originalObjectKey); never derived from the filename. */
    storageKey: text("storage_key"),
    status: text("status").notNull().default("awaiting_upload"),
    /** While status is "processing": extracting or chunking. After a failure: the stage that failed. */
    stage: text("stage"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    pageCount: integer("page_count"),
    charCount: integer("char_count"),
    extractionMethod: text("extraction_method"),
    pipelineVersion: integer("pipeline_version").notNull().default(1),
    attempts: integer("attempts").notNull().default(0),
    jobId: text("job_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    processedAt: ts("processed_at"),
  },
  (t) => [
    unique("materials_id_user_uq").on(t.id, t.userId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "materials_subject_owner_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.userId], foreignColumns: [users.id], name: "materials_user_fk" }).onDelete("cascade"),
    index("materials_subject_idx").on(t.userId, t.subjectId, t.createdAt),
    // Duplicate detection: the same content cannot be added twice to one subject.
    uniqueIndex("materials_subject_sha_uq").on(t.userId, t.subjectId, t.sha256).where(sql`${t.sha256} is not null`),
    check("materials_kind_chk", sql`${t.kind} in ('file','pasted_text')`),
    check("materials_source_chk", sql`${t.dataSource} in ('learner','synthetic')`),
    check("materials_status_chk", sql`${t.status} in ('awaiting_upload','queued','processing','ready','failed','cancelled')`),
    check("materials_title_chk", sql`char_length(${t.title}) between 1 and 200`),
  ],
);

/** Full normalised extracted text. Kept apart from materials so list queries stay light. */
export const materialTexts = pgTable(
  "material_texts",
  {
    materialId: uuid("material_id").primaryKey(),
    userId: uuid("user_id").notNull(),
    text: text("text").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [foreignKey({ columns: [t.materialId, t.userId], foreignColumns: [materials.id, materials.userId], name: "material_texts_owner_fk" }).onDelete("cascade")],
);

export const materialSections = pgTable(
  "material_sections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id").notNull(),
    userId: uuid("user_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    heading: text("heading"),
    pageStart: integer("page_start"),
    pageEnd: integer("page_end"),
    /** Offsets into material_texts.text, so a section (and later a concept source) maps back to the original text. */
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
  },
  (t) => [
    unique("material_sections_id_user_uq").on(t.id, t.userId),
    unique("material_sections_material_ordinal_uq").on(t.materialId, t.ordinal),
    foreignKey({ columns: [t.materialId, t.userId], foreignColumns: [materials.id, materials.userId], name: "material_sections_owner_fk" }).onDelete("cascade"),
    check("material_sections_offsets_chk", sql`${t.charEnd} >= ${t.charStart}`),
  ],
);

/** Retrieval units for B4 (concept proposals with citations). No embedding column until the gated stage (DR-18). */
export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    materialId: uuid("material_id").notNull(),
    sectionId: uuid("section_id").notNull(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    tokenEstimate: integer("token_estimate").notNull(),
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
    page: integer("page"),
  },
  (t) => [
    unique("chunks_material_ordinal_uq").on(t.materialId, t.ordinal),
    foreignKey({ columns: [t.materialId, t.userId], foreignColumns: [materials.id, materials.userId], name: "chunks_owner_fk" }).onDelete("cascade"),
    foreignKey({ columns: [t.sectionId, t.userId], foreignColumns: [materialSections.id, materialSections.userId], name: "chunks_section_owner_fk" }).onDelete("cascade"),
    index("chunks_subject_idx").on(t.userId, t.subjectId),
    // Lexical retrieval for the companion (B5). Always combined with user_id/subject_id filters; this index only speeds up the text match.
    index("chunks_fts_idx").using("gin", sql`to_tsvector('english', ${t.text})`),
    check("chunks_offsets_chk", sql`${t.charEnd} >= ${t.charStart}`),
  ],
);
