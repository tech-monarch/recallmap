// INTEGRATION OWNER TEST (written 2026-12-08, NOT YET EXECUTED: the authoring sandbox had no PostgreSQL and no registry access).
// Runs B7's EvidenceReader conformance suite against B6's REAL provider (AssessmentEvidenceReader) on a real PostgreSQL database,
// as integration handoff section 12 and the integration assignment 6.8 require. The mock was already shown to satisfy the same suite.
import { afterAll, beforeAll, describe } from "vitest";
import type { DbHandle } from "../../../src/server/db/client";
import type { AssessmentEvidence } from "../../../src/contracts/learning/evidence";
import { AssessmentEvidenceReader } from "../../../src/server/modules/assessment/evidence-reader";
import { describeEvidenceReaderConformance } from "../learner-intelligence/conformance";
import { hasDb, resetAndMigrate } from "./helpers";

let h: DbHandle;

/**
 * Seeds exactly these evidence rows. The suite needs fixed learner, subject and concept ids and an exact `seq`, so rows are inserted
 * with raw SQL under `session_replication_role = replica` on a dedicated connection. That bypasses ONLY the foreign keys to the
 * attempt, assessment, answer and subject rows (this suite reads evidence and nothing else); every CHECK constraint still applies, so
 * each row must still be valid evidence. It needs a database role allowed to set that parameter (a superuser: the usual local test role).
 */
async function seed(items: AssessmentEvidence[]): Promise<void> {
  const c = await h.pool.connect();
  try {
    await c.query("set session_replication_role = replica");
    await c.query("truncate assessment_evidence");
    for (const e of items) {
      await c.query(
        `insert into assessment_evidence
           (id, seq, user_id, subject_id, concept_id, concept_name, attempt_id, assessment_id, answer_id, question_id, question_version_id,
            observation, score, format, grading_method, grading_confidence, difficulty, presentation_number, context, response,
            origin, source_grounded, generator_version, observed_at, excluded_reason, excluded_at)
         overriding system value
         values ($1,$2,$3,$4,$5,'Concept',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23,$24,$25)`,
        [e.id, e.seq, e.userId, e.subjectId, e.conceptId, e.attemptId, e.assessmentId, e.answerId, e.questionId, e.questionVersionId,
         e.observation, e.score, e.format, e.gradingMethod, e.gradingConfidence, e.difficulty, e.presentationNumber, e.context, JSON.stringify(e.response),
         e.provenance.origin, e.provenance.sourceGrounded, e.provenance.generatorVersion, e.observedAt, e.exclusion?.reason ?? null, e.exclusion?.at ?? null],
      );
    }
  } finally {
    await c.query("set session_replication_role = default").catch(() => undefined);
    c.release();
  }
}

if (hasDb) {
  beforeAll(async () => { h = await resetAndMigrate(); });
  afterAll(async () => void (await h?.close()));
  describeEvidenceReaderConformance("B6 real reader (AssessmentEvidenceReader, real PostgreSQL)", async (items) => {
    await seed(items);
    return new AssessmentEvidenceReader(h.db);
  });
} else {
  describe.skip("EvidenceReader conformance: B6 real reader (needs TEST_DATABASE_URL)", () => undefined);
}
