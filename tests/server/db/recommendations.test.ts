import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KnowledgeState } from "../../../src/contracts/learning/common";
import { recommendationsResponseSchema, goalDtoSchema, learningPathResponseSchema } from "../../../src/contracts/recommendations-api";
import type { RevisionStatusRow } from "../../../src/contracts/learning/retention";
import { graphSchema, runSchema } from "../../../src/contracts/graph";
import type { DbHandle } from "../../../src/server/db/client";
import { LearningEvents } from "../../../src/server/events/learning-events";
import { PolicyStore } from "../../../src/server/events/policy-store";
import { createRecommendationHandlers } from "../../../src/server/http/recommendation-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import { createRecommendationConsumer } from "../../../src/server/modules/recommendations/consumer";
import { RecommendationEngine } from "../../../src/server/modules/recommendations/engine";
import { RecommendationRepository } from "../../../src/server/modules/recommendations/repository";
import { RecommendationService } from "../../../src/server/modules/recommendations/service";
import { PreferencesRepository } from "../../../src/server/modules/preferences/repository";
import { PreferencesService } from "../../../src/server/modules/preferences/service";
import { createLogger } from "../../../src/server/platform/logger";
import { GraphRepositoryConfirmedReader } from "../../../src/server/ports/graph-reader";
import { PortRegistry, type ConfirmedGraph } from "../../../src/server/ports/ports";
import { MockLearnerStateProvider, MockRevisionStatusProvider, revisionRow } from "../../../src/testing/learning";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });

/**
 * B8 against a real PostgreSQL and the real session path. B7 and B9 do not exist at this baseline, so their ports are the labelled kit mocks,
 * wrapped so a test can change what they return (and make them fail). The confirmed graph port is the REAL adapter over the B4 tables.
 * Needs TEST_DATABASE_URL; skipped without it.
 */
describe.skipIf(!hasDb)("B8 adaptive recommendations (real PostgreSQL, real session path, mock B7/B9 ports)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let subjectId: string;
  let graph: ConfirmedGraph;
  let ids: string[];
  let events: LearningEvents;
  let engine: RecommendationEngine;
  let handlers: ReturnType<typeof createRecommendationHandlers>;
  const mock = { states: {} as Partial<Record<string, KnowledgeState>>, revisions: [] as RevisionStatusRow[], fail: false };

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("b8-key");
  });
  afterAll(async () => void (await h?.close()));

  async function sampleWithGraph(user: { cookie: string; id: string }) {
    const res = await s.call(s.graph.createSample, "/s", { method: "POST", cookie: user.cookie });
    const id = (await res.json()).id as string;
    const mids = (await h.pool.query("select id from materials where subject_id=$1 order by title", [id])).rows.map((r) => r.id as string);
    for (const m of mids) await s.work(user.id, m);
    const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: user.cookie, json: {} }, { id })).json());
    await s.rt.extraction.execute({ runId: run.id, userId: user.id });
    const g = graphSchema.parse(await (await s.call(s.graph.getGraph, "/g", { cookie: user.cookie }, { id })).json());
    for (const c of g.concepts) await s.call(s.graph.reviewConcept, "/r", { method: "POST", cookie: user.cookie, json: { action: "confirm" } }, { id: c.id });
    return id;
  }

  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    await h.pool.query("delete from policy_versions");
    s = await buildStack(h, keys);
    a = await s.signIn("b8-a", "a@example.com");
    b = await s.signIn("b8-b", "b@example.com");
    subjectId = await sampleWithGraph(a);
    graph = await new GraphRepositoryConfirmedReader(s.rt.repo).getConfirmedGraph({ userId: a.id, subjectId });
    ids = graph.concepts.map((c) => c.id).sort();
    expect(ids.length).toBeGreaterThanOrEqual(4);
    mock.states = {}; mock.revisions = []; mock.fail = false;

    const ports = new PortRegistry({ allowMocks: true });
    ports.provide("confirmedGraph", new GraphRepositoryConfirmedReader(s.rt.repo));
    ports.provide("learnerState", {
      getSubjectStates: async (q) => { if (mock.fail) throw new Error("B7 is down"); return new MockLearnerStateProvider({ graph, userId: a.id, states: mock.states }).getSubjectStates(q); },
      getConceptState: async (q) => new MockLearnerStateProvider({ graph, userId: a.id, states: mock.states }).getConceptState(q),
    });
    ports.provide("revisionStatus", {
      getSubjectRevisions: async (q) => new MockRevisionStatusProvider(mock.revisions, a.id).getSubjectRevisions(q),
      getDue: async (q) => new MockRevisionStatusProvider(mock.revisions, a.id).getDue(q),
    });
    events = new LearningEvents(h.db, silent);
    const repo = new RecommendationRepository(h.db);
    engine = new RecommendationEngine({ repo, ports, policy: new PolicyStore(h.db), prefs: new PreferencesService(new PreferencesRepository(h.db)), logger: silent });
    events.register(createRecommendationConsumer(engine));
    const service = new RecommendationService({ repo, engine, ports, events, graphRepo: s.rt.repo, logger: silent });
    handlers = createRecommendationHandlers({ authed: s.auth.authed, service, actLimiter: new RateLimiter(10_000, 60_000), goalLimiter: new RateLimiter(10_000, 60_000) });
  });

  const q = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows;
  const get = (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, user = a, id: string = subjectId) => s.call(fn, path, { cookie: user.cookie }, { id });
  const post = (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, id: string, json: unknown = {}, user = a) => s.call(fn, path, { method: "POST", cookie: user.cookie, json }, { id });
  const list = async (user = a, id = subjectId) => recommendationsResponseSchema.parse(await (await get(handlers.list, "/r", user, id)).json());
  const live = () => q("select concept_id, rule_code, status, rank, id from recommendations where status in ('offered','accepted') order by rank");

  it("migration 0008 creates exactly B8's two tables, the live-uniqueness index and the checks", async () => {
    expect((await q("select table_name from information_schema.tables where table_name in ('learning_goals','recommendations') order by 1")).map((r) => r.table_name)).toEqual(["learning_goals", "recommendations"]);
    expect((await q("select indexname from pg_indexes where indexname = 'recommendations_live_uq'")).length).toBe(1);
  });

  it("constraints: one live row per concept and rule, valid enums, a dismissal needs a reason, goal limits, and the subject must be the learner's", async () => {
    const ins = (o: Record<string, unknown> = {}) => {
      const v = { user_id: a.id, subject_id: subjectId, concept_id: ids[0], concept_name: "X", rule_code: "R2_partial", rank: 1, title: "t", explanation: "{}", action: "{}", status: "offered", facts_hash: "h", policy_version: 1, ...o };
      return h.pool.query(`insert into recommendations (user_id, subject_id, concept_id, concept_name, rule_code, rank, title, explanation, action, status, dismissed_reason, facts_hash, policy_version) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [v.user_id, v.subject_id, v.concept_id, v.concept_name, v.rule_code, v.rank, v.title, v.explanation, v.action, v.status, (v as { dismissed_reason?: string }).dismissed_reason ?? null, v.facts_hash, v.policy_version]);
    };
    await ins();
    await expect(ins()).rejects.toMatchObject({ code: "23505" }); // a second LIVE row for the same concept and rule
    await ins({ status: "expired" }); // history rows are not limited
    await expect(ins({ rule_code: "R9" })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ status: "dismissed", concept_id: ids[1] })).rejects.toMatchObject({ code: "23514" }); // dismissed without a reason
    await expect(ins({ rank: 0, concept_id: ids[2] })).rejects.toMatchObject({ code: "23514" });
    await expect(ins({ user_id: b.id, concept_id: ids[3] })).rejects.toMatchObject({ code: "23503" }); // B cannot own a row in A's subject
    await expect(h.pool.query(`insert into learning_goals (user_id, subject_id, title, concept_ids) values ($1,$2,'g','[]')`, [a.id, subjectId])).rejects.toMatchObject({ code: "23514" });
    await expect(h.pool.query(`insert into learning_goals (user_id, subject_id, title, concept_ids, status) values ($1,$2,'g','["x"]','achieved')`, [a.id, subjectId])).rejects.toMatchObject({ code: "23514" });
    await h.pool.query("delete from subjects where id=$1", [subjectId]);
    expect(await q("select 1 from recommendations")).toHaveLength(0); // cascades with the subject
  });

  it("a new learner is offered R0 only, and a second read changes nothing", async () => {
    const first = await list();
    expect(first.basis).toBe("no_evidence");
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThanOrEqual(3);
    expect(first.items.every((i) => i.ruleCode === "R0_get_started" && i.action.href.startsWith("/dashboard/"))).toBe(true);
    const before = await q("select id, updated_at from recommendations order by id");
    const second = await list();
    expect(second.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
    expect(await q("select id, updated_at from recommendations order by id")).toEqual(before);
  });

  it("states drive the suggestions; an unchanged refresh writes nothing; a changed state moves the old row on (history kept)", async () => {
    await list();
    mock.states = { [ids[0]]: "demonstrated", [ids[1]]: "partial", [ids[2]]: "suspected_gap" };
    const r = await list();
    const rules = new Map(r.items.map((i) => [i.conceptId, i.ruleCode]));
    expect(rules.get(ids[1])).toBe("R2_partial");
    expect(rules.get(ids[2])).toBe("R3_repeated_difficulty");
    expect(r.items.every((i) => i.ruleCode !== "R0_get_started")).toBe(true);
    expect(r.items.length).toBeLessThanOrEqual(5);
    expect((await q("select status from recommendations where rule_code='R0_get_started' and status in ('offered','accepted')")).length).toBe(0);
    const again = await engine.refresh(a.id, subjectId);
    expect(again).toMatchObject({ ok: true, applied: false, ops: 0 });
    mock.states = { ...mock.states, [ids[1]]: "suspected_gap" };
    await list();
    expect((await q("select status from recommendations where concept_id=$1 and rule_code='R2_partial' order by created_at", [ids[1]])).map((x) => x.status)).toEqual(["superseded"]);
    expect((await live()).filter((x) => x.concept_id === ids[1]).map((x) => x.rule_code)).toEqual(["R3_repeated_difficulty"]);
  });

  it("revision due raises R4 for a shown concept only", async () => {
    mock.states = { [ids[0]]: "demonstrated", [ids[1]]: "not_assessed", [ids[2]]: "partial" };
    mock.revisions = [revisionRow(ids[0], "due", { subjectId, overdueDays: 4 }), revisionRow(ids[1], "due", { subjectId, overdueDays: 9 })];
    const r = await list();
    expect(r.items.find((i) => i.conceptId === ids[0])?.ruleCode).toBe("R4_revision_due");
    expect(r.items.find((i) => i.conceptId === ids[1])?.ruleCode).not.toBe("R4_revision_due");
  });

  it("accept and dismiss: only offered rows can be acted on, repeats are 409 with a reason, foreign ids are 404, a bad reason is 400", async () => {
    const [one, two] = (await list()).items;
    const acc = await post(handlers.accept, "/a", one.id);
    expect(acc.status).toBe(200);
    expect((await acc.json()).status).toBe("accepted");
    const again = await post(handlers.accept, "/a", one.id);
    expect(again.status).toBe(409);
    expect((await again.json()).error.details.reason).toBe("recommendation_not_actionable");
    expect((await post(handlers.dismiss, "/d", one.id, { reason: "not_now" })).status).toBe(409); // accepted rows are not dismissable
    expect((await post(handlers.dismiss, "/d", two.id, { reason: "whatever" })).status).toBe(400);
    expect((await post(handlers.dismiss, "/d", two.id, {})).status).toBe(400);
    expect((await post(handlers.accept, "/a", two.id, {}, b)).status).toBe(404);
    expect((await post(handlers.dismiss, "/d", two.id, { reason: "not_now" }, b)).status).toBe(404);
    expect((await post(handlers.accept, "/a", "00000000-0000-4000-8000-0000000000ff")).status).toBe(404);
    const dis = await post(handlers.dismiss, "/d", two.id, { reason: "already_know_this" });
    expect(dis.status).toBe(200);
    const row = (await q("select status, dismissed_reason, suppress_until, acted_at from recommendations where id=$1", [two.id]))[0];
    expect(row).toMatchObject({ status: "dismissed", dismissed_reason: "already_know_this" });
    expect(new Date(row.suppress_until).getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000); // 14-day cooldown
  });

  it("a dismissed suggestion is not offered again inside its cooldown, and is once the cooldown has passed", async () => {
    const first = (await list()).items[0];
    await post(handlers.dismiss, "/d", first.id, { reason: "not_now" });
    expect((await list()).items.map((i) => i.conceptId)).not.toContain(first.conceptId);
    await h.pool.query("update recommendations set suppress_until = now() - interval '1 minute' where id=$1", [first.id]);
    expect((await list()).items.map((i) => i.conceptId)).toContain(first.conceptId);
  });

  it("goals: confirmed concepts only, ten active at most, archive is idempotent, progress counts demonstrated concepts", async () => {
    const bad = await post(handlers.createGoal, "/g", subjectId, { title: "x", conceptIds: ["00000000-0000-4000-8000-0000000000ff"] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details.reason).toBe("goal_concept_not_confirmed");
    expect((await post(handlers.createGoal, "/g", subjectId, { title: "", conceptIds: [ids[0]] })).status).toBe(400);
    expect((await post(handlers.createGoal, "/g", subjectId, { title: "x", conceptIds: [ids[0]], targetDate: "2026-02-30" })).status).toBe(400);
    mock.states = { [ids[0]]: "demonstrated" };
    const ok = await post(handlers.createGoal, "/g", subjectId, { title: "Understand it", conceptIds: [ids[0], ids[1]], targetDate: "2027-01-31" });
    expect(ok.status).toBe(201);
    const goal = goalDtoSchema.parse(await ok.json());
    expect(goal.progress).toEqual({ demonstrated: 1, total: 2 });
    for (let i = 0; i < 9; i++) expect((await post(handlers.createGoal, "/g", subjectId, { title: `g${i}`, conceptIds: [ids[0]] })).status).toBe(201);
    expect((await post(handlers.createGoal, "/g", subjectId, { title: "eleventh", conceptIds: [ids[0]] })).status).toBe(409);
    const del = () => s.call(handlers.deleteGoal, "/g", { method: "DELETE", cookie: a.cookie }, { id: goal.id });
    expect((await del()).status).toBe(204);
    expect((await del()).status).toBe(204);
    expect((await get(handlers.listGoals, "/g")).status).toBe(200);
    expect((await post(handlers.createGoal, "/g", subjectId, { title: "eleventh", conceptIds: [ids[0]] })).status).toBe(201); // room again
  });

  it("a goal is marked achieved once, when all its concepts are demonstrated", async () => {
    const g = goalDtoSchema.parse(await (await post(handlers.createGoal, "/g", subjectId, { title: "Two", conceptIds: [ids[0], ids[1]] })).json());
    mock.states = { [ids[0]]: "demonstrated", [ids[1]]: "demonstrated" };
    await list();
    const row = (await q("select status, achieved_at from learning_goals where id=$1", [g.id]))[0];
    expect(row.status).toBe("achieved");
    const at = row.achieved_at;
    await list();
    expect((await q("select achieved_at from learning_goals where id=$1", [g.id]))[0].achieved_at).toEqual(at);
  });

  it("the learning path is ordered, can be limited to a goal, and refuses a goal from another subject or learner", async () => {
    const all = learningPathResponseSchema.parse(await (await get(handlers.learningPath, "/p")).json());
    expect(all.steps).toHaveLength(ids.length);
    const g = goalDtoSchema.parse(await (await post(handlers.createGoal, "/g", subjectId, { title: "One", conceptIds: [ids[0]] })).json());
    const one = learningPathResponseSchema.parse(await (await s.call(handlers.learningPath, `/p?goalId=${g.id}`, { cookie: a.cookie }, { id: subjectId })).json());
    expect(one.steps.map((x) => x.conceptId)).toContain(ids[0]);
    expect((await s.call(handlers.learningPath, `/p?goalId=${g.id}`, { cookie: b.cookie }, { id: subjectId })).status).toBe(404);
    expect((await s.call(handlers.learningPath, "/p?goalId=not-an-id", { cookie: a.cookie }, { id: subjectId })).status).toBe(400);
  });

  it("events are triggers, tables are truth: a delivered event refreshes; dropped deliveries are repaired by the next read", async () => {
    await list();
    mock.states = { [ids[0]]: "demonstrated", [ids[1]]: "suspected_gap" };
    await h.db.transaction((tx) => events.emit(tx, { type: "learner_state.changed", userId: a.id, subjectId, payload: { touched: [ids[0], ids[1]], changed: [{ conceptId: ids[1], from: null, to: "suspected_gap" }], policyVersion: 1 } }));
    await events.drain(a.id, { consumer: "b8" });
    expect((await live()).some((x) => x.concept_id === ids[1] && x.rule_code === "R3_repeated_difficulty")).toBe(true);
    // Drop everything the outbox knows, change the world, and read: the list still converges.
    await h.pool.query("delete from learning_event_deliveries");
    mock.states = { [ids[0]]: "demonstrated", [ids[1]]: "demonstrated" };
    const r = await list();
    expect(r.items.some((i) => i.conceptId === ids[1] && i.ruleCode === "R3_repeated_difficulty")).toBe(false);
    // Handling the same event twice is harmless.
    const before = await q("select id, updated_at from recommendations order by id");
    await engine.refresh(a.id, subjectId);
    await engine.refresh(a.id, subjectId);
    expect(await q("select id, updated_at from recommendations order by id")).toEqual(before);
  });

  it("an unavailable B7 port never becomes an error: stored suggestions are served with a notice, and nothing is changed", async () => {
    mock.states = { [ids[0]]: "partial" };
    const good = await list();
    expect(good.items.length).toBeGreaterThan(0);
    const before = await q("select id, status, updated_at from recommendations order by id");
    mock.fail = true;
    const r = await list();
    expect(r.message).toBe("Recommendations may be out of date.");
    expect(r.items.map((i) => i.id)).toEqual(good.items.map((i) => i.id));
    expect(await q("select id, status, updated_at from recommendations order by id")).toEqual(before);
    await expect(engine.reconcile(a.id, subjectId)).rejects.toThrow(); // the consumer path DOES fail, so the dispatcher retries
  });

  it("a concept that is deleted takes its suggestions with it at the next refresh", async () => {
    mock.states = { [ids[0]]: "partial" };
    expect((await list()).items.some((i) => i.conceptId === ids[0])).toBe(true);
    await h.pool.query("delete from concepts where id=$1", [ids[0]]);
    graph = { ...graph, concepts: graph.concepts.filter((c) => c.id !== ids[0]) };
    const r = await list();
    expect(r.items.some((i) => i.conceptId === ids[0])).toBe(false);
    expect((await q("select status from recommendations where concept_id=$1 and status in ('offered','accepted')", [ids[0]])).length).toBe(0);
  });

  it("isolation: learner B can read, act on or change nothing of learner A's", async () => {
    const mine = (await list()).items[0];
    const g = goalDtoSchema.parse(await (await post(handlers.createGoal, "/g", subjectId, { title: "Mine", conceptIds: [ids[0]] })).json());
    expect((await get(handlers.list, "/r", b)).status).toBe(404);
    expect((await get(handlers.listGoals, "/g", b)).status).toBe(404);
    expect((await get(handlers.learningPath, "/p", b)).status).toBe(404);
    expect((await post(handlers.createGoal, "/g", subjectId, { title: "x", conceptIds: [ids[0]] }, b)).status).toBe(404);
    expect((await post(handlers.accept, "/a", mine.id, {}, b)).status).toBe(404);
    expect((await post(handlers.dismiss, "/d", mine.id, { reason: "not_now" }, b)).status).toBe(404);
    expect((await s.call(handlers.deleteGoal, "/g", { method: "DELETE", cookie: b.cookie }, { id: g.id })).status).toBe(404);
    expect((await q("select status from recommendations where id=$1", [mine.id]))[0].status).toBe("offered");
    expect((await q("select status from learning_goals where id=$1", [g.id]))[0].status).toBe("active");
    const bs = await sampleWithGraph(b);
    expect((await list(b, bs)).items.every((i) => i.subjectId === bs)).toBe(true);
    expect(await q("select 1 from recommendations where user_id=$1 and subject_id=$2", [b.id, subjectId])).toHaveLength(0);
  });

  it("signed-out requests are refused", async () => {
    expect((await s.call(handlers.list, "/r", {}, { id: subjectId })).status).toBe(401);
    expect((await s.call(handlers.accept, "/a", { method: "POST" }, { id: subjectId })).status).toBe(401);
  });
});
