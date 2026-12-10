import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { graphSchema, runSchema, evidenceItemSchema, type GraphDto } from "../../../src/contracts/graph";
import type { DbHandle } from "../../../src/server/db/client";
import { createTestExtractorProvider } from "../../../src/server/modules/graph/extractor";
import { FakeAiProvider } from "../../../src/server/providers/ai/fake";
import { GraphRepository } from "../../../src/server/modules/graph/repository";
import { AiGateway } from "../../../src/server/providers/ai/gateway";
import type { AiProvider } from "../../../src/server/providers/ai/types";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

describe.skipIf(!hasDb)("knowledge graph: extraction, AI gate, caps, atomicity, provenance (real PostgreSQL)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  const ctxA = () => ({ requestId: "req_test0001", userId: a.id }) as const;

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("graph-key");
  });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    s = await buildStack(h, keys);
    a = await s.signIn("g-a", "a@example.com");
  });

  const one = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows[0];
  const count = async (table: string, where = "true", p: unknown[] = []) => Number((await one(`select count(*)::int n from ${table} where ${where}`, p)).n);
  const graphOf = async (subjectId: string, user = a): Promise<GraphDto> => graphSchema.parse(await (await s.call(s.graph.getGraph, "/g", { cookie: user.cookie }, { id: subjectId })).json());
  const names = (g: GraphDto) => g.concepts.map((c) => c.name).sort();
  const byName = (g: GraphDto, n: string) => g.concepts.find((c) => c.name === n)!;

  async function processAll(subjectId: string, user = a) {
    const ids = (await h.pool.query("select id from materials where subject_id=$1 order by created_at", [subjectId])).rows.map((r) => r.id as string);
    for (const id of ids) await s.work(user.id, id);
  }
  async function sample(user = a): Promise<string> {
    const res = await s.call(s.graph.createSample, "/api/v1/sample-subject", { method: "POST", cookie: user.cookie });
    expect(res.status).toBe(201);
    const subjectId = (await res.json()).id as string;
    await processAll(subjectId, user);
    return subjectId;
  }
  async function manualSubject(title: string, texts: Array<{ title: string; text: string; synthetic?: boolean }>, user = a): Promise<string> {
    const sub = await s.subjects.create({ requestId: "r", userId: user.id }, { title });
    for (const t of texts) {
      if (t.synthetic === false) await s.materials.addPastedText({ requestId: "r", userId: user.id }, sub.id, { title: t.title, text: t.text });
      else await s.materials.addSyntheticText({ requestId: "r", userId: user.id }, sub.id, { title: t.title, text: t.text });
    }
    await processAll(sub.id, user);
    return sub.id;
  }
  async function start(subjectId: string, user = a, json: unknown = {}) {
    return s.call(s.graph.startExtraction, `/api/v1/subjects/${subjectId}/extractions`, { method: "POST", cookie: user.cookie, json }, { id: subjectId });
  }
  /** Start a run through the API and execute it with the worker code. */
  async function runNow(subjectId: string, user = a, exec = s.rt.extraction) {
    const res = await start(subjectId, user);
    expect(res.status).toBe(202);
    const run = runSchema.parse(await res.json());
    await exec.execute({ runId: run.id, userId: user.id });
    return { run, graph: await graphOf(subjectId, user), latest: (await graphOf(subjectId, user)).runs[0] };
  }
  const continueRun = (runId: string, user = a) => s.call(s.graph.continueExtraction, `/api/v1/extractions/${runId}/continue`, { method: "POST", cookie: user.cookie }, { id: runId });
  const snapshot = async (subjectId: string) => JSON.stringify({
    concepts: (await h.pool.query("select id, name, review_status, summary, topic, locked_fields from concepts where subject_id=$1 order by id", [subjectId])).rows,
    edges: (await h.pool.query("select id, from_concept_id, to_concept_id, review_status from concept_edges where subject_id=$1 order by id", [subjectId])).rows,
    evidence: await count("graph_evidence", "subject_id=$1", [subjectId]),
    aliases: await count("concept_aliases", "subject_id=$1", [subjectId]),
    suggestions: await count("merge_suggestions", "subject_id=$1", [subjectId]),
  });

  describe("sample subject and extraction", () => {
    it("the sample subject holds synthetic material, processed by the normal pipeline", async () => {
      const id = await sample();
      const rows = (await h.pool.query("select data_source, status from materials where subject_id=$1", [id])).rows;
      expect(rows).toEqual(Array(3).fill({ data_source: "synthetic", status: "ready" }));
      expect((await s.call(s.graph.createSample, "/s", { method: "POST", cookie: a.cookie })).status).toBe(409); // already have it
    });
    it("extracts meaningful concepts and connections, all proposed, every quote verbatim at its stored offsets", async () => {
      const id = await sample();
      const { graph: g, latest } = await runNow(id);
      expect(latest.status).toBe("succeeded");
      const expected = ["Primary key", "Foreign key", "Candidate key", "Functional dependency", "Normalisation", "First normal form", "Second normal form", "Third normal form", "Boyce-Codd normal form", "Transaction", "Atomicity", "Isolation", "Durability", "Recovery", "Log", "Concurrency control", "Lock", "Two-phase locking", "Serializability", "Deadlock"];
      for (const n of expected) expect(names(g), n).toContain(n);
      expect(g.concepts.every((c) => c.origin === "ai" && c.reviewStatus === "proposed")).toBe(true);
      const idOf = (n: string) => byName(g, n).id;
      const has = (from: string, to: string, relation = "prerequisite") => g.edges.some((e) => e.fromId === idOf(from) && e.toId === idOf(to) && e.relation === relation);
      for (const [f, t] of [["Primary key", "Foreign key"], ["First normal form", "Second normal form"], ["Second normal form", "Third normal form"], ["Third normal form", "Boyce-Codd normal form"], ["Functional dependency", "Normalisation"], ["Transaction", "Atomicity"], ["Log", "Recovery"], ["Recovery", "Durability"], ["Transaction", "Concurrency control"], ["Concurrency control", "Isolation"], ["Lock", "Two-phase locking"]]) expect(has(f, t), `${f} -> ${t}`).toBe(true);
      expect(g.edges.every((e) => e.reviewStatus === "proposed" && e.origin === "ai")).toBe(true);
      expect(g.edges.some((e) => e.basis === "inferred" && e.evidenceCount === 0 && e.rationale.length > 10)).toBe(true); // inferred edges carry a reason, not a fake quote
      // Grounding: the stored quote IS the text at the stored offsets, in a material that exists.
      const bad = await one("select count(*)::int n from graph_evidence e join material_texts t on t.material_id=e.material_id where e.state='verified' and substr(t.text, e.char_start+1, e.char_end-e.char_start) <> e.quote");
      expect(bad.n).toBe(0);
      expect(await count("graph_evidence", "state='verified'")).toBeGreaterThan(30);
      expect(g.concepts.every((c) => c.evidenceCount >= 1)).toBe(true);
      expect(latest.report!.dropped).toEqual([]);
    });
    it("regeneration is idempotent: the same material again adds nothing", async () => {
      const id = await sample();
      await runNow(id);
      const before = await snapshot(id);
      const { latest } = await runNow(id);
      expect(latest.status).toBe("succeeded");
      expect(latest.report).toMatchObject({ createdConcepts: 0, createdEdges: 0, matchedExisting: 22 });
      expect(await snapshot(id)).toBe(before);
    });
    it("fuzzy similarity only suggests: a US-spelled concept and the extractor's UK-spelled one stay separate until the learner decides", async () => {
      const id = await sample();
      const mine = await s.rt.graph.createConcept(ctxA(), id, { name: "Normalization", summary: "How I think of it." });
      const { graph: g } = await runNow(id);
      expect(names(g)).toEqual(expect.arrayContaining(["Normalization", "Normalisation"]));
      const sug = g.suggestions.find((x) => x.conceptId === byName(g, "Normalisation").id && x.candidateId === mine.id)!;
      expect(sug).toBeTruthy();
      // Accepting merges the proposal into the learner's concept (their identity survives), and the retired name keeps matching.
      const merged = await s.call(s.graph.resolveSuggestion, "/m", { method: "POST", cookie: a.cookie, json: { action: "accept" } }, { id: sug.id });
      expect(merged.status).toBe(200);
      const { graph: g2, latest } = await runNow(id);
      expect(names(g2).filter((n) => /normali[sz]ation/i.test(n))).toEqual(["Normalization"]);
      expect(latest.report!.createdConcepts).toBe(0);
      expect(byName(g2, "Normalization").id).toBe(mine.id);
      expect(byName(g2, "Normalization").evidenceCount).toBeGreaterThan(0);
    });
  });

  describe("grounding: a model cannot invent evidence", () => {
    it("a concept or connection whose quote is not in the material is dropped with a reason, and a real one is kept", async () => {
      const id = await sample();
      // A misbehaving "model": one concept with a real quote, one with an invented quote, one edge quoting text that is not there.
      const liar = new FakeAiProvider({
        name: "liar", model: "x",
        responder: (r) => {
          const chunks = JSON.parse(r.prompt.slice(r.prompt.indexOf("<chunks>") + 8, r.prompt.indexOf("</chunks>"))) as Array<{ ref: string; text: string }>;
          const real = /A relation is a table[^.]*\./.exec(chunks[0].text)![0];
          return JSON.stringify({
            concepts: [
              { name: "Relation", summary: "A table of rows and columns.", topic: null, aliases: [], evidence: [{ chunk: "c1", quote: real }] },
              { name: "Invented idea", summary: "Something the material never says.", topic: null, aliases: [], evidence: [{ chunk: "c1", quote: "This sentence appears nowhere in the learner's material at all." }] },
              { name: "Wrong chunk", summary: "Quote exists but in another chunk.", topic: null, aliases: [], evidence: [{ chunk: "c99", quote: real }] },
            ],
            edges: [{ from: "Relation", to: "Invented idea", relation: "prerequisite", rationale: "", confidence: 0.9, evidence: [{ chunk: "c1", quote: "Another sentence that does not exist in the material." }] }],
          });
        },
      });
      const { latest, graph: g } = await runNow(id, a, s.extractionWith(liar));
      expect(names(g)).toEqual(["Relation"]);
      expect(g.edges).toHaveLength(0);
      expect(latest.report!.dropped).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "concept", name: "Invented idea", reason: "unverified_evidence" }),
        expect.objectContaining({ kind: "concept", name: "Wrong chunk", reason: "unverified_evidence" }),
        expect.objectContaining({ kind: "edge", reason: "unverified_evidence" }),
      ]));
      expect(latest.report!.dropped).toHaveLength(3); // nothing dropped without being listed
      const ev = await one("select quote, state from graph_evidence limit 1");
      expect(ev.state).toBe("verified");
      expect(ev.quote).toMatch(/^A relation is a table/);
    });
    it("a model whose JSON breaks the schema fails the run without touching the graph", async () => {
      const id = await sample();
      const junk = new FakeAiProvider({ name: "junk", model: "x", responder: () => JSON.stringify({ concepts: "not a list" }) });
      const res = await runNow(id, a, s.extractionWith(junk));
      expect(res.latest.status).toBe("failed");
      expect(await count("concepts", "subject_id=$1", [id])).toBe(0);
    });
  });

  describe("the AI gate: real learner material never reaches an extractor", () => {
    const learnerText = "A transaction is a unit of work that must succeed or fail as a whole. Atomicity is the guarantee that nothing is left half done.";
    it("a subject of the learner's own material cannot be extracted, and the screen says why", async () => {
      const id = await manualSubject("My notes", [{ title: "Mine", text: learnerText, synthetic: false }]);
      expect((await h.pool.query("select data_source from materials where subject_id=$1", [id])).rows[0].data_source).toBe("learner");
      const res = await start(id);
      expect(res.status).toBe(403);
      expect(await s.code(res)).toBe("forbidden");
      const g = await graphOf(id);
      expect(g.ai).toMatchObject({ canExtract: false, eligibleMaterials: 0, blockedMaterials: 1 });
      expect(g.ai.reason).toMatch(/not enabled for your own uploaded materials/i);
      expect(await count("extraction_runs")).toBe(0);
    });
    it("naming a learner material explicitly is refused too", async () => {
      const id = await manualSubject("Mixed", [{ title: "Sample", text: learnerText, synthetic: true }, { title: "Mine", text: `${learnerText} Extra words so it differs.`, synthetic: false }]);
      const mine = (await one("select id from materials where subject_id=$1 and data_source='learner'", [id])).id;
      expect((await start(id, a, { materialIds: [mine] })).status).toBe(403);
    });
    it("in a mixed subject only the synthetic material is extracted, and the skipped one is reported, not hidden", async () => {
      const id = await manualSubject("Mixed", [{ title: "Sample", text: learnerText, synthetic: true }, { title: "Mine", text: `${learnerText} Extra words so it differs.`, synthetic: false }]);
      const { latest } = await runNow(id);
      expect(latest.status).toBe("succeeded");
      expect(latest.report!.skippedBlockedMaterials).toBe(1);
      const quotedFrom = (await h.pool.query("select distinct material_id from graph_evidence")).rows.map((r) => r.material_id);
      const sampleId = (await one("select id from materials where subject_id=$1 and data_source='synthetic'", [id])).id;
      expect(quotedFrom).toEqual([sampleId]);
    });
    it("the worker re-checks at the moment of use: a run that somehow targets learner material fails before any provider call", async () => {
      const id = await manualSubject("My notes", [{ title: "Mine", text: learnerText, synthetic: false }]);
      const mat = (await one("select id from materials where subject_id=$1", [id])).id;
      // Bypass the service: write the run row directly, even claiming synthetic data.
      const run = await one("insert into extraction_runs (user_id, subject_id, scope_material_ids, data_source, provider, cursor) values ($1,$2,$3,'synthetic','test-extractor',$4) returning id", [a.id, id, [mat], JSON.stringify({ items: [{ materialId: mat, next: 0 }] })]);
      const spy = createTestExtractorProvider();
      const out = await s.extractionWith(spy).execute({ runId: run.id, userId: a.id });
      expect(out).toBe("failed");
      expect(spy.calls).toHaveLength(0); // the provider was never called
      expect((await one("select status, error_code from extraction_runs where id=$1", [run.id]))).toEqual({ status: "failed", error_code: "forbidden" });
      expect(await count("concepts")).toBe(0);
    });
    it("and the gateway independently refuses learner data in synthetic mode", async () => {
      const spy = createTestExtractorProvider();
      const gw = new AiGateway({ primary: spy, dataMode: "synthetic", secondaryEnabled: false });
      const { proposalSetSchema } = await import("../../../src/server/modules/graph/types");
      await expect(gw.generateStructured({ task: "concept_extraction", dataSource: "learner", prompt: "x", schema: proposalSetSchema })).rejects.toMatchObject({ code: "forbidden" });
      expect(spy.calls).toHaveLength(0);
    });
  });

  describe("caps never silently discard output", () => {
    const adjectives = ["Amber", "Brisk", "Cobalt", "Dusky", "Ember", "Fluent", "Gilded", "Hollow", "Ivory", "Jovial"];
    const nouns = ["Lattice", "Prism", "Harbor", "Quill", "Meadow", "Beacon", "Tundra"];
    const seventy = adjectives.flatMap((x) => nouns.map((n) => `${x} ${n}`)).map((n, i) => `${n} is a distinct idea number ${i} in this sample material.`).join("\n");

    it("a run with more than 60 proposals adds 60, reports the rest as pending, and Continue adds them with nothing lost or duplicated", async () => {
      const id = await manualSubject("Many", [{ title: "Seventy", text: seventy }]);
      const { run, latest } = await runNow(id);
      expect(latest.status).toBe("partial");
      expect(latest.canContinue).toBe(true);
      expect(latest.report).toMatchObject({ proposedConcepts: 70, createdConcepts: 60 });
      expect(latest.report!.capped).toMatchObject({ pendingConcepts: 10, reasons: ["run_proposal_cap"] });
      expect(await count("concepts", "subject_id=$1", [id])).toBe(60);

      const res = await continueRun(run.id);
      expect(res.status).toBe(202);
      await s.rt.extraction.execute({ runId: runSchema.parse(await res.json()).id, userId: a.id });
      const g = await graphOf(id);
      expect(g.concepts).toHaveLength(70); // 60 + 10, all there
      expect(new Set(g.concepts.map((c) => c.name)).size).toBe(70);
      expect(g.runs[0]).toMatchObject({ status: "succeeded", canContinue: false });
      expect(g.runs.find((r) => r.id === run.id)!.canContinue).toBe(false); // the earlier run is resolved
      expect(await s.code(await continueRun(run.id))).toBe("conflict"); // cannot be continued twice
    });
    it("the subject cap (300): only the room left is used, the rest waits, and continuing after making room adds it", async () => {
      const id = await sample();
      await h.pool.query("insert into concepts (user_id, subject_id, name, normalized_name, origin, review_status) select $1,$2,'Manual '||to_char(i,'FM000'),'manual '||to_char(i,'FM000'),'learner','confirmed' from generate_series(1,285) i", [a.id, id]);
      const { run, latest } = await runNow(id);
      expect(latest.report).toMatchObject({ proposedConcepts: 22, createdConcepts: 15 });
      expect(latest.report!.capped).toMatchObject({ pendingConcepts: 7, reasons: ["subject_concept_cap"] });
      expect((await graphOf(id)).limits).toEqual({ maxConcepts: 300, activeConcepts: 300 });
      expect(await count("concepts", "subject_id=$1", [id])).toBe(300);

      // No room yet: continuing creates nothing and loses nothing.
      const c1 = runSchema.parse(await (await continueRun(run.id)).json());
      await s.rt.extraction.execute({ runId: c1.id, userId: a.id });
      const g1 = await graphOf(id);
      expect(g1.runs[0]).toMatchObject({ status: "partial", canContinue: true });
      expect(g1.runs[0].report!.capped!.pendingConcepts).toBe(7);

      await h.pool.query("delete from concepts where subject_id=$1 and name like 'Manual 00%'", [id]); // the learner makes room
      const c2 = runSchema.parse(await (await continueRun(c1.id)).json());
      await s.rt.extraction.execute({ runId: c2.id, userId: a.id });
      const g2 = await graphOf(id);
      expect(g2.runs[0]).toMatchObject({ status: "succeeded" });
      expect(g2.concepts.filter((c) => c.origin === "ai")).toHaveLength(22); // all 22 proposals are now in the graph
    });
    it("input over the batch limit is not skipped: the unread part is kept and a continuation reads it", async () => {
      const filler = Array.from({ length: 2400 }, (_, i) => `Filler sentence number ${i} says nothing in particular.`).join(" ");
      const text = `Early Alpha is a first marker idea in this long sample.\n\n${filler}\n\nLate Omega is a final marker idea in this long sample.`;
      expect(text.length).toBeGreaterThan(120_000);
      const id = await manualSubject("Long", [{ title: "Long", text }]);
      const { run, latest } = await runNow(id);
      expect(latest.status).toBe("partial");
      expect(latest.report!.capped!.reasons).toContain("input_batch_limit");
      expect(latest.report!.capped!.remainingChunks).toBeGreaterThan(0);
      let g = await graphOf(id);
      expect(names(g)).toContain("Early Alpha");
      expect(names(g)).not.toContain("Late Omega"); // not read yet, and the screen says so
      const next = runSchema.parse(await (await continueRun(run.id)).json());
      await s.rt.extraction.execute({ runId: next.id, userId: a.id });
      g = await graphOf(id);
      expect(names(g)).toContain("Late Omega");
      expect(g.runs[0].status).toBe("succeeded");
    }, 60_000);
  });

  describe("atomic regeneration and learner edits made during extraction", () => {
    const hooked = (onCall: () => Promise<void>): AiProvider => {
      const base = createTestExtractorProvider();
      return { name: "hooked", generateText: async (r) => { await onCall(); return base.generateText(r); }, embed: base.embed.bind(base) };
    };

    it("a failure while writing leaves the graph exactly as it was (nothing partial), and a later run works", async () => {
      const id = await sample();
      class FailingRepo extends GraphRepository {
        calls = 0;
        override async revision(...args: Parameters<GraphRepository["revision"]>) {
          if (++this.calls === 15) throw new Error("disk full");
          return super.revision(...args);
        }
      }
      const before = await snapshot(id);
      const res = await start(id);
      const run = runSchema.parse(await res.json());
      const failing = new FailingRepo(h.db);
      expect(await s.extractionWith(createTestExtractorProvider(), failing).execute({ runId: run.id, userId: a.id })).toBe("failed");
      expect(failing.calls).toBeGreaterThanOrEqual(15); // it really got part-way
      expect(await snapshot(id)).toBe(before); // ...and none of it stuck
      expect(await count("graph_revisions", "subject_id=$1", [id])).toBe(0);
      const failed = (await graphOf(id)).runs[0];
      expect(failed.status).toBe("failed");
      expect(failed.errorMessage).toMatch(/graph was not changed/i);
      expect(failed.canContinue).toBe(true); // can be retried from the start
      const retry = runSchema.parse(await (await continueRun(failed.id)).json());
      await s.rt.extraction.execute({ runId: retry.id, userId: a.id });
      expect((await graphOf(id)).concepts).toHaveLength(22);
    });
    it("a provider failure also leaves the graph untouched", async () => {
      const id = await sample();
      const run = runSchema.parse(await (await start(id)).json());
      const flaky = createTestExtractorProvider().failNext("invalid_request");
      expect(await s.extractionWith(flaky).execute({ runId: run.id, userId: a.id })).toBe("failed");
      expect(await count("concepts", "subject_id=$1", [id])).toBe(0);
      expect((await graphOf(id)).runs[0].status).toBe("failed");
    });
    it("a concept the learner creates WHILE the model is working wins: no duplicate, theirs stays theirs", async () => {
      const id = await sample();
      const exec = s.extractionWith(hooked(async () => void (await s.rt.graph.createConcept(ctxA(), id, { name: "Atomicity", summary: "My own definition." }))));
      const { graph: g } = await runNow(id, a, exec);
      expect(g.concepts.filter((c) => c.name === "Atomicity")).toHaveLength(1);
      const mine = byName(g, "Atomicity");
      expect([mine.origin, mine.reviewStatus, mine.summary]).toEqual(["learner", "confirmed", "My own definition."]);
      expect(mine.evidenceCount).toBeGreaterThan(0); // the extractor's evidence was added to it, nothing else changed
      expect(g.concepts).toHaveLength(22); // the learner's Atomicity plus the 21 others, not 23
      expect(g.runs[0].report!.createdConcepts).toBe(21);
    });
    it("a rejection or an edit made during the run is respected: nothing is resurrected or overwritten", async () => {
      const id = await sample();
      await runNow(id);
      const g0 = await graphOf(id);
      const deadlock = byName(g0, "Deadlock").id;
      const lock = byName(g0, "Lock").id;
      const exec = s.extractionWith(hooked(async () => {
        await s.rt.graph.reviewConcept(ctxA(), deadlock, { action: "reject" });
        await s.rt.graph.updateConcept(ctxA(), lock, { summary: "A lock, in my own words." });
      }));
      const { graph: g, latest } = await runNow(id, a, exec);
      expect(byName(g, "Deadlock").reviewStatus).toBe("rejected");
      expect(g.concepts.filter((c) => c.name === "Deadlock")).toHaveLength(1);
      expect(byName(g, "Lock").summary).toBe("A lock, in my own words.");
      expect(latest.report!.skippedRejected.map((x) => x.name)).toEqual(expect.arrayContaining(["Deadlock"]));
      expect(g.edges.filter((e) => [e.fromId, e.toId].includes(deadlock)).every((e) => e.reviewStatus === "rejected")).toBe(true);
    });
    it("a material deleted WHILE the model is working: nothing is written that points at it, and the report says what was dropped", async () => {
      const id = await sample();
      const mats = (await h.pool.query("select id from materials where subject_id=$1 order by created_at", [id])).rows.map((r) => r.id as string);
      const exec = s.extractionWith(hooked(async () => void (await s.call(s.lib.deleteMaterial, "/m", { method: "DELETE", cookie: a.cookie }, { id: mats[2] }))));
      const { graph: g, latest } = await runNow(id, a, exec);
      expect(latest.status).toBe("succeeded");
      expect(await count("graph_evidence", "material_id=$1", [mats[2]])).toBe(0); // no evidence for a material that no longer exists
      expect(await count("graph_evidence", "state='source_removed'")).toBe(0); // and none was ever written for it
      expect(names(g)).not.toContain("Deadlock"); // those concepts had no surviving source
      expect(names(g)).toContain("Transaction");
      expect(latest.report!.dropped.filter((d) => d.reason === "source_changed").length).toBeGreaterThan(0);
    });
    it("a rejected concept is never proposed again by later runs, and restoring it brings it back", async () => {
      const id = await sample();
      await runNow(id);
      const g0 = await graphOf(id);
      const target = byName(g0, "Log").id;
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "reject" } }, { id: target });
      const { graph: g1, latest } = await runNow(id);
      expect(g1.concepts.filter((c) => c.name === "Log")).toHaveLength(1);
      expect(byName(g1, "Log").reviewStatus).toBe("rejected");
      expect(latest.report!.createdConcepts).toBe(0);
      expect(latest.report!.skippedRejected.map((x) => x.name)).toContain("Log");
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "restore" } }, { id: target });
      expect(byName(await graphOf(id), "Log").reviewStatus).toBe("proposed");
    });
    it("confirmed and edited work is never changed by a rerun; an untouched proposal is refreshed", async () => {
      const id = await sample();
      await runNow(id);
      const g0 = await graphOf(id);
      const confirmed = byName(g0, "Isolation").id;
      const edited = byName(g0, "Durability").id;
      const plain = byName(g0, "Recovery").id;
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "confirm" } }, { id: confirmed });
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { summary: "Durability, my way." } }, { id: edited });
      await h.pool.query("update concepts set summary='stale old wording here', topic='Old topic' where id=any($1)", [[confirmed, plain]]);
      const original = await one("select summary from concepts where id=$1", [edited]);
      expect(original.summary).toBe("Durability, my way.");
      const { graph: g } = await runNow(id);
      expect(g.concepts.find((c) => c.id === confirmed)!.summary).toBe("stale old wording here"); // confirmed: untouched
      expect(g.concepts.find((c) => c.id === edited)!.summary).toBe("Durability, my way."); // learner-locked: untouched
      expect(g.concepts.find((c) => c.id === plain)!.summary).toMatch(/Recovery is the process/); // proposal: refreshed
    });
    it("a concept the learner renamed keeps its identity: the old name does not come back as a new concept", async () => {
      const id = await sample();
      await runNow(id);
      const c = byName(await graphOf(id), "Lock");
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { name: "Database lock" } }, { id: c.id });
      const { graph: g, latest } = await runNow(id);
      expect(names(g)).toContain("Database lock");
      expect(names(g)).not.toContain("Lock");
      expect(latest.report!.createdConcepts).toBe(0);
      expect(g.concepts.find((x) => x.id === c.id)!.name).toBe("Database lock");
    });
    it("only one run per subject at a time, and a run that never finished does not block forever", async () => {
      const id = await sample();
      const first = await start(id);
      expect(first.status).toBe(202);
      expect(await s.code(await start(id))).toBe("conflict");
      await h.pool.query("update extraction_runs set created_at = now() - interval '2 hours'");
      expect((await start(id)).status).toBe(202); // the stale one is expired, not blocking
      expect((await one("select count(*)::int n from extraction_runs where status='failed' and error_message like '%never finished%'")).n).toBe(1);
    });
  });

  describe("evidence provenance when a source changes or is removed", () => {
    async function seeded() {
      const id = await sample();
      await runNow(id);
      const mats = (await h.pool.query("select id, title from materials where subject_id=$1 order by created_at", [id])).rows as Array<{ id: string; title: string }>;
      return { id, mats };
    }
    const del = (materialId: string, concepts?: "keep" | "remove", user = a) => s.call(s.lib.deleteMaterial, `/m${concepts ? `?concepts=${concepts}` : ""}`, { method: "DELETE", cookie: user.cookie }, { id: materialId });

    it("deleting a source erases its quotes and offsets for good, keeps only a title snapshot, and the concept shows historical evidence", async () => {
      const { id, mats } = await seeded();
      const txn = byName(await graphOf(id), "Transaction");
      const before = await count("graph_evidence", "material_id=$1", [mats[1].id]);
      expect(before).toBeGreaterThan(0);
      expect((await del(mats[1].id)).status).toBe(204);
      expect(await count("graph_evidence", "material_id=$1", [mats[1].id])).toBe(0);
      const removed = (await h.pool.query("select * from graph_evidence where state='source_removed'")).rows;
      expect(removed.length).toBe(before);
      for (const r of removed) {
        expect([r.quote, r.char_start, r.char_end, r.material_id, r.chunk_id, r.section_heading]).toEqual([null, null, null, null, null, null]);
        expect(r.material_title).toBe(mats[1].title); // only the title snapshot remains
      }
      expect(await count("graph_evidence", "quote like '%unit of work%'")).toBe(0); // the text of that source is nowhere in the graph
      const g = await graphOf(id);
      expect(g.concepts.find((c) => c.id === txn.id)!.historicalEvidenceCount).toBeGreaterThan(0);
      const ev = z_evidence(await (await s.call(s.graph.getEvidence, `/e?conceptId=${txn.id}`, { cookie: a.cookie })).json());
      expect(ev.find((e) => e.state === "source_removed")).toMatchObject({ quote: null, materialId: null, materialTitle: mats[1].title });
    });
    it("the database itself refuses a 'removed' piece of evidence that still holds content", async () => {
      await seeded();
      await expect(h.pool.query("update graph_evidence set state='source_removed' where id=(select id from graph_evidence limit 1)")).rejects.toThrow(/graph_evidence_removed_chk/);
    });
    it("deleting with 'remove concepts' deletes AI concepts that came only from that source, and keeps confirmed, edited and connected ones", async () => {
      const { id, mats } = await seeded();
      const g0 = await graphOf(id);
      // Sample 3 (concurrency) is the only source of Two-phase locking, Serializability, Deadlock, Lock, Concurrency control.
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "confirm" } }, { id: byName(g0, "Serializability").id });
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { summary: "Mine." } }, { id: byName(g0, "Deadlock").id });
      const res = await del(mats[2].id, "remove");
      expect(res.status).toBe(200);
      const report = await res.json();
      const g = await graphOf(id);
      expect(names(g)).toContain("Serializability"); // confirmed: kept
      expect(names(g)).toContain("Deadlock"); // learner-edited: kept
      expect(names(g)).not.toContain("Two-phase locking"); // proposed, only from this source: deleted
      expect(report.removedConcepts).toBeGreaterThanOrEqual(3);
      expect(report.keptConcepts).toBeGreaterThanOrEqual(2);
      expect(await count("graph_evidence", "quote like '%acquires all its locks%'")).toBe(0);
      expect(byName(g, "Serializability").historicalEvidenceCount).toBeGreaterThan(0);
    });
    it("deleting 'keep' leaves every concept in place", async () => {
      const { id, mats } = await seeded();
      const n = (await graphOf(id)).concepts.length;
      const res = await del(mats[2].id, "keep");
      expect((await res.json()).removedConcepts).toBe(0);
      expect((await graphOf(id)).concepts).toHaveLength(n);
    });
    it("deletion and the evidence rewrite are one transaction: if the graph step fails, the material is not deleted", async () => {
      const { mats } = await seeded();
      const hooks = s.rt.hooks;
      const broken = new (s.materials.constructor as typeof import("../../../src/server/modules/library/materials-service").MaterialsService)({ repo: s.materialsRepo, subjects: s.subjects, store: s.store, jobs: s.jobs, limits: { maxBytes: 5e6, maxPages: 20 }, workerAlive: async () => true, logger: (await import("../../../src/server/platform/logger")).createLogger({ level: "silent" }), graph: Object.assign(Object.create(hooks), { onRemoved: async () => { throw new Error("graph step failed"); } }) });
      await expect(broken.delete(ctxA(), mats[0].id)).rejects.toThrow(/graph step failed/);
      expect(await count("materials", "id=$1", [mats[0].id])).toBe(1);
      expect(await count("graph_evidence", "material_id=$1 and state='verified'", [mats[0].id])).toBeGreaterThan(0);
    });
    it("pending proposals and unread input from a deleted source are scrubbed with it", async () => {
      const adjectives = ["Amber", "Brisk", "Cobalt", "Dusky", "Ember", "Fluent", "Gilded", "Hollow", "Ivory", "Jovial"];
      const text = adjectives.flatMap((x) => ["Lattice", "Prism", "Harbor", "Quill", "Meadow", "Beacon", "Tundra"].map((n) => `${x} ${n}`)).map((n, i) => `${n} is a distinct idea number ${i} in this sample material.`).join("\n");
      const id = await manualSubject("Many", [{ title: "Seventy", text }]);
      const { latest } = await runNow(id);
      expect(latest.canContinue).toBe(true);
      expect((await one("select pending from extraction_runs where id=$1", [latest.id])).pending.concepts.length).toBe(10);
      const mat = (await one("select id from materials where subject_id=$1", [id])).id;
      expect((await del(mat)).status).toBe(204);
      const row = await one("select pending, cursor, scope_material_ids from extraction_runs where id=$1", [latest.id]);
      expect([row.pending, row.cursor, row.scope_material_ids]).toEqual([null, null, []]);
    });
    it("re-processing re-checks evidence: a quote that is still there is verified at its new offsets; one that is gone becomes history", async () => {
      const { id, mats } = await seeded();
      const txn = byName(await graphOf(id), "Transaction");
      const mat = mats[1].id;
      const t = (await one("select text from material_texts where material_id=$1", [mat])).text as string;
      // New text: shifted (a preface added) and one sentence rewritten.
      const changed = `A new preface sentence that moves everything.\n\n${t.replace("Isolation is the guarantee that concurrent transactions do not see each other's partial work.", "Isolation was reworded entirely in this edition.")}`;
      await h.pool.query("update material_texts set text=$2 where material_id=$1", [mat, changed]);
      // Read-time truth first, before any re-check: stale offsets never pass as verified.
      const iso = byName(await graphOf(id), "Isolation");
      const before = z_evidence(await (await s.call(s.graph.getEvidence, `/e?conceptId=${iso.id}`, { cookie: a.cookie })).json());
      expect(before.some((e) => e.state === "unverifiable")).toBe(true);
      expect(before.every((e) => e.state !== "verified" || changed.slice(e.charStart!, e.charEnd!) === e.quote)).toBe(true);
      const r = await s.rt.hooks.reverify(a.id, mat);
      expect(r.verified).toBeGreaterThan(0);
      expect(r.unverifiable).toBeGreaterThan(0);
      const after = z_evidence(await (await s.call(s.graph.getEvidence, `/e?conceptId=${txn.id}`, { cookie: a.cookie })).json());
      for (const e of after.filter((x) => x.state === "verified")) expect(changed.slice(e.charStart!, e.charEnd!)).toBe(e.quote); // relocated, and it really is there
      const isoAfter = z_evidence(await (await s.call(s.graph.getEvidence, `/e?conceptId=${iso.id}`, { cookie: a.cookie })).json());
      expect(isoAfter.some((e) => e.state === "unverifiable" && e.quote)).toBe(true); // shown as history, with its old words
      expect((await graphOf(id)).concepts.find((c) => c.id === iso.id)!.historicalEvidenceCount).toBeGreaterThan(0);
    });
    it("the learner can clear the title-only records of removed sources for a concept", async () => {
      const { id, mats } = await seeded();
      const txn = byName(await graphOf(id), "Transaction");
      await del(mats[1].id);
      const res = await s.call(s.graph.clearRemovedEvidence, `/e?conceptId=${txn.id}`, { method: "DELETE", cookie: a.cookie });
      expect((await res.json()).removed).toBeGreaterThan(0);
      expect(await count("graph_evidence", "concept_id=$1 and state='source_removed'", [txn.id])).toBe(0);
    });
  });
});

function z_evidence(body: { evidence: unknown[] }) {
  return body.evidence.map((e) => evidenceItemSchema.parse(e));
}
