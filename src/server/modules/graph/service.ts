import { and, count, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { ConceptDto, EdgeDto, EvidenceItemDto, GraphDto, RunDto, SuggestionDto } from "../../../contracts/graph";
import { bulkReviewSchema, createConceptSchema, createEdgeSchema, mergeSchema, reviewActionSchema, suggestionActionSchema, updateConceptSchema } from "../../../contracts/graph";
import { conceptAliases, conceptEdges, concepts, extractionRuns, graphEvidence, materials, materialTexts, mergeSuggestions } from "../../db/schema";
import { AppError } from "../../platform/errors";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";
import { findPath, normalizeName } from "./normalize";
import { BLOCKED_MESSAGE, extractionAllowed, extractorLabel, STALE_QUEUED_MS, STALE_RUNNING_MS } from "./policy";
import type { ConceptRow, EdgeRow, GraphRepository, GraphState, Tx } from "./repository";
import { LIMITS, type RunReport } from "./types";

type Status = "proposed" | "confirmed" | "rejected";
const rank: Record<Status, number> = { rejected: 0, proposed: 1, confirmed: 2 };
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Prerequisite adjacency over edges that are not rejected. The graph must stay acyclic over these. */
export function prerequisiteAdjacency(edges: Array<Pick<EdgeRow, "fromConceptId" | "toConceptId" | "relation" | "reviewStatus">>): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const e of edges) if (e.relation === "prerequisite" && e.reviewStatus !== "rejected") adj.set(e.fromConceptId, [...(adj.get(e.fromConceptId) ?? []), e.toConceptId]);
  return adj;
}
function findCycle(adj: Map<string, string[]>): string[] | null {
  const color = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (n: string): string[] | null => {
    color.set(n, 1);
    stack.push(n);
    for (const m of adj.get(n) ?? []) {
      if (color.get(m) === 1) return [...stack.slice(stack.indexOf(m)), m];
      if (!color.has(m)) {
        const c = visit(m);
        if (c) return c;
      }
    }
    stack.pop();
    color.set(n, 2);
    return null;
  };
  for (const n of adj.keys()) if (!color.has(n)) {
    const c = visit(n);
    if (c) return c;
  }
  return null;
}

export class GraphService {
  constructor(
    private readonly repo: GraphRepository,
    /** Present only when real AI is on (owner instruction 2026-12-09). Absent: synthetic material only, as before. */
    private readonly ai?: { providerName: string; model: string },
  ) {}
  private get db() {
    return this.repo.db;
  }

  /* ------------------------------------------------------------------ reading */

  async getGraph(ctx: UserContext, subjectId: string): Promise<GraphDto> {
    const userId = await this.repo.assertSubject(ctx, subjectId); // 404 for a foreign subject, same as everywhere
    const [state, evRows, sugRows, runRows, mats] = await Promise.all([
      this.repo.state(this.db, userId, subjectId),
      this.db.select({ conceptId: graphEvidence.conceptId, edgeId: graphEvidence.edgeId, state: graphEvidence.state, n: count() }).from(graphEvidence).where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.subjectId, subjectId))).groupBy(graphEvidence.conceptId, graphEvidence.edgeId, graphEvidence.state),
      this.db.select().from(mergeSuggestions).where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.subjectId, subjectId), eq(mergeSuggestions.status, "open"))),
      this.db.select().from(extractionRuns).where(and(eq(extractionRuns.userId, userId), eq(extractionRuns.subjectId, subjectId))).orderBy(desc(extractionRuns.createdAt)).limit(5),
      this.db.select({ status: materials.status, dataSource: materials.dataSource }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId))),
    ]);
    const tally = new Map<string, { verified: number; historical: number }>();
    for (const r of evRows) {
      const key = (r.conceptId ?? r.edgeId)!;
      const t = tally.get(key) ?? { verified: 0, historical: 0 };
      if (r.state === "verified") t.verified += Number(r.n);
      else t.historical += Number(r.n);
      tally.set(key, t);
    }
    const live = state.concepts.filter((c) => !c.mergedIntoId);
    const liveIds = new Set(live.map((c) => c.id));
    const conceptDtos: ConceptDto[] = live.map((c) => {
      const t = tally.get(c.id) ?? { verified: 0, historical: 0 };
      return {
        id: c.id, name: c.name, summary: c.summary, topic: c.topic, origin: c.origin as ConceptDto["origin"], reviewStatus: c.reviewStatus as Status, lockedFields: c.lockedFields,
        aliases: state.aliases.filter((a) => a.conceptId === c.id).map((a) => a.alias), posX: c.posX, posY: c.posY,
        evidenceCount: t.verified, historicalEvidenceCount: t.historical, stale: c.origin === "ai" && c.reviewStatus === "proposed" && t.verified === 0 && t.historical > 0,
        createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
      };
    });
    const edgeDtos: EdgeDto[] = state.edges.filter((e) => liveIds.has(e.fromConceptId) && liveIds.has(e.toConceptId)).map((e) => {
      const t = tally.get(e.id) ?? { verified: 0, historical: 0 };
      return { id: e.id, fromId: e.fromConceptId, toId: e.toConceptId, relation: e.relation as EdgeDto["relation"], origin: e.origin as EdgeDto["origin"], reviewStatus: e.reviewStatus as Status, basis: e.basis as EdgeDto["basis"], rationale: e.rationale, confidence: e.confidence, evidenceCount: t.verified, historicalEvidenceCount: t.historical };
    });
    const byId = new Map(live.map((c) => [c.id, c]));
    const suggestions: SuggestionDto[] = sugRows
      .filter((s) => byId.get(s.conceptId)?.reviewStatus !== "rejected" && byId.get(s.candidateId)?.reviewStatus !== "rejected" && liveIds.has(s.conceptId) && liveIds.has(s.candidateId))
      .map((s) => ({ id: s.id, conceptId: s.conceptId, candidateId: s.candidateId, score: s.score, reason: s.reason }));
    const now = Date.now();
    const active = runRows.find((r) => (r.status === "running" && now - (r.startedAt ?? r.createdAt).getTime() < STALE_RUNNING_MS) || (r.status === "queued" && now - r.createdAt.getTime() < STALE_QUEUED_MS));
    const allowsLearner = this.ai !== undefined;
    const eligible = mats.filter((m) => m.status === "ready" && extractionAllowed(m.dataSource as "synthetic" | "learner", allowsLearner)).length;
    const blocked = mats.filter((m) => m.status === "ready" && !extractionAllowed(m.dataSource as "synthetic" | "learner", allowsLearner)).length;
    return {
      concepts: conceptDtos, edges: edgeDtos, suggestions, runs: runRows.map(toRunDto),
      ai: {
        canExtract: eligible > 0 && !active, extractor: extractorLabel(this.ai), eligibleMaterials: eligible, blockedMaterials: blocked, activeRunId: active?.id ?? null,
        reason: active ? "A run is already in progress." : eligible > 0 ? null : blocked > 0 ? BLOCKED_MESSAGE : "Add and process some material first.",
      },
      limits: { maxConcepts: LIMITS.maxConceptsPerSubject, activeConcepts: this.repo.activeConceptCount(state) },
    };
  }

  /** Evidence is re-checked against the CURRENT text every time it is read, so it can never claim more than is true. */
  async evidence(ctx: UserContext, target: { conceptId?: string; edgeId?: string }): Promise<EvidenceItemDto[]> {
    const userId = requireUser(ctx);
    if (!target.conceptId === !target.edgeId) throw new AppError("validation_failed", "Ask for the evidence of one concept or one connection.");
    const rows = await this.db.select().from(graphEvidence).where(and(eq(graphEvidence.userId, userId), target.conceptId ? eq(graphEvidence.conceptId, target.conceptId) : eq(graphEvidence.edgeId, target.edgeId!))).orderBy(graphEvidence.createdAt);
    const ids = [...new Set(rows.flatMap((r) => (r.materialId ? [r.materialId] : [])))];
    const texts = ids.length ? await this.db.select({ id: materialTexts.materialId, text: materialTexts.text }).from(materialTexts).where(and(eq(materialTexts.userId, userId), inArray(materialTexts.materialId, ids))) : [];
    const titles = ids.length ? await this.db.select({ id: materials.id, title: materials.title }).from(materials).where(and(eq(materials.userId, userId), inArray(materials.id, ids))) : [];
    const textOf = new Map(texts.map((t) => [t.id, t.text]));
    const titleOf = new Map(titles.map((t) => [t.id, t.title]));
    return rows.map((r) => {
      let state = r.state as EvidenceItemDto["state"];
      if (state === "verified") {
        const text = r.materialId ? textOf.get(r.materialId) : undefined;
        if (text === undefined || r.charStart === null || r.charEnd === null || text.slice(r.charStart, r.charEnd) !== r.quote) state = text === undefined ? "source_removed" : "unverifiable";
      }
      const removed = state === "source_removed";
      return { id: r.id, state, quote: removed ? null : r.quote, materialId: removed ? null : r.materialId, materialTitle: (r.materialId && titleOf.get(r.materialId)) || r.materialTitle, sectionHeading: removed ? null : r.sectionHeading, page: removed ? null : r.page, charStart: state === "verified" ? r.charStart : null, charEnd: state === "verified" ? r.charEnd : null, removedAt: removed ? iso(r.stateChangedAt) : null };
    });
  }

  /** Removes the title-only records of deleted sources for one concept (the learner no longer wants the history). */
  async clearRemovedEvidence(ctx: UserContext, conceptId: string): Promise<{ removed: number }> {
    const userId = requireUser(ctx);
    const rows = await this.db.delete(graphEvidence).where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.conceptId, conceptId), eq(graphEvidence.state, "source_removed"))).returning({ id: graphEvidence.id });
    return { removed: rows.length };
  }

  /* ---------------------------------------------------------------- concepts */

  async createConcept(ctx: UserContext, subjectId: string, input: unknown): Promise<ConceptDto> {
    const v = createConceptSchema.parse(input);
    const id = await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const state = await this.repo.state(tx, userId, subjectId);
      if (this.repo.activeConceptCount(state) >= LIMITS.maxConceptsPerSubject) throw new AppError("conflict", `A subject can hold up to ${LIMITS.maxConceptsPerSubject} concepts. Reject or merge some to make room.`);
      await this.assertNameFree(tx, userId, subjectId, v.name, null);
      const c = await this.repo.insertConcept(tx, userId, subjectId, { name: v.name, summary: v.summary, topic: v.topic, origin: "learner", reviewStatus: "confirmed", lockedFields: ["name", "summary", "topic"] });
      await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "created", change: { name: v.name } });
      return c.id;
    });
    return this.conceptDto(ctx, subjectId, id);
  }

  async updateConcept(ctx: UserContext, conceptId: string, input: unknown): Promise<ConceptDto> {
    const patch = updateConceptSchema.parse(input);
    const subjectId = await this.subjectOfConcept(ctx, conceptId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const c = await this.mustConcept(tx, userId, conceptId);
      if (c.reviewStatus === "rejected") throw new AppError("conflict", "Restore this concept before editing it.");
      const set: Parameters<GraphRepository["updateConcept"]>[3] = {};
      const locked = new Set(c.lockedFields);
      const change: Record<string, unknown> = {};
      if (patch.name !== undefined && patch.name !== c.name) {
        await this.assertNameFree(tx, userId, subjectId, patch.name, c.id);
        await this.repo.addAliases(tx, userId, subjectId, c.id, [{ alias: c.name, source: "rename" }]); // the old name keeps pointing here, so regeneration cannot re-create it
        set.name = patch.name;
        set.normalizedName = normalizeName(patch.name);
        locked.add("name");
        change.name = { from: c.name, to: patch.name };
      }
      if (patch.summary !== undefined && patch.summary !== c.summary) { set.summary = patch.summary; locked.add("summary"); change.summary = true; }
      if (patch.topic !== undefined && patch.topic !== c.topic) { set.topic = patch.topic; locked.add("topic"); change.topic = { from: c.topic, to: patch.topic }; }
      if (patch.posX !== undefined) set.posX = patch.posX;
      if (patch.posY !== undefined) set.posY = patch.posY;
      if (Object.keys(change).length) set.lockedFields = [...locked];
      await this.repo.updateConcept(tx, userId, c.id, set);
      if (Object.keys(change).length) await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "edited", change });
    });
    return this.conceptDto(ctx, subjectId, conceptId);
  }

  async reviewConcept(ctx: UserContext, conceptId: string, input: unknown): Promise<ConceptDto> {
    const { action } = reviewActionSchema.parse(input);
    const subjectId = await this.subjectOfConcept(ctx, conceptId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const state = await this.repo.state(tx, userId, subjectId);
      await this.applyConceptReview(tx, userId, subjectId, state, conceptId, action);
    });
    return this.conceptDto(ctx, subjectId, conceptId);
  }

  /** Learner-made concepts can be deleted. An AI concept is rejected instead, so it stays as a tombstone and is never proposed again. */
  async deleteConcept(ctx: UserContext, conceptId: string): Promise<void> {
    const subjectId = await this.subjectOfConcept(ctx, conceptId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const c = await this.mustConcept(tx, userId, conceptId);
      if (c.origin !== "learner") throw new AppError("conflict", "Reject an AI concept instead of deleting it, so it is not suggested again.");
      await tx.delete(concepts).where(and(eq(concepts.userId, userId), eq(concepts.id, c.id)));
      await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "deleted", change: { name: c.name } });
    });
  }

  /** Merges `conceptId` (the loser) into `intoId`. The survivor keeps its identity; the loser row stays as a pointer. */
  async mergeConcepts(ctx: UserContext, conceptId: string, input: unknown): Promise<ConceptDto> {
    const { intoId } = mergeSchema.parse(input);
    const subjectId = await this.subjectOfConcept(ctx, conceptId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      await this.doMerge(tx, userId, subjectId, conceptId, intoId, "learner");
    });
    return this.conceptDto(ctx, subjectId, intoId);
  }

  async resolveSuggestion(ctx: UserContext, suggestionId: string, input: unknown): Promise<{ merged: boolean; conceptId: string | null }> {
    const { action } = suggestionActionSchema.parse(input);
    const subjectId = await this.repo.subjectOfSuggestion(ctx, suggestionId);
    if (!subjectId) throw new AppError("not_found", "Suggestion not found.");
    return this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const [s] = await tx.select().from(mergeSuggestions).where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.id, suggestionId))).limit(1);
      if (!s || s.status !== "open") throw new AppError("conflict", "That suggestion has already been handled.");
      if (action === "dismiss") {
        await tx.update(mergeSuggestions).set({ status: "dismissed", resolvedAt: new Date() }).where(eq(mergeSuggestions.id, s.id));
        return { merged: false, conceptId: null };
      }
      await this.doMerge(tx, userId, subjectId, s.conceptId, s.candidateId, "learner");
      return { merged: true, conceptId: s.candidateId };
    });
  }

  /* ------------------------------------------------------------------- edges */

  async createEdge(ctx: UserContext, subjectId: string, input: unknown): Promise<EdgeDto> {
    const v = createEdgeSchema.parse(input);
    const id = await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      if (v.fromId === v.toId) throw new AppError("validation_failed", "A concept cannot be connected to itself.");
      const state = await this.repo.state(tx, userId, subjectId);
      const ends = [v.fromId, v.toId].map((cid) => state.concepts.find((c) => c.id === cid && !c.mergedIntoId));
      if (ends.some((c) => !c)) throw new AppError("not_found", "Concept not found.");
      if (ends.some((c) => c!.reviewStatus !== "confirmed")) throw new AppError("validation_failed", "Accept both concepts before connecting them.");
      const [from, to] = v.relation === "related" && v.fromId > v.toId ? [v.toId, v.fromId] : [v.fromId, v.toId];
      const prior = state.edges.find((e) => e.relation === v.relation && e.fromConceptId === from && e.toConceptId === to);
      if (prior && prior.reviewStatus === "confirmed") throw new AppError("conflict", "Those concepts are already connected that way.");
      if (v.relation === "prerequisite") this.assertNoCycle(state, v.fromId, v.toId, prior?.id);
      let edgeId: string;
      if (prior) {
        // The learner explicitly wants this connection: it becomes theirs and confirmed (even if the AI proposed or they rejected it).
        await this.repo.updateEdge(tx, userId, prior.id, { reviewStatus: "confirmed", origin: "learner", basis: "learner", cascadeFromConceptId: null, statusBeforeCascade: null, reviewedAt: new Date() });
        edgeId = prior.id;
      } else edgeId = (await this.repo.insertEdge(tx, userId, subjectId, { from: v.fromId, to: v.toId, relation: v.relation, origin: "learner", reviewStatus: "confirmed", basis: "learner", rationale: "", confidence: null })).id;
      await this.repo.revision(tx, userId, subjectId, { edgeId, actor: "learner", action: prior ? "adopted" : "created", change: { relation: v.relation } });
      return edgeId;
    });
    return this.edgeDto(ctx, subjectId, id);
  }

  async reviewEdge(ctx: UserContext, edgeId: string, input: unknown): Promise<EdgeDto> {
    const { action } = reviewActionSchema.parse(input);
    const subjectId = await this.subjectOfEdge(ctx, edgeId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const state = await this.repo.state(tx, userId, subjectId);
      await this.applyEdgeReview(tx, userId, subjectId, state, edgeId, action);
    });
    return this.edgeDto(ctx, subjectId, edgeId);
  }

  async deleteEdge(ctx: UserContext, edgeId: string): Promise<void> {
    const subjectId = await this.subjectOfEdge(ctx, edgeId);
    await this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const [e] = await tx.select().from(conceptEdges).where(and(eq(conceptEdges.userId, userId), eq(conceptEdges.id, edgeId))).limit(1);
      if (!e) throw new AppError("not_found", "Connection not found.");
      if (e.origin !== "learner") throw new AppError("conflict", "Reject an AI connection instead of deleting it, so it is not suggested again.");
      await tx.delete(conceptEdges).where(eq(conceptEdges.id, e.id));
      await this.repo.revision(tx, userId, subjectId, { edgeId, actor: "learner", action: "deleted" });
    });
  }

  /** Accept or reject many proposals at once. Concepts are handled before connections. Anything that cannot be done is listed, never silently skipped. */
  async bulkReview(ctx: UserContext, subjectId: string, input: unknown): Promise<{ concepts: number; edges: number; skipped: Array<{ id: string; reason: string }> }> {
    const v = bulkReviewSchema.parse(input);
    return this.repo.locked(ctx, subjectId, async (tx, userId) => {
      const skipped: Array<{ id: string; reason: string }> = [];
      let nc = 0;
      let ne = 0;
      for (const id of v.conceptIds) {
        try {
          const state = await this.repo.state(tx, userId, subjectId);
          const c = state.concepts.find((x) => x.id === id && !x.mergedIntoId);
          if (!c) throw new AppError("not_found", "Concept not found.");
          if ((v.action === "confirm" && c.reviewStatus !== "proposed") || (v.action === "reject" && c.reviewStatus === "rejected")) throw new AppError("conflict", "Already reviewed.");
          await this.applyConceptReview(tx, userId, subjectId, state, id, v.action);
          nc++;
        } catch (e) {
          skipped.push({ id, reason: e instanceof AppError ? e.message : "Could not be reviewed." });
        }
      }
      for (const id of v.edgeIds) {
        try {
          const state = await this.repo.state(tx, userId, subjectId);
          const e = state.edges.find((x) => x.id === id);
          if (!e) throw new AppError("not_found", "Connection not found.");
          if ((v.action === "confirm" && e.reviewStatus !== "proposed") || (v.action === "reject" && e.reviewStatus === "rejected")) throw new AppError("conflict", "Already reviewed.");
          await this.applyEdgeReview(tx, userId, subjectId, state, id, v.action);
          ne++;
        } catch (e) {
          skipped.push({ id, reason: e instanceof AppError ? e.message : "Could not be reviewed." });
        }
      }
      return { concepts: nc, edges: ne, skipped };
    });
  }

  /* ----------------------------------------------------------------- internals */

  private async applyConceptReview(tx: Tx, userId: string, subjectId: string, state: GraphState, conceptId: string, action: "confirm" | "reject" | "restore"): Promise<void> {
    const c = state.concepts.find((x) => x.id === conceptId && !x.mergedIntoId);
    if (!c) throw new AppError("not_found", "Concept not found.");
    if (action === "confirm") {
      if (c.reviewStatus === "rejected") throw new AppError("conflict", "Restore this concept before accepting it.");
      if (c.reviewStatus === "confirmed") return;
      await this.repo.updateConcept(tx, userId, c.id, { reviewStatus: "confirmed", reviewedAt: new Date() });
      await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "confirmed" });
    } else if (action === "reject") {
      if (c.origin === "learner") throw new AppError("validation_failed", "Delete your own concept instead of rejecting it.");
      if (c.reviewStatus === "rejected") return;
      await this.repo.updateConcept(tx, userId, c.id, { reviewStatus: "rejected", reviewedAt: new Date() });
      // Its connections go with it, remembered so that restoring the concept can bring them back.
      for (const e of state.edges.filter((x) => (x.fromConceptId === c.id || x.toConceptId === c.id) && x.reviewStatus !== "rejected")) {
        await this.repo.updateEdge(tx, userId, e.id, { reviewStatus: "rejected", cascadeFromConceptId: c.id, statusBeforeCascade: e.reviewStatus });
      }
      await tx.update(mergeSuggestions).set({ status: "dismissed", resolvedAt: new Date() }).where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.status, "open"), sql`(${mergeSuggestions.conceptId} = ${c.id} or ${mergeSuggestions.candidateId} = ${c.id})`));
      await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "rejected" });
    } else {
      if (c.reviewStatus !== "rejected") return;
      if (this.repo.activeConceptCount(state) >= LIMITS.maxConceptsPerSubject) throw new AppError("conflict", `A subject can hold up to ${LIMITS.maxConceptsPerSubject} concepts. Reject or merge some first.`);
      await this.repo.updateConcept(tx, userId, c.id, { reviewStatus: "proposed", reviewedAt: null });
      const fresh = await this.repo.state(tx, userId, subjectId);
      const adj = prerequisiteAdjacency(fresh.edges);
      for (const e of fresh.edges.filter((x) => x.cascadeFromConceptId === c.id)) {
        const other = e.fromConceptId === c.id ? e.toConceptId : e.fromConceptId;
        const otherOk = fresh.concepts.find((x) => x.id === other)?.reviewStatus !== "rejected";
        const back = (e.statusBeforeCascade ?? "proposed") as Status;
        const loops = e.relation === "prerequisite" && !!findPath(adj, e.toConceptId, e.fromConceptId);
        if (otherOk && !loops) {
          // A restored concept is back to "proposed", so a connection that was confirmed returns as proposed too.
          await this.repo.updateEdge(tx, userId, e.id, { reviewStatus: back === "confirmed" ? "proposed" : back, cascadeFromConceptId: null, statusBeforeCascade: null });
          if (e.relation === "prerequisite") adj.set(e.fromConceptId, [...(adj.get(e.fromConceptId) ?? []), e.toConceptId]);
        }
      }
      await this.repo.revision(tx, userId, subjectId, { conceptId: c.id, actor: "learner", action: "restored" });
    }
  }

  private async applyEdgeReview(tx: Tx, userId: string, subjectId: string, state: GraphState, edgeId: string, action: "confirm" | "reject" | "restore"): Promise<void> {
    const e = state.edges.find((x) => x.id === edgeId);
    if (!e) throw new AppError("not_found", "Connection not found.");
    const end = (id: string) => state.concepts.find((c) => c.id === id && !c.mergedIntoId);
    if (action === "confirm") {
      if (e.reviewStatus === "rejected") throw new AppError("conflict", "Restore this connection before accepting it.");
      if (e.reviewStatus === "confirmed") return;
      if (end(e.fromConceptId)?.reviewStatus !== "confirmed" || end(e.toConceptId)?.reviewStatus !== "confirmed") throw new AppError("validation_failed", "Accept both concepts first.");
      await this.repo.updateEdge(tx, userId, e.id, { reviewStatus: "confirmed", reviewedAt: new Date() });
      await this.repo.revision(tx, userId, subjectId, { edgeId, actor: "learner", action: "confirmed" });
    } else if (action === "reject") {
      if (e.origin === "learner") throw new AppError("validation_failed", "Delete your own connection instead of rejecting it.");
      if (e.reviewStatus === "rejected") return;
      await this.repo.updateEdge(tx, userId, e.id, { reviewStatus: "rejected", cascadeFromConceptId: null, statusBeforeCascade: null, reviewedAt: new Date() });
      await this.repo.revision(tx, userId, subjectId, { edgeId, actor: "learner", action: "rejected" });
    } else {
      if (e.reviewStatus !== "rejected") return;
      if (end(e.fromConceptId)?.reviewStatus === "rejected" || end(e.toConceptId)?.reviewStatus === "rejected" || !end(e.fromConceptId) || !end(e.toConceptId)) throw new AppError("conflict", "Restore its concepts first.");
      if (e.relation === "prerequisite") this.assertNoCycle(state, e.fromConceptId, e.toConceptId, e.id);
      await this.repo.updateEdge(tx, userId, e.id, { reviewStatus: "proposed", cascadeFromConceptId: null, statusBeforeCascade: null, reviewedAt: null });
      await this.repo.revision(tx, userId, subjectId, { edgeId, actor: "learner", action: "restored" });
    }
  }

  /** Refuses a prerequisite that would close a loop, showing the loop so the learner knows what to change. */
  private assertNoCycle(state: GraphState, fromId: string, toId: string, ignoreEdgeId?: string): void {
    const adj = prerequisiteAdjacency(state.edges.filter((e) => e.id !== ignoreEdgeId));
    const path = findPath(adj, toId, fromId);
    if (path) {
      const name = (id: string) => state.concepts.find((c) => c.id === id)?.name ?? "?";
      throw new AppError("conflict", `That would create a loop: ${[...path, toId].map(name).join(" → ")}. Remove or reject one of those connections first.`);
    }
  }

  private async doMerge(tx: Tx, userId: string, subjectId: string, loserId: string, survivorId: string, actor: "learner"): Promise<void> {
    if (loserId === survivorId) throw new AppError("validation_failed", "Choose a different concept to merge into.");
    const state = await this.repo.state(tx, userId, subjectId);
    const L = state.concepts.find((c) => c.id === loserId && !c.mergedIntoId);
    const S = state.concepts.find((c) => c.id === survivorId && !c.mergedIntoId);
    if (!L || !S) throw new AppError("not_found", "Concept not found.");
    if (L.reviewStatus === "rejected" || S.reviewStatus === "rejected") throw new AppError("conflict", "Restore a rejected concept before merging it.");

    const keyOf = (rel: string, a: string, b: string) => (rel === "related" ? `r:${[a, b].sort().join("|")}` : `p:${a}>${b}`);
    const touching = state.edges.filter((e) => e.fromConceptId === L.id || e.toConceptId === L.id);
    const keep = new Map(state.edges.filter((e) => !touching.includes(e)).map((e) => [keyOf(e.relation, e.fromConceptId, e.toConceptId), e]));
    for (const e of touching) {
      const from = e.fromConceptId === L.id ? S.id : e.fromConceptId;
      const to = e.toConceptId === L.id ? S.id : e.toConceptId;
      if (from === to) {
        await tx.delete(conceptEdges).where(eq(conceptEdges.id, e.id)); // a connection between the two being merged has no meaning any more
        continue;
      }
      const [f, t] = e.relation === "related" && from > to ? [to, from] : [from, to];
      const dup = keep.get(keyOf(e.relation, f, t));
      if (dup) {
        const patch: Parameters<GraphRepository["updateEdge"]>[3] = {};
        if (rank[e.reviewStatus as Status] > rank[dup.reviewStatus as Status]) { patch.reviewStatus = e.reviewStatus as Status; patch.reviewedAt = e.reviewedAt; }
        if (e.origin === "learner" && dup.origin === "ai") { patch.origin = "learner"; patch.basis = "learner"; if (!patch.reviewStatus && dup.reviewStatus === "proposed") patch.reviewStatus = "confirmed"; }
        if (Object.keys(patch).length) await this.repo.updateEdge(tx, userId, dup.id, patch);
        await this.moveEvidence(tx, userId, { edgeId: e.id }, { edgeId: dup.id });
        await tx.delete(conceptEdges).where(eq(conceptEdges.id, e.id));
      } else {
        await this.repo.updateEdge(tx, userId, e.id, { fromConceptId: f, toConceptId: t });
        keep.set(keyOf(e.relation, f, t), { ...e, fromConceptId: f, toConceptId: t });
      }
    }
    const after = await this.repo.state(tx, userId, subjectId);
    const loop = findCycle(prerequisiteAdjacency(after.edges));
    if (loop) {
      const name = (id: string) => after.concepts.find((c) => c.id === id)?.name ?? "?";
      throw new AppError("conflict", `Merging would create a prerequisite loop: ${loop.map(name).join(" → ")}. Nothing was changed.`);
    }
    await this.moveEvidence(tx, userId, { conceptId: L.id }, { conceptId: S.id });
    await tx.update(conceptAliases).set({ conceptId: S.id }).where(and(eq(conceptAliases.userId, userId), eq(conceptAliases.conceptId, L.id)));
    if (L.normalizedName !== S.normalizedName) await this.repo.addAliases(tx, userId, subjectId, S.id, [{ alias: L.name, source: "merge" }]);
    const locked = [...new Set([...S.lockedFields, ...L.lockedFields])];
    const lConfirmed = L.reviewStatus === "confirmed" || L.origin === "learner";
    await this.repo.updateConcept(tx, userId, S.id, { lockedFields: locked, ...(lConfirmed && S.reviewStatus === "proposed" ? { reviewStatus: "confirmed" as const, reviewedAt: new Date() } : {}) });
    await this.repo.updateConcept(tx, userId, L.id, { mergedIntoId: S.id });
    await tx.update(mergeSuggestions).set({ status: "merged", resolvedAt: new Date() }).where(and(eq(mergeSuggestions.userId, userId), eq(mergeSuggestions.status, "open"), inArray(mergeSuggestions.conceptId, [L.id, S.id]), inArray(mergeSuggestions.candidateId, [L.id, S.id])));
    await this.repo.revision(tx, userId, subjectId, { conceptId: S.id, actor, action: "merged", change: { from: L.id, fromName: L.name } });
  }

  /** Moves evidence between two targets, dropping any that the destination already has (same material and offsets). */
  private async moveEvidence(tx: Tx, userId: string, from: { conceptId?: string; edgeId?: string }, to: { conceptId?: string; edgeId?: string }): Promise<void> {
    const col = (t: { conceptId?: string; edgeId?: string }) => (t.conceptId ? eq(graphEvidence.conceptId, t.conceptId) : eq(graphEvidence.edgeId, t.edgeId!));
    const dest = await tx.select().from(graphEvidence).where(and(eq(graphEvidence.userId, userId), col(to)));
    const have = new Set(dest.map((d) => `${d.materialId}:${d.charStart}:${d.charEnd}`));
    const src = await tx.select().from(graphEvidence).where(and(eq(graphEvidence.userId, userId), col(from)));
    for (const r of src) {
      if (r.state !== "source_removed" && have.has(`${r.materialId}:${r.charStart}:${r.charEnd}`)) await tx.delete(graphEvidence).where(eq(graphEvidence.id, r.id));
      else await tx.update(graphEvidence).set(to.conceptId ? { conceptId: to.conceptId, edgeId: null } : { edgeId: to.edgeId, conceptId: null }).where(eq(graphEvidence.id, r.id));
    }
  }

  private async assertNameFree(tx: Tx, userId: string, subjectId: string, name: string, excludeId: string | null): Promise<void> {
    const norm = normalizeName(name);
    if (!norm) throw new AppError("validation_failed", "Give the concept a name made of letters or numbers.");
    const [c] = await tx.select().from(concepts).where(and(eq(concepts.userId, userId), eq(concepts.subjectId, subjectId), eq(concepts.normalizedName, norm), isNull(concepts.mergedIntoId), excludeId ? ne(concepts.id, excludeId) : undefined)).limit(1);
    if (c) throw new AppError("conflict", c.reviewStatus === "rejected" ? `You rejected a concept called "${c.name}" earlier. Restore it instead.` : `A concept named "${c.name}" already exists.`);
    const [a] = await tx.select().from(conceptAliases).where(and(eq(conceptAliases.userId, userId), eq(conceptAliases.subjectId, subjectId), eq(conceptAliases.normalizedAlias, norm))).limit(1);
    if (a) {
      if (a.source !== "ai" && a.conceptId !== excludeId) throw new AppError("conflict", `"${a.alias}" is an earlier name of another concept.`);
      await tx.delete(conceptAliases).where(eq(conceptAliases.id, a.id)); // a weak AI alias, or the concept's own old name: let the name be used
    }
  }

  private async subjectOfConcept(ctx: UserContext, id: string): Promise<string> {
    const s = await this.repo.subjectOfConcept(ctx, id);
    if (!s) throw new AppError("not_found", "Concept not found.");
    return s;
  }
  private async subjectOfEdge(ctx: UserContext, id: string): Promise<string> {
    const s = await this.repo.subjectOfEdge(ctx, id);
    if (!s) throw new AppError("not_found", "Connection not found.");
    return s;
  }
  private async mustConcept(tx: Tx, userId: string, id: string): Promise<ConceptRow> {
    const [c] = await tx.select().from(concepts).where(and(eq(concepts.userId, userId), eq(concepts.id, id))).limit(1);
    if (!c || c.mergedIntoId) throw new AppError("not_found", "Concept not found.");
    return c;
  }
  private async conceptDto(ctx: UserContext, subjectId: string, id: string): Promise<ConceptDto> {
    const g = await this.getGraph(ctx, subjectId);
    const c = g.concepts.find((x) => x.id === id);
    if (!c) throw new AppError("not_found", "Concept not found.");
    return c;
  }
  private async edgeDto(ctx: UserContext, subjectId: string, id: string): Promise<EdgeDto> {
    const g = await this.getGraph(ctx, subjectId);
    const e = g.edges.find((x) => x.id === id);
    if (!e) throw new AppError("not_found", "Connection not found.");
    return e;
  }
}

export function toRunDto(r: typeof extractionRuns.$inferSelect): RunDto {
  return {
    id: r.id, status: r.status as RunDto["status"], provider: r.provider, dataSource: r.dataSource as RunDto["dataSource"],
    canContinue: !r.resolved && (r.status === "partial" || (r.status === "failed" && (r.pending !== null || r.cursor !== null))), report: (r.report as RunReport | null) ?? null,
    errorMessage: r.errorMessage, createdAt: r.createdAt.toISOString(), finishedAt: iso(r.finishedAt),
  };
}
