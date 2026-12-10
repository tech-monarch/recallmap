import { describe, expect, it } from "vitest";
import { FX } from "../../../src/testing/learning";
import { diffLive, type LiveRow, type Op } from "../../../src/server/modules/recommendations/lifecycle";
import { plan } from "../../../src/server/modules/recommendations/plan";
import type { PlannedRecommendation } from "../../../src/server/modules/recommendations/types";
import { C, mkInput, POLICY } from "./helpers";

const NOW = new Date("2026-12-06T12:00:00Z");
const opts = (o: Partial<Parameters<typeof diffLive>[2]> = {}) => ({ now: NOW, expireAfterDays: 21, policyVersion: 1, actedSince: () => false, ...o });
const items = (states: Parameters<typeof mkInput>[0], o: Parameters<typeof mkInput>[1] = {}): PlannedRecommendation[] => plan(mkInput(states, o), POLICY, { goalClosure: new Set(), suppressed: new Set(), policyVersion: 1 }).items;

/** A tiny in-memory model of the table, to prove that applying the operations makes the next diff empty (idempotence). */
class Model {
  rows: Array<LiveRow & { closed?: string }> = [];
  private n = 0;
  live(): LiveRow[] { return this.rows.filter((r) => !r.closed); }
  apply(ops: Op[]) {
    for (const op of ops) {
      if (op.kind === "close") this.rows.find((r) => r.id === op.id)!.closed = op.status;
      else if (op.kind === "update") { const r = this.rows.find((x) => x.id === op.id)!; r.rank = op.item.rank; if (op.rewrite) { r.factsHash = op.item.factsHash; r.policyVersion = 1; } }
      else this.rows.push({ id: `row${++this.n}`, conceptId: op.item.conceptId, ruleCode: op.item.rule, status: "offered", factsHash: op.item.factsHash, rank: op.item.rank, policyVersion: 1, actedAt: null });
    }
  }
}

describe("lifecycle: what a refresh writes", () => {
  const states = { [C.table]: "demonstrated", [C.primaryKey]: "partial", [C.foreignKey]: "suspected_gap" } as const;
  it("first refresh inserts everything; an identical second refresh writes NOTHING (idempotent, no churn)", () => {
    const m = new Model();
    const a = items({ ...states }, { due: { [C.table]: 2 } });
    const first = diffLive(m.live(), a, opts());
    expect(first.every((o) => o.kind === "insert")).toBe(true);
    expect(first).toHaveLength(a.length);
    m.apply(first);
    expect(diffLive(m.live(), items({ ...states }, { due: { [C.table]: 2 } }), opts())).toEqual([]);
  });
  it("changed facts update the SAME row (same id), they do not add a row", () => {
    const m = new Model();
    m.apply(diffLive(m.live(), items({ ...states }, { due: { [C.table]: 2 } }), opts()));
    const ids = m.live().map((r) => r.id);
    const ops = diffLive(m.live(), items({ ...states }, { due: { [C.table]: 3 } }), opts());
    expect(ops.map((o) => o.kind)).toEqual(["update"]);
    m.apply(ops);
    expect(m.live().map((r) => r.id)).toEqual(ids);
    expect(diffLive(m.live(), items({ ...states }, { due: { [C.table]: 3 } }), opts())).toEqual([]);
  });
  it("a recommendation that no longer applies expires; one replaced by another rule for the same concept is superseded", () => {
    const m = new Model();
    m.apply(diffLive(m.live(), items({ [C.index]: "partial" }), opts()));
    const row = m.live().find((r) => r.conceptId === C.index)!;
    expect(row.ruleCode).toBe("R2_partial");
    const toGap = diffLive(m.live(), items({ [C.index]: "suspected_gap" }), opts());
    expect(toGap.find((o) => o.kind === "close" && o.id === row.id)).toMatchObject({ status: "superseded" });
    m.apply(toGap);
    const allDemo = diffLive(m.live(), [], opts());
    expect(allDemo.every((o) => o.kind === "close" && o.status === "expired")).toBe(true);
  });
  it("accepted: kept while eligible and unacted; completed once the learner acted (new evidence or a review); expired when old", () => {
    const acc = (acted: string): LiveRow => ({ id: "acc", conceptId: C.index, ruleCode: "R2_partial", status: "accepted", factsHash: items({ [C.index]: "partial" }).find((i) => i.conceptId === C.index)!.factsHash, rank: items({ [C.index]: "partial" }).find((i) => i.conceptId === C.index)!.rank, policyVersion: 1, actedAt: new Date(acted) });
    const cur = items({ [C.index]: "partial" });
    const mine = (ops: Op[]) => ops.filter((o) => (o.kind === "insert" ? o.item.conceptId : o.id === "acc" ? C.index : "") === C.index); // only what concerns the accepted concept
    expect(mine(diffLive([acc("2026-12-05T00:00:00Z")], cur, opts()))).toEqual([]);
    const done = mine(diffLive([acc("2026-12-05T00:00:00Z")], cur, opts({ actedSince: (id) => id === C.index })));
    expect(done[0]).toMatchObject({ kind: "close", status: "completed" });
    expect(done.some((o) => o.kind === "insert" && o.item.conceptId === C.index)).toBe(true); // still partial: offered again as a NEW row
    expect(mine(diffLive([acc("2026-11-01T00:00:00Z")], cur, opts()))[0]).toMatchObject({ kind: "close", status: "expired" });
  });
  it("an offered row whose policy version changed is rewritten; an accepted row keeps its wording when only its rank moves", () => {
    const cur = items({ [C.index]: "partial" });
    const i = cur.find((x) => x.conceptId === C.index)!;
    const offered: LiveRow = { id: "o", conceptId: i.conceptId, ruleCode: i.rule, status: "offered", factsHash: i.factsHash, rank: i.rank, policyVersion: 1, actedAt: null };
    expect(diffLive([offered], cur, opts({ policyVersion: 2 }))[0]).toMatchObject({ kind: "update", rewrite: true });
    const accepted: LiveRow = { ...offered, status: "accepted", rank: i.rank + 1, actedAt: new Date("2026-12-05T00:00:00Z") };
    expect(diffLive([accepted], cur, opts())[0]).toMatchObject({ kind: "update", rewrite: false });
  });
  it("never produces two live rows for one concept and rule, whatever the history", () => {
    const m = new Model();
    const seq = [{ [C.index]: "partial" }, { [C.index]: "suspected_gap" }, { [C.index]: "partial" }, {}, { [C.index]: "partial" }] as const;
    for (const s of seq) {
      m.apply(diffLive(m.live(), items({ ...s }), opts()));
      const keys = m.live().map((r) => `${r.conceptId}|${r.ruleCode}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(FX.subject).toBeDefined();
  });
});
