import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { stateDerivationSchema, type LearnerConceptStateDto, type StateTransitionDto, TRANSITION_REASONS } from "../../../contracts/learning/learner-state";
import type { KnowledgeState } from "../../../contracts/learning/common";
import type { Db } from "../../db/client";
import { learnerConceptStates, learnerStateTransitions, misconceptionPatterns } from "../../db/schema";
import type { Q, Tx } from "../graph/repository";
import type { PatternCandidate } from "./misconceptions";

export type StateRow = typeof learnerConceptStates.$inferSelect;
export type NewState = typeof learnerConceptStates.$inferInsert;
export type PatternRow = typeof misconceptionPatterns.$inferSelect;
export type TransitionReason = (typeof TRANSITION_REASONS)[number];
export type TransitionRow = { id: string; subjectId: string; conceptId: string; conceptName: string; from: KnowledgeState | null; to: KnowledgeState; policyVersion: number; reason: TransitionReason; evidenceSeq: number; at: Date };

export const toStateDto = (r: StateRow, revision: LearnerConceptStateDto["revision"] = null): LearnerConceptStateDto => ({
  subjectId: r.subjectId,
  conceptId: r.conceptId,
  conceptName: r.conceptName,
  state: r.state as KnowledgeState,
  policyVersion: r.policyVersion,
  derivation: stateDerivationSchema.parse(r.derivation),
  explanation: r.explanation as string[],
  flags: { conflictingEvidence: r.conflicting },
  observedAnswers: r.observedAnswers,
  lastEvidenceAt: r.lastEvidenceAt ? r.lastEvidenceAt.toISOString() : null,
  computedAt: r.computedAt.toISOString(),
  revision,
});
export const toTransitionDto = (t: TransitionRow): StateTransitionDto => ({ id: t.id, subjectId: t.subjectId, conceptId: t.conceptId, from: t.from, to: t.to, policyVersion: t.policyVersion, reason: t.reason, at: t.at.toISOString() });

const encodeCursor = (at: string, id: string) => Buffer.from(JSON.stringify({ at, id }), "utf8").toString("base64url");
export function decodeCursor(c: string): { at: string; id: string } | null {
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as { at?: unknown; id?: unknown };
    return typeof v.at === "string" && typeof v.id === "string" && /^[0-9a-f-]{36}$/i.test(v.id) && !Number.isNaN(Date.parse(v.at)) ? { at: v.at, id: v.id } : null;
  } catch {
    return null;
  }
}

/**
 * Persistence for B7. EVERY function takes the learner's id and filters by it; nothing here reads or writes another learner's rows.
 * States are derived data: nothing in this class is reachable from a request body.
 */
export class LearnerIntelligenceRepository {
  constructor(readonly db: Db) {}

  /** One writer per (learner, subject) at a time across processes; released at the end of the transaction. */
  async lock(tx: Tx, userId: string, subjectId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`b7:${userId}:${subjectId}`}, 0))`);
  }

  statesForSubject(q: Q, userId: string, subjectId: string): Promise<StateRow[]> {
    return q.select().from(learnerConceptStates).where(and(eq(learnerConceptStates.userId, userId), eq(learnerConceptStates.subjectId, subjectId))).orderBy(asc(learnerConceptStates.conceptName), asc(learnerConceptStates.conceptId));
  }
  async stateOfConcept(q: Q, userId: string, conceptId: string): Promise<StateRow | null> {
    const [r] = await q.select().from(learnerConceptStates).where(and(eq(learnerConceptStates.userId, userId), eq(learnerConceptStates.conceptId, conceptId))).limit(1);
    return r ?? null;
  }
  async upsertState(tx: Tx, row: NewState): Promise<void> {
    await tx
      .insert(learnerConceptStates)
      .values(row)
      .onConflictDoUpdate({
        target: [learnerConceptStates.userId, learnerConceptStates.conceptId],
        set: { subjectId: row.subjectId, conceptName: row.conceptName, state: row.state, policyVersion: row.policyVersion, derivation: row.derivation, explanation: row.explanation, conflicting: row.conflicting, observedAnswers: row.observedAnswers, evidenceSeqThrough: row.evidenceSeqThrough, lastEvidenceAt: row.lastEvidenceAt, computedAt: sql`now()` },
      });
  }
  async renameState(tx: Tx, userId: string, conceptId: string, name: string): Promise<void> {
    await tx.update(learnerConceptStates).set({ conceptName: name }).where(and(eq(learnerConceptStates.userId, userId), eq(learnerConceptStates.conceptId, conceptId)));
  }
  async deleteState(tx: Tx, userId: string, conceptId: string): Promise<void> {
    await tx.delete(learnerConceptStates).where(and(eq(learnerConceptStates.userId, userId), eq(learnerConceptStates.conceptId, conceptId)));
    await tx.delete(misconceptionPatterns).where(and(eq(misconceptionPatterns.userId, userId), eq(misconceptionPatterns.conceptId, conceptId)));
  }

  async insertTransition(tx: Tx, t: { userId: string; subjectId: string; conceptId: string; conceptName: string; from: KnowledgeState | null; to: KnowledgeState; policyVersion: number; reason: TransitionReason; evidenceSeq: number }): Promise<void> {
    await tx.insert(learnerStateTransitions).values({ userId: t.userId, subjectId: t.subjectId, conceptId: t.conceptId, conceptName: t.conceptName, fromState: t.from, toState: t.to, policyVersion: t.policyVersion, reason: t.reason, evidenceSeq: t.evidenceSeq });
  }
  private rowOf(r: typeof learnerStateTransitions.$inferSelect): TransitionRow {
    return { id: r.id, subjectId: r.subjectId, conceptId: r.conceptId, conceptName: r.conceptName, from: r.fromState as KnowledgeState | null, to: r.toState as KnowledgeState, policyVersion: r.policyVersion, reason: r.reason as TransitionReason, evidenceSeq: r.evidenceSeq, at: r.at };
  }
  /** Newest first. The cursor carries the exact database timestamp (microseconds) so paging neither skips nor repeats rows. */
  async transitionsForSubject(userId: string, subjectId: string, o: { limit: number; cursor?: string }): Promise<{ items: TransitionRow[]; nextCursor: string | null }> {
    const t = learnerStateTransitions;
    const cur = o.cursor ? decodeCursor(o.cursor) : null;
    const rows = await this.db
      .select({ r: t, atText: sql<string>`${t.at}::text` })
      .from(t)
      .where(and(eq(t.userId, userId), eq(t.subjectId, subjectId), cur ? sql`(${t.at}, ${t.id}) < (${cur.at}::timestamptz, ${cur.id}::uuid)` : undefined))
      .orderBy(desc(t.at), desc(t.id))
      .limit(o.limit + 1);
    const page = rows.slice(0, o.limit);
    const last = page[page.length - 1];
    return { items: page.map((x) => this.rowOf(x.r)), nextCursor: rows.length > o.limit && last ? encodeCursor(last.atText, last.r.id) : null };
  }
  async transitionsForConcept(userId: string, conceptId: string, limit: number): Promise<TransitionRow[]> {
    const t = learnerStateTransitions;
    const rows = await this.db.select().from(t).where(and(eq(t.userId, userId), eq(t.conceptId, conceptId))).orderBy(desc(t.at), desc(t.id)).limit(limit);
    return rows.map((r) => this.rowOf(r));
  }

  /** Makes the stored patterns of one concept equal to the candidates: upsert, keep the id, and drop what is no longer observed. */
  async syncPatterns(tx: Tx, userId: string, subjectId: string, conceptId: string, candidates: PatternCandidate[]): Promise<void> {
    const p = misconceptionPatterns;
    for (const c of candidates) {
      await tx
        .insert(p)
        .values({ userId, subjectId, patternKey: c.key, kind: c.kind, conceptId, relatedConceptId: c.relatedConceptId, questionId: c.questionId, occurrences: c.occurrences, sittings: c.sittings, firstSeenAt: new Date(c.firstSeenAt), lastSeenAt: new Date(c.lastSeenAt), evidenceIds: c.evidenceIds, status: c.status, resolvedAt: c.status === "resolved" ? sql`now()` : null })
        .onConflictDoUpdate({
          target: [p.userId, p.patternKey],
          set: { occurrences: c.occurrences, sittings: c.sittings, firstSeenAt: new Date(c.firstSeenAt), lastSeenAt: new Date(c.lastSeenAt), evidenceIds: c.evidenceIds, status: c.status, resolvedAt: c.status === "resolved" ? sql`coalesce(${p.resolvedAt}, now())` : null },
        });
    }
    const keys = candidates.map((c) => c.key);
    await tx.delete(p).where(and(eq(p.userId, userId), eq(p.conceptId, conceptId), keys.length ? notInArray(p.patternKey, keys) : undefined));
  }
  patternsForSubject(userId: string, subjectId: string): Promise<PatternRow[]> {
    const p = misconceptionPatterns;
    return this.db.select().from(p).where(and(eq(p.userId, userId), eq(p.subjectId, subjectId))).orderBy(asc(p.status), desc(p.lastSeenAt), asc(p.patternKey));
  }
  patternsForConcept(userId: string, conceptId: string): Promise<PatternRow[]> {
    const p = misconceptionPatterns;
    return this.db.select().from(p).where(and(eq(p.userId, userId), eq(p.conceptId, conceptId))).orderBy(asc(p.status), desc(p.lastSeenAt), asc(p.patternKey));
  }
  async statesForConcepts(q: Q, userId: string, conceptIds: string[]): Promise<StateRow[]> {
    if (!conceptIds.length) return [];
    return q.select().from(learnerConceptStates).where(and(eq(learnerConceptStates.userId, userId), inArray(learnerConceptStates.conceptId, conceptIds)));
  }
}
