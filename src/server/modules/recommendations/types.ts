import type { z } from "zod";
import type { KnowledgeState } from "../../../contracts/learning/common";
import type { LearnerConceptStateDto } from "../../../contracts/learning/learner-state";
import type { RuleCode, recommendedActionSchema } from "../../../contracts/learning/recommendations";
import type { RevisionStatusRow } from "../../../contracts/learning/retention";
import type { ConfirmedGraph } from "../../ports/ports";

export type RecommendedAction = z.infer<typeof recommendedActionSchema>;

/** How the learner is sent to act. Mapped to an action type and a `links.*` href only by actions.ts. */
export type ActionMode = "check" | "follow_up_check" | "study" | "companion" | "review";

/** Everything the pure rules see. The maps are TOTAL for states (a concept without a state is treated as not_assessed). */
export type EligibilityInput = {
  subjectId: string;
  graph: ConfirmedGraph;
  states: ReadonlyMap<string, LearnerConceptStateDto>;
  revisions: ReadonlyMap<string, RevisionStatusRow>;
  /** concept id -> a material that holds a verified source for it (from graph_evidence, read only). */
  sources: ReadonlyMap<string, string>;
  /** The learner prefers reading to being checked first (used only by R0). */
  prefersReading: boolean;
  /** Concepts for which the learner dismissed a suggestion with "already know this": offer a check instead of study actions. */
  preferCheck: ReadonlySet<string>;
  /** Concepts whose earlier "talk it through" suggestion (R3) has ended: offer the follow-up check now. */
  followUp: ReadonlySet<string>;
};

export type Candidate = {
  rule: RuleCode;
  /** The concept the recommendation is ABOUT (for R1 this is the frontier prerequisite, not the concept that is mixed). */
  conceptId: string;
  conceptName: string;
  topic: string | null;
  state: KnowledgeState;
  observedAnswers: number;
  /** R4 only: whole days past due. */
  overdueDays: number;
  /** R1 only: the concepts whose mixed results led here (sorted by name). */
  becauseOf: Array<{ id: string; name: string; state: KnowledgeState }>;
  /** R5 only: the confirmed prerequisites, all demonstrated. */
  prerequisiteNames: string[];
  mode: ActionMode;
  materialId: string | null;
  /** Length of the longest prerequisite chain below this concept: shallower concepts come first when scores tie. */
  depth: number;
};

export type PlannedRecommendation = Candidate & {
  title: string;
  text: string;
  facts: string[];
  action: RecommendedAction;
  factsHash: string;
  score: number;
  rank: number;
};
