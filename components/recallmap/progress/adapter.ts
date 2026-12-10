import type { SubjectStateResponse } from "@/src/contracts/learner-intelligence";
import type { KnowledgeState } from "@/src/contracts/learning/common";
import { displayLabel, STATE_LABEL, type LearnerConceptStateDto, type StateTransitionDto } from "@/src/contracts/learning/learner-state";
import type { UnderstandingState } from "@/lib/recallmap/types";

/**
 * The edge between the server's learner states (underscores) and the UI's types (hyphens), see master plan section 22 item 3.
 * Nothing below computes a state: it only maps and words what the server derived.
 */
export const toUiState = (s: KnowledgeState): UnderstandingState => (s === "suspected_gap" ? "suspected-gap" : s === "not_assessed" ? "not-assessed" : s);

export type ConceptRow = {
  id: string;
  name: string;
  state: KnowledgeState;
  ui: UnderstandingState;
  label: string;
  answers: number;
  /** A not-assessed concept with answers on record: something was recorded, it is just not a classification yet. */
  early: boolean;
  needsReview: boolean;
  mixed: boolean;
  explanation: string[];
};

export function adaptConcepts(states: readonly LearnerConceptStateDto[]): ConceptRow[] {
  return states.map((c) => {
    const l = displayLabel(c.state, c.revision?.status ?? null, c.flags.conflictingEvidence);
    return { id: c.conceptId, name: c.conceptName, state: c.state, ui: toUiState(c.state), label: STATE_LABEL[c.state], answers: c.observedAnswers, early: c.state === "not_assessed" && c.observedAnswers > 0, needsReview: l.needsReview, mixed: l.mixedResults, explanation: c.explanation };
  });
}

export const countsOf = (s: SubjectStateResponse["summary"]): Record<UnderstandingState, number> => ({ demonstrated: s.demonstrated, partial: s.partial, "suspected-gap": s.suspectedGap, "not-assessed": s.notAssessed });

export const answersText = (n: number) => (n === 0 ? "No answers recorded" : n === 1 ? "1 answer" : `${n} answers`);

export const REASON_TEXT: Record<StateTransitionDto["reason"], string> = {
  new_evidence: "After new answers",
  policy_recompute: "After the rules were updated",
  question_retired: "A question was retired",
  concept_changed: "The concept changed",
  reconcile: "Re-checked from your answers",
};

export const FORMAT_TEXT = { multiple_choice: "Multiple choice", true_false: "True or false", short_answer: "Short answer" } as const;
export const OBSERVATION_TEXT = { correct: "Correct", incorrect: "Incorrect", partial: "Partly correct" } as const;

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
