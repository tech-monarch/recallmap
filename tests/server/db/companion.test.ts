import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { conversationDetailSchema, conversationSchema, overviewSchema, sendResultSchema } from "../../../src/contracts/companion";
import { graphSchema, runSchema } from "../../../src/contracts/graph";
import type { DbHandle } from "../../../src/server/db/client";
import { CompanionRepository } from "../../../src/server/modules/companion/repository";
import { CompanionRetrieval } from "../../../src/server/modules/companion/retrieval";
import { GatewayCompanionEngine } from "../../../src/server/modules/companion/ai-engine";
import type { CompanionEngine } from "../../../src/server/modules/companion/types";
import { SIMULATED_INFO, SimulatedCompanionEngine } from "../../../src/server/modules/companion/simulated-engine";
import { AppError } from "../../../src/server/platform/errors";
import { AiGateway } from "../../../src/server/providers/ai/gateway";
import { FakeAiProvider } from "../../../src/server/providers/ai/fake";
import { createLogger } from "../../../src/server/platform/logger";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });

describe.skipIf(!hasDb)("AI learning companion (real PostgreSQL, real session path, simulated engine unless stated)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let subjectId: string;
  let materialIds: string[];

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("companion-key");
  });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    s = await buildStack(h, keys);
    a = await s.signIn("c-a", "a@example.com");
    b = await s.signIn("c-b", "b@example.com");
    ({ subjectId, materialIds } = await sampleWithGraph(a));
  });

  const one = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows[0];
  const graphOf = async (user = a, id = subjectId) => graphSchema.parse(await (await s.call(s.graph.getGraph, "/g", { cookie: user.cookie }, { id })).json());

  async function sampleWithGraph(user: { cookie: string; id: string }) {
    const res = await s.call(s.graph.createSample, "/s", { method: "POST", cookie: user.cookie });
    const id = (await res.json()).id as string;
    const mids = (await h.pool.query("select id from materials where subject_id=$1 order by title", [id])).rows.map((r) => r.id as string);
    for (const m of mids) await s.work(user.id, m);
    const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: user.cookie, json: {} }, { id })).json());
    await s.rt.extraction.execute({ runId: run.id, userId: user.id });
    return { subjectId: id, materialIds: mids };
  }
  /** Confirms the named concepts and leaves the rest proposed. */
  async function confirm(names: string[], user = a, sid = subjectId) {
    const g = await graphOf(user, sid);
    for (const n of names) {
      const c = g.concepts.find((x) => x.name === n)!;
      expect((await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: user.cookie, json: { action: "confirm" } }, { id: c.id })).status).toBe(200);
    }
  }
  const newConv = async (user = a, sid = subjectId, json: unknown = {}) => conversationSchema.parse(await (await s.call(s.companion.createConversation, "/c", { method: "POST", cookie: user.cookie, json }, { id: sid })).json());
  const send = (convId: string, json: unknown, user = a, handlers = s.companion) => s.call(handlers.send, "/m", { method: "POST", cookie: user.cookie, json }, { id: convId });
  const sendOk = async (convId: string, json: unknown, user = a) => {
    const res = await send(convId, json, user);
    expect(res.status).toBe(200);
    const r = sendResultSchema.parse(await res.json());
    return { learner: r.messages.find((m) => m.role === "learner")!, reply: r.messages.find((m) => m.role === "companion")!, conversation: r.conversation };
  };
  const detail = async (convId: string, user = a) => conversationDetailSchema.parse(await (await s.call(s.companion.getConversation, "/c", { cookie: user.cookie }, { id: convId })).json());

  describe("source-grounded answers", () => {
    it("answers from the learner's own passages; every source is a verbatim, verified quote; nothing is invented", async () => {
      await confirm(["Primary key"]);
      const c = await newConv();
      const { reply, learner } = await sendOk(c.id, { text: "What is a primary key?" });
      expect(learner.text).toBe("What is a primary key?");
      expect(reply.status).toBe("ok");
      expect(reply.grounding).toBe("source");
      expect(reply.engine).toEqual({ kind: "simulated", name: "simulated-companion", model: null });
      expect(reply.sources.length).toBeGreaterThan(0);
      for (const src of reply.sources) {
        expect(src.state).toBe("verified");
        const t = await one("select text from material_texts where material_id=$1", [src.materialId]);
        expect(t.text.slice(src.charStart!, src.charEnd!)).toBe(src.quote);
        expect(src.materialTitle).toMatch(/^Sample/);
      }
      // every citation points at a source that exists; quote pieces carry no text of their own
      const labels = new Set(reply.sources.map((x) => x.label));
      for (const seg of reply.segments!) {
        for (const l of seg.cite) expect(labels.has(l)).toBe(true);
        if (seg.kind === "quote") expect(seg.text).toBeUndefined();
      }
      // what is STORED never contains any of the quoted material (so deleting the material can erase it)
      const row = await one("select text, segments from conversation_messages where id=$1", [reply.id]);
      for (const src of reply.sources) expect(JSON.stringify(row)).not.toContain(src.quote!.slice(0, 40));
      // the concept map is shown live, by id only
      const concept = reply.segments!.find((x) => x.kind === "concept");
      expect(concept?.concept?.name).toBe("Primary key");
    });

    it("says honestly that the materials do not contain an answer, with no sources and no invented content", async () => {
      await confirm(["Primary key"]);
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "How does photosynthesis work in plants?" });
      expect(reply.grounding).toBe("none");
      expect(reply.sources).toEqual([]);
      expect(reply.text).toMatch(/couldn't find that in the materials/i);
      expect(reply.text).not.toMatch(/chlorophyll|sunlight/i);
    });

    it("a subject with no processed material says so instead of pretending", async () => {
      const sub = (await (await s.call(s.lib.createSubject, "/s", { method: "POST", cookie: a.cookie, json: { title: "Empty", context: "independent" } })).json()).id as string;
      const c = await newConv(a, sub);
      const { reply } = await sendOk(c.id, { text: "What is entropy?" });
      expect(reply.grounding).toBe("none");
      expect(reply.text).toMatch(/no processed material/i);
    });

    it("a source whose text has since changed is shown as unverifiable history, never as current proof", async () => {
      await confirm(["Primary key"]);
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "What is a primary key?" });
      const mid = reply.sources[0].materialId!;
      await h.pool.query("update material_texts set text = 'The text was replaced by a re-upload.' where material_id=$1", [mid]);
      const d = await detail(c.id);
      const src = d.messages.find((m) => m.id === reply.id)!.sources.find((x) => x.materialId === mid)!;
      expect(src.state).toBe("unverifiable");
      expect(src.charStart).toBeNull();
    });

    it("restricts passages to one material when the study screen asks", async () => {
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "What is a deadlock?", materialId: materialIds[0] });
      expect(reply.sources.every((x) => x.materialId === materialIds[0])).toBe(true);
    });
  });

  describe("only CONFIRMED graph knowledge is used", () => {
    it("proposed concepts are not used; confirmed ones are; rejected ones are not", async () => {
      const c = await newConv();
      let r = (await sendOk(c.id, { text: "What is a primary key?" })).reply;
      expect(r.usedConcepts).toEqual([]);
      expect(r.segments!.some((x) => x.kind === "concept")).toBe(false);
      expect(r.sources.length).toBeGreaterThan(0); // the materials still answer; the unreviewed map does not

      await confirm(["Primary key"]);
      r = (await sendOk(c.id, { text: "What is a primary key?" })).reply;
      expect(r.usedConcepts.map((x) => x.name)).toContain("Primary key");

      const g = await graphOf();
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "reject" } }, { id: g.concepts.find((x) => x.name === "Primary key")!.id });
      r = (await sendOk(c.id, { text: "What is a primary key?" })).reply;
      expect(r.usedConcepts).toEqual([]);
      expect(r.segments!.some((x) => x.kind === "concept")).toBe(false);
    });

    it("prerequisites come only from confirmed connections between confirmed concepts", async () => {
      const g = await graphOf();
      const pre = g.edges.find((e) => e.relation === "prerequisite")!;
      const from = g.concepts.find((x) => x.id === pre.fromId)!;
      const to = g.concepts.find((x) => x.id === pre.toId)!;
      await confirm([to.name]); // the prerequisite itself is still only proposed
      const c = await newConv();
      let r = (await sendOk(c.id, { text: `What do I need to know before ${to.name}?` })).reply;
      expect(JSON.stringify(r.segments)).not.toContain(from.name);
      expect(r.text).toMatch(/no confirmed prerequisite/i);
      await confirm([from.name]);
      await s.call(s.graph.reviewEdge, "/r", { method: "POST", cookie: a.cookie, json: { action: "confirm" } }, { id: pre.id });
      r = (await sendOk(c.id, { text: `What do I need to know before ${to.name}?` })).reply;
      expect(r.segments!.filter((x) => x.kind === "concept").map((x) => x.concept?.name)).toContain(from.name);
      expect(r.usedConcepts.map((x) => x.name)).toContain(from.name);
    });

    it("a connection that is still only proposed is not used, even when both concepts are confirmed", async () => {
      const g = await graphOf();
      const pre = g.edges.find((e) => e.relation === "prerequisite")!;
      const from = g.concepts.find((x) => x.id === pre.fromId)!;
      const to = g.concepts.find((x) => x.id === pre.toId)!;
      await confirm([from.name, to.name]);
      expect((await graphOf()).edges.find((e) => e.id === pre.id)!.reviewStatus).toBe("proposed");
      const r = (await sendOk((await newConv()).id, { text: `What do I need to know before ${to.name}?` })).reply;
      expect(r.text).toMatch(/no confirmed prerequisite/i);
      expect(r.usedConcepts.map((x) => x.name)).not.toContain(from.name);
    });

    it("the overview reports suggestions as waiting, not as knowledge", async () => {
      await confirm(["Primary key"]);
      const o = overviewSchema.parse(await (await s.call(s.companion.overview, "/o", { cookie: a.cookie }, { id: subjectId })).json());
      expect(o.readiness.confirmedConcepts).toBe(1);
      expect(o.readiness.proposedConcepts).toBeGreaterThan(5);
      expect(o.concepts.map((x) => x.name)).toEqual(["Primary key"]);
      expect(o.engine).toEqual(SIMULATED_INFO);
    });
  });

  describe("follow-ups and persistence", () => {
    it("a follow-up keeps the topic, and the whole conversation survives a restart (new server instance)", async () => {
      await confirm(["Primary key"]);
      const c = await newConv();
      const first = (await sendOk(c.id, { text: "What is a primary key?" })).reply;
      const simpler = await sendOk(c.id, { intent: "simpler" });
      expect(simpler.learner.text).toBe("Explain that more simply");
      expect(simpler.reply.usedConcepts.map((x) => x.name)).toContain("Primary key");
      expect(simpler.reply.text).toMatch(/simulated companion/i); // it admits it cannot reword
      expect(simpler.reply.sources.length).toBeGreaterThan(0);

      const s2 = await buildStack(h, keys); // a fresh stack: nothing in memory
      const res = await s2.call(s2.companion.getConversation, "/c", { cookie: a.cookie }, { id: c.id });
      const d = conversationDetailSchema.parse(await res.json());
      expect(d.messages.map((m) => m.role)).toEqual(["learner", "companion", "learner", "companion"]);
      expect(d.messages[1].id).toBe(first.id);
      expect(d.conversation.title).toBe("What is a primary key?");
      expect(d.conversation.messageCount).toBe(4);
    });

    it("deeper adds more material, and example says plainly when there is none to show", async () => {
      await confirm(["Primary key"]);
      const c = await newConv();
      await sendOk(c.id, { text: "What is a primary key?" });
      const deeper = (await sendOk(c.id, { intent: "deeper" })).reply;
      expect(deeper.status).toBe("ok");
      const ex = (await sendOk(c.id, { intent: "example" })).reply;
      expect(ex.text).toMatch(/couldn't find a worked example|Here are examples/i);
      expect(ex.text).not.toMatch(/imagine a table of students/i);
    });

    it("free text that asks for an analogy is handled honestly instead of faked", async () => {
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "Give me an analogy for a primary key" });
      expect(reply.text).toMatch(/can't make up analogies/i);
      expect(reply.sources.length).toBeGreaterThan(0);
    });

    it("a quick action the simulated companion cannot do is refused up front and stores nothing", async () => {
      const c = await newConv();
      const res = await send(c.id, { intent: "analogy" });
      expect(res.status).toBe(400);
      expect((await detail(c.id)).messages).toEqual([]);
    });

    it("a conversation can focus on a confirmed concept, and a follow-up with no topic uses it", async () => {
      await confirm(["Deadlock"]);
      const g = await graphOf();
      const c = await newConv(a, subjectId, { focusConceptId: g.concepts.find((x) => x.name === "Deadlock")!.id });
      expect(c.focusConcept?.name).toBe("Deadlock");
      const { reply } = await sendOk(c.id, { intent: "simpler" });
      expect(reply.usedConcepts.map((x) => x.name)).toEqual(["Deadlock"]);
      // an unconfirmed concept cannot be a focus
      const other = g.concepts.find((x) => x.name === "Lock")!;
      expect((await s.call(s.companion.createConversation, "/c", { method: "POST", cookie: a.cookie, json: { focusConceptId: other.id } }, { id: subjectId })).status).toBe(404);
    });
  });

  describe("failures are handled honestly", () => {
    const flaky = (fail: number): CompanionEngine & { calls: number } => {
      const real = new SimulatedCompanionEngine();
      const e = { info: real.info, calls: 0, async reply(input: Parameters<CompanionEngine["reply"]>[0]) { e.calls++; if (e.calls <= fail) throw new AppError("ai_unavailable", "down"); return real.reply(input); } };
      return e;
    };

    it("the learner's message is kept, the failure is stored, and Try again answers it in place without duplicating", async () => {
      const engine = flaky(1);
      const hs = s.companionHandlers(engine);
      const c = await newConv();
      const res = await send(c.id, { text: "What is a deadlock?" }, a, hs);
      expect(res.status).toBe(200);
      const r = sendResultSchema.parse(await res.json());
      const failed = r.messages.find((m) => m.role === "companion")!;
      expect(failed.status).toBe("failed");
      expect(failed.errorCode).toBe("ai_unavailable");
      expect(r.messages.find((m) => m.role === "learner")!.text).toBe("What is a deadlock?");
      expect((await detail(c.id)).messages.length).toBe(2);

      const retried = await s.call(hs.retry, "/r", { method: "POST", cookie: a.cookie }, { id: c.id, messageId: failed.id });
      expect(retried.status).toBe(200);
      const rr = sendResultSchema.parse(await retried.json());
      const ok = rr.messages.find((m) => m.role === "companion")!;
      expect(ok.id).toBe(failed.id);
      expect(ok.status).toBe("ok");
      expect(ok.sources.length).toBeGreaterThan(0);
      expect((await detail(c.id)).messages.length).toBe(2);
      // a reply that is not failed cannot be "retried"
      expect((await s.call(hs.retry, "/r", { method: "POST", cookie: a.cookie }, { id: c.id, messageId: ok.id })).status).toBe(409);
    });

    it("an unexpected crash inside the engine is stored as a failure, not thrown at the learner", async () => {
      const boom: CompanionEngine = { info: SIMULATED_INFO, reply: async () => { throw new Error("kaboom with secret detail"); } };
      const c = await newConv();
      const res = await send(c.id, { text: "What is a lock?" }, a, s.companionHandlers(boom));
      const r = sendResultSchema.parse(await res.json());
      const m = r.messages.find((x) => x.role === "companion")!;
      expect(m.status).toBe("failed");
      expect(m.errorCode).toBe("internal");
      expect(JSON.stringify(r)).not.toContain("kaboom");
    });

    it("rate limits sending per user", async () => {
      const hs = s.companionHandlers(undefined, 2);
      const c = await newConv();
      expect((await send(c.id, { text: "What is a lock?" }, a, hs)).status).toBe(200);
      expect((await send(c.id, { text: "What is a lock?" }, a, hs)).status).toBe(200);
      expect((await send(c.id, { text: "What is a lock?" }, a, hs)).status).toBe(429);
      expect((await send((await newConv(b, (await sampleWithGraph(b)).subjectId)).id, { text: "What is a lock?" }, b, hs)).status).toBe(200); // another user is not affected
    });

    it("a full conversation asks the learner to start a new one and stores nothing more", async () => {
      const c = await newConv();
      await h.pool.query("update conversations set message_count = 120 where id=$1", [c.id]);
      const res = await send(c.id, { text: "What is a lock?" });
      expect(res.status).toBe(409);
      expect(await s.code(res)).toBe("conflict");
    });

    it("validates input", async () => {
      const c = await newConv();
      expect((await send(c.id, { text: "" })).status).toBe(400);
      expect((await send(c.id, { text: "x".repeat(2001) })).status).toBe(400);
      expect((await send(c.id, { text: "hi", userId: b.id })).status).toBe(400); // unknown field
      expect((await send(c.id, { text: "hi", materialId: "not-a-uuid" })).status).toBe(400);
    });
  });

  describe("isolation between learners", () => {
    it("another learner cannot read, write to, retry or delete a conversation, or use someone else's subject (all 404)", async () => {
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "What is a lock?" });
      const asB = { cookie: b.cookie };
      expect((await s.call(s.companion.getConversation, "/c", asB, { id: c.id })).status).toBe(404);
      expect((await send(c.id, { text: "hello" }, b)).status).toBe(404);
      expect((await s.call(s.companion.retry, "/r", { method: "POST", ...asB }, { id: c.id, messageId: reply.id })).status).toBe(404);
      expect((await s.call(s.companion.deleteConversation, "/c", { method: "DELETE", ...asB }, { id: c.id })).status).toBe(404);
      expect((await s.call(s.companion.overview, "/o", asB, { id: subjectId })).status).toBe(404);
      expect((await s.call(s.companion.createConversation, "/c", { method: "POST", ...asB, json: {} }, { id: subjectId })).status).toBe(404);
      expect((await detail(c.id)).messages.length).toBe(2); // untouched
    });

    it("a learner's material is never retrieved into another learner's conversation, even with identical content", async () => {
      const other = await sampleWithGraph(b); // b has the very same sample text
      const cb = await newConv(b, other.subjectId);
      const ra = (await sendOk((await newConv()).id, { text: "What is a deadlock?" })).reply;
      const rb = (await sendOk(cb.id, { text: "What is a deadlock?" }, b)).reply;
      const aMaterials = new Set(materialIds);
      expect(rb.sources.length).toBeGreaterThan(0);
      for (const src of rb.sources) expect(aMaterials.has(src.materialId!)).toBe(false);
      for (const src of ra.sources) expect(aMaterials.has(src.materialId!)).toBe(true);
      // and a material id from another learner is "not found", not "forbidden"
      const res = await send(cb.id, { text: "What is a lock?", materialId: materialIds[0] }, b);
      expect(res.status).toBe(404);
    });

    it("every repository and retrieval read is scoped to its learner on its own, not only by the checks in front of it", async () => {
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "What is a deadlock?" });
      await confirm(["Deadlock"]);
      const repo = new CompanionRepository(h.db);
      const retrieval = new CompanionRetrieval(h.db);
      // learner B, holding A's ids, gets nothing back from any of them
      expect(await repo.getConversation(b.id, c.id)).toBeNull();
      expect((await repo.messages(b.id, c.id)).messages).toEqual([]);
      expect((await repo.messages(b.id, c.id)).sources).toEqual([]);
      expect(await repo.messageById(b.id, c.id, reply.id)).toBeNull();
      expect(await repo.recentMessages(b.id, c.id, 99, 10)).toEqual([]);
      expect(await repo.failedMessage(b.id, c.id, reply.id)).toBeNull();
      expect(await repo.subject(b.id, subjectId)).toBeNull();
      expect(await repo.listConversations(b.id, subjectId)).toEqual([]);
      expect(await repo.deleteConversation(b.id, c.id)).toBe(false);
      expect(await retrieval.search(b.id, subjectId, ["deadlock", "lock"], { limit: 10 })).toEqual([]);
      expect(await retrieval.readyMaterialCount(b.id, subjectId)).toBe(0);
      expect(await retrieval.ownsMaterial(b.id, subjectId, materialIds[0])).toBe(false);
      const g = await graphOf();
      expect(await retrieval.conceptEvidence(b.id, subjectId, g.concepts.map((x) => x.id), 3)).toEqual([]);
      const q = reply.sources[0];
      expect(await retrieval.quotesExist(b.id, [{ materialId: q.materialId!, quote: q.quote! }])).toEqual([false]); // no way to probe another learner's text
      expect(await retrieval.quotesExist(a.id, [{ materialId: q.materialId!, quote: q.quote! }])).toEqual([true]);
      const src = (await h.pool.query("select * from message_sources where message_id=$1", [reply.id])).rows.map((r) => ({ id: r.id, state: r.state, materialId: r.material_id, quote: r.quote, label: r.label, messageId: r.message_id, userId: r.user_id, chunkId: r.chunk_id, materialTitle: r.material_title, sectionHeading: r.section_heading, page: r.page, charStart: r.char_start, charEnd: r.char_end, stateChangedAt: r.state_changed_at }));
      expect((await repo.checkSources(b.id, src)).exists.size).toBe(0);
    });

    it("the database itself refuses a message or source that crosses learners", async () => {
      const c = await newConv();
      await expect(h.pool.query("insert into conversation_messages (conversation_id, user_id, ordinal, role, text) values ($1,$2,1,'learner','x')", [c.id, b.id])).rejects.toThrow(/owner_fk/);
      const { reply } = await sendOk(c.id, { text: "What is a lock?" });
      await expect(h.pool.query("insert into message_sources (message_id, user_id, label, material_title, state) values ($1,$2,9,'t','source_removed')", [reply.id, b.id])).rejects.toThrow(/owner_fk/);
    });

    it("deleting a conversation removes its messages and sources; deleting the subject removes every conversation", async () => {
      const c = await newConv();
      await sendOk(c.id, { text: "What is a lock?" });
      const c2 = await newConv();
      await sendOk(c2.id, { text: "What is a deadlock?" });
      expect((await s.call(s.companion.deleteConversation, "/c", { method: "DELETE", cookie: a.cookie }, { id: c.id })).status).toBe(204);
      expect(Number((await one("select count(*)::int n from conversation_messages where conversation_id=$1", [c.id])).n)).toBe(0);
      expect((await s.call(s.lib.deleteSubject, `/s?confirm=yes`, { method: "DELETE", cookie: a.cookie }, { id: subjectId })).status).toBe(204);
      expect(Number((await one("select count(*)::int n from conversations where user_id=$1", [a.id])).n)).toBe(0);
      expect(Number((await one("select count(*)::int n from message_sources where user_id=$1", [a.id])).n)).toBe(0);
    });
  });

  describe("deleting a material erases what the conversation showed from it", () => {
    it("quote, offsets and ids are erased in the deletion transaction; the conversation still says what the source was", async () => {
      const c = await newConv();
      const { reply } = await sendOk(c.id, { text: "What is a deadlock?" });
      const mid = reply.sources[0].materialId!;
      const title = reply.sources[0].materialTitle;
      expect((await s.call(s.lib.deleteMaterial, `/m/${mid}`, { method: "DELETE", cookie: a.cookie }, { id: mid })).status).toBeLessThan(300);
      const rows = (await h.pool.query("select * from message_sources where message_id=$1", [reply.id])).rows;
      const gone = rows.filter((r) => r.state === "source_removed");
      expect(gone.length).toBeGreaterThan(0);
      for (const r of gone) expect([r.quote, r.char_start, r.char_end, r.material_id, r.chunk_id, r.section_heading]).toEqual([null, null, null, null, null, null]);
      const after = (await detail(c.id)).messages.find((m) => m.id === reply.id)!;
      const removed = after.sources.find((x) => x.label === reply.sources[0].label)!;
      expect(removed.state).toBe("source_removed");
      expect(removed.quote).toBeNull();
      expect(removed.materialTitle).toBe(title);
      // the database refuses a half-erased source
      await expect(h.pool.query("update message_sources set quote='leak' where id=$1", [gone[0].id])).rejects.toThrow(/removed_chk/);
    });
  });

  describe("the AI gate", () => {
    it("the real-model engine is refused by the gateway in synthetic mode, before any provider is contacted", async () => {
      const provider = new FakeAiProvider({ name: "would-be-provider" });
      const gateway = new AiGateway({ primary: provider, dataMode: "synthetic", secondaryEnabled: false, logger: silent });
      const hs = s.companionHandlers(new GatewayCompanionEngine(gateway, { name: "would-be-provider", model: null }));
      const c = await newConv();
      const r = sendResultSchema.parse(await (await send(c.id, { text: "What is a lock?" }, a, hs)).json());
      const m = r.messages.find((x) => x.role === "companion")!;
      expect(m.status).toBe("failed");
      expect(m.errorCode).toBe("forbidden");
      expect(provider.calls).toEqual([]);
    });

    it("the application as composed uses the local simulated engine, which has no gateway", async () => {
      expect(s.crt.engine).toBeInstanceOf(SimulatedCompanionEngine);
      expect(s.crt.engine.info.kind).toBe("simulated");
    });

    it("with a provider approved (test only), the prompt holds only this learner's confirmed context, and invented citations never reach the learner", async () => {
      await confirm(["Primary key"]);
      const seen: string[] = [];
      const provider = new FakeAiProvider({
        name: "fake-approved",
        model: "fake-1",
        responder: (req) => {
          seen.push(req.prompt);
          return JSON.stringify({ segments: [
            { text: "A primary key identifies each row.", basis: "source", cite: [1, 99] },
            { text: "This claim cites nothing real.", basis: "source", cite: [42] },
            { text: "In general, indexes often back keys.", basis: "general", cite: [1] },
          ] });
        },
      });
      const gateway = new AiGateway({ primary: provider, dataMode: "real", secondaryEnabled: false, logger: silent });
      const hs = s.companionHandlers(new GatewayCompanionEngine(gateway, { name: "fake-approved", model: "fake-1" }));
      await s.call(s.lib.createSubject, "/s", { method: "POST", cookie: b.cookie, json: { title: "B secret subject", context: "independent" } });
      await h.pool.query("insert into subjects (user_id, title, context) values ($1,'B only','independent')", [b.id]);
      const c = await newConv();
      const r = sendResultSchema.parse(await (await send(c.id, { text: "What is a primary key?" }, a, hs)).json());
      const m = r.messages.find((x) => x.role === "companion")!;
      expect(m.status).toBe("ok");
      expect(m.engine).toEqual({ kind: "ai", name: "fake-approved", model: "fake-1" });
      const labels = new Set(m.sources.map((x) => x.label));
      for (const seg of m.segments!) for (const l of seg.cite) expect(labels.has(l)).toBe(true); // 99 and 42 are gone
      const invented = m.segments!.find((x) => x.text === "This claim cites nothing real.")!;
      expect(invented.basis).toBe("general"); // shown as NOT from the materials
      expect(m.segments!.find((x) => x.text?.startsWith("In general"))!.cite).toEqual([]);
      expect(m.grounding).toBe("source");
      // what was sent: this learner's confirmed concept and passages; not a proposed concept, not another learner's text
      const prompt = seen[0];
      expect(prompt).toContain("Primary key");
      expect(prompt).not.toContain("B only");
      expect(prompt).not.toContain("B secret subject");
      const proposed = (await graphOf()).concepts.filter((x) => x.reviewStatus === "proposed").map((x) => x.name);
      const ctxJson = JSON.parse(/<context>([\s\S]*)<\/context>/.exec(prompt)![1]);
      for (const n of proposed) expect(JSON.stringify(ctxJson.concepts)).not.toContain(n);
    });
  });

  it("the migration created the companion tables and the full-text index", async () => {
    const t = (await h.pool.query("select table_name from information_schema.tables where table_schema='public' and table_name in ('conversations','conversation_messages','message_sources') order by 1")).rows.map((r) => r.table_name);
    expect(t).toEqual(["conversation_messages", "conversations", "message_sources"]);
    expect((await h.pool.query("select 1 from pg_indexes where indexname='chunks_fts_idx'")).rowCount).toBe(1);
  });
});
