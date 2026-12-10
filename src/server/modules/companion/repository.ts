import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { COMPANION_LIMITS, type Intent, type SegmentDto } from "../../../contracts/companion";
import type { Db } from "../../db/client";
import { conversationMessages, conversations, materials, messageSources, subjects } from "../../db/schema";
import { AppError } from "../../platform/errors";
import type { Tx } from "../graph/repository";
import { titleFrom } from "./text";
import type { Passage } from "./types";

export type ConversationRow = typeof conversations.$inferSelect;
export type MessageRow = typeof conversationMessages.$inferSelect;
export type SourceRow = typeof messageSources.$inferSelect;

/** What the engine's turn is remembered as, so a follow-up ("simpler") keeps its topic. */
export type TurnContext = { terms: string[]; focusIds: string[] };

export type CompanionReplyRecord = {
  segments: SegmentDto[];
  text: string;
  grounding: "source" | "map_only" | "general" | "none";
  engine: { kind: "simulated" | "ai"; name: string; model: string | null };
  usedConcepts: Array<{ id: string; name: string }>;
  turn: TurnContext;
  passages: Passage[];
  intent: Intent;
};

/** Persistence for conversations. Every function takes the user id and filters by it; there is no unscoped read or write. */
export class CompanionRepository {
  constructor(readonly db: Db) {}

  async subject(userId: string, subjectId: string): Promise<{ id: string; title: string; context: string; levelLabel: string | null } | null> {
    const [s] = await this.db.select({ id: subjects.id, title: subjects.title, context: subjects.context, levelLabel: subjects.levelLabel }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))).limit(1);
    return s ?? null;
  }

  listConversations(userId: string, subjectId: string): Promise<ConversationRow[]> {
    return this.db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.subjectId, subjectId))).orderBy(desc(conversations.lastMessageAt)).limit(COMPANION_LIMITS.maxConversationsPerSubject);
  }

  async getConversation(userId: string, id: string): Promise<ConversationRow | null> {
    const [c] = await this.db.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.id, id))).limit(1);
    return c ?? null;
  }

  async createConversation(userId: string, subjectId: string, focusConceptId: string | null): Promise<ConversationRow> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conversations:${subjectId}`}, 0))`);
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.subjectId, subjectId)));
      if (n >= COMPANION_LIMITS.maxConversationsPerSubject) throw new AppError("conflict", "This subject has reached its limit of conversations. Delete one you no longer need to start another.");
      const [row] = await tx.insert(conversations).values({ userId, subjectId, title: "New conversation", focusConceptId }).returning();
      return row;
    });
  }

  async deleteConversation(userId: string, id: string): Promise<boolean> {
    const rows = await this.db.delete(conversations).where(and(eq(conversations.userId, userId), eq(conversations.id, id))).returning({ id: conversations.id });
    return rows.length > 0;
  }

  /** Runs `fn` holding a row lock on the conversation, so message numbers are assigned one at a time. 404 unless it is the caller's. */
  private async locked<T>(userId: string, conversationId: string, fn: (tx: Tx, conv: ConversationRow) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [conv] = await tx.select().from(conversations).where(and(eq(conversations.userId, userId), eq(conversations.id, conversationId))).for("update").limit(1);
      if (!conv) throw new AppError("not_found", "Conversation not found.");
      return fn(tx, conv);
    });
  }

  private async nextOrdinal(tx: Tx, conversationId: string): Promise<number> {
    const [r] = await tx.select({ n: sql<number>`coalesce(max(${conversationMessages.ordinal}), 0)::int` }).from(conversationMessages).where(eq(conversationMessages.conversationId, conversationId));
    return (r?.n ?? 0) + 1;
  }

  private async touch(tx: Tx, conv: ConversationRow, extra: Partial<typeof conversations.$inferInsert> = {}): Promise<void> {
    await tx.update(conversations).set({ messageCount: sql`${conversations.messageCount} + 1`, lastMessageAt: new Date(), updatedAt: new Date(), ...extra }).where(eq(conversations.id, conv.id));
  }

  /** The learner's message is stored BEFORE the companion tries to answer, so a failed answer never loses what they wrote. */
  async appendLearnerMessage(userId: string, conversationId: string, v: { text: string; intent: Intent }): Promise<MessageRow> {
    return this.locked(userId, conversationId, async (tx, conv) => {
      if (conv.messageCount >= COMPANION_LIMITS.maxMessagesPerConversation) throw new AppError("conflict", "This conversation is full. Start a new one to keep going.");
      const ordinal = await this.nextOrdinal(tx, conv.id);
      const [row] = await tx.insert(conversationMessages).values({ conversationId: conv.id, userId, ordinal, role: "learner", intent: v.intent, text: v.text }).returning();
      await this.touch(tx, conv, conv.messageCount === 0 && v.intent === "ask" ? { title: titleFrom(v.text) } : {});
      return row;
    });
  }

  /** The last messages before `beforeOrdinal`, oldest first. */
  async recentMessages(userId: string, conversationId: string, beforeOrdinal: number, limit: number): Promise<MessageRow[]> {
    const rows = await this.db
      .select()
      .from(conversationMessages)
      .where(and(eq(conversationMessages.userId, userId), eq(conversationMessages.conversationId, conversationId), sql`${conversationMessages.ordinal} < ${beforeOrdinal}`))
      .orderBy(desc(conversationMessages.ordinal))
      .limit(limit);
    return rows.reverse();
  }

  async saveReply(userId: string, conversationId: string, r: CompanionReplyRecord): Promise<MessageRow> {
    return this.locked(userId, conversationId, async (tx, conv) => {
      const ordinal = await this.nextOrdinal(tx, conv.id);
      const [row] = await tx.insert(conversationMessages).values(this.replyValues(userId, conv.id, ordinal, r)).returning();
      await this.insertSources(tx, userId, row.id, r.passages);
      await this.touch(tx, conv);
      return row;
    });
  }

  async saveFailure(userId: string, conversationId: string, intent: Intent, errorCode: string): Promise<MessageRow> {
    return this.locked(userId, conversationId, async (tx, conv) => {
      const ordinal = await this.nextOrdinal(tx, conv.id);
      const [row] = await tx.insert(conversationMessages).values({ conversationId: conv.id, userId, ordinal, role: "companion", intent, status: "failed", errorCode }).returning();
      await this.touch(tx, conv);
      return row;
    });
  }

  /** A failed reply is answered in place on retry. Anything that is not a failed companion message of this conversation is refused. */
  async completeFailed(userId: string, conversationId: string, messageId: string, r: CompanionReplyRecord): Promise<MessageRow> {
    return this.locked(userId, conversationId, async (tx, conv) => {
      const [failed] = await tx.select().from(conversationMessages).where(and(eq(conversationMessages.userId, userId), eq(conversationMessages.conversationId, conv.id), eq(conversationMessages.id, messageId), eq(conversationMessages.role, "companion"), eq(conversationMessages.status, "failed"))).limit(1);
      if (!failed) throw new AppError("conflict", "That reply is not waiting for a retry.");
      const v = this.replyValues(userId, conv.id, failed.ordinal, r);
      const [row] = await tx
        .update(conversationMessages)
        .set({ intent: v.intent, status: "ok", errorCode: null, text: v.text, segments: v.segments, grounding: v.grounding, engineKind: v.engineKind, engineName: v.engineName, model: v.model, usedConcepts: v.usedConcepts, searchTerms: v.searchTerms })
        .where(eq(conversationMessages.id, failed.id))
        .returning();
      await this.insertSources(tx, userId, row.id, r.passages);
      await tx.update(conversations).set({ lastMessageAt: new Date(), updatedAt: new Date() }).where(eq(conversations.id, conv.id));
      return row;
    });
  }

  async failedMessage(userId: string, conversationId: string, messageId: string): Promise<MessageRow | null> {
    const [m] = await this.db.select().from(conversationMessages).where(and(eq(conversationMessages.userId, userId), eq(conversationMessages.conversationId, conversationId), eq(conversationMessages.id, messageId), eq(conversationMessages.role, "companion"), eq(conversationMessages.status, "failed"))).limit(1);
    return m ?? null;
  }

  private replyValues(userId: string, conversationId: string, ordinal: number, r: CompanionReplyRecord): typeof conversationMessages.$inferInsert {
    return {
      conversationId, userId, ordinal, role: "companion", intent: r.intent, status: "ok", text: r.text, segments: r.segments as never, grounding: r.grounding,
      engineKind: r.engine.kind, engineName: r.engine.name, model: r.engine.model, usedConcepts: r.usedConcepts as never, searchTerms: r.turn as never,
    };
  }

  private async insertSources(tx: Tx, userId: string, messageId: string, passages: Passage[]): Promise<void> {
    await tx.delete(messageSources).where(and(eq(messageSources.userId, userId), eq(messageSources.messageId, messageId)));
    if (!passages.length) return;
    await tx.insert(messageSources).values(
      passages.map((p) => ({ messageId, userId, label: p.label, materialId: p.materialId, chunkId: p.chunkId, materialTitle: p.materialTitle, sectionHeading: p.sectionHeading, page: p.page, quote: p.quote, charStart: p.charStart, charEnd: p.charEnd, state: "verified" })),
    );
  }

  async messages(userId: string, conversationId: string): Promise<{ messages: MessageRow[]; sources: SourceRow[] }> {
    const msgs = await this.db.select().from(conversationMessages).where(and(eq(conversationMessages.userId, userId), eq(conversationMessages.conversationId, conversationId))).orderBy(asc(conversationMessages.ordinal));
    const ids = msgs.map((m) => m.id);
    const sources = ids.length ? await this.db.select().from(messageSources).where(and(eq(messageSources.userId, userId), inArray(messageSources.messageId, ids))).orderBy(asc(messageSources.label)) : [];
    return { messages: msgs, sources };
  }

  async messageById(userId: string, conversationId: string, id: string): Promise<{ message: MessageRow; sources: SourceRow[] } | null> {
    const [m] = await this.db.select().from(conversationMessages).where(and(eq(conversationMessages.userId, userId), eq(conversationMessages.conversationId, conversationId), eq(conversationMessages.id, id))).limit(1);
    if (!m) return null;
    const sources = await this.db.select().from(messageSources).where(and(eq(messageSources.userId, userId), eq(messageSources.messageId, m.id))).orderBy(asc(messageSources.label));
    return { message: m, sources };
  }

  /** Which of these sources still exist in their material, and the material's current title. One query each, scoped to the user. */
  async checkSources(userId: string, sources: SourceRow[]): Promise<{ exists: Map<string, boolean>; titles: Map<string, string> }> {
    const live = sources.filter((s) => s.state === "verified" && s.materialId && s.quote);
    const exists = new Map<string, boolean>();
    if (live.length) {
      const payload = JSON.stringify(live.map((s) => ({ id: s.id, mid: s.materialId, q: s.quote })));
      const rows = await this.db.execute(sql`
        select i.id, strpos(mt.text, i.q) > 0 as ok
        from jsonb_to_recordset(${payload}::jsonb) as i(id uuid, mid uuid, q text)
        join material_texts mt on mt.material_id = i.mid and mt.user_id = ${userId}
      `);
      for (const r of rows.rows as Array<{ id: string; ok: boolean }>) exists.set(r.id, r.ok === true);
    }
    const mids = [...new Set(sources.flatMap((s) => (s.materialId ? [s.materialId] : [])))];
    const titles = new Map<string, string>();
    if (mids.length) for (const m of await this.db.select({ id: materials.id, title: materials.title }).from(materials).where(and(eq(materials.userId, userId), inArray(materials.id, mids)))) titles.set(m.id, m.title);
    return { exists, titles };
  }
}
