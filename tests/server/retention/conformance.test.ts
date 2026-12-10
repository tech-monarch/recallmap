import { describe, expect, it } from "vitest";
import { assessmentEvidenceSchema, revisionStatusRowSchema } from "../../../src/contracts/learning";
import { composeAssessmentInputSchema } from "../../../src/server/ports/ports";
import { FX, MockAssessmentComposer, MockEvidenceProvider, retentionScenario } from "../../../src/testing/learning";
import { DEFAULT_POLICY } from "../../../src/server/modules/retention/policy";
import { outcomesForSession } from "../../../src/server/modules/retention/outcomes";
import { deriveStatus, startSchedule } from "../../../src/server/modules/retention/schedule";

/**
 * CONFORMANCE: B9 is developed against mocks; these tests pin what the mocks promise so the real providers can be swapped in with no change.
 * The integration owner re-runs `outcomesForSession` and the compose assertions with B6's real EvidenceReader and AssessmentComposer on the
 * same data (INTEGRATION section "Conformance") and expects the SAME outcomes.
 */
describe("the mocks B9 relies on still satisfy the contracts the real providers satisfy", () => {
  it("the evidence mock serves retention_check evidence that is valid under assessmentEvidenceSchema", async () => {
    const r = retentionScenario();
    const p = new MockEvidenceProvider(r.all);
    const rows = await p.listForConcepts({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.primaryKey, FX.concept.join] });
    expect(rows).toHaveLength(6);
    for (const e of rows) {
      expect(assessmentEvidenceSchema.safeParse(e).success).toBe(true);
      expect(e.context).toBe("retention_check");
    }
  });

  it("the composer mock accepts exactly what B9 sends and returns ids B9 can store", async () => {
    const c = new MockAssessmentComposer({ uncovered: [FX.concept.join] });
    const input = { userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.primaryKey, FX.concept.join], kind: "retention_check" as const, size: 8, origin: { type: "review_session" as const, id: FX.deleted } };
    expect(composeAssessmentInputSchema.safeParse(input).success).toBe(true);
    const res = await c.compose(input);
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0].kind).toBe("retention_check");
    expect(c.calls[0].origin).toEqual({ type: "review_session", id: FX.deleted });
    expect(res.skipped).toEqual([{ conceptId: FX.concept.join, reason: "no_validated_questions" }]);
    expect(res.assessmentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.attemptId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("B9's own output rows satisfy the frozen revisionStatusRowSchema (what B7 and B8 will read)", () => {
    const now = new Date("2026-12-10T09:00:00Z");
    const s = startSchedule({ lapses: 0, lastReviewedAt: null }, now, DEFAULT_POLICY);
    for (const at of [now, new Date(now.getTime() + 3 * 86_400_000)]) expect(revisionStatusRowSchema.safeParse(deriveStatus({ ...s, subjectId: FX.subject, conceptId: FX.concept.join }, at)).success).toBe(true);
  });

  it("the engine's outcome rule gives the documented result on the shared retention scenario (recalled Primary key, forgot Join)", () => {
    const r = retentionScenario();
    const first = r.all[0];
    const out = outcomesForSession(r.all, { assessmentId: first.assessmentId, attemptId: first.attemptId, conceptIds: [FX.concept.primaryKey, FX.concept.join] }, DEFAULT_POLICY);
    expect(out.map((o) => [o.conceptId, o.outcome, o.meanScore, o.evidenceCount])).toEqual([[FX.concept.primaryKey, "recalled", 1, 3], [FX.concept.join, "forgot", 0, 3]]);
  });
});
