import { assessmentEvidenceSchema, evidenceListQuerySchema, type AssessmentEvidence, type EvidenceCount, type EvidenceListQuery } from "../../contracts/learning/evidence";
import { learnerConceptStateSchema, type LearnerConceptStateDto } from "../../contracts/learning/learner-state";
import { revisionStatusRowSchema, type RevisionStatusRow } from "../../contracts/learning/retention";
import type { KnowledgeState } from "../../contracts/learning/common";
import { AppError } from "../../server/platform/errors";
import { composeAssessmentInputSchema, PortRegistry, type AssessmentComposer, type ComposeAssessmentInput, type ComposeAssessmentResult, type ConceptResolution, type ConfirmedGraph, type ConfirmedGraphReader, type EvidenceReader, type LearnerStateReader, type RevisionStatusReader } from "../../server/ports/ports";
import { FIXTURE_GRAPH, FX, uid } from "./fixtures";

/**
 * MOCK PORT PROVIDERS. Each implements the real port interface and validates its data against the real zod contract on construction, so a
 * mock cannot drift from the contract. They are labelled (isMock = true) and the application's PortRegistry refuses them: a running
 * application can never be handed one. Replace with the real provider at integration by registering it instead; no consumer changes.
 */
const MOCK = { isMock: true as const };

/** Mock of B6's EvidenceReader. Filters by learner, subject and concept like the real one must, hides excluded evidence unless asked. */
export class MockEvidenceProvider implements EvidenceReader {
  readonly isMock = MOCK.isMock;
  private readonly items: AssessmentEvidence[];
  constructor(items: AssessmentEvidence[]) {
    this.items = items.map((i) => assessmentEvidenceSchema.parse(i)).sort((a, b) => a.seq - b.seq);
  }
  private visible(userId: string, subjectId: string, includeExcluded?: boolean) {
    return this.items.filter((e) => e.userId === userId && e.subjectId === subjectId && (includeExcluded || !e.exclusion));
  }
  async listForConcepts(q: EvidenceListQuery): Promise<AssessmentEvidence[]> {
    const p = evidenceListQuerySchema.parse(q);
    const ids = new Set(p.conceptIds);
    return this.visible(p.userId, p.subjectId, p.includeExcluded).filter((e) => ids.has(e.conceptId)).slice(-p.limit);
  }
  async listSince(q: { userId: string; subjectId: string; afterSeq: number; limit: number; includeExcluded?: boolean }) {
    const items = this.visible(q.userId, q.subjectId, q.includeExcluded).filter((e) => e.seq > q.afterSeq).slice(0, q.limit);
    return { items, nextCursor: items.length ? items[items.length - 1].seq : null };
  }
  async countsBySubject(q: { userId: string; subjectId: string }): Promise<EvidenceCount[]> {
    const by = new Map<string, AssessmentEvidence[]>();
    for (const e of this.visible(q.userId, q.subjectId)) by.set(e.conceptId, [...(by.get(e.conceptId) ?? []), e]);
    return [...by].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([conceptId, es]) => ({ conceptId, observed: es.length, distinctQuestions: new Set(es.map((e) => e.questionId)).size, sittings: new Set(es.map((e) => e.attemptId)).size, lastObservedAt: es[es.length - 1].observedAt }));
  }
}

/**
 * Mock of B6's AssessmentComposer. Records every call. `uncovered` concept ids get skipped with no_validated_questions; `unconfirmed` ones with
 * concept_not_confirmed. LIKE THE REAL COMPOSER (CCR-B6-1) it FAILS when nothing at all can be asked, and stores nothing: it throws
 * AppError validation_failed with details.reason = concept_not_confirmed (no requested concept is confirmed) or no_validated_questions
 * (some are confirmed but none has questions), and details.skipped. It never returns an empty assessment.
 */
export class MockAssessmentComposer implements AssessmentComposer {
  readonly isMock = MOCK.isMock;
  readonly calls: ComposeAssessmentInput[] = [];
  private n = 0;
  constructor(private readonly o: { uncovered?: string[]; unconfirmed?: string[] } = {}) {}
  async compose(input: ComposeAssessmentInput): Promise<ComposeAssessmentResult> {
    const p = composeAssessmentInputSchema.parse(input);
    this.calls.push(input);
    const skipped: ComposeAssessmentResult["skipped"] = [];
    const covered = p.conceptIds.filter((id) => {
      if (this.o.unconfirmed?.includes(id)) return skipped.push({ conceptId: id, reason: "concept_not_confirmed" }), false;
      if (this.o.uncovered?.includes(id)) return skipped.push({ conceptId: id, reason: "no_validated_questions" }), false;
      return true;
    });
    if (!covered.length) {
      const reason = skipped.every((x) => x.reason === "concept_not_confirmed") ? "concept_not_confirmed" : "no_validated_questions";
      throw new AppError("validation_failed", "No questions can be asked about these concepts yet.", { details: { reason, skipped } });
    }
    this.n++;
    return { assessmentId: uid(70_000 + this.n), attemptId: uid(80_000 + this.n), questionCount: Math.min(p.size, covered.length * 3), skipped, kind: p.kind };
  }
}

/** A stub derivation for fixtures. B7's real derivations carry real items; consumers must not read the stub's numbers as meaningful. */
const stubDerivation = (state: KnowledgeState) => ({ rule: state === "not_assessed" ? ("insufficient_evidence" as const) : state === "demonstrated" ? ("demonstrated" as const) : state === "suspected_gap" ? ("suspected_gap" as const) : ("partial" as const), items: [], W: 0, S: null, n: 0, sittings: 0, thresholdsHash: "mockmockmockmock" });

export function stateDto(conceptId: string, state: KnowledgeState, o: { subjectId?: string; name?: string; observed?: number; conflicting?: boolean; revision?: LearnerConceptStateDto["revision"] } = {}): LearnerConceptStateDto {
  return learnerConceptStateSchema.parse({
    subjectId: o.subjectId ?? FX.subject, conceptId, conceptName: o.name ?? FIXTURE_GRAPH.concepts.find((c) => c.id === conceptId)?.name ?? "Concept", state, policyVersion: 1,
    derivation: stubDerivation(state), explanation: [state === "not_assessed" ? "Not enough evidence yet." : `Mock state: ${state}.`], flags: { conflictingEvidence: o.conflicting ?? false },
    observedAnswers: o.observed ?? (state === "not_assessed" ? 0 : 4), lastEvidenceAt: state === "not_assessed" ? null : "2026-12-01T10:00:00.000Z", computedAt: "2026-12-02T00:00:00.000Z", revision: o.revision ?? null,
  });
}

/** Mock of B7's LearnerStateReader. TOTAL over the graph's confirmed concepts: concepts not listed in `states` are not_assessed, never omitted. */
export class MockLearnerStateProvider implements LearnerStateReader {
  readonly isMock = MOCK.isMock;
  constructor(private readonly o: { graph?: ConfirmedGraph; userId?: string; states?: Partial<Record<string, KnowledgeState>>; revisions?: Record<string, LearnerConceptStateDto["revision"]>; conflicting?: string[] } = {}) {}
  private all(subjectId: string): LearnerConceptStateDto[] {
    const g = this.o.graph ?? FIXTURE_GRAPH;
    if (g.subjectId !== subjectId) return [];
    return g.concepts.map((c) => stateDto(c.id, this.o.states?.[c.id] ?? "not_assessed", { subjectId, name: c.name, conflicting: this.o.conflicting?.includes(c.id), revision: this.o.revisions?.[c.id] ?? null }));
  }
  async getSubjectStates(q: { userId: string; subjectId: string }) {
    return (this.o.userId ?? FX.userA) === q.userId ? this.all(q.subjectId) : [];
  }
  async getConceptState(q: { userId: string; conceptId: string }) {
    if ((this.o.userId ?? FX.userA) !== q.userId) return null;
    return this.all((this.o.graph ?? FIXTURE_GRAPH).subjectId).find((s) => s.conceptId === q.conceptId) ?? null;
  }
}

/** Mock of B9's RevisionStatusReader. A concept with no row is not_scheduled (the real provider returns the same). */
export class MockRevisionStatusProvider implements RevisionStatusReader {
  readonly isMock = MOCK.isMock;
  private readonly rows: RevisionStatusRow[];
  constructor(rows: RevisionStatusRow[] = [], private readonly userId: string = FX.userA) {
    this.rows = rows.map((r) => revisionStatusRowSchema.parse(r));
  }
  async getSubjectRevisions(q: { userId: string; subjectId: string }) {
    return q.userId === this.userId ? this.rows.filter((r) => r.subjectId === q.subjectId) : [];
  }
  async getDue(q: { userId: string; subjectId?: string; limit?: number }) {
    if (q.userId !== this.userId) return [];
    return this.rows.filter((r) => r.status === "due" && (!q.subjectId || r.subjectId === q.subjectId)).sort((a, b) => b.overdueDays - a.overdueDays).slice(0, q.limit ?? 50);
  }
}
export const revisionRow = (conceptId: string, status: RevisionStatusRow["status"], o: Partial<RevisionStatusRow> = {}): RevisionStatusRow =>
  revisionStatusRowSchema.parse({ subjectId: FX.subject, conceptId, status, dueAt: status === "not_scheduled" ? null : "2026-12-03T00:00:00.000Z", lastReviewedAt: null, rung: 0, intervalDays: 1, lapses: 0, overdueDays: status === "due" ? 1 : 0, ...o });

/** Mock of the kit's ConfirmedGraphReader over an in-memory graph. `merged` maps an old concept id to its survivor; unknown ids are deleted. */
export class MockConfirmedGraphReader implements ConfirmedGraphReader {
  readonly isMock = MOCK.isMock;
  constructor(private readonly graph: ConfirmedGraph = FIXTURE_GRAPH, private readonly merged: Record<string, string> = { [FX.mergedAway]: FX.concept.primaryKey }) {}
  async getConfirmedGraph(q: { userId: string; subjectId: string }): Promise<ConfirmedGraph> {
    return q.subjectId === this.graph.subjectId ? this.graph : { subjectId: q.subjectId, concepts: [], edges: [], proposedCount: 0 };
  }
  async resolveConcepts(q: { userId: string; subjectId: string; conceptIds: string[] }): Promise<ConceptResolution[]> {
    const live = new Set(this.graph.concepts.map((c) => c.id));
    return q.conceptIds.map((requestedId) => {
      if (live.has(requestedId)) return { requestedId, status: "confirmed" as const, resolvedId: requestedId };
      const to = this.merged[requestedId];
      return to && live.has(to) ? { requestedId, status: "merged" as const, resolvedId: to } : { requestedId, status: "deleted" as const, resolvedId: null };
    });
  }
}

/** A registry with all five ports mocked. For unit tests of one phase; override any port with the real thing under test. */
export function createMockPortRegistry(o: { evidence?: AssessmentEvidence[]; states?: ConstructorParameters<typeof MockLearnerStateProvider>[0]; revisions?: RevisionStatusRow[] } = {}): PortRegistry {
  const r = new PortRegistry({ allowMocks: true });
  r.provide("evidence", new MockEvidenceProvider(o.evidence ?? []));
  r.provide("assessmentComposer", new MockAssessmentComposer());
  r.provide("learnerState", new MockLearnerStateProvider(o.states));
  r.provide("revisionStatus", new MockRevisionStatusProvider(o.revisions));
  r.provide("confirmedGraph", new MockConfirmedGraphReader());
  return r;
}
