import { describe, expect, it } from "vitest";
import { learnerConceptStateSchema } from "../../../src/contracts/learning/learner-state";
import type { KnowledgeState } from "../../../src/contracts/learning/common";
import type { LearnerStateReader, RevisionStatusReader } from "../../../src/server/ports/ports";
import { FIXTURE_GRAPH, FX, MockLearnerStateProvider, MockRevisionStatusProvider, revisionRow } from "../../../src/testing/learning";
import { plan } from "../../../src/server/modules/recommendations/plan";
import type { EligibilityInput } from "../../../src/server/modules/recommendations/types";
import { C, POLICY } from "./helpers";

/** Builds the engine's input the way the engine does: only through the port interfaces. */
async function inputFrom(states: LearnerStateReader, revisions: RevisionStatusReader): Promise<EligibilityInput> {
  const s = await states.getSubjectStates({ userId: FX.userA, subjectId: FX.subject });
  const r = await revisions.getSubjectRevisions({ userId: FX.userA, subjectId: FX.subject });
  return { subjectId: FX.subject, graph: FIXTURE_GRAPH, states: new Map(s.map((x) => [x.conceptId, x])), revisions: new Map(r.map((x) => [x.conceptId, x])), sources: new Map(), prefersReading: false, preferCheck: new Set(), followUp: new Set() };
}
const run = (i: EligibilityInput) => plan(i, POLICY, { goalClosure: new Set(), suppressed: new Set(), policyVersion: 1 });
const mockStates = (states: Partial<Record<string, KnowledgeState>>) => new MockLearnerStateProvider({ states });
const noRevisions = () => new MockRevisionStatusProvider([]);
const shown = (r: ReturnType<typeof run>) => r.items.map((i) => `${i.rule.split("_")[0]}:${i.conceptName}`);

describe("the six situations of the specification (section 16), through the ports", () => {
  it("a new learner: R0 offers Table", async () => {
    const r = run(await inputFrom(mockStates({}), noRevisions()));
    expect(r.basis).toBe("no_evidence");
    expect(shown(r)[0]).toBe("R0:Table");
  });
  it("Table demonstrated, Primary key not assessed: R5 offers Primary key", async () => {
    const r = run(await inputFrom(mockStates({ [C.table]: "demonstrated" }), noRevisions()));
    expect(shown(r)).toContain("R5:Primary key");
    expect(shown(r)).not.toContain("R5:Foreign key"); // its prerequisite is not demonstrated yet
  });
  it("Foreign key a suspected gap with Primary key partial: R3 for Foreign key and R1 pointing at the prerequisite (Primary key once Table is demonstrated)", async () => {
    const r = run(await inputFrom(mockStates({ [C.table]: "demonstrated", [C.primaryKey]: "partial", [C.foreignKey]: "suspected_gap" }), noRevisions()));
    expect(shown(r)).toContain("R3:Foreign key");
    const r1 = r.items.find((i) => i.rule === "R1_prerequisite")!;
    expect(r1.conceptName).toBe("Primary key");
    expect(r1.becauseOf.map((b) => b.name)).toEqual(["Foreign key"]);
    // Without Table demonstrated the frontier is one step lower, by the specification's own definition of frontier.
    const lower = run(await inputFrom(mockStates({ [C.primaryKey]: "partial", [C.foreignKey]: "suspected_gap" }), noRevisions()));
    expect(lower.items.find((i) => i.rule === "R1_prerequisite")!.conceptName).toBe("Table");
  });
  it("Join partial with Foreign key partial: R2 and R1", async () => {
    const r = run(await inputFrom(mockStates({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated", [C.join]: "partial", [C.foreignKey]: "partial" }), noRevisions()));
    expect(shown(r)).toContain("R1:Foreign key"); // Foreign key is the frontier under Join, so it is the R1 target (and gets no separate R2)
    expect(shown(r)).toContain("R2:Join");
    expect(shown(r)).not.toContain("R2:Foreign key");
    expect(r.items.find((i) => i.rule === "R1_prerequisite")!.becauseOf.map((b) => b.name)).toEqual(["Join"]);
  });
  it("Index demonstrated and due: R4", async () => {
    const r = run(await inputFrom(mockStates({ [C.index]: "demonstrated" }), new MockRevisionStatusProvider([revisionRow(C.index, "due", { overdueDays: 4 })])));
    expect(shown(r)).toContain("R4:Index");
    expect(r.items.find((i) => i.rule === "R4_revision_due")!.overdueDays).toBe(4);
  });
  it("everything demonstrated: nothing needed", async () => {
    const r = run(await inputFrom(mockStates(Object.fromEntries(FIXTURE_GRAPH.concepts.map((c) => [c.id, "demonstrated" as const]))), noRevisions()));
    expect(r.items).toEqual([]);
    expect(r.basis).toBe("nothing_needed");
  });
});

describe("conformance: the engine's input from a provider obeys the contract and gives the same recommendations", () => {
  // At integration, add B7's real reader and B9's real provider to this list (built over the same states); every test below then runs on it too.
  const providers: Array<{ name: string; states: (s: Partial<Record<string, KnowledgeState>>) => LearnerStateReader; revisions: () => RevisionStatusReader }> = [{ name: "mock", states: mockStates, revisions: noRevisions }];
  const states = { [C.table]: "demonstrated", [C.primaryKey]: "partial", [C.foreignKey]: "suspected_gap" } as const;

  for (const p of providers) {
    it(`${p.name}: every state satisfies learnerConceptStateSchema, and the reader is TOTAL over the confirmed concepts`, async () => {
      const all = await p.states({ ...states }).getSubjectStates({ userId: FX.userA, subjectId: FX.subject });
      expect(all).toHaveLength(FIXTURE_GRAPH.concepts.length);
      for (const s of all) expect(learnerConceptStateSchema.safeParse(s).success).toBe(true);
      expect(all.find((s) => s.conceptId === C.join)!.state).toBe("not_assessed"); // never omitted
    });
    it(`${p.name}: a different learner gets nothing (isolation)`, async () => {
      expect(await p.states({ ...states }).getSubjectStates({ userId: FX.userB, subjectId: FX.subject })).toEqual([]);
    });
    it(`${p.name}: the recommendations are the same as from the plain input`, async () => {
      const viaPort = run(await inputFrom(p.states({ ...states }), p.revisions()));
      const direct = (await import("./helpers")).mkInput({ ...states });
      expect(shown(viaPort)).toEqual(shown(run(direct)));
    });
  }
});
