import { assessmentEvidenceSchema, type AssessmentEvidence, type Difficulty, type Observation, type QuestionFormat } from "../../contracts/learning/evidence";
import type { AssessmentKind, KnowledgeState } from "../../contracts/learning/common";
import type { ConfirmedGraph } from "../../server/ports/ports";

/**
 * TEST FIXTURES for the learning phases. MOCK/SYNTHETIC DATA ONLY: nothing here is, or may be mixed with, a real learner's data.
 * Importable only from tests and from src/testing/ (a structural test refuses any other importer).
 */
export const uid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

export const FX = {
  userA: uid(1),
  userB: uid(2),
  subject: uid(10),
  subjectB: uid(11),
  concept: { table: uid(101), primaryKey: uid(102), foreignKey: uid(103), join: uid(104), index: uid(105), normalisation: uid(106), transaction: uid(107) },
  /** A concept that was merged into primaryKey, to test merge handling. */
  mergedAway: uid(108),
  /** A concept id that no longer exists, to test deletion handling. */
  deleted: uid(109),
} as const;

const name = (id: string) => Object.entries(FX.concept).find(([, v]) => v === id)?.[0] ?? "concept";
const NAMES: Record<string, string> = { table: "Table", primaryKey: "Primary key", foreignKey: "Foreign key", join: "Join", index: "Index", normalisation: "Normalisation", transaction: "Transaction" };

/** A small confirmed graph. Edges: from is a prerequisite OF to. Transaction is connected to nothing. */
export const FIXTURE_GRAPH: ConfirmedGraph = {
  subjectId: FX.subject,
  proposedCount: 2,
  concepts: Object.values(FX.concept).map((id) => ({ id, name: NAMES[name(id)], summary: `${NAMES[name(id)]} (fixture).`, topic: id === FX.concept.transaction ? "Concurrency" : "Relational model", origin: "learner" as const })),
  edges: [
    { id: uid(201), fromConceptId: FX.concept.table, toConceptId: FX.concept.primaryKey, relation: "prerequisite" },
    { id: uid(202), fromConceptId: FX.concept.primaryKey, toConceptId: FX.concept.foreignKey, relation: "prerequisite" },
    { id: uid(203), fromConceptId: FX.concept.foreignKey, toConceptId: FX.concept.join, relation: "prerequisite" },
    { id: uid(204), fromConceptId: FX.concept.primaryKey, toConceptId: FX.concept.index, relation: "prerequisite" },
    { id: uid(205), fromConceptId: FX.concept.foreignKey, toConceptId: FX.concept.normalisation, relation: "prerequisite" },
  ],
};

/** Builds valid evidence with sensible defaults. Every call returns a fresh, strictly increasing seq unless one is given. */
export class EvidenceBuilder {
  private seq = 0;
  private n = 1000;
  constructor(private readonly base: { userId?: string; subjectId?: string; at?: Date } = {}) {}

  one(o: {
    conceptId: string; sitting: number; ok: boolean | "partial"; format?: QuestionFormat; difficulty?: Difficulty; question?: number; presentation?: number;
    context?: AssessmentKind; method?: "deterministic" | "ai_rubric"; confidence?: number; excluded?: boolean; seq?: number; score?: number;
  }): AssessmentEvidence {
    const i = ++this.n;
    const seq = o.seq ?? ++this.seq;
    this.seq = Math.max(this.seq, seq);
    const observation: Observation = o.ok === true ? "correct" : o.ok === "partial" ? "partial" : "incorrect";
    const format = o.format ?? "multiple_choice";
    const at = new Date((this.base.at ?? new Date("2026-12-01T09:00:00Z")).getTime() + seq * 60_000).toISOString();
    return assessmentEvidenceSchema.parse({
      id: uid(10_000 + i), seq, userId: this.base.userId ?? FX.userA, subjectId: this.base.subjectId ?? FX.subject, conceptId: o.conceptId,
      attemptId: uid(20_000 + o.sitting), assessmentId: uid(30_000 + o.sitting), answerId: uid(40_000 + i), questionId: uid(50_000 + (o.question ?? i)), questionVersionId: uid(60_000 + (o.question ?? i)),
      observation, score: o.score ?? (observation === "correct" ? 1 : observation === "partial" ? 0.5 : 0), format, gradingMethod: o.method ?? "deterministic",
      gradingConfidence: (o.method ?? "deterministic") === "deterministic" ? 1 : (o.confidence ?? 0.9), difficulty: o.difficulty ?? "medium", presentationNumber: o.presentation ?? 1, context: o.context ?? "practice",
      response: format === "true_false" ? { kind: "boolean", value: o.ok === true } : format === "short_answer" ? { kind: "text", text: "answer" } : { kind: "option", optionKey: o.ok === true ? "a" : "c" },
      provenance: { origin: "rule_based", sourceGrounded: true, generatorVersion: "fixture-1" }, observedAt: at,
      exclusion: o.excluded ? { reason: "question_flagged", at } : null,
    });
  }

  /** `count` distinct questions in one sitting, all with the same result and format. */
  run(conceptId: string, sitting: number, count: number, ok: boolean | "partial" = true, format: QuestionFormat = "multiple_choice"): AssessmentEvidence[] {
    return Array.from({ length: count }, () => this.one({ conceptId, sitting, ok, format }));
  }
}

export type PolicyScenario = { id: string; description: string; evidence: AssessmentEvidence[]; conceptId: string; /** Expected under the v1 DRAFT policy (docs/architecture/LEARNER_STATE_POLICY.md, Choice A, sessions_demo = 2). */ expectedState: KnowledgeState };

/** Scenarios named after the LS-xx cases of the learner-state policy, built from the shared evidence contract. For B7's engine tests. */
export function policyScenarios(): PolicyScenario[] {
  const C = FX.concept.primaryKey;
  const mk = (id: string, description: string, expectedState: KnowledgeState, build: (b: EvidenceBuilder) => AssessmentEvidence[]): PolicyScenario => ({ id, description, conceptId: C, expectedState, evidence: build(new EvidenceBuilder()) });
  return [
    mk("LS-01", "no answers", "not_assessed", () => []),
    mk("LS-02", "one wrong answer is never a gap", "not_assessed", (b) => b.run(C, 1, 1, false)),
    mk("LS-03", "two multiple-choice correct (n=2, W=1.2)", "not_assessed", (b) => b.run(C, 1, 2)),
    mk("LS-04", "three multiple-choice correct in one sitting stays partial (W=1.8)", "partial", (b) => b.run(C, 1, 3)),
    mk("LS-05", "four multiple-choice correct across two sittings is demonstrated (W=2.4)", "demonstrated", (b) => [...b.run(C, 1, 2), ...b.run(C, 2, 2)]),
    mk("LS-06", "three multiple-choice, one correct, one sitting is partial (needs two sittings for a gap)", "partial", (b) => [b.one({ conceptId: C, sitting: 1, ok: true }), ...b.run(C, 1, 2, false)]),
    mk("LS-07", "three multiple-choice, one correct, across two sittings is a suspected gap", "suspected_gap", (b) => [b.one({ conceptId: C, sitting: 1, ok: true }), b.one({ conceptId: C, sitting: 1, ok: false }), b.one({ conceptId: C, sitting: 2, ok: false })]),
    mk("LS-08", "four multiple-choice, two correct (S=0.5) is partial", "partial", (b) => [...b.run(C, 1, 1, true), ...b.run(C, 1, 1, false), ...b.run(C, 2, 1, true), ...b.run(C, 2, 1, false)]),
    mk("LS-11", "the same multiple-choice question answered correctly three times is one question: not assessed", "not_assessed", (b) => [1, 2, 3].map((p) => b.one({ conceptId: C, sitting: p, ok: true, question: 1, presentation: p }))),
    mk("LS-12", "three true/false correct (W=1.2) is not assessed", "not_assessed", (b) => b.run(C, 1, 3, true, "true_false")),
    mk("LS-13", "three true/false and one deterministic short answer, one sitting (W=2.2) is partial", "partial", (b) => [...b.run(C, 1, 3, true, "true_false"), b.one({ conceptId: C, sitting: 1, ok: true, format: "short_answer" })]),
    mk("LS-14", "an excluded (flagged-question) answer does not count: two valid correct answers remain", "not_assessed", (b) => [...b.run(C, 1, 2), b.one({ conceptId: C, sitting: 2, ok: true, excluded: true }), b.one({ conceptId: C, sitting: 2, ok: true, excluded: true })]),
    mk("LS-17", "ten answers, the first two wrong, the last eight correct across two sittings: only the last eight count", "demonstrated", (b) => [...b.run(C, 1, 2, false), ...b.run(C, 2, 4, true), ...b.run(C, 3, 4, true)]),
  ];
}

/** Retention-check evidence for B9: a concept recalled, a concept forgotten, in review sittings. */
export function retentionScenario() {
  const b = new EvidenceBuilder();
  const recalled = b.run(FX.concept.primaryKey, 5, 3, true).map((e) => ({ ...e, context: "retention_check" as const }));
  const forgot = b.run(FX.concept.join, 5, 3, false).map((e) => ({ ...e, context: "retention_check" as const }));
  return { recalled, forgot, all: [...recalled, ...forgot] };
}
