import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { subjects } from "./library";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/**
 * The AI learning companion (B5). Every row is learner-owned and subject-scoped. Composite (id, user_id) keys make a
 * cross-user conversation, message or source impossible at the database level, not only in application code.
 *
 * Message text never contains a verbatim quote from a material: quotes live only in message_sources, so deleting a material can
 * erase them in the same transaction (see CompanionMaterialHooks), exactly like graph evidence.
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    subjectId: uuid("subject_id").notNull(),
    title: text("title").notNull(),
    /** Optional concept the learner is working on. Validated by the service on every use; no foreign key because concepts can be merged or deleted. */
    focusConceptId: uuid("focus_concept_id"),
    messageCount: integer("message_count").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    lastMessageAt: ts("last_message_at").notNull().defaultNow(),
  },
  (t) => [
    unique("conversations_id_user_uq").on(t.id, t.userId),
    foreignKey({ columns: [t.subjectId, t.userId], foreignColumns: [subjects.id, subjects.userId], name: "conversations_subject_owner_fk" }).onDelete("cascade"),
    index("conversations_subject_idx").on(t.userId, t.subjectId, t.lastMessageAt),
    check("conversations_title_chk", sql`char_length(${t.title}) between 1 and 120`),
    check("conversations_count_chk", sql`${t.messageCount} >= 0`),
  ],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").notNull(),
    userId: uuid("user_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    role: text("role").notNull(),
    /** What the learner asked for: a plain question or a follow-up request. */
    intent: text("intent").notNull().default("ask"),
    /** ok, or failed when the companion could not answer (the learner's message is always kept). */
    status: text("status").notNull().default("ok"),
    errorCode: text("error_code"),
    /** Learner: what they typed. Companion: its own words only (no quotes from materials). */
    text: text("text").notNull().default(""),
    /** Companion only: the reply as typed pieces. A "quote" piece carries no text, only the labels of the sources it shows. */
    segments: jsonb("segments"),
    /** Companion only: source (backed by a verified passage), map_only (only the confirmed concept map), general (model knowledge only), none (nothing found). */
    grounding: text("grounding"),
    /** Companion only: which engine wrote the reply. "simulated" is NOT an AI model. */
    engineKind: text("engine_kind"),
    engineName: text("engine_name"),
    model: text("model"),
    /** Companion only: the confirmed concepts the reply used, by id and name at the time. */
    usedConcepts: jsonb("used_concepts"),
    /** Search terms of this turn, so a follow-up ("simpler") keeps its topic. */
    searchTerms: jsonb("search_terms"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("conversation_messages_id_user_uq").on(t.id, t.userId),
    unique("conversation_messages_ordinal_uq").on(t.conversationId, t.ordinal),
    foreignKey({ columns: [t.conversationId, t.userId], foreignColumns: [conversations.id, conversations.userId], name: "conversation_messages_owner_fk" }).onDelete("cascade"),
    check("conversation_messages_role_chk", sql`${t.role} in ('learner','companion')`),
    check("conversation_messages_intent_chk", sql`${t.intent} in ('ask','simpler','deeper','example','analogy','steps','prerequisites','related')`),
    check("conversation_messages_status_chk", sql`${t.status} in ('ok','failed')`),
    check("conversation_messages_engine_chk", sql`${t.engineKind} is null or ${t.engineKind} in ('simulated','ai')`),
    check("conversation_messages_grounding_chk", sql`${t.grounding} is null or ${t.grounding} in ('source','map_only','general','none')`),
    check("conversation_messages_learner_chk", sql`${t.role} <> 'learner' or (${t.status} = 'ok' and ${t.segments} is null and ${t.engineKind} is null)`),
    check("conversation_messages_text_chk", sql`char_length(${t.text}) <= 20000`),
  ],
);

/**
 * A passage a reply is based on. Same provenance rules as graph evidence:
 *  verified        the quote was found in the material's current text at these offsets
 *  unverifiable    re-processing changed the text so the quote can no longer be located (shown as history only)
 *  source_removed  the material was deleted: quote, offsets and ids are ERASED (database check), only a title snapshot stays
 */
export const messageSources = pgTable(
  "message_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id").notNull(),
    userId: uuid("user_id").notNull(),
    /** The [1], [2] marker the reply uses. */
    label: integer("label").notNull(),
    /** No foreign keys on purpose: materials can be deleted, and the deletion path rewrites these rows in the same transaction. */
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
    foreignKey({ columns: [t.messageId, t.userId], foreignColumns: [conversationMessages.id, conversationMessages.userId], name: "message_sources_owner_fk" }).onDelete("cascade"),
    uniqueIndex("message_sources_label_uq").on(t.messageId, t.label),
    index("message_sources_material_idx").on(t.userId, t.materialId),
    check("message_sources_state_chk", sql`${t.state} in ('verified','unverifiable','source_removed')`),
    check("message_sources_label_chk", sql`${t.label} between 1 and 20`),
    check("message_sources_verified_chk", sql`${t.state} <> 'verified' or (${t.quote} is not null and ${t.charStart} is not null and ${t.charEnd} is not null and ${t.materialId} is not null)`),
    // The deletion guarantee: a removed source leaves no content behind.
    check("message_sources_removed_chk", sql`${t.state} <> 'source_removed' or (${t.quote} is null and ${t.charStart} is null and ${t.charEnd} is null and ${t.materialId} is null and ${t.chunkId} is null and ${t.sectionHeading} is null)`),
  ],
);
