import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { evidenceListQuerySchema, type AssessmentEvidence, type EvidenceCount, type EvidenceListQuery } from "../../../contracts/learning/evidence";
import type { Db } from "../../db/client";
import { assessmentEvidence } from "../../db/schema";
import type { EvidenceReader } from "../../ports/ports";

type Row = typeof assessmentEvidence.$inferSelect;

/** One database row as the frozen contract (src/contracts/learning/evidence.ts). Numerics come back as strings from PostgreSQL and are converted here. */
export function toEvidence(r: Row): AssessmentEvidence {
  return {
    id: r.id, seq: Number(r.seq), userId: r.userId, subjectId: r.subjectId, conceptId: r.conceptId, attemptId: r.attemptId, assessmentId: r.assessmentId, answerId: r.answerId, questionId: r.questionId, questionVersionId: r.questionVersionId,
    observation: r.observation as AssessmentEvidence["observation"], score: Number(r.score), format: r.format as AssessmentEvidence["format"], gradingMethod: r.gradingMethod as AssessmentEvidence["gradingMethod"], gradingConfidence: Number(r.gradingConfidence),
    difficulty: r.difficulty as AssessmentEvidence["difficulty"], presentationNumber: r.presentationNumber, context: r.context as AssessmentEvidence["context"], response: r.response as AssessmentEvidence["response"],
    provenance: { origin: r.origin as AssessmentEvidence["provenance"]["origin"], sourceGrounded: r.sourceGrounded, generatorVersion: r.generatorVersion },
    observedAt: r.observedAt.toISOString(), exclusion: r.excludedReason && r.excludedAt ? { reason: r.excludedReason as "question_flagged" | "question_invalid", at: r.excludedAt.toISOString() } : null,
  };
}

/**
 * THE EvidenceReader PORT PROVIDER (B6 -> B7, B9). Reads only. Every query filters by user and subject, so it can never return another
 * learner's evidence. Input is validated with the frozen zod schema. Excluded evidence is hidden unless the caller asks for it.
 */
export class AssessmentEvidenceReader implements EvidenceReader {
  constructor(private readonly db: Db) {}

  async listForConcepts(query: EvidenceListQuery): Promise<AssessmentEvidence[]> {
    const q = evidenceListQuerySchema.parse(query);
    const rows = await this.db
      .select()
      .from(assessmentEvidence)
      .where(and(eq(assessmentEvidence.userId, q.userId), eq(assessmentEvidence.subjectId, q.subjectId), inArray(assessmentEvidence.conceptId, q.conceptIds), q.includeExcluded ? undefined : isNull(assessmentEvidence.excludedReason)))
      .orderBy(desc(assessmentEvidence.seq))
      .limit(q.limit);
    return rows.reverse().map(toEvidence);
  }

  async listSince(q: { userId: string; subjectId: string; afterSeq: number; limit: number; includeExcluded?: boolean }): Promise<{ items: AssessmentEvidence[]; nextCursor: number | null }> {
    const limit = Math.min(Math.max(Math.trunc(q.limit) || 1, 1), 2000);
    const rows = await this.db
      .select()
      .from(assessmentEvidence)
      .where(and(eq(assessmentEvidence.userId, q.userId), eq(assessmentEvidence.subjectId, q.subjectId), gt(assessmentEvidence.seq, Math.max(0, Math.trunc(q.afterSeq) || 0)), q.includeExcluded ? undefined : isNull(assessmentEvidence.excludedReason)))
      .orderBy(asc(assessmentEvidence.seq))
      .limit(limit);
    const items = rows.map(toEvidence);
    return { items, nextCursor: items.length ? items[items.length - 1].seq : null };
  }

  async countsBySubject(q: { userId: string; subjectId: string }): Promise<EvidenceCount[]> {
    const rows = await this.db
      .select({ conceptId: assessmentEvidence.conceptId, observed: sql<number>`count(*)::int`, distinctQuestions: sql<number>`count(distinct ${assessmentEvidence.questionId})::int`, sittings: sql<number>`count(distinct ${assessmentEvidence.attemptId})::int`, last: sql<Date>`max(${assessmentEvidence.observedAt})` })
      .from(assessmentEvidence)
      .where(and(eq(assessmentEvidence.userId, q.userId), eq(assessmentEvidence.subjectId, q.subjectId), isNull(assessmentEvidence.excludedReason)))
      .groupBy(assessmentEvidence.conceptId)
      .orderBy(asc(assessmentEvidence.conceptId));
    return rows.map((r) => ({ conceptId: r.conceptId, observed: r.observed, distinctQuestions: r.distinctQuestions, sittings: r.sittings, lastObservedAt: r.last ? new Date(r.last).toISOString() : null }));
  }
}
