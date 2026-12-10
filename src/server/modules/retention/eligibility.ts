import type { KnowledgeState } from "../../../contracts/learning/common";
import type { PolicyConfig } from "./policy";
import type { Enrolment, PausedReason, StoredStatus } from "./types";

/**
 * PURE. What the engine does with one concept given B7's state and the existing schedule row (specification 9.2). Eligibility is READ
 * from B7's state and never recomputed from evidence: there is no second source of truth.
 *
 * PD-5 default A (BLOCKED - PRODUCT DECISION REQUIRED): only `demonstrated` concepts enter review automatically; the learner may add a
 * `partial` one. Options B (partial too) and C (every assessed concept) would change only the `demonstrated` test in the "enrol" branch
 * below and the `eligibleForManualAdd` list in the engine: this function and that list are the one place.
 */
export type RowFacts = { status: StoredStatus; enrolment: Enrolment; pausedReason: PausedReason | null; forceDue: boolean; lastReviewedAt: Date | null };
export type EligibilityInput = {
  /** null: the concept is no longer a confirmed concept (deleted, rejected or not confirmed). */
  state: KnowledgeState | null;
  /** When B7 last saw evidence for the concept. */
  lastEvidenceAt: Date | null;
  row: RowFacts | null;
  policy: Pick<PolicyConfig, "regressionForcesDue">;
};
export type EligibilityDecision = { action: "enrol" | "resume" | "force_due" | "pause" | "none"; pausedReason?: PausedReason };

/** States a learner may add by hand (and that stay scheduled). Suspected gaps are handled by recommendations (B8 rule R3), not by recall. */
export const MANUAL_ADD_STATES = ["demonstrated", "partial"] as const satisfies readonly KnowledgeState[];
export const isManualAddState = (s: KnowledgeState | null): s is (typeof MANUAL_ADD_STATES)[number] => s === "demonstrated" || s === "partial";

export function eligibility({ state, lastEvidenceAt, row, policy }: EligibilityInput): EligibilityDecision {
  const scheduled = row?.status === "scheduled";
  // The learner's choice to stop reviewing is never overridden.
  if (row?.enrolment === "opted_out") return { action: "none" };

  if (state === null) return scheduled ? { action: "pause", pausedReason: "concept_removed" } : { action: "none" };

  switch (state) {
    case "demonstrated":
      if (scheduled) return { action: "none" };
      if (!row) return { action: "enrol" };
      return row.pausedReason ? { action: "resume" } : { action: "enrol" };
    case "partial": {
      // A scheduled concept that has slipped back to partial is reviewed now. Only AUTOMATIC rows: a partial concept the learner added
      // is partial by design. And only when B7 has seen evidence since the last review, so the answers of the review itself (which
      // may leave the state at partial) do not make the concept due again forever.
      if (row !== null && row.status === "scheduled" && row.enrolment === "auto" && policy.regressionForcesDue && !row.forceDue && lastEvidenceAt && (!row.lastReviewedAt || lastEvidenceAt.getTime() > row.lastReviewedAt.getTime())) return { action: "force_due" };
      return { action: "none" };
    }
    case "suspected_gap":
      // Recall will not repair a gap: B8's rule R3 handles it. Rung and lapses are kept for when the concept is demonstrated again.
      return scheduled ? { action: "pause", pausedReason: "suspected_gap" } : { action: "none" };
    case "not_assessed":
      // Never assessed (or evidence withdrawn): never scheduled. Not assessed is not a weakness; nothing is created. The frozen table has no
      // "not assessed" pause reason, so suspected_gap is used; it only affects resumption, which needs `demonstrated` either way.
      return scheduled ? { action: "pause", pausedReason: "suspected_gap" } : { action: "none" };
  }
}
