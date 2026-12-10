import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AssessmentEvidence, EvidenceCount, EvidenceListQuery } from "../../../src/contracts/learning/evidence";
import type { DbHandle } from "../../../src/server/db/client";
import { LearningEvents } from "../../../src/server/events/learning-events";
import { PolicyStore } from "../../../src/server/events/policy-store";
import { GraphRepository } from "../../../src/server/modules/graph/repository";
import { createLearnerStateConsumer } from "../../../src/server/modules/learner-intelligence/consumer";
import { LearnerStateEngine } from "../../../src/server/modules/learner-intelligence/engine";
import { DEFAULT_POLICY } from "../../../src/server/modules/learner-intelligence/policy";
import { LearnerStateProvider } from "../../../src/server/modules/learner-intelligence/reader";
import { LearnerIntelligenceRepository } from "../../../src/server/modules/learner-intelligence/repository";
import { createLogger } from "../../../src/server/platform/logger";
import { GraphRepositoryConfirmedReader } from "../../../src/server/ports/graph-reader";
import { PortRegistry, type EvidenceReader } from "../../../src/server/ports/ports";
import { deriveConceptState } from "../../../src/server/modules/learner-intelligence/derive";
import { EvidenceBuilder, FX, MockEvidenceProvider, MockRevisionStatusProvider, policyScenarios, revisionRow } from "../../../src/testing/learning";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import { createB7Runtime } from "../../../src/server/phases/b7";
import { makeKeys } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });
const C = FX.concept;
const NAMES: Record<string, string> = { [C.table]: "Table", [C.primaryKey]: "Primary key", [C.foreignKey]: "Foreign key", [C.join]: "Join", [C.index]: "Index", [C.normalisation]: "Normalisation", [C.transaction]: "Transaction" };

/** A swappable EvidenceReader that records which learner every call was made for (isolation) and can fail on demand. */
class SwapEvidence implements EvidenceReader {
  readonly isMock = true;
  inner = new MockEvidenceProvider([]);
  calls: string[] = [];
  down = false;
  /** A misbehaving port: ignores the learner and returns every row it holds. */
  leak = false;
  set(items: AssessmentEvidence[]) { this.inner = new MockEvidenceProvider(items); }
  private chk(u: string) { this.calls.push(u); if (this.down) throw Object.assign(new Error("down"), { code: "port_unavailable" }); }
  async listForConcepts(q: EvidenceListQuery) { this.chk(q.userId); return this.leak ? this.inner.listForConcepts({ ...q, userId: FX.userA, subjectId: FX.subject, conceptIds: Object.values(FX.concept) }) : this.inner.listForConcepts(q); }
  async listSince(q: Parameters<MockEvidenceProvider["listSince"]>[0]) { this.chk(q.userId); return this.inner.listSince(q); }
  async countsBySubject(q: { userId: string; subjectId: string }): Promise<EvidenceCount[]> { this.chk(q.userId); return this.inner.countsBySubject(q); }
}

describe.skipIf(!hasDb)("B7 learner intelligence (real PostgreSQL)", () => {
  let h: DbHandle;
  let ev: SwapEvidence;
  let events: LearningEvents;
  let policy: PolicyStore;
  let repo: LearnerIntelligenceRepository;
  let engine: LearnerStateEngine;
  let reader: LearnerStateProvider;
  let revisions: MockRevisionStatusProvider;
  let ports: PortRegistry;
  const rows = async (q: string, p: unknown[] = []) => (await h.pool.query(q, p)).rows;
  const A = FX.userA;
  const S = FX.subject;

  beforeAll(async () => { h = await resetAndMigrate(); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    await h.pool.query("truncate policy_versions");
    await h.pool.query("insert into users (id, email) values ($1,'a@example.com'), ($2,'b@example.com')", [FX.userA, FX.userB]);
    await h.pool.query("insert into subjects (id, user_id, title) values ($1,$2,'Databases'), ($3,$4,'Other')", [FX.subject, FX.userA, FX.subjectB, FX.userB]);
    for (const [id, name] of Object.entries(NAMES)) await h.pool.query("insert into concepts (id, user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,$3,$4,lower($4),'learner','confirmed')", [id, FX.userA, FX.subject, name]);
    ev = new SwapEvidence();
    revisions = new MockRevisionStatusProvider([]);
    ports = new PortRegistry({ allowMocks: true });
    ports.provide("evidence", ev);
    ports.provide("confirmedGraph", new GraphRepositoryConfirmedReader(new GraphRepository(h.db)));
    ports.provide("revisionStatus", revisions);
    events = new LearningEvents(h.db, silent);
    policy = new PolicyStore(h.db);
    repo = new LearnerIntelligenceRepository(h.db);
    engine = new LearnerStateEngine({ db: h.db, ports, events, policy, repo, logger: silent });
    reader = new LearnerStateProvider({ db: h.db, ports, repo, engine, graphRepo: new GraphRepository(h.db), logger: silent });
    events.register(createLearnerStateConsumer(engine));
  });

  const emitRecorded = (conceptIds: string[], n = 1, userId = A, subjectId = S) =>
    h.db.transaction((tx) => events.emit(tx, { type: "evidence.recorded", userId, subjectId, dedupeKey: `t${n}:${conceptIds.join()}`, payload: { attemptId: FX.userA.replace(/1$/, "a"), assessmentId: FX.userA.replace(/1$/, "b"), assessmentKind: "practice", evidenceIds: [FX.userA.replace(/1$/, "c")], conceptIds, maxSeq: n } }));
  const changedEvents = async () => (await events.listEvents(A)).filter((e) => e.type === "learner_state.changed").length;
  const demonstratedSet = (b = new EvidenceBuilder(), c = C.primaryKey) => [...b.run(c, 1, 2), ...b.run(c, 2, 2)];

  describe("schema and the append-only history", () => {
    it("creates exactly the three B7 tables and refuses an UPDATE or a direct DELETE of a transition", async () => {
      const t = await rows("select table_name from information_schema.tables where table_schema='public' and table_name in ('learner_concept_states','learner_state_transitions','misconception_patterns') order by 1");
      expect(t.map((r) => r.table_name)).toEqual(["learner_concept_states", "learner_state_transitions", "misconception_patterns"]);
      ev.set(demonstratedSet());
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      await expect(h.pool.query("update learner_state_transitions set to_state='partial'")).rejects.toThrow(/append-only/);
      await expect(h.pool.query("delete from learner_state_transitions")).rejects.toThrow(/removed with their subject/);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(1);
    });
    it("cascades with the subject and with the user, and enforces the owner key", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      await expect(h.pool.query("insert into learner_concept_states (user_id, subject_id, concept_id, concept_name, state, policy_version, derivation, explanation) values ($1,$2,$3,'x','partial',1,'{}','[]')", [FX.userB, S, C.table])).rejects.toMatchObject({ code: "23503" });
      await expect(h.pool.query("insert into learner_concept_states (user_id, subject_id, concept_id, concept_name, state, policy_version, derivation, explanation) values ($1,$2,$3,'x','great',1,'{}','[]')", [A, S, C.table])).rejects.toMatchObject({ code: "23514" });
      await h.pool.query("delete from subjects where id=$1", [S]);
      for (const t of ["learner_concept_states", "learner_state_transitions", "misconception_patterns"]) expect((await rows(`select count(*)::int n from ${t}`))[0].n, t).toBe(0);
    });
    it("a user's deletion removes the history through the subject cascade", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      await h.pool.query("delete from users where id=$1", [A]);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(0);
    });
  });

  describe("derivation, persistence and idempotency", () => {
    it("writes a state with its derivation and one transition; not assessed concepts get no row", async () => {
      ev.set(demonstratedSet());
      const r = await engine.recomputeConcepts(A, S, [C.primaryKey, C.join], "new_evidence");
      expect(r).toMatchObject({ recomputed: 2, changed: 1 });
      const states = await rows("select concept_id, state, policy_version, observed_answers from learner_concept_states");
      expect(states).toEqual([{ concept_id: C.primaryKey, state: "demonstrated", policy_version: 1, observed_answers: 4 }]);
      const t = await rows("select from_state, to_state, reason, policy_version from learner_state_transitions");
      expect(t).toEqual([{ from_state: null, to_state: "demonstrated", reason: "new_evidence", policy_version: 1 }]);
      const [{ derivation }] = await rows("select derivation from learner_concept_states");
      expect(derivation.items).toHaveLength(4);
      expect(derivation.thresholdsHash).toHaveLength(32);
    });
    it("early evidence gets a not_assessed row (answers recorded) but no transition", async () => {
      ev.set(new EvidenceBuilder().run(C.join, 1, 2));
      await engine.recomputeConcepts(A, S, [C.join], "new_evidence");
      expect(await rows("select state, observed_answers from learner_concept_states")).toEqual([{ state: "not_assessed", observed_answers: 2 }]);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(0);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(0);
    });
    it("the consumer is idempotent: the same event twice leaves one transition and one learner_state.changed", async () => {
      ev.set(demonstratedSet());
      await emitRecorded([C.primaryKey], 1);
      await events.drain(A);
      expect(await changedEvents()).toBe(1);
      await emitRecorded([C.primaryKey], 2); // a second event for the same, unchanged evidence
      await events.drain(A);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(1);
      expect(await changedEvents()).toBe(1);
    });
    it("learner_state.changed carries touched and changed concepts and the policy version", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      const [e] = await rows("select payload, type from learning_events where type='learner_state.changed'");
      expect(e.payload).toEqual({ touched: [C.primaryKey], changed: [{ conceptId: C.primaryKey, from: null, to: "demonstrated" }], policyVersion: 1 });
      expect((await rows("select consumer from learning_event_deliveries d join learning_events e on e.id=d.event_id where e.type='learner_state.changed' order by 1")).map((r) => r.consumer)).toEqual(["b8", "b9"]);
    });
    it("is all or nothing: if the event cannot be written, no state and no transition are left", async () => {
      ev.set(demonstratedSet());
      const broken = new LearnerStateEngine({ db: h.db, ports, events: Object.assign(Object.create(events), { emit: async () => { throw new Error("outbox down"); } }), policy, repo, logger: silent });
      await expect(broken.recomputeConcepts(A, S, [C.primaryKey], "new_evidence")).rejects.toThrow("outbox down");
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(0);
    });
    it("writes the event in the same transaction as the state (the executor handed to the outbox is a transaction)", async () => {
      ev.set(demonstratedSet());
      const seen: boolean[] = [];
      const spy = new LearnerStateEngine({ db: h.db, ports, events: Object.assign(Object.create(events), { emit: (tx: { rollback?: unknown }, e: never) => { seen.push(typeof tx.rollback === "function"); return events.emit(tx as never, e); } }), policy, repo, logger: silent });
      await spy.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      expect(seen).toEqual([true]);
    });
    it("a repeat writes nothing at all: no touched concept, the row's computed_at is unchanged, no new event", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      const before = await rows("select computed_at::text t from learner_concept_states");
      await new Promise((r) => setTimeout(r, 20));
      const again = await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      expect(again).toEqual({ recomputed: 1, changed: 0, touched: [] });
      expect(await rows("select computed_at::text t from learner_concept_states")).toEqual(before);
      expect(await changedEvents()).toBe(1);
    });
    it("two concurrent recomputes leave one state and one transition", async () => {
      ev.set(demonstratedSet());
      await Promise.all([engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence"), engine.recomputeConcepts(A, S, [C.primaryKey], "reconcile"), engine.reconcile(A, S)]);
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(1);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(1);
    });
    it("a crafted event cannot forge a state: only the evidence decides", async () => {
      ev.set([]);
      await emitRecorded([C.primaryKey, "00000000-0000-4000-8000-0000000fffff"], 5);
      await events.drain(A);
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
      expect(await changedEvents()).toBe(0);
    });
    it("recompute repeated (LS-20) gives identical rows and no new transitions", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeSubject(A, S);
      const first = await rows("select derivation, explanation, state from learner_concept_states");
      await engine.recomputeSubject(A, S);
      await engine.recomputeSubject(A, S);
      expect(await rows("select derivation, explanation, state from learner_concept_states")).toEqual(first);
      expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(1);
      expect(await changedEvents()).toBe(1);
    });
    it("reads at most 500 rows per concept and does not loop on reconcile when there are more", async () => {
      const b = new EvidenceBuilder();
      ev.set(Array.from({ length: 520 }, (_, i) => b.one({ conceptId: C.primaryKey, sitting: 1 + (i % 9), ok: true })));
      await engine.recomputeSubject(A, S);
      const [s] = await rows("select observed_answers from learner_concept_states");
      expect(s.observed_answers).toBe(520);
      expect(await engine.reconcile(A, S)).toMatchObject({ recomputed: 0, stale: false });
    });
  });

  describe("reconcile: a lost event only delays", () => {
    it("builds the state from evidence when no event was ever delivered, then writes nothing more", async () => {
      ev.set(demonstratedSet());
      await emitRecorded([C.primaryKey], 1);
      await h.pool.query("delete from learning_event_deliveries"); // the delivery is lost
      await events.drain(A);
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
      expect(await engine.reconcile(A, S)).toMatchObject({ recomputed: 1, changed: 1, stale: false });
      expect((await rows("select state from learner_concept_states"))[0].state).toBe("demonstrated");
      expect((await rows("select reason from learner_state_transitions")).map((r) => r.reason)).toEqual(["reconcile"]);
      expect(await engine.reconcile(A, S)).toMatchObject({ recomputed: 0, changed: 0 });
    });
    it("says stale and changes nothing when the evidence service is unavailable", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeSubject(A, S);
      ev.down = true;
      expect(await engine.reconcile(A, S)).toMatchObject({ stale: true, recomputed: 0 });
      expect((await rows("select state from learner_concept_states"))[0].state).toBe("demonstrated");
    });
    it("an excluded (flagged) question's evidence is left out and the state is recomputed with reason question_retired", async () => {
      const b = new EvidenceBuilder();
      const all = demonstratedSet(b);
      ev.set(all);
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      ev.set(all.map((e, i) => (i < 2 ? { ...e, exclusion: { reason: "question_flagged" as const, at: e.observedAt } } : e)));
      await emitEx();
      await events.drain(A);
      expect((await rows("select state, observed_answers from learner_concept_states"))).toEqual([{ state: "not_assessed", observed_answers: 2 }]);
      expect((await rows("select from_state, to_state, reason from learner_state_transitions order by at, id")).map((r) => r.reason)).toEqual(["new_evidence", "question_retired"]);
      async function emitEx() {
        await h.db.transaction((tx) => events.emit(tx, { type: "evidence.exclusion_changed", userId: A, subjectId: S, payload: { evidenceIds: [all[0].id], conceptIds: [C.primaryKey], reason: "question_flagged" } }));
      }
    });
    it("when every answer is excluded the row disappears (no evidence means no row) and history records the move", async () => {
      const all = demonstratedSet();
      ev.set(all);
      await engine.recomputeSubject(A, S);
      ev.set(all.map((e) => ({ ...e, exclusion: { reason: "question_flagged" as const, at: e.observedAt } })));
      await engine.reconcile(A, S);
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
      expect((await rows("select from_state, to_state from learner_state_transitions order by at, id")).at(-1)).toEqual({ from_state: "demonstrated", to_state: "not_assessed" });
    });
  });

  describe("engine conformance: every policy scenario, through the port, the database and the reader", () => {
    // Integration owner: this block runs unchanged against B6's real EvidenceReader once SwapEvidence is replaced by the real provider.
    for (const sc of policyScenarios()) {
      it(`${sc.id}: ${sc.description} -> ${sc.expectedState}`, async () => {
        ev.set(sc.evidence);
        await engine.recomputeSubject(A, S);
        const st = (await reader.getSubjectStates({ userId: A, subjectId: S })).find((x) => x.conceptId === sc.conceptId)!;
        expect(st.state).toBe(sc.expectedState);
        expect(st.derivation.thresholdsHash).toHaveLength(32);
        // the stored derivation equals a fresh pure derivation of the same evidence (identical states from identical evidence)
        const direct = deriveConceptState(sc.evidence, DEFAULT_POLICY);
        expect(st.state).toBe(direct.state);
        expect(st.derivation.items.map((i) => i.evidenceId)).toEqual(direct.derivation.items.map((i) => i.evidenceId));
      });
    }
  });

  describe("policy changes (LS-19)", () => {
    it("a new activated version recomputes states, appends policy_recompute transitions and leaves the evidence unchanged", async () => {
      const ev4 = new EvidenceBuilder().run(C.primaryKey, 1, 4, true); // one sitting: partial under v1
      ev.set(ev4);
      await engine.recomputeConcepts(A, S, [C.primaryKey], "new_evidence");
      expect((await rows("select state, policy_version from learner_concept_states"))[0]).toEqual({ state: "partial", policy_version: 1 });
      const v2 = await policy.ensure("learner_state", { ...DEFAULT_POLICY, sessionsDemo: 1 }, "test v2");
      expect(v2.version).toBe(2);
      await policy.activate("learner_state", 2);
      expect(await engine.reconcile(A, S)).toMatchObject({ recomputed: 1, changed: 1 });
      expect((await rows("select state, policy_version from learner_concept_states"))[0]).toEqual({ state: "demonstrated", policy_version: 2 });
      expect((await rows("select from_state, to_state, reason, policy_version from learner_state_transitions order by at, id"))).toEqual([
        { from_state: null, to_state: "partial", reason: "new_evidence", policy_version: 1 },
        { from_state: "partial", to_state: "demonstrated", reason: "policy_recompute", policy_version: 2 },
      ]);
      expect(await ev.inner.listForConcepts({ userId: A, subjectId: S, conceptIds: [C.primaryKey] })).toEqual(ev4);
    });
    it("uses the draft until the owner activates a version, and reports its status", async () => {
      expect((await engine.activePolicy()).status).toBe("draft");
      await policy.activate("learner_state", 1);
      expect((await engine.activePolicy()).status).toBe("active");
    });
  });

  describe("graph changes", () => {
    it("attributes evidence recorded under a merged concept to the survivor", async () => {
      await h.pool.query("insert into concepts (id, user_id, subject_id, name, normalized_name, origin, review_status, merged_into_id) values ($1,$2,$3,'Old key','old key','learner','confirmed',$4)", [FX.mergedAway, A, S, C.primaryKey]);
      const b = new EvidenceBuilder();
      ev.set([...b.run(FX.mergedAway, 1, 2), ...b.run(C.primaryKey, 2, 2)]);
      await engine.recomputeConcepts(A, S, [FX.mergedAway], "new_evidence");
      expect(await rows("select concept_id, state, observed_answers from learner_concept_states")).toEqual([{ concept_id: C.primaryKey, state: "demonstrated", observed_answers: 4 }]);
    });
    it("removes the row of a deleted or unconfirmed concept and records concept_changed; evidence is never touched", async () => {
      ev.set([...demonstratedSet(new EvidenceBuilder(), C.join)]);
      await engine.recomputeSubject(A, S);
      await h.pool.query("update concepts set origin='ai', review_status='rejected' where id=$1", [C.join]);
      await engine.reconcile(A, S);
      expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
      expect((await rows("select reason, from_state, to_state from learner_state_transitions order by at, id")).at(-1)).toEqual({ reason: "concept_changed", from_state: "demonstrated", to_state: "not_assessed" });
      await h.pool.query("delete from concepts where id=$1", [C.join]);
      await expect(engine.reconcile(A, S)).resolves.toMatchObject({ recomputed: 0 });
    });
    it("hides patterns of a concept that left progress", async () => {
      const b = new EvidenceBuilder();
      ev.set([b.one({ conceptId: C.index, sitting: 1, ok: false, question: 3 }), b.one({ conceptId: C.index, sitting: 2, ok: false, question: 3, presentation: 2 })]);
      await engine.recomputeSubject(A, S);
      expect((await repo.patternsForSubject(A, S)).map((p) => p.kind)).toEqual(["repeated_wrong_question"]);
      await h.pool.query("update concepts set origin='ai', review_status='rejected' where id=$1", [C.index]);
      await engine.reconcile(A, S);
      expect(await repo.patternsForSubject(A, S)).toEqual([]);
    });
  });

  describe("the LearnerStateReader provider", () => {
    it("is total over confirmed concepts: seven entries, not_assessed where nothing is recorded, sorted by name", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeSubject(A, S);
      const states = await reader.getSubjectStates({ userId: A, subjectId: S });
      expect(states).toHaveLength(7);
      expect(states.map((s) => s.conceptName)).toEqual(Object.values(NAMES).sort());
      expect(states.filter((s) => s.state === "not_assessed")).toHaveLength(6);
      expect(states.find((s) => s.conceptId === C.primaryKey)).toMatchObject({ state: "demonstrated", observedAnswers: 4 });
      expect(states.find((s) => s.conceptId === C.table)!.explanation[0]).toContain("nothing has been checked yet");
    });
    it("registers in a production PortRegistry (which refuses mocks) and PortRegistry.describe() says real", () => {
      const prod = new PortRegistry();
      prod.provide("learnerState", reader);
      expect(prod.describe().learnerState).toBe("real");
      expect(() => prod.provide("evidence", new SwapEvidence())).toThrow();
    });
    it("omits proposed and rejected concepts (they are outside progress)", async () => {
      await h.pool.query("update concepts set origin='ai', review_status='proposed' where id=$1", [C.join]);
      expect((await reader.getSubjectStates({ userId: A, subjectId: S })).map((s) => s.conceptId)).not.toContain(C.join);
    });
    it("fills revision status from B9's port; a concept without a row is not_scheduled", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeSubject(A, S);
      const due = new MockRevisionStatusProvider([revisionRow(C.primaryKey, "due")]);
      const p2 = new PortRegistry({ allowMocks: true });
      p2.provide("evidence", ev); p2.provide("confirmedGraph", new GraphRepositoryConfirmedReader(new GraphRepository(h.db))); p2.provide("revisionStatus", due);
      const r2 = new LearnerStateProvider({ db: h.db, ports: p2, repo, engine, graphRepo: new GraphRepository(h.db), logger: silent });
      const states = await r2.getSubjectStates({ userId: A, subjectId: S });
      expect(states.find((s) => s.conceptId === C.primaryKey)!.revision).toMatchObject({ status: "due", overdueDays: 1 });
      expect(states.find((s) => s.conceptId === C.join)!.revision).toEqual({ status: "not_scheduled", dueAt: null, overdueDays: 0 });
    });
    it("leaves revision null when B9's port is not registered", async () => {
      const p3 = new PortRegistry({ allowMocks: true });
      p3.provide("evidence", ev); p3.provide("confirmedGraph", new GraphRepositoryConfirmedReader(new GraphRepository(h.db)));
      const r3 = new LearnerStateProvider({ db: h.db, ports: p3, repo, engine, graphRepo: new GraphRepository(h.db), logger: silent });
      expect((await r3.getSubjectStates({ userId: A, subjectId: S })).every((s) => s.revision === null)).toBe(true);
    });
    it("getConceptState follows a merge to the survivor and returns null for an unknown concept", async () => {
      await h.pool.query("insert into concepts (id, user_id, subject_id, name, normalized_name, origin, review_status, merged_into_id) values ($1,$2,$3,'Old key','old key','learner','confirmed',$4)", [FX.mergedAway, A, S, C.primaryKey]);
      expect((await reader.getConceptState({ userId: A, conceptId: FX.mergedAway }))?.conceptId).toBe(C.primaryKey);
      expect(await reader.getConceptState({ userId: A, conceptId: FX.deleted })).toBeNull();
    });
  });

  describe("learner isolation", () => {
    it("even a misbehaving evidence port cannot put A's answers into B's states: rows of another learner are ignored", async () => {
      ev.set(demonstratedSet());
      ev.leak = true;
      await h.pool.query("insert into subjects (id, user_id, title) values ($1,$2,'B subject')", ["00000000-0000-4000-8000-0000000bb0b1", FX.userB]);
      await h.pool.query("insert into concepts (id, user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,$3,'Mine','mine','learner','confirmed')", ["00000000-0000-4000-8000-0000000bb0c1", FX.userB, "00000000-0000-4000-8000-0000000bb0b1"]);
      await engine.recomputeConcepts(FX.userB, "00000000-0000-4000-8000-0000000bb0b1", ["00000000-0000-4000-8000-0000000bb0c1"], "new_evidence");
      expect((await rows("select count(*)::int n from learner_concept_states where user_id=$1", [FX.userB]))[0].n).toBe(0);
    });
    it("learner B gets nothing of A's states, concepts, transitions or patterns, and the evidence port is only asked for the session learner", async () => {
      ev.set(demonstratedSet());
      await engine.recomputeSubject(A, S);
      ev.calls = [];
      expect(await reader.getSubjectStates({ userId: FX.userB, subjectId: S })).toEqual([]);
      expect(await reader.getConceptState({ userId: FX.userB, conceptId: C.primaryKey })).toBeNull();
      expect((await repo.transitionsForSubject(FX.userB, S, { limit: 10 })).items).toEqual([]);
      expect(await repo.patternsForSubject(FX.userB, S)).toEqual([]);
      expect(await repo.stateOfConcept(h.db, FX.userB, C.primaryKey)).toBeNull();
      expect(await repo.statesForSubject(h.db, FX.userB, S)).toEqual([]);
      expect(await repo.statesForConcepts(h.db, FX.userB, [C.primaryKey])).toEqual([]);
      expect(await repo.transitionsForConcept(FX.userB, C.primaryKey, 10)).toEqual([]);
      expect(await repo.patternsForConcept(FX.userB, C.primaryKey)).toEqual([]);
      expect((await repo.statesForSubject(h.db, A, S)).length).toBe(1); // and A's rows really exist
      expect(await engine.recomputeSubject(FX.userB, S)).toMatchObject({ recomputed: 0, touched: [] });
      expect(ev.calls.every((u) => u === FX.userB)).toBe(true);
      expect((await rows("select count(*)::int n from learner_concept_states where user_id=$1", [FX.userB]))[0].n).toBe(0);
    });
  });

  describe("history paging", () => {
    it("pages newest first without skipping or repeating rows that share a timestamp", async () => {
      const b = new EvidenceBuilder();
      ev.set([C.table, C.primaryKey, C.foreignKey, C.join, C.index].flatMap((c) => demonstratedSet(b, c)));
      await engine.recomputeSubject(A, S); // five transitions in one transaction: one timestamp
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 6; i++) {
        const page = await repo.transitionsForSubject(A, S, { limit: 2, cursor });
        seen.push(...page.items.map((t) => t.id));
        cursor = page.nextCursor ?? undefined;
        if (!cursor) break;
      }
      expect(seen).toHaveLength(5);
      expect(new Set(seen).size).toBe(5);
    });
  });

  describe("misconception patterns persist and resolve", () => {
    it("stores a repeated wrong question, then marks it resolved after a later correct answer", async () => {
      const b = new EvidenceBuilder();
      const w1 = b.one({ conceptId: C.index, sitting: 1, ok: false, question: 3 });
      const w2 = b.one({ conceptId: C.index, sitting: 2, ok: false, question: 3, presentation: 2 });
      ev.set([w1, w2]);
      await engine.recomputeSubject(A, S);
      expect((await repo.patternsForSubject(A, S))[0]).toMatchObject({ kind: "repeated_wrong_question", status: "active", sittings: 2 });
      const id = (await repo.patternsForSubject(A, S))[0].id;
      ev.set([w1, w2, b.one({ conceptId: C.index, sitting: 3, ok: true, question: 3, presentation: 3 })]);
      await engine.reconcile(A, S);
      const [p] = await repo.patternsForSubject(A, S);
      expect(p).toMatchObject({ id, status: "resolved" });
      expect(p.resolvedAt).not.toBeNull();
    });
  });
});

describe.skipIf(!hasDb)("B7 API (real handlers, real session path, real PostgreSQL)", () => {
  let h: DbHandle;
  let s: Stack;
  let ev: SwapEvidence;
  let events: LearningEvents;
  let rt: ReturnType<typeof createB7Runtime>;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  let sid: string;
  let builder: EvidenceBuilder;
  const rows = async (q: string, p: unknown[] = []) => (await h.pool.query(q, p)).rows;
  const get = async (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, id: string, cookie = a.cookie) => s.call(fn, path, { cookie }, { id });
  const json = async (res: Response) => res.json();

  beforeAll(async () => { h = await resetAndMigrate(); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    await h.pool.query("truncate policy_versions");
    s = await buildStack(h, await makeKeys("b7-api"));
    a = await s.signIn("b7-a", "b7a@example.com");
    b = await s.signIn("b7-b", "b7b@example.com");
    sid = (await (await s.call(s.lib.createSubject, "/s", { method: "POST", cookie: a.cookie, json: { title: "B7 subject", context: "independent" } })).json()).id as string;
    for (const [id, name] of Object.entries(NAMES)) await h.pool.query("insert into concepts (id, user_id, subject_id, name, normalized_name, origin, review_status) values ($1,$2,$3,$4,lower($4),'learner','confirmed')", [id, a.id, sid, name]);
    ev = new SwapEvidence();
    builder = new EvidenceBuilder({ userId: a.id, subjectId: sid });
    const ports = new PortRegistry({ allowMocks: true });
    ports.provide("evidence", ev);
    ports.provide("confirmedGraph", new GraphRepositoryConfirmedReader(s.rt.repo));
    events = new LearningEvents(h.db, silent);
    rt = createB7Runtime({ db: h.db, logger: silent, config: {} as never, authed: s.auth.authed, ports, events, policy: new PolicyStore(h.db), graphRepo: s.rt.repo, prefs: {} as never, limiter: (n) => new RateLimiter(n, 60_000) });
    events.register(rt.consumers[0]);
    ports.provide("learnerState", rt.provides.learnerState!);
  });
  const sit = (c: string, n = 2) => [...builder.run(c, 1, n), ...builder.run(c, 2, n)];

  it("GET learner-state returns one entry per confirmed concept, the draft policy and a summary without any percentage", async () => {
    ev.set(sit(C.primaryKey));
    const res = await get(rt.handlers.subjectState, "/x", sid);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.concepts).toHaveLength(7);
    expect(body.policy).toMatchObject({ version: 1, status: "draft" });
    expect(body.stale).toBe(false);
    expect(body.summary).toMatchObject({ totalConcepts: 7, demonstrated: 1, partial: 0, suspectedGap: 0, notAssessed: 6, earlyEvidence: 0 });
    expect(body.concepts.find((c: { conceptId: string }) => c.conceptId === C.primaryKey).state).toBe("demonstrated");
    expect(JSON.stringify(body)).not.toMatch(/%|percent|mastery|streak|\bxp\b/i);
  });
  it("drains, then reconciles: a state appears from an event, and also when the delivery was lost", async () => {
    ev.set(sit(C.primaryKey));
    await h.db.transaction((tx) => events.emit(tx, { type: "evidence.recorded", userId: a.id, subjectId: sid, payload: { attemptId: FX.userA.replace(/1$/, "a"), assessmentId: FX.userA.replace(/1$/, "b"), assessmentKind: "practice", evidenceIds: [FX.userA.replace(/1$/, "c")], conceptIds: [C.primaryKey], maxSeq: 4 } }));
    expect((await json(await get(rt.handlers.subjectState, "/x", sid))).summary.demonstrated).toBe(1);
    ev.set([...sit(C.primaryKey), ...sit(C.join)]);
    await h.pool.query("delete from learning_event_deliveries");
    expect((await json(await get(rt.handlers.subjectState, "/x", sid))).summary.demonstrated).toBe(2);
  });
  it("shows early evidence on a not_assessed concept and never calls it weak", async () => {
    ev.set(builder.run(C.join, 1, 2, false));
    const body = await json(await get(rt.handlers.subjectState, "/x", sid));
    const j = body.concepts.find((c: { conceptId: string }) => c.conceptId === C.join);
    expect(j).toMatchObject({ state: "not_assessed", observedAnswers: 2 });
    expect(body.summary).toMatchObject({ notAssessed: 7, earlyEvidence: 1, suspectedGap: 0 });
    expect(JSON.stringify(j.explanation)).not.toMatch(/weak/i);
  });
  it("GET concept learner-state returns the state, its transitions, the window evidence with weights and patterns", async () => {
    const w1 = builder.one({ conceptId: C.primaryKey, sitting: 1, ok: false, question: 99 });
    const w2 = builder.one({ conceptId: C.primaryKey, sitting: 2, ok: false, question: 99, presentation: 2 });
    ev.set([w1, w2, ...builder.run(C.primaryKey, 3, 3, true)]);
    const res = await get(rt.handlers.conceptState, "/x", C.primaryKey);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.state.conceptId).toBe(C.primaryKey);
    expect(body.transitions.length).toBeGreaterThan(0);
    expect(body.evidence).toHaveLength(body.state.derivation.items.length);
    expect(body.evidence[0]).toHaveProperty("weight");
    expect(body.patterns[0]).toMatchObject({ kind: "repeated_wrong_question", conceptName: "Primary key" });
    expect(body.patterns[0].text).toContain("incorrectly in 2 sittings");
  });
  it("history pages newest first; bad cursors, a zero limit and unknown query fields are 400", async () => {
    ev.set([C.table, C.primaryKey, C.foreignKey].flatMap((c) => sit(c)));
    const p1 = await json(await s.call(rt.handlers.history, "/x?limit=2", { cookie: a.cookie }, { id: sid }));
    expect(p1.items).toHaveLength(2);
    expect(p1.items[0]).toHaveProperty("conceptName");
    const p2 = await json(await s.call(rt.handlers.history, `/x?limit=2&cursor=${p1.nextCursor}`, { cookie: a.cookie }, { id: sid }));
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i: { id: string }) => i.id)).size).toBe(3);
    for (const q of ["limit=0", "cursor=garbage", "foo=1", "limit=1000"]) expect((await s.call(rt.handlers.history, `/x?${q}`, { cookie: a.cookie }, { id: sid })).status, q).toBe(400);
  });
  it("misconceptions lists observed patterns, active first, only for confirmed concepts", async () => {
    ev.set([builder.one({ conceptId: C.index, sitting: 1, ok: false, question: 5 }), builder.one({ conceptId: C.index, sitting: 2, ok: false, question: 5, presentation: 2 })]);
    const body = await json(await get(rt.handlers.misconceptions, "/x", sid));
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ kind: "repeated_wrong_question", status: "active", conceptName: "Index" });
  });
  it("recompute is idempotent, needs the CSRF header, is limited to 6 per minute, and takes no body", async () => {
    ev.set(sit(C.primaryKey));
    const call = (csrf = true) => s.call(rt.handlers.recompute, "/x", { method: "POST", cookie: a.cookie, csrf }, { id: sid });
    expect((await call(false)).status).toBe(403);
    const r1 = await json(await call());
    expect(r1).toMatchObject({ recomputed: 1, changed: 1, policy: { version: 1, status: "draft" } });
    const r2 = await json(await call());
    expect(r2).toMatchObject({ recomputed: 1, changed: 0 });
    expect((await rows("select count(*)::int n from learner_state_transitions"))[0].n).toBe(1);
    for (let i = 0; i < 4; i++) expect((await call()).status).toBe(200); // calls 3 to 6
    expect((await call()).status).toBe(429);
  });
  it("without any evidence service (B6 not installed) reads say stale and recompute refuses with 503, changing nothing", async () => {
    const bare = new PortRegistry({ allowMocks: true });
    bare.provide("confirmedGraph", new GraphRepositoryConfirmedReader(s.rt.repo));
    const rt2 = createB7Runtime({ db: h.db, logger: silent, config: {} as never, authed: s.auth.authed, ports: bare, events, policy: new PolicyStore(h.db), graphRepo: s.rt.repo, prefs: {} as never, limiter: (n) => new RateLimiter(n, 60_000) });
    const read = await json(await get(rt2.handlers.subjectState, "/x", sid));
    expect(read.stale).toBe(true);
    expect(read.concepts).toHaveLength(7);
    expect(read.concepts.every((c: { state: string }) => c.state === "not_assessed")).toBe(true);
    const res = await s.call(rt2.handlers.recompute, "/x", { method: "POST", cookie: a.cookie }, { id: sid });
    expect(res.status).toBe(503);
    expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
  });
  it("answers 401 without a session on every route", async () => {
    for (const [fn, id] of [[rt.handlers.subjectState, sid], [rt.handlers.history, sid], [rt.handlers.misconceptions, sid], [rt.handlers.conceptState, C.primaryKey]] as const) expect((await s.call(fn, "/x", {}, { id })).status).toBe(401);
    expect((await s.call(rt.handlers.recompute, "/x", { method: "POST" }, { id: sid })).status).toBe(401);
  });
  it("is 404 for malformed, unknown, foreign and unconfirmed ids, and learner B can read or change nothing of A", async () => {
    ev.set(sit(C.primaryKey));
    await get(rt.handlers.subjectState, "/x", sid); // A has a state now
    ev.calls = [];
    for (const fn of [rt.handlers.subjectState, rt.handlers.history, rt.handlers.misconceptions]) {
      expect((await get(fn, "/x", sid, b.cookie)).status).toBe(404);
      expect((await get(fn, "/x", "not-a-uuid")).status).toBe(404);
      expect((await get(fn, "/x", "00000000-0000-4000-8000-0000000fffff")).status).toBe(404);
    }
    expect((await get(rt.handlers.conceptState, "/x", C.primaryKey, b.cookie)).status).toBe(404);
    expect((await get(rt.handlers.conceptState, "/x", "00000000-0000-4000-8000-0000000fffff")).status).toBe(404);
    expect((await s.call(rt.handlers.recompute, "/x", { method: "POST", cookie: b.cookie }, { id: sid })).status).toBe(404);
    expect(ev.calls).toEqual([]); // the evidence port was never asked anything on B's behalf
    expect((await rows("select count(*)::int n from learner_concept_states where user_id=$1", [b.id]))[0].n).toBe(0);
    expect((await rows("select count(*)::int n from learner_concept_states where user_id=$1", [a.id]))[0].n).toBe(1);
    await h.pool.query("update concepts set origin='ai', review_status='proposed' where id=$1", [C.join]);
    expect((await get(rt.handlers.conceptState, "/x", C.join)).status).toBe(404);
  });
  it("shows stored states with stale = true when the evidence service is down", async () => {
    ev.set(sit(C.primaryKey));
    await get(rt.handlers.subjectState, "/x", sid);
    ev.down = true;
    const body = await json(await get(rt.handlers.subjectState, "/x", sid));
    expect(body.stale).toBe(true);
    expect(body.summary.demonstrated).toBe(1);
  });
  it("never accepts a state from a request: there is no body, query or header that writes one", async () => {
    ev.set([]);
    const res = await s.call(rt.handlers.recompute, "/x?state=demonstrated", { method: "POST", cookie: a.cookie, json: { state: "demonstrated", conceptId: C.primaryKey } }, { id: sid });
    expect(res.status).toBe(200);
    expect((await rows("select count(*)::int n from learner_concept_states"))[0].n).toBe(0);
  });
});
