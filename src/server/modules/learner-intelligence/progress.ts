import type { LearnerConceptStateDto } from "../../../contracts/learning/learner-state";
import { displayLabel } from "../../../contracts/learning/learner-state";
import type { ProgressSummary } from "../../../contracts/learner-intelligence";

/** Counts of the four states plus the hints. There is no percentage here on purpose: progress is evidence by state, never a score. */
export function buildProgressSummary(states: readonly LearnerConceptStateDto[]): ProgressSummary {
  const s: ProgressSummary = { totalConcepts: states.length, demonstrated: 0, partial: 0, suspectedGap: 0, notAssessed: 0, earlyEvidence: 0, needsReview: 0, mixedResults: 0 };
  for (const c of states) {
    if (c.state === "demonstrated") s.demonstrated++;
    else if (c.state === "partial") s.partial++;
    else if (c.state === "suspected_gap") s.suspectedGap++;
    else {
      s.notAssessed++;
      if (c.observedAnswers > 0) s.earlyEvidence++;
    }
    const label = displayLabel(c.state, c.revision?.status ?? null, c.flags.conflictingEvidence);
    if (label.needsReview) s.needsReview++;
    if (label.mixedResults) s.mixedResults++;
  }
  return s;
}
