import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { PATTERN_KINDS } from "../../../contracts/learner-intelligence";

/**
 * PURE detection of OBSERVED patterns of confusion (B7 spec 9.11). Deterministic and based only on graded evidence; it is not AI and
 * it is not a diagnosis. A pattern affects no learner state. All evidence handed in is attributed to one concept (the survivor of any merge).
 */
export type PatternKind = (typeof PATTERN_KINDS)[number];
export type PatternCandidate = {
  key: string;
  kind: PatternKind;
  conceptId: string;
  relatedConceptId: string | null;
  questionId: string | null;
  occurrences: number;
  sittings: number;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Newest first, at most 10. */
  evidenceIds: string[];
  status: "active" | "resolved";
};

export const MAX_PATTERN_EVIDENCE = 10;
const seqOrder = (a: AssessmentEvidence, b: AssessmentEvidence) => a.seq - b.seq;

function summarise(rows: AssessmentEvidence[]) {
  const ordered = [...rows].sort(seqOrder);
  return {
    occurrences: ordered.length,
    sittings: new Set(ordered.map((r) => r.attemptId)).size,
    firstSeenAt: ordered[0].observedAt,
    lastSeenAt: ordered[ordered.length - 1].observedAt,
    evidenceIds: ordered.slice(-MAX_PATTERN_EVIDENCE).reverse().map((r) => r.id),
    lastSeq: ordered[ordered.length - 1].seq,
  };
}

export function detectPatterns(evidence: readonly AssessmentEvidence[], conceptId: string): PatternCandidate[] {
  const live = [...evidence].filter((e) => !e.exclusion).sort(seqOrder);
  const out: PatternCandidate[] = [];

  // repeated_wrong_question: the same question answered incorrectly in at least 2 distinct sittings.
  const byQuestion = new Map<string, AssessmentEvidence[]>();
  for (const e of live) byQuestion.set(e.questionId, [...(byQuestion.get(e.questionId) ?? []), e]);
  for (const [questionId, rows] of byQuestion) {
    const wrong = rows.filter((r) => r.observation === "incorrect");
    if (new Set(wrong.map((r) => r.attemptId)).size < 2) continue;
    const s = summarise(wrong);
    const resolved = rows.some((r) => r.seq > s.lastSeq && r.observation === "correct");
    out.push({ key: `rwq:${conceptId}:${questionId}`, kind: "repeated_wrong_question", conceptId, relatedConceptId: null, questionId, occurrences: s.occurrences, sittings: s.sittings, firstSeenAt: s.firstSeenAt, lastSeenAt: s.lastSeenAt, evidenceIds: s.evidenceIds, status: resolved ? "resolved" : "active" });
  }

  // confused_with: incorrect multiple-choice answers where the chosen option is the same other concept, in at least 2 distinct sittings.
  const byRelated = new Map<string, AssessmentEvidence[]>();
  for (const e of live) {
    if (e.format !== "multiple_choice" || e.observation !== "incorrect" || e.response.kind !== "option") continue;
    const chosen = e.response.chosenConceptId;
    if (!chosen || chosen === conceptId) continue;
    byRelated.set(chosen, [...(byRelated.get(chosen) ?? []), e]);
  }
  for (const [relatedId, rows] of byRelated) {
    if (new Set(rows.map((r) => r.attemptId)).size < 2) continue;
    const s = summarise(rows);
    // Resolved: a later sitting answers a multiple-choice question of this concept correctly.
    const resolved = live.some((r) => r.seq > s.lastSeq && r.format === "multiple_choice" && r.observation === "correct" && !rows.some((w) => w.attemptId === r.attemptId));
    out.push({ key: `cw:${conceptId}:${relatedId}`, kind: "confused_with", conceptId, relatedConceptId: relatedId, questionId: null, occurrences: s.occurrences, sittings: s.sittings, firstSeenAt: s.firstSeenAt, lastSeenAt: s.lastSeenAt, evidenceIds: s.evidenceIds, status: resolved ? "resolved" : "active" });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** Factual, calm wording. A pattern is an observation, never a verdict. */
export function patternText(kind: PatternKind, o: { sittings: number; conceptName: string; relatedName: string | null }): string {
  const times = `${o.sittings} ${o.sittings === 1 ? "sitting" : "sittings"}`;
  if (kind === "confused_with") return `In ${times} you chose ${o.relatedName ?? "another concept"} where ${o.conceptName} was the answer.`;
  return `You answered the same question about ${o.conceptName} incorrectly in ${times}.`;
}
