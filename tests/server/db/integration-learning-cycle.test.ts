// INTEGRATION OWNER TEST (written 2026-12-08, NOT YET EXECUTED: the authoring sandbox had no PostgreSQL and no registry access).
// One learner goes through the real integrated cycle on the real phase runtime (the same createPhaseRuntimes the application uses):
//   B6 compose, answer and submit  ->  evidence rows + outbox  ->  B7 learner state  ->  B8 recommendations and B9 review overview.
// A second learner then probes every endpoint with the first learner's ids. Assertions are limited to contract-level invariants that do
// not depend on the DRAFT learner-state, recommendation or retention thresholds (PD-1, PD-5, PD-7, PD-8), so approving different thresholds
// later does not break this test. The ten workflows of master plan section 16 are NOT all covered here; see docs/integration/.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "../../../src/server/db/client";
import { buildB6, type B6Stack } from "../assessment/b6-stack";
import { hasDb, resetAndMigrate } from "./helpers";

describe.skipIf(!hasDb)("integrated learning cycle (real PostgreSQL, real B6 + B7 + B8 + B9 runtime)", () => {
  let h: DbHandle;
  let b: B6Stack;
  beforeAll(async () => { h = await resetAndMigrate(); b = await buildB6(h); });
  afterAll(async () => void (await h?.close()));

  const call = (fn: (r: Request, c?: unknown) => Promise<Response>, cookie: string, id: string, init: { method?: string; json?: unknown } = {}) =>
    b.s.call(fn, "/x", { cookie, ...init }, { id });

  it("assessment becomes evidence, B7 interprets it, B8 and B9 answer from it, and another learner sees none of it", async () => {
    const a = await b.learnerWithConfirmedSample("cy-a", "cycle-a@example.com");
    const o = await b.learnerWithConfirmedSample("cy-b", "cycle-b@example.com");
    const A = b.api(a.cookie);
    const asked = a.conceptIds.slice(0, 4);

    // 1. B6: two sittings, every answer right. Each submit grades atomically and writes evidence in the same transaction as its event.
    const attemptIds: string[] = [];
    for (const kind of ["practice", "check"] as const) {
      const r = await b.json(await A.compose(a.subjectId, { kind, conceptIds: asked, size: 8 }));
      expect(r.attempt?.id, `compose ${kind}`).toBeTruthy();
      attemptIds.push(r.attempt.id as string);
      await b.answerAll(a.cookie, r.attempt.id as string, "right");
      expect((await A.submit(r.attempt.id as string)).status).toBe(200);
    }

    // 2. Evidence is observation: persisted, one row per graded answer, never for a skipped one; the outbox carries the trigger.
    const ev = (await h.pool.query("select count(*)::int n, count(distinct attempt_id)::int sittings from assessment_evidence where user_id=$1", [a.id])).rows[0];
    expect(ev.n).toBeGreaterThan(0);
    expect(ev.sittings).toBe(2);
    expect((await h.pool.query("select count(*)::int n from learning_events where user_id=$1 and type='evidence.recorded'", [a.id])).rows[0].n).toBeGreaterThan(0);
    expect((await h.pool.query("select count(*)::int n from assessment_evidence where user_id=$1", [o.id])).rows[0].n).toBe(0);

    // 3. B7: events are triggers; deliver them, then read the interpretation.
    await b.phases.events.drain(a.id);
    const st = await b.json(await call(b.phases.b7.handlers.subjectState, a.cookie, a.subjectId));
    const s = st.summary;
    expect(s.totalConcepts).toBe(a.conceptIds.length);
    expect(s.demonstrated + s.partial + s.suspectedGap + s.notAssessed).toBe(s.totalConcepts);
    expect(s.demonstrated + s.partial).toBeGreaterThan(0); // answered correctly, so something was shown
    expect(s.suspectedGap).toBe(0); // no wrong answers exist, so no gap can be suspected
    expect(s.notAssessed).toBeGreaterThanOrEqual(a.conceptIds.length - asked.length); // concepts never asked about are NOT a weakness
    // replay: recomputing from evidence changes nothing
    const again = await b.json(await call(b.phases.b7.handlers.recompute, a.cookie, a.subjectId, { method: "POST" }));
    const st2 = await b.json(await call(b.phases.b7.handlers.subjectState, a.cookie, a.subjectId));
    expect(st2.summary).toEqual(s);
    expect(again).toBeTruthy();

    // 4. B8: advice, with a reason and an action that resolves inside the application.
    const rec = await b.json(await call(b.phases.b8.handlers.list, a.cookie, a.subjectId));
    expect(Array.isArray(rec.items)).toBe(true);
    for (const item of rec.items as Array<{ explanation: { text: string }; action: { href: string } }>) {
      expect(item.explanation.text.length).toBeGreaterThan(0);
      expect(item.action.href.startsWith("/dashboard/")).toBe(true);
    }

    // 5. B9: time. The overview answers; "due" is never stored.
    const rv = await b.json(await call(b.phases.b9.handlers.overview, a.cookie, a.subjectId));
    expect(typeof rv.counts.due).toBe("number");
    expect(typeof rv.counts.scheduled).toBe("number");
    expect((await h.pool.query("select count(*)::int n from revision_status where status not in ('not_scheduled','scheduled')")).rows[0].n).toBe(0);

    // 6. Isolation, enforced by the server: learner B with learner A's ids gets 404, never A's data.
    expect((await call(b.phases.b7.handlers.subjectState, o.cookie, a.subjectId)).status).toBe(404);
    expect((await call(b.phases.b8.handlers.list, o.cookie, a.subjectId)).status).toBe(404);
    expect((await call(b.phases.b9.handlers.overview, o.cookie, a.subjectId)).status).toBe(404);
    const B = b.api(o.cookie);
    expect((await B.attempt(attemptIds[0])).status).toBe(404);
    expect((await B.submit(attemptIds[0])).status).toBe(404);
    expect((await h.pool.query("select count(*)::int n from learner_concept_states where user_id=$1", [o.id])).rows[0].n).toBe(0);
  });
});
