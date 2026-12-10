import { describe, expect, it } from "vitest";
import { EvidenceBuilder, FX, uid } from "../../../src/testing/learning";
import { DEFAULT_POLICY } from "../../../src/server/modules/retention/policy";
import { firstAttemptOf, outcomeFromScores, outcomesForSession } from "../../../src/server/modules/retention/outcomes";

const P = DEFAULT_POLICY;
const C = FX.concept;

describe("outcomeFromScores: the two thresholds", () => {
  it("0.8 and above is recalled (boundary included)", () => {
    expect(outcomeFromScores([1, 1, 1, 1, 0], P)).toEqual({ outcome: "recalled", meanScore: 0.8 });
    expect(outcomeFromScores([1], P)?.outcome).toBe("recalled");
  });
  it("below 0.8 and at or above 0.5 is partial", () => {
    expect(outcomeFromScores([1, 1, 0], P)?.outcome).toBe("partial"); // 0.667
    expect(outcomeFromScores([1, 0], P)).toEqual({ outcome: "partial", meanScore: 0.5 }); // 0.5 is not below 0.5
  });
  it("below 0.5 is forgot", () => {
    expect(outcomeFromScores([1, 0, 0], P)?.outcome).toBe("forgot"); // 0.333
    expect(outcomeFromScores([0, 0, 0], P)).toEqual({ outcome: "forgot", meanScore: 0 });
  });
  it("partial scores average like any others and the mean is rounded to the stored three decimals", () => {
    expect(outcomeFromScores([0.5, 0.5, 1], P)).toEqual({ outcome: "partial", meanScore: 0.667 });
    expect(outcomeFromScores([0.9, 0.7], P)).toEqual({ outcome: "recalled", meanScore: 0.8 });
  });
  it("no scores, no outcome", () => {
    expect(outcomeFromScores([], P)).toBeNull();
  });
});

describe("outcomesForSession: only this session's attempt counts", () => {
  const b = new EvidenceBuilder();
  const ASSESSMENT = uid(30_005);
  const ATTEMPT = uid(20_005);
  const mine = [...b.run(C.primaryKey, 5, 3, true), ...b.run(C.join, 5, 3, false)].map((e) => ({ ...e, context: "retention_check" as const }));
  const s = { assessmentId: ASSESSMENT, attemptId: ATTEMPT, conceptIds: [C.primaryKey, C.join, C.index] };

  it("recalled for the concept answered well, forgot for the one answered badly, nothing for a concept with no answers (it stays due)", () => {
    const r = outcomesForSession(mine, s, P);
    expect(r.map((x) => [x.conceptId, x.outcome, x.evidenceCount])).toEqual([[C.primaryKey, "recalled", 3], [C.join, "forgot", 3]]);
  });
  it("evidence from other attempts and other assessments never counts (mutation: outcome from other attempts' evidence)", () => {
    const practice = b.run(C.join, 9, 4, true); // practice, other assessment, would turn "forgot" into something else
    const retake = b.run(C.join, 5, 3, true).map((e) => ({ ...e, attemptId: uid(20_999) })); // same assessment, a later attempt
    const r = outcomesForSession([...mine, ...practice, ...retake], s, P);
    expect(r.find((x) => x.conceptId === C.join)).toMatchObject({ outcome: "forgot", evidenceCount: 3 });
  });
  it("excluded evidence (a retired question) is ignored", () => {
    const ex = b.one({ conceptId: C.index, sitting: 5, ok: true, excluded: true });
    expect(outcomesForSession([...mine, ex], s, P).find((x) => x.conceptId === C.index)).toBeUndefined();
  });
  it("a concept that is not in the session is never reported", () => {
    const stray = b.run(C.table, 5, 2, true);
    expect(outcomesForSession([...mine, ...stray], s, P).some((x) => x.conceptId === C.table)).toBe(false);
  });
});

describe("firstAttemptOf: the reconcile path picks the same attempt the first event names", () => {
  it("is the attempt of the earliest evidence of the assessment, ignoring other assessments", () => {
    const b = new EvidenceBuilder();
    const first = b.one({ conceptId: C.join, sitting: 5, ok: false });
    const later = b.one({ conceptId: C.join, sitting: 6, ok: true });
    const other = b.one({ conceptId: C.join, sitting: 9, ok: true });
    const rows = [{ ...later, assessmentId: first.assessmentId }, first, other];
    expect(firstAttemptOf(rows, first.assessmentId, [C.join])).toBe(first.attemptId);
    expect(firstAttemptOf([], first.assessmentId, [C.join])).toBeNull();
  });
});
