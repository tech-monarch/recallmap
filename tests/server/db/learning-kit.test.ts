import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { graphSchema, runSchema } from "../../../src/contracts/graph";
import type { LearningEvent } from "../../../src/contracts/learning/events";
import type { DbHandle } from "../../../src/server/db/client";
import { LearningEvents, MAX_DELIVERY_ATTEMPTS, type EventConsumer } from "../../../src/server/events/learning-events";
import { PolicyStore } from "../../../src/server/events/policy-store";
import { GraphRepositoryConfirmedReader } from "../../../src/server/ports/graph-reader";
import { createLogger } from "../../../src/server/platform/logger";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });
const U = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const payload = (n = 1) => ({ attemptId: U(500 + n), assessmentId: U(600 + n), assessmentKind: "practice" as const, evidenceIds: [U(700 + n)], conceptIds: [U(800)], maxSeq: n });

describe.skipIf(!hasDb)("learning kit (real PostgreSQL)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let subjectA: string;
  let subjectB: string;
  let clock: Date;

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("kit-key");
  });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    await h.pool.query("truncate policy_versions");
    s = await buildStack(h, keys);
    a = await s.signIn("k-a", "ka@example.com");
    b = await s.signIn("k-b", "kb@example.com");
    const mk = async (u: { cookie: string }) => (await (await s.call(s.lib.createSubject, "/s", { method: "POST", cookie: u.cookie, json: { title: "Kit subject", context: "independent" } })).json()).id as string;
    subjectA = await mk(a);
    subjectB = await mk(b);
    clock = new Date(Date.now() + 5_000); // a test clock just ahead of the database, so new deliveries are due
  });

  const events = () => new LearningEvents(h.db, silent, () => clock);
  const emit = (ev: LearningEvents, userId = a.id, subjectId = subjectA, n = 1, dedupeKey?: string) => h.db.transaction((tx) => ev.emit(tx, { type: "evidence.recorded", userId, subjectId, payload: payload(n), dedupeKey }));
  const consumer = (id: "b7" | "b9", fn: (e: LearningEvent) => Promise<void> | void): EventConsumer => ({ id, types: ["evidence.recorded"], handle: async (e) => void (await fn(e)) });
  const rows = async (q: string, p: unknown[] = []) => (await h.pool.query(q, p)).rows;

  describe("outbox", () => {
    it("an event and its deliveries commit with the transaction, and vanish with a rollback", async () => {
      const ev = events();
      await emit(ev);
      expect(await rows("select consumer, status from learning_event_deliveries order by consumer")).toEqual([{ consumer: "b7", status: "pending" }, { consumer: "b9", status: "pending" }]); // the registry's consumers of evidence.recorded
      await expect(h.db.transaction(async (tx) => { await ev.emit(tx, { type: "evidence.recorded", userId: a.id, subjectId: subjectA, payload: payload(2) }); throw new Error("the producer failed after emitting"); })).rejects.toThrow();
      expect(Number((await rows("select count(*)::int n from learning_events"))[0].n)).toBe(1); // the failed transaction left nothing behind
    });
    it("a dedupe key makes a repeated emit a no-op", async () => {
      const ev = events();
      const first = await emit(ev, a.id, subjectA, 1, "attempt:1");
      const second = await emit(ev, a.id, subjectA, 1, "attempt:1");
      expect(first.id).not.toBeNull();
      expect(second.id).toBeNull();
      expect(Number((await rows("select count(*)::int n from learning_event_deliveries"))[0].n)).toBe(2);
      expect((await emit(ev, b.id, subjectB, 1, "attempt:1")).id).not.toBeNull(); // the key is per learner
    });
    it("a payload that breaks its contract is refused before anything is written", async () => {
      const ev = events();
      await expect(h.db.transaction((tx) => ev.emit(tx, { type: "evidence.recorded", userId: a.id, subjectId: subjectA, payload: { ...payload(), evidenceIds: [] } }))).rejects.toThrow();
      expect(Number((await rows("select count(*)::int n from learning_events"))[0].n)).toBe(0);
    });
    it("an event cannot name a subject that belongs to someone else (the database refuses it)", async () => {
      const ev = events();
      await expect(emit(ev, a.id, subjectB)).rejects.toThrow();
    });
    it("deleting the subject removes its events and deliveries", async () => {
      await emit(events());
      await h.pool.query("delete from subjects where id=$1", [subjectA]);
      expect(Number((await rows("select count(*)::int n from learning_events"))[0].n)).toBe(0);
    });
  });

  describe("dispatcher", () => {
    it("delivers each event to each consumer once, in order, and only for the learner being drained", async () => {
      const ev = events();
      const seen: Record<string, number[]> = { b7: [], b9: [] };
      ev.register(consumer("b7", (e) => void seen.b7.push(e.payload && (e.payload as { maxSeq: number }).maxSeq)));
      ev.register(consumer("b9", (e) => void seen.b9.push((e.payload as { maxSeq: number }).maxSeq)));
      await emit(ev, a.id, subjectA, 1);
      await emit(ev, a.id, subjectA, 2);
      await emit(ev, b.id, subjectB, 3);
      expect(await ev.drain(a.id)).toEqual({ delivered: 4, failed: 0, dead: 0 });
      expect(seen).toEqual({ b7: [1, 2], b9: [1, 2] });
      expect(await ev.stats(b.id)).toEqual({ pending: 2 }); // B's events were not touched by draining A
      expect(await ev.drain(a.id)).toEqual({ delivered: 0, failed: 0, dead: 0 }); // nothing is delivered twice
    });
    it("a consumer that is not wired yet leaves its deliveries pending for later", async () => {
      const ev = events();
      ev.register(consumer("b7", () => undefined));
      await emit(ev);
      await ev.drain(a.id);
      expect(await ev.stats(a.id)).toEqual({ done: 1, pending: 1 }); // b9 has no consumer registered here
    });
    it("a failure keeps order for that consumer, backs off, retries, and records only an error code", async () => {
      const ev = events();
      const order: number[] = [];
      let fail = 2;
      ev.register(consumer("b7", (e) => { const n = (e.payload as { maxSeq: number }).maxSeq; if (n === 1 && fail-- > 0) throw Object.assign(new Error("secret learner detail"), { code: "boom" }); order.push(n); }));
      await emit(ev, a.id, subjectA, 1);
      await emit(ev, a.id, subjectA, 2);
      expect(await ev.drain(a.id, { consumer: "b7" })).toEqual({ delivered: 0, failed: 1, dead: 0 });
      expect(order).toEqual([]); // event 2 waits behind event 1
      expect(await ev.drain(a.id, { consumer: "b7" })).toEqual({ delivered: 0, failed: 0, dead: 0 }); // still backing off
      const [d] = await rows("select attempts, last_error, next_attempt_at from learning_event_deliveries where consumer='b7' order by event_id limit 1");
      expect(d.last_error).toBe("boom");
      expect(JSON.stringify(d)).not.toContain("secret");
      clock = new Date(clock.getTime() + 60_000);
      expect((await ev.drain(a.id, { consumer: "b7" })).failed).toBe(1); // second failure
      clock = new Date(clock.getTime() + 60_000);
      expect(await ev.drain(a.id, { consumer: "b7" })).toEqual({ delivered: 2, failed: 0, dead: 0 });
      expect(order).toEqual([1, 2]);
    });
    it(`after ${MAX_DELIVERY_ATTEMPTS} attempts a delivery is dead and later events are no longer blocked`, async () => {
      const ev = events();
      const got: number[] = [];
      ev.register(consumer("b7", (e) => { const n = (e.payload as { maxSeq: number }).maxSeq; if (n === 1) throw new Error("always"); got.push(n); }));
      await emit(ev, a.id, subjectA, 1);
      await emit(ev, a.id, subjectA, 2);
      let dead = 0;
      for (let i = 0; i < MAX_DELIVERY_ATTEMPTS + 2 && !dead; i++) {
        const r = await ev.drain(a.id, { consumer: "b7" });
        dead += r.dead;
        clock = new Date(clock.getTime() + 20 * 60_000);
      }
      expect(dead).toBe(1);
      await ev.drain(a.id, { consumer: "b7" });
      expect(got).toEqual([2]);
      expect(await ev.stats(a.id)).toMatchObject({ dead: 1 });
    });
    it("two drains at once deliver each event exactly once (lease)", async () => {
      const ev = events();
      let calls = 0;
      ev.register(consumer("b7", async () => { calls++; await new Promise((r) => setTimeout(r, 40)); }));
      await emit(ev, a.id, subjectA, 1);
      await emit(ev, a.id, subjectA, 2);
      await Promise.all([ev.drain(a.id, { consumer: "b7" }), ev.drain(a.id, { consumer: "b7" })]);
      expect(calls).toBe(2);
    });
    it("registration is checked: a consumer may only take events the registry gives it, once", () => {
      const ev = events();
      expect(() => ev.register({ id: "b8", types: ["evidence.recorded"], handle: async () => undefined })).toThrow(/not a registered consumer/);
      ev.register(consumer("b7", () => undefined));
      expect(() => ev.register(consumer("b7", () => undefined))).toThrow(/already registered/);
    });
    it("drainAfterCommit never throws, even when a consumer does", async () => {
      const ev = events();
      ev.register(consumer("b7", () => { throw new Error("x"); }));
      await emit(ev);
      await expect(ev.drainAfterCommit(a.id)).resolves.toBeUndefined();
    });
  });

  describe("policy versions", () => {
    it("the same configuration is the same version; a change is the next version; both are reproducible", async () => {
      const p = new PolicyStore(h.db);
      const v1 = await p.ensure("learner_state", { n_min: 3, W_min: 1.5 });
      expect(await p.ensure("learner_state", { W_min: 1.5, n_min: 3 })).toEqual(v1); // key order does not matter
      const v2 = await p.ensure("learner_state", { n_min: 4, W_min: 1.5 });
      expect([v1.version, v2.version]).toEqual([1, 2]);
      expect((await p.ensure("retention", { a: 1 })).version).toBe(1); // each kind has its own sequence
      expect((await p.get("learner_state", 1))?.config).toEqual({ n_min: 3, W_min: 1.5 });
      const both = await Promise.all([p.ensure("recommendation", { x: 1 }), p.ensure("recommendation", { x: 1 })]);
      expect(both[0].version).toBe(both[1].version);
    });
    it("a snapshot is immutable; status only moves forward; activation retires the previous one", async () => {
      const p = new PolicyStore(h.db);
      const v1 = await p.ensure("learner_state", { a: 1 });
      const v2 = await p.ensure("learner_state", { a: 2 });
      await expect(h.pool.query("update policy_versions set config='{\"a\":99}' where kind='learner_state' and version=$1", [v1.version])).rejects.toThrow(/immutable/);
      await p.activate("learner_state", v1.version);
      await p.activate("learner_state", v2.version);
      expect((await p.active("learner_state"))?.version).toBe(2);
      expect((await p.get("learner_state", 1))?.status).toBe("retired");
      await expect(p.activate("learner_state", 1)).rejects.toThrow(); // a retired version cannot come back (database trigger)
      expect((await p.active("learner_state"))?.version).toBe(2); // and the failed attempt rolled back completely
      expect((await p.get("learner_state", 1))?.status).toBe("retired");
    });
  });

  describe("ConfirmedGraphReader (real adapter over the B4 graph)", () => {
    async function graphFor(user: { cookie: string; id: string }) {
      const sid = (await (await s.call(s.graph.createSample, "/s", { method: "POST", cookie: user.cookie })).json()).id as string;
      for (const m of (await h.pool.query("select id from materials where subject_id=$1", [sid])).rows) await s.work(user.id, m.id);
      const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: user.cookie, json: {} }, { id: sid })).json());
      await s.rt.extraction.execute({ runId: run.id, userId: user.id });
      const g = () => s.call(s.graph.getGraph, "/g", { cookie: user.cookie }, { id: sid }).then((r) => r.json()).then((j) => graphSchema.parse(j));
      return { sid, g };
    }
    it("returns only confirmed concepts and edges whose two ends are confirmed, and counts proposals without using them", async () => {
      const { sid, g } = await graphFor(a);
      const reader = new GraphRepositoryConfirmedReader(s.rt.repo);
      expect((await reader.getConfirmedGraph({ userId: a.id, subjectId: sid })).concepts).toEqual([]);
      const before = await g();
      const edge = before.edges.find((e) => e.relation === "prerequisite")!;
      const from = before.concepts.find((c) => c.id === edge.fromId)!;
      const to = before.concepts.find((c) => c.id === edge.toId)!;
      const review = (id: string, action: string) => s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action } }, { id });
      await review(to.id, "confirm");
      let cg = await reader.getConfirmedGraph({ userId: a.id, subjectId: sid });
      expect(cg.concepts.map((c) => c.id)).toEqual([to.id]);
      expect(cg.edges).toEqual([]); // the other end is still only proposed
      expect(cg.proposedCount).toBeGreaterThan(5);
      await review(from.id, "confirm");
      cg = await reader.getConfirmedGraph({ userId: a.id, subjectId: sid });
      expect(cg.edges).toEqual([]); // both concepts confirmed, but the edge itself is not
      await s.call(s.graph.reviewEdge, "/r", { method: "POST", cookie: a.cookie, json: { action: "confirm" } }, { id: edge.id });
      cg = await reader.getConfirmedGraph({ userId: a.id, subjectId: sid });
      expect(cg.edges).toEqual([{ id: edge.id, fromConceptId: from.id, toConceptId: to.id, relation: "prerequisite" }]);
    });
    it("never returns another learner's graph", async () => {
      const { sid } = await graphFor(a);
      const reader = new GraphRepositoryConfirmedReader(s.rt.repo);
      expect(await reader.getConfirmedGraph({ userId: b.id, subjectId: sid })).toMatchObject({ concepts: [], edges: [], proposedCount: 0 });
      const rs = await reader.resolveConcepts({ userId: b.id, subjectId: sid, conceptIds: [U(1)] });
      expect(rs[0].status).toBe("deleted");
    });
    it("resolves a merged concept to its survivor, a deleted one to nothing, and reports unconfirmed honestly", async () => {
      const { sid, g } = await graphFor(a);
      const reader = new GraphRepositoryConfirmedReader(s.rt.repo);
      const cs = (await g()).concepts;
      const [x, y, z] = cs;
      await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: a.cookie, json: { action: "confirm" } }, { id: y.id });
      await h.pool.query("update concepts set merged_into_id=$1 where id=$2", [y.id, x.id]);
      await h.pool.query("delete from concepts where id=$1", [z.id]);
      const [rx, ry, rz, rn] = await reader.resolveConcepts({ userId: a.id, subjectId: sid, conceptIds: [x.id, y.id, z.id, U(404)] });
      expect(rx).toEqual({ requestedId: x.id, status: "merged", resolvedId: y.id });
      expect(ry).toEqual({ requestedId: y.id, status: "confirmed", resolvedId: y.id });
      expect(rz).toEqual({ requestedId: z.id, status: "deleted", resolvedId: null });
      expect(rn.status).toBe("deleted");
      const other = cs.find((c) => ![x.id, y.id, z.id].includes(c.id))!;
      expect((await reader.resolveConcepts({ userId: a.id, subjectId: sid, conceptIds: [other.id] }))[0]).toMatchObject({ status: "proposed", resolvedId: other.id });
    });
  });

  it("the migration created the kit tables with their constraints", async () => {
    const t = (await rows("select table_name from information_schema.tables where table_schema='public' and table_name in ('learning_events','learning_event_deliveries','policy_versions') order by 1")).map((r) => r.table_name);
    expect(t).toEqual(["learning_event_deliveries", "learning_events", "policy_versions"]);
    await expect(h.pool.query("insert into learning_event_deliveries (event_id, consumer) values (1, 'b6')")).rejects.toThrow();
  });
});
