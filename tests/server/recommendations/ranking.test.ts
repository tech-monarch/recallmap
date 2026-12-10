import { describe, expect, it } from "vitest";
import { FIXTURE_GRAPH, FX } from "../../../src/testing/learning";
import { goalClosure } from "../../../src/server/modules/recommendations/path";
import { plan } from "../../../src/server/modules/recommendations/plan";
import { candidateKey, IneligibleSelectionError, rank, scoreOf, selectFromEligible } from "../../../src/server/modules/recommendations/rank";
import { DEFAULT_POLICY, policyConfigSchema } from "../../../src/server/modules/recommendations/policy";
import type { Candidate } from "../../../src/server/modules/recommendations/types";
import { C, mkInput, POLICY, SUPPRESS_NONE } from "./helpers";

const cand = (o: Partial<Candidate> & Pick<Candidate, "rule" | "conceptId">): Candidate => ({ conceptName: o.conceptId, topic: null, state: "partial", observedAnswers: 3, overdueDays: 0, becauseOf: [], prerequisiteNames: [], mode: "check", materialId: null, depth: 0, ...o });
const run = (cs: Candidate[], o: { goal?: string[]; suppressed?: string[]; policy?: typeof POLICY } = {}) => rank(cs, o.policy ?? POLICY, { goalClosure: new Set(o.goal ?? []), suppressed: new Set(o.suppressed ?? []) });

describe("ranking", () => {
  it("orders by rule base score: R4 > R1 > R3 > R2 > R5 > R0 (and the cap of five drops the lowest)", () => {
    const r = run(["R0_get_started", "R5_ready_to_proceed", "R2_partial", "R3_repeated_difficulty", "R1_prerequisite", "R4_revision_due"].map((rule, i) => cand({ rule: rule as Candidate["rule"], conceptId: `c${i}` })));
    expect(r.map((x) => x.rule)).toEqual(["R4_revision_due", "R1_prerequisite", "R3_repeated_difficulty", "R2_partial", "R5_ready_to_proceed"]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4, 5]);
    const raised = run(["R0_get_started", "R5_ready_to_proceed"].map((rule, i) => cand({ rule: rule as Candidate["rule"], conceptId: `d${i}` })));
    expect(raised.map((x) => x.rule)).toEqual(["R5_ready_to_proceed", "R0_get_started"]);
  });
  it("ties break by shallower prerequisite depth, then name", () => {
    const r = run([cand({ rule: "R2_partial", conceptId: "b", conceptName: "B", depth: 2 }), cand({ rule: "R2_partial", conceptId: "a", conceptName: "A", depth: 2 }), cand({ rule: "R2_partial", conceptId: "z", conceptName: "Z", depth: 0 })]);
    expect(r.map((x) => x.conceptId)).toEqual(["z", "a", "b"]);
  });
  it("overdue days add a bonus for R4, capped", () => {
    const base = scoreOf(cand({ rule: "R4_revision_due", conceptId: "x", overdueDays: 0 }), POLICY, new Set());
    expect(scoreOf(cand({ rule: "R4_revision_due", conceptId: "x", overdueDays: 7 }), POLICY, new Set())).toBe(base + 7);
    expect(scoreOf(cand({ rule: "R4_revision_due", conceptId: "x", overdueDays: 500 }), POLICY, new Set())).toBe(base + POLICY.overdueBonusCap);
    expect(scoreOf(cand({ rule: "R2_partial", conceptId: "x", overdueDays: 500 }), POLICY, new Set())).toBe(POLICY.base.R2_partial);
  });
  it("a goal BOOSTS the concepts in its closure and never hides anything else", () => {
    const cs = [cand({ rule: "R2_partial", conceptId: "in", conceptName: "In" }), cand({ rule: "R1_prerequisite", conceptId: "out", conceptName: "Out" })];
    const plain = run(cs);
    const boosted = run(cs, { goal: ["in"] });
    expect(plain[0].conceptId).toBe("out");
    expect(boosted[0].conceptId).toBe("in"); // 55 + 15 > 70
    expect(boosted.map((x) => x.conceptId).sort()).toEqual(["in", "out"]); // still both there
  });
  it("keeps one recommendation per concept (the highest), at most two per topic (none for a concept without a topic), at most five overall", () => {
    const one = run([cand({ rule: "R2_partial", conceptId: "x" }), cand({ rule: "R3_repeated_difficulty", conceptId: "x" })]);
    expect(one).toHaveLength(1);
    expect(one[0].rule).toBe("R3_repeated_difficulty");
    const topical = run(["a", "b", "c", "d"].map((id) => cand({ rule: "R2_partial", conceptId: id, conceptName: id, topic: "T" })));
    expect(topical).toHaveLength(2);
    const free = run(Array.from({ length: 9 }, (_, i) => cand({ rule: "R2_partial", conceptId: `n${i}`, conceptName: `n${i}`, topic: null })));
    expect(free).toHaveLength(POLICY.maxActive);
  });
  it("drops candidates inside a dismissal cooldown, for that concept and rule only", () => {
    const cs = [cand({ rule: "R2_partial", conceptId: "x" }), cand({ rule: "R5_ready_to_proceed", conceptId: "y" })];
    const r = run(cs, { suppressed: [candidateKey({ conceptId: "x", rule: "R2_partial" })] });
    expect(r.map((x) => x.conceptId)).toEqual(["y"]);
    expect(run([cand({ rule: "R3_repeated_difficulty", conceptId: "x" })], { suppressed: [candidateKey({ conceptId: "x", rule: "R2_partial" })] })).toHaveLength(1);
  });
  it("the policy configuration is valid, and an out-of-range configuration is refused", () => {
    expect(policyConfigSchema.safeParse(DEFAULT_POLICY).success).toBe(true);
    expect(policyConfigSchema.safeParse({ ...DEFAULT_POLICY, maxActive: 50 }).success).toBe(false);
    expect(policyConfigSchema.safeParse({ ...DEFAULT_POLICY, cooldownDays: { ...DEFAULT_POLICY.cooldownDays, not_now: -1 } }).success).toBe(false);
  });
});

describe("the whole pipeline (fixture graph)", () => {
  const p = (states: Parameters<typeof mkInput>[0], o: Parameters<typeof mkInput>[1] = {}, extra: { goal?: string[]; suppressed?: string[] } = {}) =>
    plan(mkInput(states, o), POLICY, { goalClosure: new Set(extra.goal ?? []), suppressed: new Set(extra.suppressed ?? []), policyVersion: 1 });

  it("a new learner sees R0 only, with basis no_evidence", () => {
    const r = p({});
    expect(r.basis).toBe("no_evidence");
    expect(r.items.map((i) => i.rule)).toEqual(["R0_get_started", "R0_get_started"]);
    expect(r.items.map((i) => i.rank)).toEqual([1, 2]);
  });
  it("is capped at five, one per concept, and carries an action and an explanation for each", () => {
    const r = p({ [C.table]: "demonstrated", [C.primaryKey]: "partial", [C.foreignKey]: "partial", [C.join]: "suspected_gap", [C.index]: "demonstrated" }, { due: { [C.table]: 4, [C.index]: 2 } });
    expect(r.basis).toBe("states");
    expect(r.items.length).toBeLessThanOrEqual(5);
    expect(new Set(r.items.map((i) => i.conceptId)).size).toBe(r.items.length);
    for (const i of r.items) {
      expect(i.action.href.startsWith("/dashboard/")).toBe(true);
      expect(i.text.length).toBeGreaterThan(0);
      expect(i.factsHash).toMatch(/^[0-9a-f]{32}$/);
    }
    expect(r.items[0].rule).toBe("R4_revision_due"); // the most overdue review first
    expect(r.items[0].conceptId).toBe(C.table);
  });
  it("nothing_needed when evidence exists and every concept is demonstrated", () => {
    const all = Object.fromEntries(FIXTURE_GRAPH.concepts.map((c) => [c.id, "demonstrated" as const]));
    const r = p(all);
    expect(r.items).toEqual([]);
    expect(r.basis).toBe("nothing_needed");
  });
  it("is deterministic and the facts hash changes only when the facts change", () => {
    const s = { [C.table]: "demonstrated", [C.primaryKey]: "partial" } as const;
    expect(p(s).items.map((i) => [i.conceptId, i.rule, i.rank, i.factsHash])).toEqual(p(s).items.map((i) => [i.conceptId, i.rule, i.rank, i.factsHash]));
    const a = p({ ...s }, { due: { [C.table]: 1 } }).items.find((i) => i.rule === "R4_revision_due")!;
    const b = p({ ...s }, { due: { [C.table]: 2 } }).items.find((i) => i.rule === "R4_revision_due")!;
    expect(a.factsHash).not.toBe(b.factsHash);
    expect(p({ ...s }, { due: { [C.table]: 1 } }).items.find((i) => i.rule === "R4_revision_due")!.factsHash).toBe(a.factsHash);
  });
  it("a goal moves its concepts up but the other suggestions remain", () => {
    const states = { [C.table]: "demonstrated", [C.primaryKey]: "demonstrated", [C.foreignKey]: "partial", [C.index]: "partial" } as const;
    const plain = p({ ...states }).items.map((i) => i.conceptId);
    const closure = goalClosure(FIXTURE_GRAPH, [C.index]);
    expect([...closure].sort()).toEqual([C.index, C.primaryKey, C.table].sort());
    const goal = p({ ...states }, {}, { goal: [...closure] }).items.map((i) => i.conceptId);
    expect(goal[0]).toBe(C.index);
    expect([...goal].sort()).toEqual([...plain].sort());
  });
  it("a dismissed suggestion is not offered again inside its cooldown", () => {
    const first = p({}).items[0];
    const after = p({}, {}, { suppressed: [candidateKey({ conceptId: first.conceptId, rule: first.rule })] });
    expect(after.items.map((i) => i.conceptId)).not.toContain(first.conceptId);
  });
});

describe("the eligible-set guard (an AI step could only ever choose from the eligible set)", () => {
  it("accepts keys inside the set and rejects any key outside it", () => {
    const r = plan(mkInput({ [C.join]: "partial" }), POLICY, { goalClosure: new Set(), suppressed: SUPPRESS_NONE, policyVersion: 1 });
    expect(selectFromEligible(r.eligibleKeys.slice(0, 2), r.eligibleKeys)).toEqual(r.eligibleKeys.slice(0, 2));
    expect(() => selectFromEligible([`${FX.deleted}|R3_repeated_difficulty`], r.eligibleKeys)).toThrow(IneligibleSelectionError);
    expect(() => selectFromEligible([r.eligibleKeys[0], `${C.join}|R4_revision_due`], r.eligibleKeys)).toThrow(IneligibleSelectionError);
    expect(selectFromEligible([r.eligibleKeys[0], r.eligibleKeys[0]], r.eligibleKeys)).toHaveLength(1);
  });
});
