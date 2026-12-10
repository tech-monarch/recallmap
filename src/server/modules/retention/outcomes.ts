import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { ReviewOutcome } from "../../../contracts/learning/retention";
import type { PolicyConfig } from "./policy";

/** PURE. Review outcomes from B6 evidence (specification 9.5). */
export type ConceptOutcome = { conceptId: string; outcome: ReviewOutcome; meanScore: number; evidenceCount: number };

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The unweighted mean of the scores, rounded to the three decimals the table stores, then compared to the two thresholds. No scores: no outcome. */
export function outcomeFromScores(scores: number[], policy: PolicyConfig): { outcome: ReviewOutcome; meanScore: number } | null {
  if (scores.length === 0) return null;
  const meanScore = round3(scores.reduce((a, b) => a + b, 0) / scores.length);
  const outcome: ReviewOutcome = meanScore >= policy.recalledAtOrAbove ? "recalled" : meanScore < policy.forgotBelow ? "forgot" : "partial";
  return { outcome, meanScore };
}

/**
 * Outcomes for one review session. ONLY rows of the session's own assessment AND the one attempt that completes it count: evidence from
 * practice, from other assessments and from retaken attempts is ignored here, so it can never move a schedule (specification 9.5, 9.9).
 * Excluded evidence (a retired question) is ignored too. A concept with no such row (every answer skipped) has NO outcome and stays due.
 * The result follows the order of `s.conceptIds`.
 */
export function outcomesForSession(evidence: AssessmentEvidence[], s: { assessmentId: string; attemptId: string; conceptIds: string[] }, policy: PolicyConfig): ConceptOutcome[] {
  const mine = evidence.filter((e) => e.assessmentId === s.assessmentId && e.attemptId === s.attemptId && !e.exclusion);
  const out: ConceptOutcome[] = [];
  for (const conceptId of s.conceptIds) {
    const scores = mine.filter((e) => e.conceptId === conceptId).map((e) => e.score);
    const r = outcomeFromScores(scores, policy);
    if (r) out.push({ conceptId, outcome: r.outcome, meanScore: r.meanScore, evidenceCount: scores.length });
  }
  return out;
}

/**
 * The attempt that completes a session when no event says which one: the attempt of the EARLIEST evidence of the session's assessment
 * (lowest seq). The event path uses the first event's attempt, which is the same attempt; later retakes never complete the session.
 */
export function firstAttemptOf(evidence: AssessmentEvidence[], assessmentId: string, conceptIds: string[]): string | null {
  const ids = new Set(conceptIds);
  const rows = evidence.filter((e) => e.assessmentId === assessmentId && ids.has(e.conceptId) && !e.exclusion).sort((a, b) => a.seq - b.seq);
  return rows[0]?.attemptId ?? null;
}
