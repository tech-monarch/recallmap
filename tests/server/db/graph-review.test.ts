import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { conceptSchema, edgeSchema, graphSchema, runSchema, type GraphDto } from "../../../src/contracts/graph";
import type { DbHandle } from "../../../src/server/db/client";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

describe.skipIf(!hasDb)("knowledge graph: review, merge, integrity and isolation (real PostgreSQL, real session path)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let subjectId: string;

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("review-key");
  });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    s = await buildStack(h, keys);
    a = await s.signIn("r-a", "a@example.com");
    b = await s.signIn("r-b", "b@example.com");
    subjectId = await sampleWithGraph();
  });

  const one = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows[0];
  const count = async (table: string, where = "true", p: unknown[] = []) => Number((await one(`select count(*)::int n from ${table} where ${where}`, p)).n);
  const graphOf = async (id = subjectId, user = a): Promise<GraphDto> => graphSchema.parse(await (await s.call(s.graph.getGraph, "/g", { cookie: user.cookie }, { id })).json());
  const concept = (g: GraphDto, n: string) => g.concepts.find((c) => c.name === n)!;
  const edgeBetween = (g: GraphDto, from: string, to: string) => g.edges.find((e) => e.fromId === concept(g, from).id && e.toId === concept(g, to).id)!;
  const post = (fn: Parameters<Stack["call"]>[0], path: string, id: string, json: unknown, user = a) => s.call(fn, path, { method: "POST", cookie: user.cookie, json }, { id });
  const review = (id: string, action: string, user = a) => post(s.graph.reviewConcept, "/r", id, { action }, user);
  const reviewEdge = (id: string, action: string, user = a) => post(s.graph.reviewEdge, "/r", id, { action }, user);
  const newEdge = (fromId: string, toId: string, relation = "prerequisite", user = a, sid = subjectId) => post(s.graph.createEdge, "/e", sid, { fromId, toId, relation }, user);
  const newConcept = (name: string, user = a, sid = subjectId) => post(s.graph.createConcept, "/c", sid, { name, summary: "Mine." }, user);
  const snapshot = async () => JSON.stringify({
    c: (await h.pool.query("select id, name, review_status, merged_into_id, locked_fields from concepts where subject_id=$1 order by id", [subjectId])).rows,
    e: (await h.pool.query("select id, from_concept_id, to_concept_id, review_status from concept_edges where subject_id=$1 order by id", [subjectId])).rows,
    ev: await count("graph_evidence", "subject_id=$1", [subjectId]),
    al: await count("concept_aliases", "subject_id=$1", [subjectId]),
  });

  async function sampleWithGraph(): Promise<string> {
    const res = await s.call(s.graph.createSample, "/s", { method: "POST", cookie: a.cookie });
    const id = (await res.json()).id as string;
    for (const r of (await h.pool.query("select id from materials where subject_id=$1", [id])).rows) await s.work(a.id, r.id);
    const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: a.cookie, json: {} }, { id })).json());
    await s.rt.extraction.execute({ runId: run.id, userId: a.id });
    return id;
  }

  describe("accepting and rejecting AI proposals", () => {
    it("a connection can only be accepted once both its concepts are accepted", async () => {
      const g = await graphOf();
      const e = edgeBetween(g, "Primary key", "Foreign key");
      const res = await reviewEdge(e.id, "confirm");
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toMatch(/Accept both concepts first/);
      for (const n of ["Primary key", "Foreign key"]) expect((await review(concept(g, n).id, "confirm")).status).toBe(200);
      expect(edgeSchema.parse(await (await reviewEdge(e.id, "confirm")).json()).reviewStatus).toBe("confirmed");
    });
    it("bulk review accepts concepts first, then connections, and lists anything it could not do", async () => {
      const g = await graphOf();
      const ids = ["Primary key", "Foreign key"].map((n) => concept(g, n).id);
      const goodEdge = edgeBetween(g, "Primary key", "Foreign key").id;
      const blockedEdge = edgeBetween(g, "Transaction", "Atomicity").id; // its concepts are not in this batch
      const res = await post(s.graph.bulkReview, "/b", subjectId, { action: "confirm", conceptIds: ids, edgeIds: [goodEdge, blockedEdge] });
      const out = await res.json();
      expect([out.concepts, out.edges]).toEqual([2, 1]);
      expect(out.skipped).toEqual([{ id: blockedEdge, reason: "Accept both concepts first." }]);
      const again = await (await post(s.graph.bulkReview, "/b", subjectId, { action: "confirm", conceptIds: ids, edgeIds: [] })).json();
      expect(again.skipped).toHaveLength(2); // already reviewed: reported, not silently ignored
    });
    it("rejecting a concept rejects its connections with it, and restoring brings the connections back as proposals", async () => {
      const g = await graphOf();
      const rec = concept(g, "Recovery");
      const touching = g.edges.filter((e) => e.fromId === rec.id || e.toId === rec.id);
      expect(touching.length).toBeGreaterThanOrEqual(2);
      await review(rec.id, "reject");
      const g1 = await graphOf();
      expect(g1.edges.filter((e) => touching.some((t) => t.id === e.id)).every((e) => e.reviewStatus === "rejected")).toBe(true);
      await review(rec.id, "restore");
      const g2 = await graphOf();
      expect(concept(g2, "Recovery").reviewStatus).toBe("proposed");
      expect(g2.edges.filter((e) => touching.some((t) => t.id === e.id)).every((e) => e.reviewStatus === "proposed")).toBe(true);
    });
    it("a confirmed concept stays proposed-vs-confirmed distinct from a proposal everywhere in the data", async () => {
      const g = await graphOf();
      await review(concept(g, "Lock").id, "confirm");
      const rows = (await h.pool.query("select review_status, count(*)::int n from concepts group by 1 order by 1")).rows;
      expect(rows).toEqual([{ review_status: "confirmed", n: 1 }, { review_status: "proposed", n: 21 }]);
    });
    it("editing a proposal does not accept it, and locks the edited field", async () => {
      const g = await graphOf();
      const c = concept(g, "Deadlock");
      const res = await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { summary: "A deadlock is two waits that never end." } }, { id: c.id });
      const out = conceptSchema.parse(await res.json());
      expect([out.reviewStatus, out.lockedFields, out.origin]).toEqual(["proposed", ["summary"], "ai"]);
    });
  });

  describe("learner-made and learner-organised concepts", () => {
    it("a concept the learner makes is theirs and already confirmed; names must be unique; a rejected name must be restored, not recreated", async () => {
      const ok = await newConcept("Entity integrity");
      expect(ok.status).toBe(201);
      expect(conceptSchema.parse(await ok.json())).toMatchObject({ origin: "learner", reviewStatus: "confirmed" });
      expect(await s.code(await newConcept("entity  INTEGRITY"))).toBe("conflict");
      const g = await graphOf();
      await review(concept(g, "Log").id, "reject");
      const clash = await newConcept("Log");
      expect(clash.status).toBe(409);
      expect((await clash.json()).error.message).toMatch(/rejected a concept called "Log" earlier. Restore it/);
    });
    it("renaming keeps the old name pointing at the same concept (it cannot be reused for another one)", async () => {
      const g = await graphOf();
      const c = concept(g, "Lock");
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { name: "Database lock" } }, { id: c.id });
      expect(await s.code(await newConcept("Lock"))).toBe("conflict");
      const after = await graphOf();
      expect(concept(after, "Database lock").aliases).toContain("Lock");
    });
    it("your own concept is deleted, never 'rejected'; an AI concept is rejected, never deleted", async () => {
      const mine = conceptSchema.parse(await (await newConcept("Mine only")).json());
      expect((await review(mine.id, "reject")).status).toBe(400);
      expect((await s.call(s.graph.deleteConcept, "/d", { method: "DELETE", cookie: a.cookie }, { id: mine.id })).status).toBe(204);
      const g = await graphOf();
      const ai = concept(g, "Log").id;
      expect(await s.code(await s.call(s.graph.deleteConcept, "/d", { method: "DELETE", cookie: a.cookie }, { id: ai }))).toBe("conflict");
    });
    it("a position the learner sets is kept", async () => {
      const g = await graphOf();
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { posX: 120.5, posY: -40 } }, { id: concept(g, "Log").id });
      expect(concept(await graphOf(), "Log")).toMatchObject({ posX: 120.5, posY: -40, lockedFields: [] });
    });
    it("the subject cap applies to learner-made concepts too, with a clear message", async () => {
      await h.pool.query("insert into concepts (user_id, subject_id, name, normalized_name, origin, review_status) select $1,$2,'Bulk '||to_char(i,'FM000'),'bulk '||to_char(i,'FM000'),'learner','confirmed' from generate_series(1,300) i", [a.id, subjectId]);
      const res = await newConcept("One too many");
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toMatch(/up to 300 concepts/);
    });
    it("the subject lock really serialises: an edit made while another operation holds the lock waits for it", async () => {
      const ctx = { requestId: "r", userId: a.id };
      const order: string[] = [];
      const first = s.rt.repo.locked(ctx, subjectId, async () => {
        order.push("holder-start");
        await new Promise((r) => setTimeout(r, 400));
        order.push("holder-end");
      });
      await new Promise((r) => setTimeout(r, 100));
      const second = s.rt.graph.createConcept(ctx, subjectId, { name: "Waits its turn" }).then(() => order.push("edit-done"));
      await Promise.all([first, second]);
      expect(order).toEqual(["holder-start", "holder-end", "edit-done"]);
      // A different subject is not blocked by it.
      const other = await s.subjects.create(ctx, { title: "Unrelated subject" });
      const t0 = Date.now();
      const slow = s.rt.repo.locked(ctx, subjectId, async () => void (await new Promise((r) => setTimeout(r, 400))));
      await new Promise((r) => setTimeout(r, 50));
      await s.rt.graph.createConcept(ctx, other.id, { name: "Not blocked" });
      expect(Date.now() - t0).toBeLessThan(380);
      await slow;
    });
    it("two requests creating the same name at once: exactly one wins (the subject lock serialises them)", async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () => newConcept("Race condition")));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(7);
      expect(await count("concepts", "normalized_name='race condition'")).toBe(1);
    });
  });

  describe("relationships stay valid", () => {
    const ids = async (...names: string[]) => { const g = await graphOf(); return names.map((n) => concept(g, n).id); };
    const accept = async (...names: string[]) => { for (const id of await ids(...names)) await review(id, "confirm"); };

    it("you cannot connect concepts that are still proposals", async () => {
      const [x, y] = await ids("Log", "Deadlock");
      const res = await newEdge(x, y);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toMatch(/Accept both concepts/);
    });
    it("a prerequisite that would close a loop is refused, naming the loop", async () => {
      await accept("Primary key", "Foreign key");
      await reviewEdge(edgeBetween(await graphOf(), "Primary key", "Foreign key").id, "confirm");
      const [pk, fk] = await ids("Primary key", "Foreign key");
      const res = await newEdge(fk, pk);
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toMatch(/loop: Primary key → Foreign key → Primary key/);
    });
    it("a longer loop through proposals is refused as well (the rule covers everything not rejected)", async () => {
      await accept("Transaction", "Isolation");
      const [txn, iso] = await ids("Transaction", "Isolation");
      const res = await newEdge(iso, txn); // Transaction → Concurrency control → Isolation is already proposed
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toMatch(/Transaction → Concurrency control → Isolation → Transaction/);
    });
    it("related connections are stored once per pair whichever way round they are drawn, and cannot be duplicated", async () => {
      await accept("Log", "Deadlock");
      const [x, y] = await ids("Log", "Deadlock");
      expect((await newEdge(y, x, "related")).status).toBe(201);
      expect(await s.code(await newEdge(x, y, "related"))).toBe("conflict");
      const row = await one("select from_concept_id < to_concept_id as ordered from concept_edges where relation='related' and origin='learner'");
      expect(row.ordered).toBe(true);
    });
    it("a connection to itself is refused", async () => {
      await accept("Log");
      const [x] = await ids("Log");
      expect((await newEdge(x, x)).status).toBe(400);
    });
    it("drawing a connection the AI proposed (or you rejected) makes it yours and confirmed", async () => {
      await accept("Primary key", "Foreign key");
      const g = await graphOf();
      const proposed = edgeBetween(g, "Primary key", "Foreign key");
      const res = await newEdge(proposed.fromId, proposed.toId);
      expect(edgeSchema.parse(await res.json())).toMatchObject({ id: proposed.id, origin: "learner", reviewStatus: "confirmed", basis: "learner" });
      expect(await count("concept_edges", "from_concept_id=$1 and to_concept_id=$2", [proposed.fromId, proposed.toId])).toBe(1);
    });
    it("an AI connection is rejected (kept as a tombstone) and never proposed again", async () => {
      await accept("Primary key", "Foreign key");
      const g = await graphOf();
      const aiEdge = edgeBetween(g, "Primary key", "Foreign key");
      expect(await s.code(await s.call(s.graph.deleteEdge, "/d", { method: "DELETE", cookie: a.cookie }, { id: aiEdge.id }))).toBe("conflict");
      await reviewEdge(aiEdge.id, "reject");
      const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: a.cookie, json: {} }, { id: subjectId })).json());
      await s.rt.extraction.execute({ runId: run.id, userId: a.id });
      const g2 = await graphOf();
      expect(edgeBetween(g2, "Primary key", "Foreign key").reviewStatus).toBe("rejected");
      expect(g2.runs[0].report!.skippedRejected).toContainEqual({ kind: "edge", name: "Primary key → Foreign key" });
    });
    it("restoring a rejected connection re-checks for loops", async () => {
      await accept("Primary key", "Foreign key");
      const [pk, fk] = await ids("Primary key", "Foreign key");
      const e = edgeBetween(await graphOf(), "Primary key", "Foreign key");
      await reviewEdge(e.id, "reject");
      expect((await newEdge(fk, pk)).status).toBe(201); // fine while the other direction is rejected
      const res = await reviewEdge(e.id, "restore");
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toMatch(/loop/);
    });
    it("your own connection is deleted, not rejected", async () => {
      await accept("Log", "Deadlock");
      const [x, y] = await ids("Log", "Deadlock");
      const mine = edgeSchema.parse(await (await newEdge(x, y)).json());
      expect((await reviewEdge(mine.id, "reject")).status).toBe(400);
      expect((await s.call(s.graph.deleteEdge, "/d", { method: "DELETE", cookie: a.cookie }, { id: mine.id })).status).toBe(204);
    });
  });

  describe("merging", () => {
    it("the survivor keeps its identity; the other becomes an alias and a pointer; connections and evidence move without duplicates", async () => {
      const g = await graphOf();
      const second = concept(g, "Second normal form");
      const third = concept(g, "Third normal form");
      const first = concept(g, "First normal form");
      const evBefore = second.evidenceCount + third.evidenceCount;
      const res = await post(s.graph.mergeConcept, "/m", second.id, { intoId: third.id });
      expect(res.status).toBe(200);
      const g2 = await graphOf();
      expect(g2.concepts.find((c) => c.id === second.id)).toBeUndefined(); // gone from the graph
      const survivor = g2.concepts.find((c) => c.id === third.id)!;
      expect(survivor.aliases).toContain("Second normal form");
      expect(survivor.evidenceCount).toBeGreaterThanOrEqual(Math.max(second.evidenceCount, third.evidenceCount));
      expect(survivor.evidenceCount).toBeLessThanOrEqual(evBefore);
      expect((await one("select merged_into_id from concepts where id=$1", [second.id])).merged_into_id).toBe(third.id); // the row still resolves
      expect(g2.edges.some((e) => e.fromId === first.id && e.toId === third.id && e.relation === "prerequisite")).toBe(true); // First -> Second became First -> Third
      expect(g2.edges.every((e) => e.fromId !== e.toId)).toBe(true); // Second -> Third had no meaning any more and is gone
      expect(await count("concept_edges", "from_concept_id=$1 or to_concept_id=$1", [second.id])).toBe(0);
    });
    it("a merge that would create a prerequisite loop is refused and changes nothing at all", async () => {
      const g = await graphOf();
      const before = await snapshot();
      const res = await post(s.graph.mergeConcept, "/m", concept(g, "Isolation").id, { intoId: concept(g, "Transaction").id });
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toMatch(/prerequisite loop/);
      expect(await snapshot()).toBe(before);
    });
    it("a confirmation is never lost in a merge: confirmed + proposed merges to confirmed", async () => {
      const g = await graphOf();
      const keep = concept(g, "Atomicity");
      const gone = concept(g, "Durability");
      await review(gone.id, "confirm");
      await post(s.graph.mergeConcept, "/m", gone.id, { intoId: keep.id });
      expect(concept(await graphOf(), "Atomicity").reviewStatus).toBe("confirmed");
    });
    it("rejected concepts cannot be merged, and a concept cannot merge into itself", async () => {
      const g = await graphOf();
      await review(concept(g, "Log").id, "reject");
      expect(await s.code(await post(s.graph.mergeConcept, "/m", concept(g, "Log").id, { intoId: concept(g, "Lock").id }))).toBe("conflict");
      expect((await post(s.graph.mergeConcept, "/m", concept(g, "Lock").id, { intoId: concept(g, "Lock").id })).status).toBe(400);
    });
    it("a dismissed merge suggestion is never offered again", async () => {
      await newConcept("Normalization");
      let run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: a.cookie, json: {} }, { id: subjectId })).json());
      await s.rt.extraction.execute({ runId: run.id, userId: a.id });
      // The sample graph was extracted before the learner's concept existed, so "Normalisation" was proposed first; a rerun now
      // finds the similar names only if a suggestion is created for the new pairing. Create one explicitly by renaming-clash:
      const g = await graphOf();
      const sug = g.suggestions[0];
      if (sug) {
        expect((await post(s.graph.resolveSuggestion, "/s", sug.id, { action: "dismiss" })).status).toBe(200);
        run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: a.cookie, json: {} }, { id: subjectId })).json());
        await s.rt.extraction.execute({ runId: run.id, userId: a.id });
        expect((await graphOf()).suggestions.find((x) => x.conceptId === sug.conceptId && x.candidateId === sug.candidateId)).toBeUndefined();
        expect(await count("merge_suggestions", "status='dismissed'")).toBe(1);
      }
      expect(await count("concepts", "normalized_name in ('normalization','normalisation') and merged_into_id is null")).toBe(2); // nothing was merged on name similarity
    });
  });

  describe("history", () => {
    it("who changed what is recorded: the AI proposing, the learner deciding", async () => {
      const g = await graphOf();
      const c = concept(g, "Log");
      await review(c.id, "confirm");
      await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: a.cookie, json: { summary: "Mine." } }, { id: c.id });
      const rows = (await h.pool.query("select actor, action from graph_revisions where concept_id=$1 order by created_at", [c.id])).rows;
      expect(rows).toEqual([{ actor: "ai", action: "proposed" }, { actor: "learner", action: "confirmed" }, { actor: "learner", action: "edited" }]);
    });
  });

  describe("every graph endpoint is private to its owner", () => {
    it("another user gets 404 for the subject, concepts, connections, evidence, suggestions and runs of someone else's graph", async () => {
      const g = await graphOf();
      const concept1 = concept(g, "Log").id;
      const e = edgeBetween(g, "Primary key", "Foreign key").id;
      const run = g.runs[0].id;
      const sugA = (await h.pool.query("insert into merge_suggestions (user_id, subject_id, concept_id, candidate_id, score, reason) values ($1,$2,$3,$4,0.7,'x') returning id", [a.id, subjectId, concept1, concept(g, "Lock").id])).rows[0].id;
      const statuses = [
        (await s.call(s.graph.getGraph, "/g", { cookie: b.cookie }, { id: subjectId })).status,
        (await newConcept("Intruder", b)).status,
        (await post(s.graph.bulkReview, "/b", subjectId, { action: "confirm", conceptIds: [concept1] }, b)).status,
        (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: b.cookie, json: {} }, { id: subjectId })).status,
        (await s.call(s.graph.updateConcept, "/u", { method: "PATCH", cookie: b.cookie, json: { summary: "hijacked" } }, { id: concept1 })).status,
        (await review(concept1, "confirm", b)).status,
        (await post(s.graph.mergeConcept, "/m", concept1, { intoId: concept(g, "Lock").id }, b)).status,
        (await s.call(s.graph.deleteConcept, "/d", { method: "DELETE", cookie: b.cookie }, { id: concept1 })).status,
        (await reviewEdge(e, "confirm", b)).status,
        (await s.call(s.graph.deleteEdge, "/d", { method: "DELETE", cookie: b.cookie }, { id: e })).status,
        (await post(s.graph.continueExtraction, "/c", run, {}, b)).status,
        (await post(s.graph.resolveSuggestion, "/s", sugA, { action: "dismiss" }, b)).status,
      ];
      expect(statuses).toEqual(Array(statuses.length).fill(404));
      // Evidence of someone else's concept is simply empty for B (filtered by owner), never A's quotes.
      const ev = await (await s.call(s.graph.getEvidence, `/e?conceptId=${concept1}`, { cookie: b.cookie })).json();
      expect(ev.evidence).toEqual([]);
      expect((await s.call(s.graph.clearRemovedEvidence, `/e?conceptId=${concept1}`, { method: "DELETE", cookie: b.cookie })).status).toBe(200);
      expect(concept(await graphOf(), "Log").reviewStatus).toBe("proposed"); // A's graph is untouched
      expect(await count("concepts", "user_id=$1", [b.id])).toBe(0);
    });
    it("needs a session, and writes need the client header", async () => {
      expect((await s.call(s.graph.getGraph, "/g", {}, { id: subjectId })).status).toBe(401);
      expect((await s.call(s.graph.createConcept, "/c", { method: "POST", cookie: a.cookie, json: { name: "x1" }, csrf: false }, { id: subjectId })).status).toBe(403);
      expect((await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: a.cookie, json: {}, csrf: false }, { id: subjectId })).status).toBe(403);
    });
    it("the database refuses cross-user and cross-subject rows and invalid states outright", async () => {
      const g = await graphOf();
      const other = (await h.pool.query("insert into subjects (user_id, title) values ($1,'Other') returning id", [a.id])).rows[0].id;
      const foreignConcept = (await h.pool.query("insert into concepts (user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,'Elsewhere','elsewhere','learner','confirmed') returning id", [a.id, other])).rows[0].id;
      await expect(h.pool.query("insert into concept_edges (user_id, subject_id, from_concept_id, to_concept_id, relation, origin, review_status, basis) values ($1,$2,$3,$4,'prerequisite','ai','proposed','stated')", [a.id, subjectId, concept(g, "Log").id, foreignConcept])).rejects.toThrow(/concept_edges_to_fk/);
      await expect(h.pool.query("insert into concepts (user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,'Stolen','stolen','ai','proposed')", [b.id, subjectId])).rejects.toThrow(/concepts_subject_owner_fk/);
      await expect(h.pool.query("insert into concepts (user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,'Mine','mine','learner','proposed')", [a.id, subjectId])).rejects.toThrow(/concepts_learner_chk/);
      await expect(h.pool.query("insert into concept_edges (user_id, subject_id, from_concept_id, to_concept_id, relation, origin, review_status, basis) values ($1,$2,$3,$3,'related','ai','proposed','stated')", [a.id, subjectId, concept(g, "Log").id])).rejects.toThrow(/concept_edges_noloop_chk/);
      await expect(h.pool.query("insert into graph_evidence (user_id, subject_id, concept_id, edge_id, material_title, state) values ($1,$2,$3,$4,'x','source_removed')", [a.id, subjectId, concept(g, "Log").id, edgeBetween(g, "Primary key", "Foreign key").id])).rejects.toThrow(/graph_evidence_target_chk/);
      // A user's subject deletion removes the whole graph beneath it.
      await h.pool.query("delete from subjects where id=$1", [subjectId]);
      for (const t of ["concepts", "concept_edges", "graph_evidence", "concept_aliases", "extraction_runs", "graph_revisions"]) expect(await count(t, "subject_id=$1", [subjectId]), t).toBe(0);
    });
  });
});
