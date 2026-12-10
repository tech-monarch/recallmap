import { describe, expect, it } from "vitest";
import type { KnowledgeState } from "../../../src/contracts/learning";
import { eligibility, isManualAddState, type RowFacts } from "../../../src/server/modules/retention/eligibility";

const T = (d: number) => new Date(Date.UTC(2026, 11, d));
const policy = { regressionForcesDue: true };
const row = (o: Partial<RowFacts> = {}): RowFacts => ({ status: "scheduled", enrolment: "auto", pausedReason: null, forceDue: false, lastReviewedAt: null, ...o });
const paused = (reason: RowFacts["pausedReason"], o: Partial<RowFacts> = {}) => row({ status: "not_scheduled", pausedReason: reason, ...o });
const decide = (state: KnowledgeState | null, r: RowFacts | null, lastEvidenceAt: Date | null = T(2)) => eligibility({ state, lastEvidenceAt, row: r, policy });

describe("eligibility: PD-5 default A (only demonstrated concepts enter automatically)", () => {
  it("demonstrated with no row is enrolled", () => expect(decide("demonstrated", null)).toEqual({ action: "enrol" }));
  it("a state other than demonstrated never creates a row (mutation: non-demonstrated enrolled)", () => {
    for (const s of ["partial", "suspected_gap", "not_assessed"] as const) expect(decide(s, null)).toEqual({ action: "none" });
  });
  it("not assessed is never scheduled and an existing schedule is paused, not deleted", () => {
    expect(decide("not_assessed", row())).toEqual({ action: "pause", pausedReason: "suspected_gap" });
    expect(decide("not_assessed", paused(null))).toEqual({ action: "none" });
  });
  it("demonstrated and already scheduled changes nothing (sync is idempotent)", () => {
    expect(decide("demonstrated", row())).toEqual({ action: "none" });
    expect(decide("demonstrated", row({ enrolment: "manual" }))).toEqual({ action: "none" });
  });
  it("a row paused for a suspected gap or a removed concept resumes when the concept is demonstrated again", () => {
    expect(decide("demonstrated", paused("suspected_gap"))).toEqual({ action: "resume" });
    expect(decide("demonstrated", paused("concept_removed"))).toEqual({ action: "resume" });
    expect(decide("demonstrated", paused(null))).toEqual({ action: "enrol" });
  });
  it("opted out is never overridden, whatever the state", () => {
    const o = paused("opted_out", { enrolment: "opted_out" });
    for (const s of ["demonstrated", "partial", "suspected_gap", "not_assessed"] as const) expect(decide(s, o)).toEqual({ action: "none" });
    expect(decide(null, o)).toEqual({ action: "none" });
  });
});

describe("eligibility: changes of state for a scheduled concept", () => {
  it("a regression to partial makes an automatic row due now", () => {
    expect(decide("partial", row())).toEqual({ action: "force_due" });
  });
  it("not twice: already forced due, or no new evidence since the last review (the review's own answers cannot loop)", () => {
    expect(decide("partial", row({ forceDue: true }))).toEqual({ action: "none" });
    expect(decide("partial", row({ lastReviewedAt: T(5) }), T(4))).toEqual({ action: "none" });
    expect(decide("partial", row({ lastReviewedAt: T(5) }), T(6))).toEqual({ action: "force_due" });
    expect(decide("partial", row(), null)).toEqual({ action: "none" });
  });
  it("a partial concept the learner added is partial by design: not forced due", () => {
    expect(decide("partial", row({ enrolment: "manual" }))).toEqual({ action: "none" });
  });
  it("the policy can switch the regression rule off", () => {
    expect(eligibility({ state: "partial", lastEvidenceAt: T(2), row: row(), policy: { regressionForcesDue: false } })).toEqual({ action: "none" });
  });
  it("a suspected gap pauses the schedule so recommendations, not a review queue, handle it", () => {
    expect(decide("suspected_gap", row())).toEqual({ action: "pause", pausedReason: "suspected_gap" });
    expect(decide("suspected_gap", row({ enrolment: "manual" }))).toEqual({ action: "pause", pausedReason: "suspected_gap" });
    expect(decide("suspected_gap", paused("suspected_gap"))).toEqual({ action: "none" });
  });
  it("a partial concept paused for a gap stays paused (only demonstrated resumes)", () => {
    expect(decide("partial", paused("suspected_gap"))).toEqual({ action: "none" });
  });
  it("a concept that is no longer confirmed pauses its schedule", () => {
    expect(decide(null, row())).toEqual({ action: "pause", pausedReason: "concept_removed" });
    expect(decide(null, null)).toEqual({ action: "none" });
    expect(decide(null, paused("suspected_gap"))).toEqual({ action: "none" });
  });
});

describe("what a learner may add by hand", () => {
  it("demonstrated and partial only", () => {
    expect(isManualAddState("demonstrated") && isManualAddState("partial")).toBe(true);
    expect(isManualAddState("suspected_gap") || isManualAddState("not_assessed") || isManualAddState(null)).toBe(false);
  });
});
