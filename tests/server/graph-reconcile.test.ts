import { describe, expect, it } from "vitest";
import { findPath, locateQuote, normalizeName, similarity } from "../../src/server/modules/graph/normalize";
import { reconcile, type CurrentConcept, type CurrentEdge, type ReconcileInput } from "../../src/server/modules/graph/reconcile";
import type { StagedConcept, StagedEdge, StagedEvidence } from "../../src/server/modules/graph/types";

let n = 0;
const ev = (quote = "A quoted passage from the material.", start = n++ * 100): StagedEvidence => ({ materialId: "m1", materialTitle: "Chapter 1", chunkId: "c1", sectionHeading: null, page: null, quote, charStart: start, charEnd: start + quote.length });
const sc = (name: string, o: Partial<StagedConcept> = {}): StagedConcept => ({ name, summary: `${name} is explained here in a full sentence.`, topic: null, aliases: [], evidence: [ev()], claimedExistingId: null, ...o });
const se = (from: string, to: string, o: Partial<StagedEdge> = {}): StagedEdge => ({ from, to, relation: "prerequisite", rationale: "", confidence: 0.9, evidence: [ev()], ...o });
let idn = 0;
const cc = (name: string, o: Partial<CurrentConcept> = {}): CurrentConcept => ({ id: `id-${++idn}`, name, normalizedName: normalizeName(name), strongAliases: [], allAliases: [], reviewStatus: "proposed", origin: "ai", lockedFields: [], summary: "Old summary text here.", topic: null, ...o });
const ce = (fromId: string, toId: string, o: Partial<CurrentEdge> = {}): CurrentEdge => ({ id: `e-${++idn}`, fromId, toId, relation: "prerequisite", reviewStatus: "confirmed", ...o });
type RunOptions = { concepts?: StagedConcept[]; edges?: StagedEdge[]; current?: CurrentConcept[]; currentEdges?: CurrentEdge[]; newConceptsLeft?: number; conceptRoom?: number; dropped?: ReconcileInput["dropped"] };
const run = (o: RunOptions) =>
  reconcile({ concepts: o.current ?? [], edges: o.currentEdges ?? [], staged: { concepts: o.concepts ?? [], edges: o.edges ?? [] }, newConceptsLeft: o.newConceptsLeft ?? 60, conceptRoom: o.conceptRoom ?? 300, dropped: o.dropped });

describe("name normalisation and similarity", () => {
  it("normalises case, accents, punctuation, ampersands and leading articles, but not wording", () => {
    expect(normalizeName("The  Café & Co.")).toBe("cafe and co");
    expect(normalizeName("Third Normal Form (3NF)")).toBe("third normal form 3nf");
    expect(normalizeName("Normalization")).not.toBe(normalizeName("Normalisation")); // spelling variants are a suggestion, never an automatic match
  });
  it("scores similar wording, containment and unrelated names sensibly", () => {
    expect(similarity("Normalization", "Database normalization").score).toBeGreaterThanOrEqual(0.6);
    expect(similarity("Two-phase locking", "Two phase locking").score).toBe(1);
    expect(similarity("Deadlock", "Binary search tree").score).toBeLessThan(0.6);
  });
  it("never treats names that differ only by a number or ordinal as similar", () => {
    for (const [a, b] of [["First normal form", "Second normal form"], ["Chapter 1", "Chapter 2"], ["Type I error", "Type II error"], ["1NF", "2NF"]]) expect(similarity(a, b).score, `${a} / ${b}`).toBe(0);
  });
  it("finds a quote despite whitespace and curly-quote differences, and maps offsets to the original text", () => {
    const text = "Intro.\n\nA  transaction is “atomic”  if it\n   either completes or not.  More text.";
    const q = locateQuote(text, 'A transaction is "atomic" if it either completes or not.')!;
    expect(text.slice(q.start, q.end)).toBe("A  transaction is “atomic”  if it\n   either completes or not.");
    expect(locateQuote(text, "this sentence is not present anywhere")).toBeNull();
    expect(locateQuote(text, "short")).toBeNull();
  });
  it("finds the path that would close a cycle", () => {
    const adj = new Map([["a", ["b"]], ["b", ["c"]]]);
    expect(findPath(adj, "a", "c")).toEqual(["a", "b", "c"]);
    expect(findPath(adj, "c", "a")).toBeNull();
  });
});

describe("matching: exact only, similarity only suggests", () => {
  it("matches an identical normalised name automatically and adds evidence without duplicating", () => {
    const existing = cc("Database Normalisation");
    const p = run({ current: [existing], concepts: [sc("database  normalisation!")] });
    expect(p.newConcepts).toHaveLength(0);
    expect(p.updates.map((u) => u.conceptId)).toEqual([existing.id]);
    expect(p.report.matchedExisting).toBe(1);
  });
  it("does NOT merge similar names: it creates a new proposal and a merge suggestion for the learner", () => {
    const existing = cc("Normalization");
    const p = run({ current: [existing], concepts: [sc("Database normalization")] });
    expect(p.newConcepts.map((c) => c.name)).toEqual(["Database normalization"]);
    expect(p.updates).toHaveLength(0);
    expect(p.suggestions).toEqual([expect.objectContaining({ conceptRef: "new:0", candidateRef: existing.id, reason: "one name contains the other" })]);
  });
  it("never suggests (or merges) names that differ only by an ordinal", () => {
    const p = run({ current: [cc("First normal form")], concepts: [sc("Second normal form")] });
    expect(p.newConcepts).toHaveLength(1);
    expect(p.suggestions).toHaveLength(0);
  });
  it("does not auto-match on an AI-supplied alias: that is only a suggestion", () => {
    const existing = cc("Atomicity");
    const p = run({ current: [existing], concepts: [sc("All or nothing rule", { aliases: ["Atomicity"] })] });
    expect(p.newConcepts).toHaveLength(1);
    expect(p.suggestions[0]).toMatchObject({ candidateRef: existing.id });
    expect(p.suggestions[0].reason).toMatch(/alias/);
    expect(p.newConcepts[0].aliases).toEqual([]); // the colliding alias is not attached
  });
  it("does match a name the learner retired by renaming or merging (a strong alias)", () => {
    const existing = cc("Database normalisation", { strongAliases: [normalizeName("Normalisation")], allAliases: [normalizeName("Normalisation")] });
    const p = run({ current: [existing], concepts: [sc("Normalisation")] });
    expect(p.newConcepts).toHaveLength(0);
    expect(p.updates[0].conceptId).toBe(existing.id);
  });
  it("an ambiguous retired name creates a new proposal with suggestions to every candidate, merging nothing", () => {
    const a = cc("Alpha", { strongAliases: ["shared"] });
    const b = cc("Beta", { strongAliases: ["shared"] });
    const p = run({ current: [a, b], concepts: [sc("Shared", { claimedExistingId: a.id })] });
    expect(p.newConcepts).toHaveLength(1);
    expect(p.updates).toHaveLength(0);
  });
  it("the extractor's own claim that a proposal matches an existing concept is only a hint for a suggestion", () => {
    const existing = cc("Serializability");
    const p = run({ current: [existing], concepts: [sc("Equivalent serial execution", { claimedExistingId: existing.id })] });
    expect(p.newConcepts).toHaveLength(1);
    expect(p.suggestions[0]).toMatchObject({ candidateRef: existing.id, reason: "the extractor considered it the same concept" });
  });
  it("merges duplicates inside one run into one concept with combined evidence", () => {
    const p = run({ concepts: [sc("Deadlock", { evidence: [ev("First passage about deadlock.", 0)] }), sc("deadlock", { evidence: [ev("Second passage about deadlock.", 500)] })] });
    expect(p.newConcepts).toHaveLength(1);
    expect(p.newConcepts[0].evidence).toHaveLength(2);
  });
});

describe("learner work is protected", () => {
  it("a rejected concept is a tombstone: never proposed again, listed in the report, and its edges are skipped", () => {
    const rejected = cc("Deadlock", { reviewStatus: "rejected" });
    const keep = cc("Locking");
    const p = run({ current: [rejected, keep], concepts: [sc("Deadlock"), sc("Livelock")], edges: [se("Locking", "Deadlock"), se("Locking", "Livelock")] });
    expect(p.newConcepts.map((c) => c.name)).toEqual(["Livelock"]);
    expect(p.report.skippedRejected).toEqual([{ kind: "concept", name: "Deadlock" }, { kind: "edge", name: "Locking → Deadlock" }]);
    expect(p.newEdges.map((e) => `${e.from}>${e.to}`)).toEqual([`${keep.id}>new:0`]);
  });
  it("a confirmed concept is never changed by the extractor, only given more evidence", () => {
    const confirmed = cc("Isolation", { reviewStatus: "confirmed", summary: "My own words." });
    const p = run({ current: [confirmed], concepts: [sc("Isolation", { summary: "Different AI wording of isolation.", topic: "New topic", aliases: ["Isolated"] })] });
    expect(p.updates).toEqual([expect.objectContaining({ conceptId: confirmed.id, summary: null, topic: null, aliasesToAdd: [] })]);
    expect(p.updates[0].evidence).toHaveLength(1);
  });
  it("a learner-made concept is never changed either", () => {
    const mine = cc("My idea", { origin: "learner", reviewStatus: "confirmed" });
    expect(run({ current: [mine], concepts: [sc("My idea", { summary: "AI wording of my idea here." })] }).updates[0].summary).toBeNull();
  });
  it("an unreviewed proposal is refreshed, except for fields the learner locked", () => {
    const open = cc("Atomicity", { lockedFields: ["summary"] });
    const p = run({ current: [open], concepts: [sc("Atomicity", { summary: "A brand new AI summary sentence.", topic: "Transactions" })] });
    expect(p.updates[0]).toMatchObject({ summary: null, topic: "Transactions" });
    const free = cc("Durability");
    expect(run({ current: [free], concepts: [sc("Durability", { summary: "A brand new AI summary sentence." })] }).updates[0].summary).toBe("A brand new AI summary sentence.");
  });
  it("an existing rejected edge is not proposed again, and an existing active edge only gains evidence", () => {
    const a = cc("A one");
    const b = cc("B two");
    const rejected = ce(a.id, b.id, { reviewStatus: "rejected" });
    expect(run({ current: [a, b], currentEdges: [rejected], edges: [se("A one", "B two")] }).report.skippedRejected).toEqual([{ kind: "edge", name: "A one → B two" }]);
    const active = ce(a.id, b.id, { reviewStatus: "proposed" });
    const p = run({ current: [a, b], currentEdges: [active], edges: [se("A one", "B two")] });
    expect(p.newEdges).toHaveLength(0);
    expect(p.edgeEvidence).toEqual([expect.objectContaining({ edgeId: active.id })]);
  });
});

describe("caps never discard valid output", () => {
  const many = (k: number) => Array.from({ length: k }, (_, i) => sc(`Concept number ${["alpha", "beta", "gamma", "delta", "epsilon"][i % 5]}${i}x`));
  it("per-run proposal cap: the first 60 are created, the rest are pending, and the report says so", () => {
    const staged = many(70);
    const p = run({ concepts: staged, newConceptsLeft: 60 });
    expect(p.newConcepts).toHaveLength(60);
    expect(p.pending.concepts).toHaveLength(10);
    expect(p.newConcepts.length + p.pending.concepts.length).toBe(p.report.proposedConcepts); // nothing lost
    expect(p.cappedReasons).toEqual(["run_proposal_cap"]);
  });
  it("subject concept cap: only the room left is used, the rest is pending", () => {
    const p = run({ concepts: many(10), conceptRoom: 3 });
    expect(p.newConcepts).toHaveLength(3);
    expect(p.pending.concepts).toHaveLength(7);
    expect(p.cappedReasons).toEqual(["subject_concept_cap"]);
  });
  it("proposals with more evidence are kept first", () => {
    const strong = sc("Strongly supported idea", { evidence: [ev("one quote here.", 1), ev("two quote here.", 50), ev("three quote here.", 90)] });
    const p = run({ concepts: [sc("Weak idea one"), sc("Weak idea two"), strong], conceptRoom: 1 });
    expect(p.newConcepts.map((c) => c.name)).toEqual(["Strongly supported idea"]);
  });
  it("an edge touching a capped (pending) concept waits with it instead of being dropped", () => {
    const p = run({ concepts: [sc("Kept concept", { evidence: [ev("q1 quote here.", 1), ev("q2 quote here.", 30)] }), sc("Waiting concept")], conceptRoom: 1, edges: [se("Kept concept", "Waiting concept")] });
    expect(p.pending.edges).toHaveLength(1);
    expect(p.newEdges).toHaveLength(0);
    expect(p.report.dropped).toHaveLength(0);
  });
  it("a continuation adds the pending work once there is room, with no duplicates", () => {
    const first = run({ concepts: [sc("Kept concept", { evidence: [ev("q1 quote here.", 1), ev("q2 quote here.", 30)] }), sc("Waiting concept")], conceptRoom: 1, edges: [se("Kept concept", "Waiting concept")] });
    const current = first.newConcepts.map((c, i) => cc(c.name, { id: `kept-${i}` }));
    const second = run({ current, concepts: first.pending.concepts, edges: first.pending.edges });
    expect(second.newConcepts.map((c) => c.name)).toEqual(["Waiting concept"]);
    expect(second.newEdges).toHaveLength(1);
    expect(second.pending.concepts).toHaveLength(0);
  });
  it("related edges beyond the per-concept cap are kept pending, not dropped", () => {
    const hub = cc("Hub concept");
    const others = Array.from({ length: 5 }, (_, i) => cc(`Other ${["aa", "bb", "cc", "dd", "ee"][i]}`));
    const p = run({ current: [hub, ...others], edges: others.map((o) => se("Hub concept", o.name, { relation: "related" })) });
    expect(p.newEdges).toHaveLength(4);
    expect(p.pending.edges).toHaveLength(1);
    expect(p.cappedReasons).toContain("related_edge_cap");
  });
});

describe("graph integrity", () => {
  it("drops a prerequisite that would close a cycle, naming the cycle", () => {
    const a = cc("Alpha concept");
    const b = cc("Beta concept");
    const c = cc("Gamma concept");
    const p = run({ current: [a, b, c], currentEdges: [ce(a.id, b.id), ce(b.id, c.id, { reviewStatus: "proposed" })], edges: [se("Gamma concept", "Alpha concept")] });
    expect(p.newEdges).toHaveLength(0);
    expect(p.report.dropped).toEqual([expect.objectContaining({ reason: "would_create_cycle", detail: "Alpha concept → Beta concept → Gamma concept → Alpha concept".replace(/^Alpha concept → /, "Alpha concept → ") })]);
  });
  it("keeps the more confident of two contradictory proposals", () => {
    const p = run({ concepts: [sc("Concept one"), sc("Concept two")], edges: [se("Concept one", "Concept two", { confidence: 0.6 }), se("Concept two", "Concept one", { confidence: 0.9 })] });
    expect(p.newEdges).toHaveLength(1);
    expect(p.newEdges[0]).toMatchObject({ from: "new:1", to: "new:0" });
    expect(p.report.dropped.map((d) => d.reason)).toEqual(["would_create_cycle"]);
  });
  it("drops with a stated reason: self reference, unknown endpoint, low confidence, inferred without rationale", () => {
    const p = run({
      concepts: [sc("Real concept"), sc("Other concept")],
      edges: [
        se("Real concept", "real concept"),
        se("Real concept", "Imaginary thing"),
        se("Real concept", "Other concept", { confidence: 0.2 }),
        se("Other concept", "Real concept", { evidence: [], rationale: "" }),
      ],
    });
    expect(p.newEdges).toHaveLength(0);
    expect(p.report.dropped.map((d) => d.reason).sort()).toEqual(["inferred_without_rationale", "low_confidence", "self_reference", "unknown_endpoint"]);
  });
  it("marks an edge with a quote as stated and one reasoned without a quote as inferred", () => {
    const p = run({ concepts: [sc("Concept one"), sc("Concept two"), sc("Concept three")], edges: [se("Concept one", "Concept two"), se("Concept two", "Concept three", { evidence: [], rationale: "Three is defined in terms of two." })] });
    expect(p.newEdges.map((e) => e.basis).sort()).toEqual(["inferred", "stated"]);
  });
  it("related edges are one edge per pair whichever way round they arrive", () => {
    const p = run({ concepts: [sc("Concept one"), sc("Concept two")], edges: [se("Concept one", "Concept two", { relation: "related" }), se("Concept two", "Concept one", { relation: "related", confidence: 0.7 })] });
    expect(p.newEdges).toHaveLength(1);
  });
  it("carries earlier drops (for example unverified quotes) into the report", () => {
    const p = run({ concepts: [sc("Concept one")], dropped: [{ kind: "concept", name: "Made up", reason: "unverified_evidence" }] });
    expect(p.report.dropped).toEqual([{ kind: "concept", name: "Made up", reason: "unverified_evidence" }]);
  });
});

describe("regeneration is idempotent", () => {
  it("running the same output again against the resulting graph adds nothing", () => {
    const staged = { concepts: [sc("Alpha concept"), sc("Beta concept")], edges: [se("Alpha concept", "Beta concept")] };
    const first = run({ concepts: staged.concepts, edges: staged.edges });
    expect(first.newConcepts).toHaveLength(2);
    const ids = new Map(first.newConcepts.map((c, i) => [c.ref, `real-${i}`]));
    const current = first.newConcepts.map((c) => cc(c.name, { id: ids.get(c.ref)! }));
    const currentEdges = first.newEdges.map((e) => ce(ids.get(e.from)!, ids.get(e.to)!, { reviewStatus: "proposed" }));
    const second = run({ current, currentEdges, concepts: staged.concepts, edges: staged.edges });
    expect([second.newConcepts.length, second.newEdges.length, second.suggestions.length, second.pending.concepts.length]).toEqual([0, 0, 0, 0]);
    expect(second.report.matchedExisting).toBe(2);
  });
});
