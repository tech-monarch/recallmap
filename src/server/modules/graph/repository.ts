import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { conceptAliases, conceptEdges, concepts, graphEvidence, graphRevisions, mergeSuggestions, subjects } from "../../db/schema";
import { AppError } from "../../platform/errors";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";
import { normalizeName } from "./normalize";
import type { CurrentConcept, CurrentEdge } from "./reconcile";
import type { StagedEvidence } from "./types";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything that can run queries: the database or an open transaction. */
export type Q = Db | Tx;
export type ConceptRow = typeof concepts.$inferSelect;
export type AliasRow = typeof conceptAliases.$inferSelect;
export type EdgeRow = typeof conceptEdges.$inferSelect;
export type EvidenceRow = typeof graphEvidence.$inferSelect;
export type GraphState = { concepts: ConceptRow[]; aliases: AliasRow[]; edges: EdgeRow[] };

export class GraphRepository {
  constructor(readonly db: Db) {}

  /**
   * Runs `fn` in a transaction that holds the subject's lock. Learner edits and extraction persistence both go through
   * here, so they are serialised per subject: whichever commits second sees the other's result and applies its rules to it.
   * That is what makes "learner edits made during extraction always win" true. Also proves the subject is the caller's.
   */
  async locked<T>(ctx: UserContext, subjectId: string, fn: (tx: Tx, userId: string) => Promise<T>): Promise<T> {
    const userId = requireUser(ctx);
    return this.db.transaction(async (tx) => {
      const [s] = await tx.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))).limit(1);
      if (!s) throw new AppError("not_found", "Subject not found.");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${subjectId}, 0))`);
      return fn(tx, userId);
    });
  }

  /** 404 unless the subject is the caller's. A light read (no lock) for screens that only look. */
  async assertSubject(ctx: UserContext, subjectId: string): Promise<string> {
    const userId = requireUser(ctx);
    const [s] = await this.db.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))).limit(1);
    if (!s) throw new AppError("not_found", "Subject not found.");
    return userId;
  }

  async subjectOfConcept(ctx: UserContext, conceptId: string): Promise<string | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select({ s: concepts.subjectId }).from(concepts).where(and(eq(concepts.userId, userId), eq(concepts.id, conceptId))).limit(1);
    return r?.s ?? null;
  }
  async subjectOfEdge(ctx: UserContext, edgeId: string): Promise<string | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select({ s: conceptEdges.subjectId }).from(conceptEdges).where(and(eq(conceptEdges.userId, userId), eq(conceptEdges.id, edgeId))).limit(1);
    return r?.s ?? null;
  }
  async subjectOfSuggestion(ctx: UserContext, id: string): Promise<string | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select({ s: mergeSuggestions.subjectId }).from(mergeSuggestions).where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.id, id))).limit(1);
    return r?.s ?? null;
  }

  async state(q: Q, userId: string, subjectId: string): Promise<GraphState> {
    const [cs, as, es] = await Promise.all([
      q.select().from(concepts).where(and(eq(concepts.userId, userId), eq(concepts.subjectId, subjectId))),
      q.select().from(conceptAliases).where(and(eq(conceptAliases.userId, userId), eq(conceptAliases.subjectId, subjectId))),
      q.select().from(conceptEdges).where(and(eq(conceptEdges.userId, userId), eq(conceptEdges.subjectId, subjectId))),
    ]);
    return { concepts: cs, aliases: as, edges: es };
  }

  /** The shape the reconciler works on: merged-away concepts are invisible, retired names (rename, merge) are strong aliases. */
  toCurrent(state: GraphState): { concepts: CurrentConcept[]; edges: CurrentEdge[] } {
    const live = state.concepts.filter((c) => !c.mergedIntoId);
    const ids = new Set(live.map((c) => c.id));
    return {
      concepts: live.map((c) => {
        const own = state.aliases.filter((a) => a.conceptId === c.id);
        return {
          id: c.id, name: c.name, normalizedName: c.normalizedName, summary: c.summary, topic: c.topic,
          reviewStatus: c.reviewStatus as CurrentConcept["reviewStatus"], origin: c.origin as CurrentConcept["origin"], lockedFields: c.lockedFields,
          strongAliases: own.filter((a) => a.source !== "ai").map((a) => a.normalizedAlias),
          allAliases: own.map((a) => a.normalizedAlias),
        };
      }),
      edges: state.edges.filter((e) => ids.has(e.fromConceptId) && ids.has(e.toConceptId)).map((e) => ({ id: e.id, fromId: e.fromConceptId, toId: e.toConceptId, relation: e.relation as CurrentEdge["relation"], reviewStatus: e.reviewStatus as CurrentEdge["reviewStatus"] })),
    };
  }

  /** Number of concepts that count toward the subject cap: not merged away, not rejected. */
  activeConceptCount(state: GraphState): number {
    return state.concepts.filter((c) => !c.mergedIntoId && c.reviewStatus !== "rejected").length;
  }

  async insertConcept(q: Q, userId: string, subjectId: string, v: { name: string; summary: string; topic: string | null; origin: "ai" | "learner"; reviewStatus: "proposed" | "confirmed"; runId?: string | null; lockedFields?: string[] }): Promise<ConceptRow> {
    const [row] = await q
      .insert(concepts)
      .values({ userId, subjectId, name: v.name, normalizedName: normalizeName(v.name), summary: v.summary, topic: v.topic, origin: v.origin, reviewStatus: v.reviewStatus, createdRunId: v.runId ?? null, lockedFields: v.lockedFields ?? [], reviewedAt: v.reviewStatus === "confirmed" ? new Date() : null })
      .returning();
    return row;
  }

  async updateConcept(q: Q, userId: string, id: string, patch: Partial<Pick<ConceptRow, "name" | "normalizedName" | "summary" | "topic" | "reviewStatus" | "lockedFields" | "mergedIntoId" | "posX" | "posY" | "reviewedAt">>): Promise<void> {
    await q.update(concepts).set({ ...patch, updatedAt: sql`now()` }).where(and(eq(concepts.userId, userId), eq(concepts.id, id)));
  }

  async addAliases(q: Q, userId: string, subjectId: string, conceptId: string, aliases: Array<{ alias: string; source: "ai" | "rename" | "merge" }>): Promise<void> {
    const rows = aliases.map((a) => ({ conceptId, userId, subjectId, alias: a.alias.slice(0, 80), normalizedAlias: normalizeName(a.alias), source: a.source })).filter((r) => r.normalizedAlias);
    if (rows.length) await q.insert(conceptAliases).values(rows).onConflictDoNothing();
  }

  async insertEdge(q: Q, userId: string, subjectId: string, v: { from: string; to: string; relation: "prerequisite" | "related"; origin: "ai" | "learner"; reviewStatus: "proposed" | "confirmed"; basis: "stated" | "inferred" | "learner"; rationale: string; confidence: number | null; runId?: string | null }): Promise<EdgeRow> {
    const [from, to] = v.relation === "related" && v.from > v.to ? [v.to, v.from] : [v.from, v.to];
    const [row] = await q
      .insert(conceptEdges)
      .values({ userId, subjectId, fromConceptId: from, toConceptId: to, relation: v.relation, origin: v.origin, reviewStatus: v.reviewStatus, basis: v.basis, rationale: v.rationale.slice(0, 240), confidence: v.confidence, createdRunId: v.runId ?? null, reviewedAt: v.reviewStatus === "confirmed" ? new Date() : null })
      .returning();
    return row;
  }

  async updateEdge(q: Q, userId: string, id: string, patch: Partial<Pick<EdgeRow, "fromConceptId" | "toConceptId" | "reviewStatus" | "origin" | "basis" | "cascadeFromConceptId" | "statusBeforeCascade" | "reviewedAt">>): Promise<void> {
    await q.update(conceptEdges).set({ ...patch, updatedAt: sql`now()` }).where(and(eq(conceptEdges.userId, userId), eq(conceptEdges.id, id)));
  }

  async insertEvidence(q: Q, userId: string, subjectId: string, target: { conceptId?: string; edgeId?: string }, evidence: StagedEvidence[], runId: string | null): Promise<void> {
    if (!evidence.length) return;
    await q
      .insert(graphEvidence)
      .values(evidence.map((e) => ({ userId, subjectId, conceptId: target.conceptId ?? null, edgeId: target.edgeId ?? null, materialId: e.materialId, chunkId: e.chunkId, materialTitle: e.materialTitle, sectionHeading: e.sectionHeading, page: e.page, quote: e.quote, charStart: e.charStart, charEnd: e.charEnd, state: "verified", createdRunId: runId })))
      .onConflictDoNothing();
  }

  async revision(q: Q, userId: string, subjectId: string, r: { conceptId?: string; edgeId?: string; actor: "learner" | "ai"; action: string; change?: unknown }): Promise<void> {
    await q.insert(graphRevisions).values({ userId, subjectId, conceptId: r.conceptId ?? null, edgeId: r.edgeId ?? null, actor: r.actor, action: r.action, change: (r.change ?? null) as never });
  }

  async addSuggestion(q: Q, userId: string, subjectId: string, v: { conceptId: string; candidateId: string; score: number; reason: string; runId: string | null }): Promise<boolean> {
    // One suggestion per pair, in either order; a dismissed or merged one is never re-opened.
    const existing = await q
      .select({ id: mergeSuggestions.id })
      .from(mergeSuggestions)
      .where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.subjectId, subjectId), inArray(mergeSuggestions.conceptId, [v.conceptId, v.candidateId]), inArray(mergeSuggestions.candidateId, [v.conceptId, v.candidateId])))
      .limit(1);
    if (existing.length) return false;
    await q.insert(mergeSuggestions).values({ userId, subjectId, conceptId: v.conceptId, candidateId: v.candidateId, score: v.score, reason: v.reason, createdRunId: v.runId });
    return true;
  }
}
