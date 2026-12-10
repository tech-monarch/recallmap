import { z } from "zod";
import type { AssessmentEvidence, EvidenceCount, EvidenceListQuery } from "../../contracts/learning/evidence";
import type { AssessmentKind, KnowledgeState } from "../../contracts/learning/common";
import type { LearnerConceptStateDto } from "../../contracts/learning/learner-state";
import type { RevisionStatusRow } from "../../contracts/learning/retention";
import { AppError } from "../platform/errors";

/**
 * PORTS: the only way one phase reads another's data. OWNER: central (frozen during parallel work). A port is an interface that the
 * PROVIDER phase implements and CONSUMER phases call; during parallel work a consumer is developed and tested against the Mock* class in
 * src/testing/learning/, which implements the same interface and returns data valid under the same zod contract. No phase imports another
 * phase's modules. Every call is scoped by userId: an implementation must never return another learner's data.
 */

/** B6 provides. B7 and B9 consume. */
export interface EvidenceReader {
  /** Evidence for these concepts, oldest first by seq (the newest `limit` rows). Excluded evidence only when asked. */
  listForConcepts(q: EvidenceListQuery): Promise<AssessmentEvidence[]>;
  /** Evidence with seq greater than afterSeq, oldest first. nextCursor is the highest seq returned, or null when there is nothing new. */
  listSince(q: { userId: string; subjectId: string; afterSeq: number; limit: number; includeExcluded?: boolean }): Promise<{ items: AssessmentEvidence[]; nextCursor: number | null }>;
  /** Per concept, how much has been observed (excluded evidence not counted). Concepts with no evidence are absent. */
  countsBySubject(q: { userId: string; subjectId: string }): Promise<EvidenceCount[]>;
}

export const composeAssessmentInputSchema = z.object({
  userId: z.string().uuid(),
  subjectId: z.string().uuid(),
  conceptIds: z.array(z.string().uuid()).min(1).max(40),
  kind: z.enum(["practice", "check", "follow_up", "retention_check"]),
  /** Number of questions, at most 20. */
  size: z.number().int().min(1).max(20).default(8),
  /** Who asked: the learner on the practice page, a B8 recommendation, or a B9 review session. A soft reference (no foreign key). */
  origin: z.object({ type: z.enum(["learner", "recommendation", "review_session"]), id: z.string().uuid().optional() }).default({ type: "learner" }),
});
export type ComposeAssessmentInput = z.input<typeof composeAssessmentInputSchema>;
export type ComposeAssessmentResult = {
  assessmentId: string;
  /** The in-progress attempt that was created, so the caller can send the learner straight to it. */
  attemptId: string;
  questionCount: number;
  /** Requested concepts that could not be covered, and why. Never silently dropped. */
  skipped: Array<{ conceptId: string; reason: "concept_not_confirmed" | "no_validated_questions" }>;
  kind: AssessmentKind;
};

/**
 * B6 provides. B9 consumes (review sessions are B6 assessments of kind retention_check). B8 links to the practice page instead of calling it.
 * FAILURE (clarified by CCR-B6-1, no shape change): when nothing at all can be asked, compose THROWS AppError validation_failed with
 * details { reason: "concept_not_confirmed" | "no_validated_questions", skipped } and stores nothing. It never returns an empty assessment.
 * When at least one concept can be asked, it returns and lists the others in `skipped`.
 */
export interface AssessmentComposer {
  compose(input: ComposeAssessmentInput): Promise<ComposeAssessmentResult>;
}

/** B7 provides. B8 and B9 consume. Total over the subject's CONFIRMED concepts: a concept with no evidence is returned as not_assessed, never omitted. */
export interface LearnerStateReader {
  getSubjectStates(q: { userId: string; subjectId: string }): Promise<LearnerConceptStateDto[]>;
  getConceptState(q: { userId: string; conceptId: string }): Promise<LearnerConceptStateDto | null>;
}
export type { KnowledgeState };

/** B9 provides. B7 (label) and B8 (rule R4) consume. A concept with no row is not_scheduled. */
export interface RevisionStatusReader {
  getSubjectRevisions(q: { userId: string; subjectId: string; now?: Date }): Promise<RevisionStatusRow[]>;
  /** Concepts due at `now`, most overdue first. */
  getDue(q: { userId: string; subjectId?: string; now?: Date; limit?: number }): Promise<RevisionStatusRow[]>;
}

export type ConfirmedConcept = { id: string; name: string; summary: string; topic: string | null; origin: "ai" | "learner" };
/** from is a prerequisite OF to (the B4 meaning). Only edges that are confirmed and whose two ends are both confirmed concepts appear. */
export type ConfirmedEdge = { id: string; fromConceptId: string; toConceptId: string; relation: "prerequisite" | "related" };
export type ConfirmedGraph = { subjectId: string; concepts: ConfirmedConcept[]; edges: ConfirmedEdge[]; proposedCount: number };
export type ConceptResolution = { requestedId: string; status: "confirmed" | "proposed" | "rejected" | "merged" | "deleted"; /** The live concept to use: itself, the survivor of a merge, or null when deleted. */ resolvedId: string | null };

/** Kit provides (a real adapter over the B4 graph tables). B6, B7, B8, B9 consume. Reads only. */
export interface ConfirmedGraphReader {
  getConfirmedGraph(q: { userId: string; subjectId: string }): Promise<ConfirmedGraph>;
  /** Follows merges; reports deleted and unconfirmed concepts honestly. Evidence for a concept that resolves to null stays out of progress. */
  resolveConcepts(q: { userId: string; subjectId: string; conceptIds: string[] }): Promise<ConceptResolution[]>;
}

export type PortMap = {
  evidence: EvidenceReader;
  assessmentComposer: AssessmentComposer;
  learnerState: LearnerStateReader;
  revisionStatus: RevisionStatusReader;
  confirmedGraph: ConfirmedGraphReader;
};
export type PortName = keyof PortMap;

export class PortUnavailableError extends AppError {
  constructor(readonly port: PortName) {
    super("not_configured", `The ${port} service is not available in this build yet.`, { details: { reason: "port_unavailable", port } });
  }
}

/**
 * Late-bound registry so phases that depend on each other (B7 reads B9's revision status while B9 reads B7's state) never import each
 * other. Providers register at composition; consumers call require() at the moment of use. Mocks are refused unless the registry was
 * created with allowMocks, which only test code does: a running application cannot be handed a mock.
 */
export class PortRegistry {
  private readonly impls: Partial<PortMap> = {};
  constructor(private readonly opts: { allowMocks?: boolean } = {}) {}

  provide<K extends PortName>(name: K, impl: PortMap[K]): void {
    if ((impl as { isMock?: boolean }).isMock && !this.opts.allowMocks) throw new Error(`Refusing to register a mock for the ${name} port outside tests.`);
    if (this.impls[name]) throw new Error(`The ${name} port already has a provider.`);
    this.impls[name] = impl;
  }
  has(name: PortName): boolean {
    return Boolean(this.impls[name]);
  }
  require<K extends PortName>(name: K): PortMap[K] {
    const impl = this.impls[name];
    if (!impl) throw new PortUnavailableError(name);
    return impl as PortMap[K];
  }
  describe(): Record<PortName, "real" | "mock" | "missing"> {
    const out = {} as Record<PortName, "real" | "mock" | "missing">;
    for (const n of ["evidence", "assessmentComposer", "learnerState", "revisionStatus", "confirmedGraph"] as PortName[]) out[n] = !this.impls[n] ? "missing" : (this.impls[n] as { isMock?: boolean }).isMock ? "mock" : "real";
    return out;
  }
}
