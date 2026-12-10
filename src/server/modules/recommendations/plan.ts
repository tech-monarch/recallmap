import { eligible, hasNoEvidence } from "./eligibility";
import { buildAction } from "./actions";
import { explain } from "./explain";
import { hashFacts, type PolicyConfig } from "./policy";
import { candidateKey, rank } from "./rank";
import type { Candidate, EligibilityInput, PlannedRecommendation } from "./types";

export type Plan = {
  items: PlannedRecommendation[];
  /** 'no_evidence': nothing answered anywhere (R0 only). 'states': at least one suggestion from the learner's states. 'nothing_needed': evidence exists, nothing is eligible. */
  basis: "states" | "no_evidence" | "nothing_needed";
  /** Every key (concept|rule) that was eligible before limits: the only set an AI step could ever choose from. */
  eligibleKeys: string[];
};

/** What makes a recommendation "the same": if none of these change, a refresh writes nothing. */
export const factsHashOf = (c: Candidate, policyVersion: number): string =>
  hashFacts([policyVersion, c.rule, c.conceptId, c.conceptName, c.state, c.observedAnswers, c.overdueDays, c.mode, c.materialId, c.becauseOf.map((b) => [b.id, b.name, b.state]), c.prerequisiteNames]);

/** The whole pure pipeline: eligible -> explained, with an action -> ranked and limited. */
export function plan(input: EligibilityInput, policy: PolicyConfig, o: { goalClosure: ReadonlySet<string>; suppressed: ReadonlySet<string>; policyVersion: number }): Plan {
  const candidates = eligible(input, policy);
  const built: PlannedRecommendation[] = candidates.map((c) => {
    const e = explain(c);
    return { ...c, ...e, action: buildAction(c, input.subjectId), factsHash: factsHashOf(c, o.policyVersion), score: 0, rank: 0 };
  });
  const ranked = rank(built, policy, { goalClosure: o.goalClosure, suppressed: o.suppressed }) as PlannedRecommendation[];
  const noEvidence = hasNoEvidence(input);
  return { items: ranked, basis: noEvidence || !input.graph.concepts.length ? "no_evidence" : ranked.length ? "states" : "nothing_needed", eligibleKeys: candidates.map(candidateKey) };
}
