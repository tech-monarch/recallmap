import type { GraphRepository } from "../modules/graph/repository";
import type { ConceptResolution, ConfirmedGraph, ConfirmedGraphReader } from "./ports";

/**
 * The real ConfirmedGraphReader: a read-only view over the B4 graph tables, through the existing GraphRepository.state(). It adds no
 * second copy of the graph and no write path. Proposed and rejected concepts, unconfirmed edges, and edges touching an unconfirmed
 * concept never appear (the same rule the B5 companion applies).
 */
export class GraphRepositoryConfirmedReader implements ConfirmedGraphReader {
  constructor(private readonly repo: GraphRepository) {}

  async getConfirmedGraph(q: { userId: string; subjectId: string }): Promise<ConfirmedGraph> {
    const s = await this.repo.state(this.repo.db, q.userId, q.subjectId);
    const live = s.concepts.filter((c) => !c.mergedIntoId);
    const confirmed = live.filter((c) => c.reviewStatus === "confirmed");
    const ids = new Set(confirmed.map((c) => c.id));
    return {
      subjectId: q.subjectId,
      concepts: confirmed.map((c) => ({ id: c.id, name: c.name, summary: c.summary, topic: c.topic, origin: c.origin as "ai" | "learner" })),
      edges: s.edges
        .filter((e) => e.reviewStatus === "confirmed" && ids.has(e.fromConceptId) && ids.has(e.toConceptId))
        .map((e) => ({ id: e.id, fromConceptId: e.fromConceptId, toConceptId: e.toConceptId, relation: e.relation as "prerequisite" | "related" })),
      proposedCount: live.filter((c) => c.reviewStatus === "proposed").length,
    };
  }

  async resolveConcepts(q: { userId: string; subjectId: string; conceptIds: string[] }): Promise<ConceptResolution[]> {
    const s = await this.repo.state(this.repo.db, q.userId, q.subjectId);
    const byId = new Map(s.concepts.map((c) => [c.id, c]));
    return q.conceptIds.map((requestedId) => {
      let c = byId.get(requestedId);
      if (!c) return { requestedId, status: "deleted" as const, resolvedId: null };
      let hops = 0;
      let merged = false;
      while (c.mergedIntoId && hops++ < 10) {
        merged = true;
        const next = byId.get(c.mergedIntoId);
        if (!next) return { requestedId, status: "deleted" as const, resolvedId: null };
        c = next;
      }
      const status = c.reviewStatus as "confirmed" | "proposed" | "rejected";
      return { requestedId, status: merged && status === "confirmed" ? ("merged" as const) : status, resolvedId: c.id };
    });
  }
}
