import { describe, expect, it } from "vitest";
import type { KnowledgeState } from "../../../src/contracts/learning/common";
import { FIXTURE_GRAPH } from "../../../src/testing/learning";
import { goalClosure, learningPath, MAX_NEXT } from "../../../src/server/modules/recommendations/path";
import { C, NAME } from "./helpers";

const states = (o: Partial<Record<string, KnowledgeState>>) => new Map(Object.entries(o).map(([k, v]) => [k, v as KnowledgeState]));

describe("learning path", () => {
  it("lists every confirmed concept in prerequisite order, ties by name", () => {
    const p = learningPath(FIXTURE_GRAPH, states({}), null);
    expect(p).toHaveLength(FIXTURE_GRAPH.concepts.length);
    const pos = new Map(p.map((s, i) => [s.conceptId, i]));
    for (const e of FIXTURE_GRAPH.edges) expect(pos.get(e.fromConceptId)!).toBeLessThan(pos.get(e.toConceptId)!);
    expect(p.map((s) => s.name)).toEqual(["Table", "Primary key", "Foreign key", "Index", "Join", "Normalisation", "Transaction"]);
  });
  it("marks Next on at most three concepts that are not demonstrated and whose prerequisites are", () => {
    const p = learningPath(FIXTURE_GRAPH, states({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated" }), null);
    const next = p.filter((s) => s.isNext).map((s) => s.name);
    expect(next.length).toBeLessThanOrEqual(MAX_NEXT);
    expect(next).toEqual(["Foreign key", "Index", "Transaction"]);
    expect(p.find((s) => s.name === "Table")!.isNext).toBe(false); // demonstrated
    expect(p.find((s) => s.name === "Join")!.isNext).toBe(false); // prerequisite not demonstrated
  });
  it("never marks more than three Next, however many concepts are ready", () => {
    const flat = { ...FIXTURE_GRAPH, edges: [] }; // seven independent concepts: all ready
    const p = learningPath(flat, states({}), null);
    expect(p.filter((s) => s.isNext)).toHaveLength(MAX_NEXT);
    expect(p.slice(0, MAX_NEXT).every((s) => s.isNext)).toBe(true); // the first three in path order
  });
  it("with a goal, shows only the goal and what it builds on, and marks the goal's concepts", () => {
    const p = learningPath(FIXTURE_GRAPH, states({}), [C.index]);
    expect(p.map((s) => s.conceptId)).toEqual([C.table, C.primaryKey, C.index]);
    expect(p.map((s) => s.inGoal)).toEqual([false, false, true]);
    expect(p[2].prerequisites).toEqual([C.primaryKey]);
    expect([...goalClosure(FIXTURE_GRAPH, [C.join])].map((id) => NAME[id]).sort()).toEqual(["Foreign key", "Join", "Primary key", "Table"]);
  });
  it("ignores unknown goal concepts and an edge that would close a cycle, and always terminates", () => {
    const g = { ...FIXTURE_GRAPH, edges: [...FIXTURE_GRAPH.edges, { id: "00000000-0000-4000-8000-0000000002ee", fromConceptId: C.join, toConceptId: C.table, relation: "prerequisite" as const }] };
    expect(learningPath(g, states({}), null)).toHaveLength(g.concepts.length);
    expect(learningPath(FIXTURE_GRAPH, states({}), ["00000000-0000-4000-8000-0000000000ff"])).toEqual([]);
  });
});
