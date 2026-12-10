import { describe, expect, it } from "vitest";
import { KNOWLEDGE_STATES, type KnowledgeState } from "../../../src/contracts/learning/common";
import { FIXTURE_GRAPH, FX } from "../../../src/testing/learning";
import { eligible, frontierPrerequisite, hasNoEvidence } from "../../../src/server/modules/recommendations/eligibility";
import { buildDag, depths } from "../../../src/server/modules/recommendations/graph";
import { C, mkInput, NAME, POLICY } from "./helpers";

const rules = (input = mkInput()) => eligible(input, POLICY);
const of = (rule: string, input = mkInput()) => rules(input).filter((c) => c.rule === rule);

describe("R0: nothing answered anywhere", () => {
  it("offers only R0, at most three roots, the one with most dependents first", () => {
    const r = rules(mkInput());
    expect(r.every((c) => c.rule === "R0_get_started")).toBe(true);
    expect(r.map((c) => c.conceptId)).toEqual([C.table, C.transaction]); // the only two roots: Table (5 dependents), Transaction (0)
    expect(r.length).toBeLessThanOrEqual(POLICY.startConcepts);
  });
  it("is a check by default, study when the learner prefers reading and a verified source exists, a check again after 'already know this'", () => {
    expect(rules(mkInput())[0].mode).toBe("check");
    expect(rules(mkInput({}, { prefersReading: true, sources: [C.table] }))[0]).toMatchObject({ mode: "study", materialId: expect_material() });
    expect(rules(mkInput({}, { prefersReading: true }))[0].mode).toBe("check"); // no source: cannot offer study
    expect(rules(mkInput({}, { prefersReading: true, sources: [C.table], preferCheck: [C.table] }))[0].mode).toBe("check");
  });
  it("is not offered once any answer exists, even for a concept that is still not assessed", () => {
    expect(hasNoEvidence(mkInput({}, { observed: { [C.join]: 1 } }))).toBe(false);
    expect(of("R0_get_started", mkInput({}, { observed: { [C.join]: 1 } }))).toHaveLength(0);
  });
  it("offers nothing for a subject with no confirmed concepts", () => {
    expect(rules(mkInput({}, { graph: { ...FIXTURE_GRAPH, concepts: [], edges: [] } }))).toEqual([]);
  });
});
function expect_material() { return "00000000-0000-4000-8000-00000000aaaa"; }

describe("R1: prerequisite first", () => {
  it("points at the frontier prerequisite of a partial concept, naming what led there", () => {
    const r = of("R1_prerequisite", mkInput({ [C.join]: "partial", [C.foreignKey]: "partial" }));
    expect(r).toHaveLength(1);
    expect(r[0].conceptId).toBe(C.table); // Table: undemonstrated, all of its (no) prerequisites demonstrated
    expect(r[0].becauseOf.map((b) => b.name)).toEqual(["Foreign key", "Join"]);
  });
  it("stops at a demonstrated prerequisite: with everything below demonstrated there is no R1", () => {
    expect(of("R1_prerequisite", mkInput({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated", [C.foreignKey]: "partial" }))).toHaveLength(0);
  });
  it("chooses the frontier that the most undemonstrated concepts build on", () => {
    // Join (partial) needs Foreign key and Primary key chain; Table demonstrated, Primary key is the only frontier.
    const r = of("R1_prerequisite", mkInput({ [C.table]: "demonstrated", [C.join]: "suspected_gap" }));
    expect(r.map((c) => c.conceptId)).toEqual([C.primaryKey]);
    expect(r[0].becauseOf[0].state).toBe("suspected_gap");
  });
  it("is never raised because of a not_assessed concept, and uses a verified source for study, else the companion", () => {
    expect(of("R1_prerequisite", mkInput({ [C.join]: "not_assessed", [C.index]: "demonstrated" }))).toHaveLength(0);
    const s = { [C.table]: "demonstrated", [C.join]: "partial" } as const;
    expect(of("R1_prerequisite", mkInput({ ...s }, { sources: [C.primaryKey] }))[0]).toMatchObject({ mode: "study" });
    expect(of("R1_prerequisite", mkInput({ ...s }))[0].mode).toBe("companion");
    expect(of("R1_prerequisite", mkInput({ ...s }, { sources: [C.primaryKey], preferCheck: [C.primaryKey] }))[0].mode).toBe("check");
  });
});

describe("R2, R3, R4, R5", () => {
  it("R2 is only for partial concepts and not for one that is already the R1 target", () => {
    const r = of("R2_partial", mkInput({ [C.join]: "partial", [C.foreignKey]: "partial" }));
    expect(r.map((c) => c.conceptId).sort()).toEqual([C.foreignKey, C.join].sort());
    const both = mkInput({ [C.primaryKey]: "partial", [C.foreignKey]: "partial", [C.table]: "demonstrated" });
    expect(of("R1_prerequisite", both).map((c) => c.conceptId)).toEqual([C.primaryKey]); // Primary key is the frontier for Foreign key
    expect(of("R2_partial", both).map((c) => c.conceptId)).toEqual([C.foreignKey]); // not Primary key: it already has an R1
  });
  it("R3 is only for a suspected gap, with a follow-up check after an earlier companion suggestion ended", () => {
    expect(of("R3_repeated_difficulty", mkInput({ [C.index]: "partial" }))).toHaveLength(0);
    expect(of("R3_repeated_difficulty", mkInput({ [C.index]: "suspected_gap" }))[0].mode).toBe("companion");
    expect(of("R3_repeated_difficulty", mkInput({ [C.index]: "suspected_gap" }, { followUp: [C.index] }))[0].mode).toBe("follow_up_check");
  });
  it("R4 is for a due concept the learner has shown (demonstrated or partial); never for not_assessed or a suspected gap", () => {
    const due = { [C.table]: 3, [C.primaryKey]: 3, [C.foreignKey]: 3 };
    const r = of("R4_revision_due", mkInput({ [C.table]: "demonstrated", [C.primaryKey]: "partial", [C.foreignKey]: "suspected_gap" }, { due }));
    expect(r.map((c) => c.conceptId).sort()).toEqual([C.table, C.primaryKey].sort());
    expect(r.every((c) => c.overdueDays === 3 && c.mode === "review")).toBe(true);
    expect(of("R4_revision_due", mkInput({}, { due: { [C.join]: 9 } }))).toHaveLength(0);
  });
  it("R5 needs every confirmed prerequisite demonstrated (a root qualifies once evidence exists)", () => {
    const r = of("R5_ready_to_proceed", mkInput({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated" }));
    expect(r.map((c) => NAME[c.conceptId]).sort()).toEqual(["Foreign key", "Index", "Transaction"]);
    expect(r.find((c) => c.conceptId === C.foreignKey)!.prerequisiteNames).toEqual(["Primary key"]);
    expect(of("R5_ready_to_proceed", mkInput({ [C.table]: "partial" })).map((c) => c.conceptId)).toEqual([C.transaction]); // Primary key waits for Table
  });
});

describe("invariants over every combination of states (4^7 = 16384)", () => {
  const ids = FIXTURE_GRAPH.concepts.map((c) => c.id);
  const total = KNOWLEDGE_STATES.length ** ids.length;
  const combos = function* () {
    for (let n = 0; n < total; n++) {
      const states: Record<string, KnowledgeState> = {};
      ids.forEach((id, i) => (states[id] = KNOWLEDGE_STATES[Math.floor(n / KNOWLEDGE_STATES.length ** i) % KNOWLEDGE_STATES.length]));
      yield states;
    }
  };
  it("not assessed is never treated as a weakness; every rule fires only on its stated facts", () => {
    const dag = buildDag(FIXTURE_GRAPH);
    for (const states of combos()) {
      const input = mkInput(states);
      const noEv = hasNoEvidence(input);
      const all = rules(input);
      if (noEv) expect(all.every((c) => c.rule === "R0_get_started")).toBe(true);
      for (const c of all) {
        const st = states[c.conceptId];
        if (c.rule === "R2_partial") expect(st).toBe("partial");
        if (c.rule === "R3_repeated_difficulty") expect(st).toBe("suspected_gap");
        if (c.rule === "R4_revision_due") expect(["demonstrated", "partial"]).toContain(st);
        if (c.rule === "R5_ready_to_proceed") {
          expect(st).toBe("not_assessed");
          expect((dag.prereqs.get(c.conceptId) ?? []).every((p) => states[p] === "demonstrated")).toBe(true);
        }
        if (c.rule === "R1_prerequisite") {
          expect(st).not.toBe("demonstrated");
          expect(c.becauseOf.length).toBeGreaterThan(0);
          expect(c.becauseOf.every((b) => b.state === "partial" || b.state === "suspected_gap")).toBe(true);
        }
      }
    }
  });
  it("is deterministic: the same input always gives the same candidates in the same order", () => {
    let n = 0;
    for (const states of combos()) if (n++ % 97 === 0) expect(rules(mkInput(states))).toEqual(rules(mkInput(states)));
  });
});

describe("graph handling", () => {
  it("ignores an edge that would close a cycle and never hangs", () => {
    const g = { ...FIXTURE_GRAPH, edges: [...FIXTURE_GRAPH.edges, { id: "00000000-0000-4000-8000-0000000002ff", fromConceptId: C.join, toConceptId: C.table, relation: "prerequisite" as const }] };
    const dag = buildDag(g);
    expect(dag.ignoredEdges).toBeGreaterThan(0);
    expect(() => depths(dag)).not.toThrow();
    expect(() => eligible(mkInput({ [C.join]: "partial" }, { graph: g }), POLICY)).not.toThrow();
  });
  it("ignores 'related' edges and edges to unknown concepts", () => {
    const g = { ...FIXTURE_GRAPH, edges: [{ id: "00000000-0000-4000-8000-0000000002a1", fromConceptId: C.transaction, toConceptId: C.table, relation: "related" as const }, { id: "00000000-0000-4000-8000-0000000002a2", fromConceptId: FX.deleted, toConceptId: C.table, relation: "prerequisite" as const }] };
    const dag = buildDag(g);
    expect(dag.prereqs.get(C.table)).toEqual([]);
    expect(dag.ignoredEdges).toBe(1);
  });
  it("frontierPrerequisite returns null when every prerequisite is demonstrated", () => {
    const input = mkInput({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated", [C.foreignKey]: "demonstrated", [C.join]: "partial" });
    const dag = buildDag(input.graph);
    expect(frontierPrerequisite(input, dag, C.join, depths(dag), (id) => NAME[id])).toBeNull();
  });
});
