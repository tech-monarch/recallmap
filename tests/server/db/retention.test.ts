import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KnowledgeState } from "../../../src/contracts/learning/common";
import type { AssessmentEvidence } from "../../../src/contracts/learning/evidence";
import { reviewOverviewSchema, reviewSessionSchema } from "../../../src/contracts/retention-api";
import type { DbHandle } from "../../../src/server/db/client";
import { LearningEvents } from "../../../src/server/events/learning-events";
import { PolicyStore } from "../../../src/server/events/policy-store";
import { createRetentionConsumer } from "../../../src/server/modules/retention/consumer";
import { RetentionEngine } from "../../../src/server/modules/retention/engine";
import { DEFAULT_POLICY } from "../../../src/server/modules/retention/policy";
import { RetentionReader } from "../../../src/server/modules/retention/reader";
import { RetentionRepository } from "../../../src/server/modules/retention/repository";
import { addDays, startSchedule } from "../../../src/server/modules/retention/schedule";
import { createRetentionHandlers } from "../../../src/server/http/retention-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import { createLogger } from "../../../src/server/platform/logger";
import { PortRegistry } from "../../../src/server/ports/ports";
import { EvidenceBuilder, FIXTURE_GRAPH, FX, MockAssessmentComposer, MockConfirmedGraphReader, MockEvidenceProvider, MockLearnerStateProvider, uid } from "../../../src/testing/learning";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });
const C = FX.concept;
const DAY = 86_400_000;
const T0 = new Date("2026-12-10T09:00:00.000Z");

/** Fails the emit of review.completed, to prove outcomes, schedule and event share one transaction. */
class FailingEvents extends LearningEvents {
  async emit(): Promise<{ id: number | null }> {
    throw new Error("simulated failure while emitting");
  }
}

describe.skipIf(!hasDb)("B9 retention (real PostgreSQL; mocks for evidence, composer and states)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let subjectA: string;
  let subjectB: string;

  // ---- the world one test runs in ----
  let now: Date;
  let states: Partial<Record<string, KnowledgeState>>;
  let evidence: AssessmentEvidence[];
  let graphIds: string[];
  let composer: MockAssessmentComposer;
  let events: LearningEvents;
  let repo: RetentionRepository;
  let engine: RetentionEngine;
  let reader: RetentionReader;
  let builder: EvidenceBuilder;

  const graphFor = (subjectId: string) => ({ ...FIXTURE_GRAPH, subjectId, concepts: FIXTURE_GRAPH.concepts.filter((c) => graphIds.includes(c.id)) });
  /** Ports are wrappers so a test can change the states and evidence a moment later. Every wrapper is a labelled mock (allowMocks). */
  function build(o: { events?: (db: DbHandle["db"]) => LearningEvents; uncovered?: string[] } = {}) {
    composer = new MockAssessmentComposer({ uncovered: o.uncovered });
    const ports = new PortRegistry({ allowMocks: true });
    const g = () => graphFor(subjectA);
    ports.provide("confirmedGraph", { isMock: true, getConfirmedGraph: (q: Parameters<MockConfirmedGraphReader["getConfirmedGraph"]>[0]) => new MockConfirmedGraphReader(g()).getConfirmedGraph(q), resolveConcepts: (q: Parameters<MockConfirmedGraphReader["resolveConcepts"]>[0]) => new MockConfirmedGraphReader(g()).resolveConcepts(q) } as never);
    ports.provide("learnerState", { isMock: true, getSubjectStates: (q: Parameters<MockLearnerStateProvider["getSubjectStates"]>[0]) => new MockLearnerStateProvider({ graph: g(), userId: a.id, states }).getSubjectStates(q), getConceptState: (q: Parameters<MockLearnerStateProvider["getConceptState"]>[0]) => new MockLearnerStateProvider({ graph: g(), userId: a.id, states }).getConceptState(q) } as never);
    ports.provide("evidence", { isMock: true, listForConcepts: (q: Parameters<MockEvidenceProvider["listForConcepts"]>[0]) => new MockEvidenceProvider(evidence).listForConcepts(q), listSince: (q: Parameters<MockEvidenceProvider["listSince"]>[0]) => new MockEvidenceProvider(evidence).listSince(q), countsBySubject: (q: Parameters<MockEvidenceProvider["countsBySubject"]>[0]) => new MockEvidenceProvider(evidence).countsBySubject(q) } as never);
    ports.provide("assessmentComposer", composer);
    events = o.events ? o.events(h.db) : new LearningEvents(h.db, silent);
    repo = new RetentionRepository(h.db);
    const clock = async () => now;
    engine = new RetentionEngine({ db: h.db, repo, ports, events, policy: DEFAULT_POLICY, policyInfo: async () => ({ version: 1, status: "draft" }), clock, logger: silent });
    events.register(createRetentionConsumer(engine));
    reader = new RetentionReader(repo, clock);
    ports.provide("revisionStatus", reader);
  }

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("retention-key");
  });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    await h.pool.query("truncate policy_versions");
    s = await buildStack(h, keys);
    a = await s.signIn("r-a", "ra@example.com");
    b = await s.signIn("r-b", "rb@example.com");
    const mk = async (u: { cookie: string }) => (await (await s.call(s.lib.createSubject, "/s", { method: "POST", cookie: u.cookie, json: { title: "Databases", context: "independent" } })).json()).id as string;
    subjectA = await mk(a);
    subjectB = await mk(b);
    now = T0;
    states = {};
    evidence = [];
    graphIds = Object.values(C);
    builder = new EvidenceBuilder({ userId: a.id, subjectId: subjectA });
    build();
  });

  const rowOf = async (conceptId: string) => (await h.pool.query("select * from revision_status where user_id=$1 and concept_id=$2", [a.id, conceptId])).rows[0];
  const count = async (table: string) => Number((await h.pool.query(`select count(*)::int n from ${table} where user_id=$1`, [a.id])).rows[0].n);
  const eventsOf = async (type: string) => (await events.listEvents(a.id)).filter((e) => e.type === type).length;
  const advance = (days: number) => { now = new Date(T0.getTime() + days * DAY); };
  /** Enrols Primary key (demonstrated) and moves time past its due date, so it is due. */
  async function dueConcept(id = C.primaryKey, days = 2) {
    states = { ...states, [id]: "demonstrated" };
    await engine.syncFromStates(a.id, subjectA);
    advance(days);
  }
  const answers = (conceptId: string, oks: boolean[], ref: { assessmentId: string; attemptId: string }, kind: "retention_check" | "practice" = "retention_check") =>
    oks.map((ok) => ({ ...builder.one({ conceptId, sitting: 1, ok, context: kind }), assessmentId: ref.assessmentId, attemptId: ref.attemptId }));
  const emitEvidence = (rows: AssessmentEvidence[], kind: "retention_check" | "practice" = "retention_check", key = rows[0].id) =>
    h.db.transaction((tx) => events.emit(tx, { type: "evidence.recorded", userId: a.id, subjectId: subjectA, dedupeKey: `t:${key}`, payload: { attemptId: rows[0].attemptId, assessmentId: rows[0].assessmentId, assessmentKind: kind, evidenceIds: rows.map((r) => r.id), conceptIds: [...new Set(rows.map((r) => r.conceptId))], maxSeq: Math.max(...rows.map((r) => r.seq)) } }));
  const drain = () => events.drain(a.id, { consumer: "b9" });
  const handlers = () => createRetentionHandlers({ authed: s.auth.authed, engine, limiter: () => new RateLimiter(10_000, 60_000), logger: silent });
  const api = (fn: (r: Request, c?: unknown) => Promise<Response>, user: { cookie: string }, o: { method?: string; json?: unknown } = {}, params: Record<string, string> = {}) => s.call(fn, "/r", { cookie: user.cookie, ...o }, params);

  describe("sync from states (9.2)", () => {
    it("enrols only demonstrated concepts, at rung 0 with the first interval; nothing is created for the others (not assessed is never scheduled)", async () => {
      states = { [C.primaryKey]: "demonstrated", [C.foreignKey]: "partial", [C.join]: "suspected_gap" };
      const r = await engine.syncFromStates(a.id, subjectA);
      expect(r.enrolled).toBe(1);
      expect(await count("revision_status")).toBe(1);
      const row = await rowOf(C.primaryKey);
      expect(row).toMatchObject({ status: "scheduled", enrolment: "auto", rung: 0, interval_days: 1, force_due: false, lapses: 0, concept_name: "Primary key" });
      expect(new Date(row.due_at).getTime()).toBe(T0.getTime() + DAY);
      for (const id of [C.table, C.foreignKey, C.join, C.index]) expect(await rowOf(id)).toBeUndefined();
    });

    it("is idempotent: a second sync changes nothing", async () => {
      states = { [C.primaryKey]: "demonstrated" };
      await engine.syncFromStates(a.id, subjectA);
      const first = await rowOf(C.primaryKey);
      advance(0.5);
      const again = await engine.syncFromStates(a.id, subjectA);
      expect(again).toMatchObject({ enrolled: 0, resumed: 0, forced: 0, paused: 0 });
      expect((await rowOf(C.primaryKey)).due_at).toEqual(first.due_at);
    });

    it("a partial concept (state fell back) is forced due before its date; a scheduled concept stays scheduled", async () => {
      await dueConcept(C.primaryKey, 0);
      states = { [C.primaryKey]: "partial" };
      expect((await engine.syncFromStates(a.id, subjectA)).forced).toBe(1);
      expect((await rowOf(C.primaryKey)).force_due).toBe(true);
      const due = await reader.getDue({ userId: a.id, subjectId: subjectA });
      expect(due.map((d) => [d.conceptId, d.status, d.overdueDays])).toEqual([[C.primaryKey, "due", 0]]);
    });

    it("a suspected gap pauses the schedule (rung and lapses kept) and demonstrated again resumes at rung 0", async () => {
      await dueConcept();
      await h.pool.query("update revision_status set rung=3, lapses=2 where user_id=$1", [a.id]);
      states = { [C.primaryKey]: "suspected_gap" };
      await engine.syncFromStates(a.id, subjectA);
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "not_scheduled", paused_reason: "suspected_gap", rung: 3, lapses: 2, due_at: null, force_due: false });
      states = { [C.primaryKey]: "demonstrated" };
      expect((await engine.syncFromStates(a.id, subjectA)).resumed).toBe(1);
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "scheduled", rung: 0, lapses: 2, paused_reason: null });
    });

    it("a deleted concept pauses its schedule", async () => {
      await dueConcept();
      graphIds = graphIds.filter((id) => id !== C.primaryKey);
      await engine.syncFromStates(a.id, subjectA);
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "not_scheduled", paused_reason: "concept_removed" });
    });

    it("a merged concept's schedule follows the survivor and keeps the earlier due date", async () => {
      states = { [C.primaryKey]: "demonstrated" };
      await engine.syncFromStates(a.id, subjectA); // survivor due T0 + 1 day
      const earlier = addDays(T0, 0.5);
      await repo.writeRow(h.db, { ...startSchedule({ lapses: 0, lastReviewedAt: null }, T0, DEFAULT_POLICY), dueAt: earlier, userId: a.id, subjectId: subjectA, conceptId: FX.mergedAway, conceptName: "Old name", enrolment: "auto", pausedReason: null, policyVersion: 1 });
      const r = await engine.syncFromStates(a.id, subjectA);
      expect(r.merged).toBe(1);
      expect(await rowOf(FX.mergedAway)).toBeUndefined();
      expect(new Date((await rowOf(C.primaryKey)).due_at).getTime()).toBe(earlier.getTime());
    });

    it("sync works only on the learner's own subject (another learner's subject is not synced)", async () => {
      states = { [C.primaryKey]: "demonstrated" };
      expect((await engine.syncFromStates(b.id, subjectA)).synced).toBe(false);
      expect(await count("revision_status")).toBe(0);
    });
  });

  describe("opt in and opt out", () => {
    it("opt in adds a partly understood concept (manual); not assessed and suspected gaps are refused with 409", async () => {
      states = { [C.foreignKey]: "partial", [C.join]: "suspected_gap" };
      const row = await engine.optIn(a.id, subjectA, C.foreignKey);
      expect(row).toMatchObject({ status: "scheduled", rung: 0, name: "Foreign key" });
      expect(await rowOf(C.foreignKey)).toMatchObject({ enrolment: "manual", status: "scheduled" });
      await expect(engine.optIn(a.id, subjectA, C.index)).rejects.toMatchObject({ code: "conflict", details: { reason: "concept_not_eligible_for_review" } });
      await expect(engine.optIn(a.id, subjectA, C.join)).rejects.toMatchObject({ code: "conflict" });
      expect((await engine.optIn(a.id, subjectA, C.foreignKey)).status).toBe("scheduled"); // idempotent
    });

    it("a manual partial concept is not forced due merely for being partial", async () => {
      states = { [C.foreignKey]: "partial" };
      await engine.optIn(a.id, subjectA, C.foreignKey);
      expect((await engine.syncFromStates(a.id, subjectA)).forced).toBe(0);
    });

    it("opt out is never overridden by sync; opting in again restarts at rung 0; opting out twice is fine", async () => {
      await dueConcept();
      await engine.optOut(a.id, subjectA, C.primaryKey);
      await engine.optOut(a.id, subjectA, C.primaryKey);
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "not_scheduled", enrolment: "opted_out", paused_reason: "opted_out" });
      await engine.syncFromStates(a.id, subjectA);
      expect((await rowOf(C.primaryKey)).status).toBe("not_scheduled");
      await engine.optIn(a.id, subjectA, C.primaryKey);
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "scheduled", enrolment: "manual", rung: 0 });
    });

    it("unknown concepts and another learner's concepts are 404", async () => {
      await expect(engine.optOut(a.id, subjectA, uid(99_999))).rejects.toMatchObject({ code: "not_found" });
      await expect(engine.optIn(a.id, subjectA, uid(99_999))).rejects.toMatchObject({ code: "not_found" });
      await expect(engine.optIn(b.id, subjectA, C.primaryKey)).rejects.toMatchObject({ code: "not_found" });
    });
  });

  describe("review sessions (9.4)", () => {
    it("start calls the composer once with retention_check and the session as origin, stores the session open, and one open session per subject", async () => {
      await dueConcept();
      const sess = reviewSessionSchema.parse(await engine.startSession(a.id, subjectA, {}));
      expect(composer.calls).toHaveLength(1);
      expect(composer.calls[0]).toMatchObject({ userId: a.id, subjectId: subjectA, kind: "retention_check", conceptIds: [C.primaryKey], origin: { type: "review_session", id: sess.id } });
      expect(sess).toMatchObject({ status: "open", stale: false, outcomes: [] });
      expect(sess.concepts).toEqual([{ id: C.primaryKey, name: "Primary key" }]);
      const stored = (await h.pool.query("select * from review_sessions where id=$1", [sess.id])).rows[0];
      expect(stored).toMatchObject({ user_id: a.id, assessment_id: sess.assessmentId, attempt_id: sess.attemptId, status: "open" });
      await expect(engine.startSession(a.id, subjectA, {})).rejects.toMatchObject({ code: "conflict", details: { sessionId: sess.id } });
      expect(composer.calls).toHaveLength(1);
    });

    it("the database itself refuses a second open session for a subject", async () => {
      await dueConcept();
      const sess = await engine.startSession(a.id, subjectA, {});
      await expect(repo.insertSession(h.db, { id: uid(5001), userId: a.id, subjectId: subjectA, assessmentId: uid(5002), attemptId: uid(5003), conceptIds: [C.primaryKey] })).rejects.toMatchObject({ cause: { code: "23505" } });
      expect(sess.status).toBe("open");
    });

    it("a given concept must be scheduled (400); nothing due is a plain 400; no session is stored when nothing could be composed", async () => {
      await dueConcept();
      await expect(engine.startSession(a.id, subjectA, { conceptIds: [C.join] })).rejects.toMatchObject({ code: "validation_failed", details: { reason: "concept_not_eligible_for_review" } });
      advance(0);
      await expect(engine.startSession(a.id, subjectA, {})).rejects.toMatchObject({ code: "validation_failed" }); // not due yet at T0
      build({ uncovered: [C.primaryKey] });
      advance(2);
      await expect(engine.startSession(a.id, subjectA, {})).rejects.toMatchObject({ code: "validation_failed", details: { reason: "no_validated_questions" } });
      expect(await count("review_sessions")).toBe(0);
    });

    it("a concept the composer had no questions for is listed as skipped and stays due", async () => {
      states = { [C.primaryKey]: "demonstrated", [C.join]: "demonstrated" };
      await engine.syncFromStates(a.id, subjectA);
      advance(2);
      build({ uncovered: [C.join] });
      const sess = await engine.startSession(a.id, subjectA, {});
      expect(sess.concepts.map((c) => c.id)).toEqual([C.primaryKey]);
      expect(sess.skipped).toEqual([{ id: C.join, name: "Join" }]);
      const o = reviewOverviewSchema.parse(await engine.overview(a.id, subjectA));
      expect(o.due.map((d) => d.conceptId)).toContain(C.join);
    });

    it("a stale open session shows as unfinished, and closing it (idempotent) allows a new one; a finished one cannot be closed", async () => {
      await dueConcept();
      const sess = await engine.startSession(a.id, subjectA, {});
      now = new Date(now.getTime() + 25 * 3_600_000);
      expect((await engine.getSession(a.id, sess.id)).stale).toBe(true);
      expect((await engine.closeSession(a.id, sess.id)).status).toBe("closed");
      expect((await engine.closeSession(a.id, sess.id)).status).toBe("closed");
      expect((await engine.startSession(a.id, subjectA, {})).status).toBe("open");
    });
  });

  describe("completion (9.5 to 9.8)", () => {
    async function openReview(ids: string[] = [C.primaryKey]) {
      for (const id of ids) states[id] = "demonstrated";
      await engine.syncFromStates(a.id, subjectA);
      advance(2);
      return engine.startSession(a.id, subjectA, {});
    }

    it("recalled: the event completes the session, writes outcomes, moves the schedule up one rung and emits review.completed once", async () => {
      const sess = await openReview();
      const rows = answers(C.primaryKey, [true, true, true], sess);
      evidence = rows;
      await emitEvidence(rows);
      await drain();
      const done = (await h.pool.query("select status, completed_at from review_sessions where id=$1", [sess.id])).rows[0];
      expect(done.status).toBe("completed");
      const out = (await h.pool.query("select * from review_outcomes where session_id=$1", [sess.id])).rows;
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ concept_id: C.primaryKey, outcome: "recalled", evidence_count: 3, rung_before: 0, rung_after: 1 });
      expect(Number(out[0].mean_score)).toBe(1);
      const row = await rowOf(C.primaryKey);
      expect(row).toMatchObject({ rung: 1, interval_days: 3, force_due: false });
      expect(new Date(row.due_at).getTime()).toBe(now.getTime() + 3 * DAY);
      expect(new Date(row.last_reviewed_at).getTime()).toBe(now.getTime());
      expect(await eventsOf("review.completed")).toBe(1);
      const dto = reviewSessionSchema.parse(await engine.getSession(a.id, sess.id));
      expect(dto.outcomes[0].text).toBe("You remembered Primary key. Next review in 3 days.");
    });

    it("forgot: rung back to 0, one lapse, back tomorrow, in calm words", async () => {
      const sess = await openReview();
      await h.pool.query("update revision_status set rung=3, interval_days=14 where user_id=$1", [a.id]);
      evidence = answers(C.primaryKey, [false, false, false], sess);
      await emitEvidence(evidence);
      await drain();
      expect(await rowOf(C.primaryKey)).toMatchObject({ rung: 0, lapses: 1, interval_days: 1 });
      const dto = await engine.getSession(a.id, sess.id);
      expect(dto.outcomes[0]).toMatchObject({ outcome: "forgot", rungBefore: 3, rungAfter: 0 });
      expect(dto.outcomes[0].text).toBe("We'll bring Primary key back tomorrow.");
    });

    it("a duplicate event does nothing, and a retake of the same assessment does not complete it again", async () => {
      const sess = await openReview();
      evidence = answers(C.primaryKey, [true, true, true], sess);
      await emitEvidence(evidence, "retention_check", "first");
      await emitEvidence(evidence, "retention_check", "second"); // a different dedupe key: delivered twice
      await drain();
      const retake = answers(C.primaryKey, [false, false, false], { assessmentId: sess.assessmentId, attemptId: uid(81_999) });
      evidence = [...evidence, ...retake];
      await emitEvidence(retake, "retention_check", "retake");
      await drain();
      expect(await count("review_outcomes")).toBe(1);
      expect(await eventsOf("review.completed")).toBe(1);
      expect(await rowOf(C.primaryKey)).toMatchObject({ rung: 1, lapses: 0 });
    });

    it("a dropped event is repaired on read: reconcile completes the session from the evidence tables", async () => {
      const sess = await openReview();
      evidence = answers(C.primaryKey, [true, true, true], sess);
      // no event is emitted at all
      expect((await h.pool.query("select status from review_sessions where id=$1", [sess.id])).rows[0].status).toBe("open");
      const o = reviewOverviewSchema.parse(await engine.overview(a.id, subjectA));
      expect(o.openSession).toBeNull();
      expect(o.recentSessions[0].outcomes[0].outcome).toBe("recalled");
      expect(await eventsOf("review.completed")).toBe(1);
    });

    it("an event that arrives before its session exists is ignored, and the later read repairs it", async () => {
      const early = answers(C.primaryKey, [true, true, true], { assessmentId: uid(70_001), attemptId: uid(80_001) });
      evidence = early;
      await emitEvidence(early);
      await drain(); // no such session yet
      expect(await count("review_outcomes")).toBe(0);
      states[C.primaryKey] = "demonstrated";
      await engine.syncFromStates(a.id, subjectA);
      advance(2);
      const sess = await engine.startSession(a.id, subjectA, {}); // the mock composer returns uid(70_001)/uid(80_001) first
      expect(sess.assessmentId).toBe(uid(70_001));
      await engine.overview(a.id, subjectA);
      expect(await count("review_outcomes")).toBe(1);
    });

    it("concepts with no answers keep their due date and get no outcome", async () => {
      const sess = await openReview([C.primaryKey, C.join]);
      const joinBefore = await rowOf(C.join);
      evidence = answers(C.primaryKey, [true, true, true], sess);
      await emitEvidence(evidence);
      await drain();
      expect((await h.pool.query("select concept_id from review_outcomes")).rows.map((r) => r.concept_id)).toEqual([C.primaryKey]);
      expect((await rowOf(C.join)).due_at).toEqual(joinBefore.due_at);
      expect((await engine.overview(a.id, subjectA)).due.map((d) => d.conceptId)).toEqual([C.join]);
    });

    it("practice evidence changes no schedule and completes nothing", async () => {
      const sess = await openReview();
      const before = await rowOf(C.primaryKey);
      const practice = answers(C.primaryKey, [true, true, true], { assessmentId: uid(30_999), attemptId: uid(20_999) }, "practice");
      evidence = practice;
      await emitEvidence(practice, "practice");
      await drain();
      expect(await rowOf(C.primaryKey)).toEqual(before);
      expect((await h.pool.query("select status from review_sessions where id=$1", [sess.id])).rows[0].status).toBe("open");
      expect(await count("review_outcomes")).toBe(0);
    });

    it("outcomes, schedule and review.completed are one transaction: a failing emit leaves everything as it was", async () => {
      build({ events: (db) => new FailingEvents(db, silent) });
      const sess = await openReview();
      const before = await rowOf(C.primaryKey);
      evidence = answers(C.primaryKey, [true, true, true], sess);
      await expect(engine.reconcile(a.id, subjectA)).resolves.toBeUndefined(); // reconcile logs and swallows
      expect(await count("review_outcomes")).toBe(0);
      expect((await h.pool.query("select status from review_sessions where id=$1", [sess.id])).rows[0].status).toBe("open");
      expect(await rowOf(C.primaryKey)).toEqual(before);
    });

    it("a concept paused while its review was open keeps its pause, but the outcome is recorded", async () => {
      const sess = await openReview();
      states[C.primaryKey] = "suspected_gap";
      await engine.syncFromStates(a.id, subjectA);
      evidence = answers(C.primaryKey, [true, true, true], sess);
      await emitEvidence(evidence);
      await drain();
      expect(await rowOf(C.primaryKey)).toMatchObject({ status: "not_scheduled", paused_reason: "suspected_gap" });
      const o = (await h.pool.query("select outcome, next_due_at from review_outcomes")).rows[0];
      expect(o).toMatchObject({ outcome: "recalled", next_due_at: null });
    });
  });

  describe("the RevisionStatusReader port provider (9.12)", () => {
    it("derives status at read time; absent concepts are absent; due is most overdue first; never stored", async () => {
      states = { [C.primaryKey]: "demonstrated", [C.foreignKey]: "demonstrated" };
      await engine.syncFromStates(a.id, subjectA);
      await h.pool.query("update revision_status set due_at=$2 where user_id=$1 and concept_id=$3", [a.id, addDays(T0, -4), C.foreignKey]);
      advance(2);
      const all = await reader.getSubjectRevisions({ userId: a.id, subjectId: subjectA });
      expect(all.map((r) => r.conceptId).sort()).toEqual([C.primaryKey, C.foreignKey].sort());
      expect(all.every((r) => r.status === "due")).toBe(true);
      expect((await reader.getDue({ userId: a.id, subjectId: subjectA })).map((r) => r.conceptId)).toEqual([C.foreignKey, C.primaryKey]);
      expect((await reader.getSubjectRevisions({ userId: a.id, subjectId: subjectA, now: T0 })).find((r) => r.conceptId === C.primaryKey)?.status).toBe("scheduled");
      expect((await h.pool.query("select count(*)::int n from revision_status where status not in ('not_scheduled','scheduled')")).rows[0].n).toBe(0);
    });

    it("is scoped by learner", async () => {
      await dueConcept();
      expect(await reader.getSubjectRevisions({ userId: b.id, subjectId: subjectA })).toEqual([]);
      expect(await reader.getDue({ userId: b.id })).toEqual([]);
    });
  });

  describe("HTTP and isolation", () => {
    it("the overview, schedule and session endpoints answer the signed-in learner and 404 for another learner's ids", async () => {
      await dueConcept();
      const hs = handlers();
      const ok = await api(hs.overview, a, {}, { id: subjectA });
      expect(ok.status).toBe(200);
      expect(reviewOverviewSchema.parse(await ok.json()).due).toHaveLength(1);
      expect((await api(hs.schedule, a, {}, { id: subjectA })).status).toBe(200);
      const started = await api(hs.startSession, a, { method: "POST", json: {} }, { id: subjectA });
      expect(started.status).toBe(201);
      const sess = reviewSessionSchema.parse(await started.json());
      // learner B probes every endpoint with A's ids
      expect((await api(hs.overview, b, {}, { id: subjectA })).status).toBe(404);
      expect((await api(hs.schedule, b, {}, { id: subjectA })).status).toBe(404);
      expect((await api(hs.startSession, b, { method: "POST", json: {} }, { id: subjectA })).status).toBe(404);
      expect((await api(hs.getSession, b, {}, { id: sess.id })).status).toBe(404);
      expect((await api(hs.closeSession, b, { method: "POST" }, { id: sess.id })).status).toBe(404);
      expect((await api(hs.optIn, b, { method: "PUT" }, { id: subjectA, conceptId: C.primaryKey })).status).toBe(404);
      expect((await api(hs.optOut, b, { method: "DELETE" }, { id: subjectA, conceptId: C.primaryKey })).status).toBe(404);
      expect((await api(hs.overview, b, {}, { id: subjectB })).status).toBe(200); // B's own subject: empty
      expect(composer.calls.every((c) => c.userId === a.id)).toBe(true);
      expect((await api(hs.getSession, a, {}, { id: sess.id })).status).toBe(200);
    });

    it("a malformed id is a 404, writes need the client header, and the client cannot supply schedule fields", async () => {
      const hs = handlers();
      expect((await api(hs.getSession, a, {}, { id: "not-a-uuid" })).status).toBe(404);
      const noCsrf = await s.call(hs.closeSession, "/r", { method: "POST", cookie: a.cookie, csrf: false }, { id: uid(1) });
      expect(noCsrf.status).toBeGreaterThanOrEqual(400);
      await dueConcept();
      const res = await api(hs.startSession, a, { method: "POST", json: { dueAt: "2020-01-01T00:00:00Z", rung: 6, outcome: "recalled" } }, { id: subjectA });
      expect(res.status).toBe(201); // unknown fields are ignored, never trusted
      expect((await rowOf(C.primaryKey)).rung).toBe(0);
    });

    it("overview and schedule respond without the learner-state provider: stored schedules with a note", async () => {
      await dueConcept();
      const ports = new PortRegistry({ allowMocks: true });
      const bare = new RetentionEngine({ db: h.db, repo, ports, events, policy: DEFAULT_POLICY, policyInfo: async () => ({ version: 1, status: "draft" }), clock: async () => now, logger: silent });
      const o = reviewOverviewSchema.parse(await bare.overview(a.id, subjectA));
      expect(o.due).toHaveLength(1);
      expect(o.notice).toBeTruthy();
      expect(o.eligible).toEqual([]);
    });
  });

  describe("schema constraints and the policy record", () => {
    const expectPg = async (p: Promise<unknown>, code: string) => { await expect(p).rejects.toMatchObject({ code }); };
    it("refuses a stored 'due', a scheduled row without a due date, a rung above 6, and a cross-learner subject key", async () => {
      const ins = (status: string, due: string | null, rung = 0, user = a.id) => h.pool.query("insert into revision_status (user_id, concept_id, subject_id, concept_name, status, due_at, rung, policy_version) values ($1,$2,$3,'X',$4,$5,$6,1)", [user, uid(6000 + Math.floor(Math.random() * 1e6)), subjectA, status, due, rung]);
      await expectPg(ins("due", null), "23514");
      await expectPg(ins("scheduled", null), "23514");
      await expectPg(ins("scheduled", T0.toISOString(), 7), "23514");
      await expectPg(ins("scheduled", T0.toISOString(), 0, b.id), "23503"); // B cannot hold a row in A's subject
      await ins("scheduled", T0.toISOString());
    });
    it("deleting a subject deletes its schedule, sessions and outcomes", async () => {
      await dueConcept();
      await engine.startSession(a.id, subjectA, {});
      await h.pool.query("delete from subjects where id=$1", [subjectA]);
      expect(await count("revision_status")).toBe(0);
      expect(await count("review_sessions")).toBe(0);
    });
    it("the policy configuration is registered once as an immutable draft version", async () => {
      const store = new PolicyStore(h.db);
      const p1 = await store.ensure("retention", DEFAULT_POLICY);
      const p2 = await store.ensure("retention", DEFAULT_POLICY);
      expect(p1).toMatchObject({ version: 1, status: "draft" });
      expect(p2.hash).toBe(p1.hash);
    });
  });
});
