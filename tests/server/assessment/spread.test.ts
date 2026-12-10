import { describe, expect, it } from "vitest";
import { spreadByConcept } from "../../../src/server/modules/assessment/assessment-service";
import { hash32 } from "../../../src/server/modules/assessment/text";

const items = (counts: number[]) => counts.flatMap((n, c) => Array.from({ length: n }, (_, i) => ({ conceptId: `c${c}`, id: `${c}-${i}` })));
const adjacent = (xs: Array<{ conceptId: string }>) => xs.filter((x, i) => i > 0 && x.conceptId === xs[i - 1].conceptId).length;

describe("spreadByConcept: two questions about one concept are never adjacent when that is possible", () => {
  it("holds for 2000 pseudo-random shapes (feasible whenever no concept has more than ceil(n/2) items), in any starting order", () => {
    let feasible = 0;
    for (let t = 0; t < 2000; t++) {
      const k = 1 + (hash32(`k${t}`) % 6);
      const counts = Array.from({ length: k }, (_, c) => 1 + (hash32(`n${t}-${c}`) % 5));
      const xs = items(counts).sort((a, b) => hash32(`${t}${a.id}`) - hash32(`${t}${b.id}`)); // any order, as the seeded shuffle gives
      const out = spreadByConcept(xs);
      expect(out).toHaveLength(xs.length);
      expect(new Set(out.map((o) => o.id))).toEqual(new Set(xs.map((o) => o.id))); // nothing lost, nothing duplicated
      if (Math.max(...counts) <= Math.ceil(xs.length / 2)) { feasible++; expect(adjacent(out), JSON.stringify(counts)).toBe(0); }
    }
    expect(feasible).toBeGreaterThan(500);
  });
  it("the case that broke the first version: four concepts, two questions each, eight in a row", () => {
    for (let t = 0; t < 300; t++) expect(adjacent(spreadByConcept(items([2, 2, 2, 2]).sort((a, b) => hash32(`${t}${a.id}`) - hash32(`${t}${b.id}`))))).toBe(0);
  });
  it("when avoiding repeats is impossible it keeps every item and puts the unavoidable repeats at the end", () => {
    const out = spreadByConcept(items([5, 1]));
    expect(out).toHaveLength(6);
    expect(adjacent(out)).toBe(3);
    expect(spreadByConcept([])).toEqual([]);
  });
  it("is stable for one concept and keeps the seeded order as the tie-break", () => {
    expect(spreadByConcept(items([3])).map((x) => x.id)).toEqual(["0-0", "0-1", "0-2"]);
    expect(spreadByConcept(items([1, 1, 1])).map((x) => x.id)).toEqual(["0-0", "1-0", "2-0"]);
  });
});
