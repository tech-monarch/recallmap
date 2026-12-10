import type { LearnerConceptStateDto } from "../../../contracts/learning/learner-state";
import type { Db } from "../../db/client";
import type { GraphRepository } from "../graph/repository";
import type { Logger } from "../../platform/logger";
import type { LearnerStateReader, PortRegistry } from "../../ports/ports";
import { deriveConceptState } from "./derive";
import type { LearnerStateEngine } from "./engine";
import { explainDerivation } from "./explain";
import type { LearnerIntelligenceRepository } from "./repository";
import { toStateDto } from "./repository";

/**
 * The real LearnerStateReader (B7 provides, B8 and B9 consume). TOTAL over the subject's confirmed concepts: a concept with no row is
 * returned as not_assessed, never omitted. It is a pure read of the stored states (it never recomputes, so a consumer reading inside
 * its own event handler cannot trigger a cycle); freshness comes from the events and from the B7 endpoints' reconcile.
 * Revision status is filled from B9's port when it exists and is null when it does not.
 */
export class LearnerStateProvider implements LearnerStateReader {
  constructor(private readonly d: { db: Db; ports: PortRegistry; repo: LearnerIntelligenceRepository; engine: LearnerStateEngine; graphRepo: GraphRepository; logger: Logger }) {}

  private async revisions(userId: string, subjectId: string): Promise<Map<string, NonNullable<LearnerConceptStateDto["revision"]>> | null> {
    if (!this.d.ports.has("revisionStatus")) return null;
    try {
      const rows = await this.d.ports.require("revisionStatus").getSubjectRevisions({ userId, subjectId });
      return new Map(rows.map((r) => [r.conceptId, { status: r.status, dueAt: r.dueAt, overdueDays: r.overdueDays }]));
    } catch (err) {
      this.d.logger.warn("revision status unavailable for the learner-state label", { code: (err as { code?: string }).code ?? "unknown" });
      return null;
    }
  }

  async getSubjectStates(q: { userId: string; subjectId: string }): Promise<LearnerConceptStateDto[]> {
    const graph = await this.d.ports.require("confirmedGraph").getConfirmedGraph(q);
    if (!graph.concepts.length) return [];
    const [policy, rows, revisions] = await Promise.all([this.d.engine.activePolicy(), this.d.repo.statesForSubject(this.d.db, q.userId, q.subjectId), this.revisions(q.userId, q.subjectId)]);
    const byId = new Map(rows.map((r) => [r.conceptId, r]));
    const empty = deriveConceptState([], policy.config);
    const now = new Date().toISOString();
    return graph.concepts
      .map((c) => {
        const revision = revisions ? (revisions.get(c.id) ?? { status: "not_scheduled" as const, dueAt: null, overdueDays: 0 }) : null;
        const row = byId.get(c.id);
        if (row) return { ...toStateDto(row, revision), conceptName: c.name };
        return {
          subjectId: q.subjectId, conceptId: c.id, conceptName: c.name, state: "not_assessed" as const, policyVersion: policy.version, derivation: empty.derivation,
          explanation: explainDerivation(empty, policy.config), flags: { conflictingEvidence: false }, observedAnswers: 0, lastEvidenceAt: null, computedAt: now, revision,
        };
      })
      .sort((a, b) => a.conceptName.localeCompare(b.conceptName) || a.conceptId.localeCompare(b.conceptId));
  }

  async getConceptState(q: { userId: string; conceptId: string }): Promise<LearnerConceptStateDto | null> {
    const subjectId = await this.d.graphRepo.subjectOfConcept({ requestId: "req_b7reader", userId: q.userId }, q.conceptId);
    if (!subjectId) return null;
    const states = await this.getSubjectStates({ userId: q.userId, subjectId });
    const direct = states.find((s) => s.conceptId === q.conceptId);
    if (direct) return direct;
    const [res] = await this.d.ports.require("confirmedGraph").resolveConcepts({ userId: q.userId, subjectId, conceptIds: [q.conceptId] });
    return res?.resolvedId ? (states.find((s) => s.conceptId === res.resolvedId) ?? null) : null;
  }
}
