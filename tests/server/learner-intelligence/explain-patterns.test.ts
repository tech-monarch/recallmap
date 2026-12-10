import { describe, expect, it } from "vitest";
import { deriveConceptState } from "../../../src/server/modules/learner-intelligence/derive";
import { explainDerivation } from "../../../src/server/modules/learner-intelligence/explain";
import { detectPatterns, patternText } from "../../../src/server/modules/learner-intelligence/misconceptions";
import { DEFAULT_POLICY } from "../../../src/server/modules/learner-intelligence/policy";
import { assessmentEvidenceSchema } from "../../../src/contracts/learning/evidence";
import { EvidenceBuilder, FX, policyScenarios, uid } from "../../../src/testing/learning";

const C = FX.concept.primaryKey;
const FORBIDDEN = /weak|%|percent|mastery|master|streak|\bxp\b|level|grade|score of|failing|poor|bad/i;

describe("explanations", () => {
  it("every scenario explanation is at most 5 lines and uses no forbidden wording", () => {
    for (const s of policyScenarios()) {
      const lines = explainDerivation(deriveConceptState(s.evidence, DEFAULT_POLICY), DEFAULT_POLICY);
      expect(lines.length, s.id).toBeGreaterThan(0);
      expect(lines.length, s.id).toBeLessThanOrEqual(5);
      for (const l of lines) expect(l, `${s.id}: ${l}`).not.toMatch(FORBIDDEN);
    }
  });
  it("not assessed with no answers says nothing has been checked, never weak", () => {
    const [l] = explainDerivation(deriveConceptState([], DEFAULT_POLICY), DEFAULT_POLICY);
    expect(l).toContain("nothing has been checked yet");
  });
  it("not assessed with answers says early evidence and what is missing", () => {
    const lines = explainDerivation(deriveConceptState(new EvidenceBuilder().run(C, 1, 2, true), DEFAULT_POLICY), DEFAULT_POLICY);
    expect(lines[0]).toBe("Early evidence: 2 answers recorded; not enough to classify yet.");
    expect(lines[1]).toBe("Needs at least 3 different questions; you have 2.");
  });
  it("demonstrated: counts, weighted result and the hysteresis note when held", () => {
    const b = new EvidenceBuilder();
    const ev = [...b.run(C, 1, 2), ...b.run(C, 2, 4), ...b.run(C, 3, 0), b.one({ conceptId: C, sitting: 3, ok: false }), b.one({ conceptId: C, sitting: 3, ok: false })];
    const lines = explainDerivation(deriveConceptState(ev, DEFAULT_POLICY), DEFAULT_POLICY);
    expect(lines[0]).toBe("Based on 8 answers to 8 different questions in 3 sittings.");
    expect(lines[1]).toBe("Weighted result 0.75 out of 1.");
    expect(lines[2]).toBe("Stays Demonstrated until the recent result falls below 0.70.");
  });
  it("a suspected gap is described as a suspicion", () => {
    const b = new EvidenceBuilder();
    const ev = [b.one({ conceptId: C, sitting: 1, ok: true }), b.one({ conceptId: C, sitting: 1, ok: false }), b.one({ conceptId: C, sitting: 2, ok: false })];
    const lines = explainDerivation(deriveConceptState(ev, DEFAULT_POLICY), DEFAULT_POLICY);
    expect(lines.join(" ")).toContain("suspicion, not a conclusion");
  });
  it("partial with strong results says what Demonstrated still needs", () => {
    const lines = explainDerivation(deriveConceptState(new EvidenceBuilder().run(C, 1, 3, true), DEFAULT_POLICY), DEFAULT_POLICY);
    expect(lines.join(" ")).toContain("Demonstrated needs more answered questions and 2 separate sittings");
  });
  it("mentions mixed results when the flag is set", () => {
    const b = new EvidenceBuilder();
    const ev = [...b.run(C, 1, 2), ...b.run(C, 2, 2), b.one({ conceptId: C, sitting: 3, ok: false }), b.one({ conceptId: C, sitting: 3, ok: true }), b.one({ conceptId: C, sitting: 3, ok: false })];
    expect(explainDerivation(deriveConceptState(ev, DEFAULT_POLICY), DEFAULT_POLICY)).toContain("Recent answers were mixed.");
  });
});

describe("observed misconception patterns", () => {
  const b = new EvidenceBuilder();
  const withChosen = (e: ReturnType<EvidenceBuilder["one"]>, chosen: string) => assessmentEvidenceSchema.parse({ ...e, response: { kind: "option", optionKey: "c", optionText: "Foreign key", chosenConceptId: chosen } });
  it("repeated_wrong_question needs the same question wrong in 2 distinct sittings", () => {
    const a = b.one({ conceptId: C, sitting: 1, ok: false, question: 7 });
    const same = b.one({ conceptId: C, sitting: 1, ok: false, question: 7, presentation: 2 });
    expect(detectPatterns([a, same], C)).toEqual([]); // one sitting only
    const c = b.one({ conceptId: C, sitting: 2, ok: false, question: 7, presentation: 2 });
    const [p] = detectPatterns([a, c], C);
    expect(p).toMatchObject({ kind: "repeated_wrong_question", sittings: 2, occurrences: 2, status: "active", questionId: uid(50_007) });
  });
  it("is resolved by a later correct answer to that question", () => {
    const e = [b.one({ conceptId: C, sitting: 1, ok: false, question: 8 }), b.one({ conceptId: C, sitting: 2, ok: false, question: 8 }), b.one({ conceptId: C, sitting: 3, ok: true, question: 8 })];
    expect(detectPatterns(e, C)[0].status).toBe("resolved");
  });
  it("confused_with needs the same other concept chosen wrongly in 2 sittings and is not a state input", () => {
    const e1 = withChosen(b.one({ conceptId: C, sitting: 1, ok: false }), FX.concept.foreignKey);
    const e2 = withChosen(b.one({ conceptId: C, sitting: 2, ok: false }), FX.concept.foreignKey);
    const other = withChosen(b.one({ conceptId: C, sitting: 3, ok: false }), FX.concept.join);
    const ps = detectPatterns([e1, e2, other], C);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ kind: "confused_with", relatedConceptId: FX.concept.foreignKey, sittings: 2, status: "active" });
    expect(patternText("confused_with", { sittings: 2, conceptName: "Primary key", relatedName: "Foreign key" })).toBe("In 2 sittings you chose Foreign key where Primary key was the answer.");
  });
  it("ignores excluded evidence and correct answers; choosing the concept itself is not a confusion", () => {
    const ex = b.one({ conceptId: C, sitting: 1, ok: false, question: 9, excluded: true });
    const ex2 = b.one({ conceptId: C, sitting: 2, ok: false, question: 9, excluded: true });
    expect(detectPatterns([ex, ex2], C)).toEqual([]);
    const self1 = withChosen(b.one({ conceptId: C, sitting: 1, ok: false }), C);
    const self2 = withChosen(b.one({ conceptId: C, sitting: 2, ok: false }), C);
    expect(detectPatterns([self1, self2], C)).toEqual([]);
  });
  it("keeps at most 10 evidence ids, newest first, and the pattern wording is not a verdict", () => {
    const many = Array.from({ length: 14 }, (_, i) => withChosen(b.one({ conceptId: C, sitting: 1 + i, ok: false }), FX.concept.join));
    const [p] = detectPatterns(many, C);
    expect(p.evidenceIds).toHaveLength(10);
    expect(p.evidenceIds[0]).toBe(many[13].id);
    expect(patternText("repeated_wrong_question", { sittings: 2, conceptName: "Join", relatedName: null })).not.toMatch(/weak|diagnos|misconception/i);
  });
});
