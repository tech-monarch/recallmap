import { describe, expect, it } from "vitest";
import { deriveConceptState, evidenceWeight } from "../../../src/server/modules/learner-intelligence/derive";
import { DEFAULT_POLICY, thresholdsHash, type PolicyConfig } from "../../../src/server/modules/learner-intelligence/policy";
import { EvidenceBuilder, FX, policyScenarios } from "../../../src/testing/learning";
import { displayLabel } from "../../../src/contracts/learning/learner-state";
import { stateDerivationSchema } from "../../../src/contracts/learning/learner-state";

const C = FX.concept.primaryKey;
const P = DEFAULT_POLICY;
const derive = (ev: Parameters<typeof deriveConceptState>[0], p: PolicyConfig = P) => deriveConceptState(ev, p);

describe("derivation: the kit's policy scenarios (LS-01 to LS-08, LS-11 to LS-14, LS-17)", () => {
  for (const s of policyScenarios()) {
    it(`${s.id}: ${s.description}`, () => {
      const d = derive(s.evidence);
      expect(d.state).toBe(s.expectedState);
      expect(stateDerivationSchema.safeParse(d.derivation).success).toBe(true);
    });
  }
});

describe("hysteresis and the rest of the policy's required cases", () => {
  // Six correct across sittings reaches demonstrated; the next answers move the window of 8.
  const seq = (oks: boolean[]) => {
    const b = new EvidenceBuilder();
    return oks.map((ok, i) => b.one({ conceptId: C, sitting: 1 + Math.floor(i / 2), ok }));
  };
  it("LS-09: demonstrated, then a window score of 0.75 stays demonstrated", () => {
    const d = derive(seq([true, true, true, true, true, true, false, false]));
    expect(d.derivation.S).toBe(0.75);
    expect(d.state).toBe("demonstrated");
    expect(d.derivation.rule).toBe("hold_demonstrated");
  });
  it("LS-10: demonstrated, then a window score below 0.70 becomes partial", () => {
    const d = derive(seq([true, true, true, true, true, true, false, false, false]));
    expect(d.derivation.S).toBe(0.625);
    expect(d.state).toBe("partial");
    expect(d.steps.map((s) => `${s.from}>${s.to}`)).toEqual(["not_assessed>partial", "partial>demonstrated", "demonstrated>partial"]);
  });
  it("without the earlier history the same window is only partial: hysteresis is real", () => {
    const b = new EvidenceBuilder();
    // 8 answers, 6 correct (S 0.75), but never demonstrated before: below sDemo, so partial.
    const ev = [...Array.from({ length: 2 }, () => b.one({ conceptId: C, sitting: 1, ok: false })), ...Array.from({ length: 6 }, (_, i) => b.one({ conceptId: C, sitting: 2 + (i % 2), ok: true }))];
    const d = derive(ev);
    expect(d.derivation.S).toBe(0.75);
    expect(d.state).toBe("partial");
  });
  it("a suspected gap is held until the recent result reaches 0.55 (and leaves at or above it)", () => {
    const b = new EvidenceBuilder();
    const gap = [b.one({ conceptId: C, sitting: 1, ok: true }), b.one({ conceptId: C, sitting: 1, ok: false }), b.one({ conceptId: C, sitting: 2, ok: false }), b.one({ conceptId: C, sitting: 2, ok: false })];
    expect(derive(gap).state).toBe("suspected_gap");
    // one more correct: S = 2/5 = 0.4 (below 0.5): still a gap by rule 4
    const more = [...gap, b.one({ conceptId: C, sitting: 3, ok: true })];
    expect(derive(more).state).toBe("suspected_gap");
    // S = 3/6 = 0.5 is not below 0.5 and not a hold (0.5 < 0.55 holds the gap!): the gap is held until 0.55
    const held = [...more, b.one({ conceptId: C, sitting: 3, ok: true })];
    const dHeld = derive(held);
    expect(dHeld.derivation.S).toBe(0.5);
    expect(dHeld.state).toBe("suspected_gap");
    expect(dHeld.derivation.rule).toBe("hold_suspected_gap");
    // S = 4/7 = 0.571: leaves the gap
    const left = [...held, b.one({ conceptId: C, sitting: 4, ok: true })];
    expect(derive(left).state).toBe("partial");
  });
  it("LS-15: nothing but absent evidence (inferred hypotheses do not exist in the evidence contract) is not assessed", () => {
    expect(derive([]).state).toBe("not_assessed");
    expect(derive([]).derivation.rule).toBe("insufficient_evidence");
  });
  it("LS-16: a state is a function of this concept's evidence only (no other concept's state is an input)", () => {
    expect(deriveConceptState.length).toBe(2);
    const b = new EvidenceBuilder();
    const same = [...b.run(C, 1, 2), ...b.run(C, 2, 2)];
    expect(derive(same).state).toBe("demonstrated");
  });
  it("LS-18: demonstrated with revision due is shown as 'needs review' by displayLabel, the state is unchanged", () => {
    const bb = new EvidenceBuilder();
    const d = derive([...bb.run(C, 1, 2), ...bb.run(C, 2, 2)]);
    expect(d.state).toBe("demonstrated");
    expect(displayLabel(d.state, "due")).toEqual({ state: "demonstrated", needsReview: true, mixedResults: false });
  });
  it("LS-20: repeated derivation is byte-identical, with the same thresholds hash", () => {
    const ev = policyScenarios().find((s) => s.id === "LS-17")!.evidence;
    const a = JSON.stringify(derive(ev));
    expect(JSON.stringify(derive(ev))).toBe(a);
    expect(JSON.stringify(derive([...ev].reverse()))).toBe(a); // input order does not matter: the function orders by seq
    expect(derive(ev).derivation.thresholdsHash).toBe(thresholdsHash(P));
  });
});

describe("threshold boundaries are inclusive where the policy says 'at or above'", () => {
  it("S exactly 0.80 with enough weight and two sittings is demonstrated; S just below is partial (floating point safe)", () => {
    const b = new EvidenceBuilder();
    // 4 correct and 1 wrong, all weight 0.6: S = 0.8 exactly, W = 3.0, n = 5, two sittings
    const edge = [b.one({ conceptId: C, sitting: 1, ok: true }), b.one({ conceptId: C, sitting: 1, ok: true }), b.one({ conceptId: C, sitting: 2, ok: true }), b.one({ conceptId: C, sitting: 2, ok: true }), b.one({ conceptId: C, sitting: 2, ok: false })];
    const d = derive(edge);
    expect(d.derivation.S).toBe(0.8);
    expect(d.state).toBe("demonstrated");
    // Mathematically exactly 0.80, but the floating point sum is 0.7999999999999998: the boundary must still count as 'at or above'.
    const bf = new EvidenceBuilder();
    const noisy = [bf.one({ conceptId: C, sitting: 1, ok: false, difficulty: "easy" }), bf.one({ conceptId: C, sitting: 1, ok: true }), bf.one({ conceptId: C, sitting: 2, ok: true }), bf.one({ conceptId: C, sitting: 2, ok: true, difficulty: "hard" })];
    expect(derive(noisy).state).toBe("demonstrated");
    const b3 = new EvidenceBuilder();
    const under = [b3.one({ conceptId: C, sitting: 1, ok: true }), b3.one({ conceptId: C, sitting: 1, ok: true }), b3.one({ conceptId: C, sitting: 2, ok: true }), b3.one({ conceptId: C, sitting: 2, ok: false })];
    expect(derive(under).derivation.S).toBe(0.75);
    expect(derive(under).state).toBe("partial");
  });
  it("W exactly 2.4 (four medium multiple choice answers) reaches demonstrated, and S exactly 0.5 is not a gap", () => {
    expect(derive(new EvidenceBuilder().run(C, 1, 2)).state).toBe("not_assessed");
    const b = new EvidenceBuilder();
    expect(derive([...b.run(C, 1, 2), ...b.run(C, 2, 2)]).derivation.W).toBe(2.4);
    const half = new EvidenceBuilder();
    const ev = [half.one({ conceptId: C, sitting: 1, ok: true }), half.one({ conceptId: C, sitting: 1, ok: false }), half.one({ conceptId: C, sitting: 2, ok: true }), half.one({ conceptId: C, sitting: 2, ok: false })];
    expect(derive(ev).derivation.S).toBe(0.5);
    expect(derive(ev).state).toBe("partial");
  });
});

describe("weights, window, exclusion", () => {
  const b = new EvidenceBuilder();
  const w = (o: Parameters<EvidenceBuilder["one"]>[0]) => evidenceWeight(b.one(o), P);
  it("weights every format and difficulty", () => {
    expect(w({ conceptId: C, sitting: 1, ok: true, format: "multiple_choice" })).toBeCloseTo(0.6);
    expect(w({ conceptId: C, sitting: 1, ok: true, format: "true_false" })).toBeCloseTo(0.4);
    expect(w({ conceptId: C, sitting: 1, ok: true, format: "short_answer" })).toBeCloseTo(1.0);
    expect(w({ conceptId: C, sitting: 1, ok: true, format: "short_answer", method: "ai_rubric", confidence: 0.8 })).toBeCloseTo(0.56);
    expect(w({ conceptId: C, sitting: 1, ok: true, difficulty: "easy" })).toBeCloseTo(0.48);
    expect(w({ conceptId: C, sitting: 1, ok: true, difficulty: "hard" })).toBeCloseTo(0.72);
  });
  it("halves the weight with every repeat of the same question", () => {
    expect([1, 2, 3].map((p) => w({ conceptId: C, sitting: 1, ok: true, presentation: p }))).toEqual([0.6, 0.3, 0.15].map((x) => expect.closeTo(x)));
  });
  it("holds out an AI-graded answer below the confidence floor (never counted, never wrong)", () => {
    expect(w({ conceptId: C, sitting: 1, ok: true, format: "short_answer", method: "ai_rubric", confidence: 0.7 })).toBeNull();
    const bb = new EvidenceBuilder();
    const held = bb.one({ conceptId: C, sitting: 1, ok: false, format: "short_answer", method: "ai_rubric", confidence: 0.5 });
    const d = derive([held]);
    expect(d.derivation.items).toEqual([]);
    expect(d.observedAnswers).toBe(1);
    expect(d.state).toBe("not_assessed");
  });
  it("ignores excluded evidence, even if it is handed in (LS-14)", () => {
    const bb = new EvidenceBuilder();
    const ev = [...bb.run(C, 1, 2), bb.one({ conceptId: C, sitting: 2, ok: false, excluded: true }), bb.one({ conceptId: C, sitting: 2, ok: false, excluded: true })];
    const d = derive(ev);
    expect(d.observedAnswers).toBe(2);
    expect(d.derivation.items).toHaveLength(2);
  });
  it("uses only the last 8 rows (LS-17) and records exactly their ids, oldest first", () => {
    const bb = new EvidenceBuilder();
    const ev = [...bb.run(C, 1, 3, false), ...bb.run(C, 2, 4, true), ...bb.run(C, 3, 4, true)];
    const d = derive(ev);
    expect(d.derivation.items.map((i) => i.evidenceId)).toEqual(ev.slice(-8).map((e) => e.id));
    expect(d.state).toBe("demonstrated");
  });
  it("flags conflicting evidence (alternating high and low) without changing the state", () => {
    const bb = new EvidenceBuilder();
    const base = [...bb.run(C, 1, 2, true), ...bb.run(C, 2, 2, true)];
    const alt = [...base, bb.one({ conceptId: C, sitting: 3, ok: false }), bb.one({ conceptId: C, sitting: 3, ok: true }), bb.one({ conceptId: C, sitting: 3, ok: false })];
    const d = derive(alt);
    expect(d.conflicting).toBe(true);
    expect(derive(base).conflicting).toBe(false);
    expect(derive([...base, bb.one({ conceptId: C, sitting: 3, ok: "partial" }), bb.one({ conceptId: C, sitting: 3, ok: true }), bb.one({ conceptId: C, sitting: 3, ok: false })]).conflicting).toBe(false);
  });
  it("Choice B (belowMinimum = partial) caps early evidence at partial instead of not assessed", () => {
    const pb: PolicyConfig = { ...P, belowMinimum: "partial" };
    const ev = new EvidenceBuilder().run(C, 1, 2, true);
    expect(derive(ev, P).state).toBe("not_assessed");
    expect(derive(ev, pb).state).toBe("partial");
    expect(derive(ev, pb).derivation.thresholdsHash).not.toBe(derive(ev, P).derivation.thresholdsHash);
  });
  it("sessionsDemo is a configuration value (Choice C): with 1, one sitting of four correct is demonstrated", () => {
    const ev = new EvidenceBuilder().run(C, 1, 4, true);
    expect(derive(ev).state).toBe("partial");
    expect(derive(ev, { ...P, sessionsDemo: 1 }).state).toBe("demonstrated");
  });
  it("wrong answers alone are never a gap before the minimum evidence", () => {
    expect(derive(new EvidenceBuilder().run(C, 1, 2, false)).state).toBe("not_assessed");
  });
});
