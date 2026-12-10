import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assessmentEvidenceSchema } from "../../../src/contracts/learning/evidence";
import { MockAssessmentComposer, MockEvidenceProvider } from "../../../src/testing/learning";
import { hasDb, resetAndMigrate } from "../db/helpers";
import type { DbHandle } from "../../../src/server/db/client";
import { buildB6, type B6Stack } from "./b6-stack";

/**
 * CONFORMANCE (spec 21, integration handoff 12): the labelled mocks B7 and B9 are built against and the real B6 providers must agree on
 * identical data. If this fails, either the mock or the provider violates the frozen contract: decide which against the zod schemas.
 * It needs PostgreSQL (TEST_DATABASE_URL); without it the test is skipped. It is the only database test in this directory.
 */
describe.skipIf(!hasDb)("mock and real providers conform (real PostgreSQL)", () => {
  let h: DbHandle;
  let b: B6Stack;
  beforeAll(async () => { h = await resetAndMigrate(); b = await buildB6(h); });
  afterAll(async () => void (await h?.close()));

  async function scenario() {
    const a = await b.learnerWithConfirmedSample("cf-a", "cfa@example.com");
    const other = await b.learnerWithConfirmedSample("cf-b", "cfb@example.com");
    const A = b.api(a.cookie);
    // three sittings with a mix of right, wrong and skipped, one repeat of the same questions, and one flagged question
    for (const how of ["right", "wrong", (p: number) => (p % 3 === 0 ? "skip" : p % 2 ? "right" : "wrong")] as const) {
      const r = await (await A.compose(a.subjectId, { kind: how === "right" ? "practice" : "check", conceptIds: a.conceptIds.slice(0, 5), size: 10 })).json();
      await b.answerAll(a.cookie, r.attempt.id, how);
      await A.submit(r.attempt.id);
    }
    const retake = await (await A.compose(a.subjectId, { kind: "follow_up", conceptIds: a.conceptIds.slice(0, 2), size: 4 })).json();
    await b.answerAll(a.cookie, retake.attempt.id, "right");
    await A.submit(retake.attempt.id);
    const victim = (await h.pool.query("select question_id from assessment_evidence where user_id=$1 order by seq limit 1", [a.id])).rows[0].question_id as string;
    await A.flag(victim);
    const o = await (await b.api(other.cookie).compose(other.subjectId, { kind: "check", conceptIds: other.conceptIds.slice(0, 2), size: 4 })).json();
    await b.answerAll(other.cookie, o.attempt.id, "right");
    await b.api(other.cookie).submit(o.attempt.id);
    return { a, other };
  }

  it("the evidence mock and the real reader return identical results for every query shape", async () => {
    const { a, other } = await scenario();
    const real = b.ports.require("evidence");
    // Build the mock from the real rows of BOTH learners: the mock must filter by learner and subject exactly like the real reader.
    const everything = [
      ...(await real.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: 0, limit: 2000, includeExcluded: true })).items,
      ...(await real.listSince({ userId: other.id, subjectId: other.subjectId, afterSeq: 0, limit: 2000, includeExcluded: true })).items,
    ];
    expect(everything.length).toBeGreaterThan(20);
    for (const e of everything) assessmentEvidenceSchema.parse(e);
    const mock = new MockEvidenceProvider(everything);
    const base = { userId: a.id, subjectId: a.subjectId };
    for (const includeExcluded of [false, true, undefined]) {
      for (const limit of [1, 5, 500]) {
        for (const conceptIds of [a.conceptIds, a.conceptIds.slice(0, 2), [a.conceptIds[7]]]) {
          expect(await mock.listForConcepts({ ...base, conceptIds, includeExcluded, limit }), `listForConcepts ${includeExcluded} ${limit}`).toEqual(await real.listForConcepts({ ...base, conceptIds, includeExcluded, limit }));
        }
      }
      for (const afterSeq of [0, everything[3].seq, everything[everything.length - 1].seq + 1]) {
        expect(await mock.listSince({ ...base, afterSeq, limit: 7, includeExcluded })).toEqual(await real.listSince({ ...base, afterSeq, limit: 7, includeExcluded }));
      }
    }
    expect(await mock.countsBySubject(base)).toEqual(await real.countsBySubject(base));
    // isolation agrees too
    const stranger = { userId: other.id, subjectId: a.subjectId };
    expect(await mock.listSince({ ...stranger, afterSeq: 0, limit: 50 })).toEqual(await real.listSince({ ...stranger, afterSeq: 0, limit: 50 }));
    expect(await mock.countsBySubject(stranger)).toEqual(await real.countsBySubject(stranger));
  });

  it("the composer mock and the real composer fail and skip in the same way (CCR-B6-1)", async () => {
    const a = await b.learnerWithConfirmedSample("cf-c", "cfc@example.com");
    const real = b.ports.require("assessmentComposer");
    const [x, y, z] = a.conceptIds;
    const call = (c: { compose: (i: never) => Promise<unknown> }, conceptIds: string[], kind = "retention_check") => c.compose({ userId: a.id, subjectId: a.subjectId, conceptIds, kind } as never).then((r) => ({ ok: r as { skipped: unknown[]; kind: string; questionCount: number } }), (e) => ({ err: { code: e.code, details: e.details } }));

    // 1. nothing confirmed: both fail with concept_not_confirmed and list every concept
    await h.pool.query("update concepts set review_status='proposed' where id = any($1)", [[x, y]]);
    const m1 = await call(new MockAssessmentComposer({ unconfirmed: [x, y] }), [x, y]);
    const r1 = await call(real, [x, y]);
    expect(r1).toEqual(m1);
    expect((r1 as { err: { code: string } }).err.code).toBe("validation_failed");
    // 2. confirmed but no usable material: both fail with no_validated_questions
    await h.pool.query("update concepts set review_status='confirmed' where id = any($1)", [[x, y]]);
    await h.pool.query("update graph_evidence set quote='Too short.' where concept_id = any($1)", [[x, y]]);
    const m2 = await call(new MockAssessmentComposer({ uncovered: [x, y] }), [x, y]);
    const r2 = await call(real, [x, y]);
    expect(r2).toEqual(m2);
    // 3. a mix of unconfirmed and uncovered and nothing askable: no_validated_questions in both
    await h.pool.query("update concepts set review_status='proposed' where id=$1", [x]);
    const m3 = await call(new MockAssessmentComposer({ unconfirmed: [x], uncovered: [y] }), [x, y]);
    const r3 = await call(real, [x, y]);
    expect((r3 as { err: { details: { reason: string } } }).err.details.reason).toBe("no_validated_questions");
    expect(r3).toEqual(m3);
    // 4. one concept can be asked: both return, list the same skipped concepts, and the same kind
    const m4 = await call(new MockAssessmentComposer({ unconfirmed: [x], uncovered: [y] }), [x, y, z], "follow_up");
    const r4 = await call(real, [x, y, z], "follow_up");
    const pick = (r: typeof m4) => ({ skipped: [...(r as { ok: { skipped: Array<{ conceptId: string }> } }).ok.skipped].sort((p, q) => p.conceptId.localeCompare(q.conceptId)), kind: (r as { ok: { kind: string } }).ok.kind, asked: (r as { ok: { questionCount: number } }).ok.questionCount > 0 });
    expect(pick(r4)).toEqual(pick(m4));
    expect(pick(r4).kind).toBe("follow_up");
    // 5. invalid input is refused by both (the same frozen schema)
    for (const bad of [[], new Array(41).fill(z)]) {
      const mr = await call(new MockAssessmentComposer(), bad);
      const rr = await call(real, bad);
      expect("err" in mr && "err" in rr).toBe(true);
    }
  });
});
