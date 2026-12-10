import { describe, expect, it } from "vitest";
import { assessmentEvidenceSchema, type AssessmentEvidence } from "../../../src/contracts/learning/evidence";
import type { EvidenceReader } from "../../../src/server/ports/ports";
import { EvidenceBuilder, FX } from "../../../src/testing/learning";

/**
 * EVIDENCE READER CONFORMANCE (B7 handoff section 6). B7 derives states only from what an EvidenceReader returns, so any provider
 * (the labelled mock today, B6's real reader after integration) must behave the same way on the points B7 relies on.
 *
 * HOW THE INTEGRATION OWNER USES IT: call `describeEvidenceReaderConformance("B6 real reader", async (items) => <a reader over a
 * database that contains exactly these evidence rows for FX.userA / FX.subject>)`. Every expectation below is a contract statement,
 * not a statement about the mock.
 */
export type MakeReader = (items: AssessmentEvidence[]) => Promise<EvidenceReader>;

export function sampleEvidence(): AssessmentEvidence[] {
  const b = new EvidenceBuilder();
  const C = FX.concept;
  return [...b.run(C.primaryKey, 1, 2), b.one({ conceptId: C.join, sitting: 1, ok: false }), ...b.run(C.primaryKey, 2, 2), b.one({ conceptId: C.join, sitting: 2, ok: true, excluded: true })];
}

export function describeEvidenceReaderConformance(name: string, make: MakeReader) {
  const q = { userId: FX.userA, subjectId: FX.subject };
  const all = Object.values(FX.concept);
  describe(`EvidenceReader conformance: ${name}`, () => {
    it("every row it returns satisfies assessmentEvidenceSchema (contract 1.0.0)", async () => {
      const r = await make(sampleEvidence());
      const rows = await r.listForConcepts({ ...q, conceptIds: all, limit: 500 });
      expect(rows.length).toBeGreaterThan(0);
      for (const e of rows) expect(assessmentEvidenceSchema.safeParse(e).success).toBe(true);
    });
    it("returns rows oldest first by seq, and the newest `limit` rows when there are more", async () => {
      const ev = sampleEvidence();
      const r = await make(ev);
      const rows = await r.listForConcepts({ ...q, conceptIds: [FX.concept.primaryKey], limit: 500 });
      expect(rows.map((e) => e.seq)).toEqual([...rows.map((e) => e.seq)].sort((a, b) => a - b));
      const tail = await r.listForConcepts({ ...q, conceptIds: [FX.concept.primaryKey], limit: 2 });
      expect(tail.map((e) => e.id)).toEqual(rows.slice(-2).map((e) => e.id));
    });
    it("hides excluded evidence unless asked, and still counts only what is not excluded", async () => {
      const r = await make(sampleEvidence());
      const visible = await r.listForConcepts({ ...q, conceptIds: [FX.concept.join], limit: 500 });
      expect(visible).toHaveLength(1);
      const withExcluded = await r.listForConcepts({ ...q, conceptIds: [FX.concept.join], limit: 500, includeExcluded: true });
      expect(withExcluded).toHaveLength(2);
      const counts = await r.countsBySubject(q);
      expect(counts.find((c) => c.conceptId === FX.concept.join)?.observed).toBe(1);
    });
    it("counts agree with the rows: B7's reconcile depends on it", async () => {
      const r = await make(sampleEvidence());
      for (const c of await r.countsBySubject(q)) expect((await r.listForConcepts({ ...q, conceptIds: [c.conceptId], limit: 500 })).length).toBe(c.observed);
    });
    it("a different learner, or a different subject, sees nothing", async () => {
      const r = await make(sampleEvidence());
      expect(await r.listForConcepts({ userId: FX.userB, subjectId: FX.subject, conceptIds: all, limit: 500 })).toEqual([]);
      expect(await r.listForConcepts({ userId: FX.userA, subjectId: FX.subjectB, conceptIds: all, limit: 500 })).toEqual([]);
      expect(await r.countsBySubject({ userId: FX.userB, subjectId: FX.subject })).toEqual([]);
    });
    it("listSince returns only newer rows, oldest first", async () => {
      const r = await make(sampleEvidence());
      const rows = await r.listForConcepts({ ...q, conceptIds: all, limit: 500 });
      const mid = rows[1].seq;
      const { items: later } = await r.listSince({ ...q, afterSeq: mid, limit: 500 });
      expect(later.every((e) => e.seq > mid)).toBe(true);
      expect(later.map((e) => e.seq)).toEqual([...later.map((e) => e.seq)].sort((a, b) => a - b));
    });
  });
}
