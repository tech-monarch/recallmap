import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { revisionStatus, reviewOutcomes, reviewSessions, subjects } from "../../db/schema";
import type { Q, Tx } from "../graph/repository";
import type { ScheduleState } from "./schedule";
import type { Enrolment, PausedReason, SessionStatus } from "./types";

export type RevisionRow = typeof revisionStatus.$inferSelect;
export type SessionRow = typeof reviewSessions.$inferSelect;
export type OutcomeRow = typeof reviewOutcomes.$inferSelect;

/** What a row looks like to the pure schedule functions. */
export const scheduleOf = (r: RevisionRow): ScheduleState => ({ status: r.status as ScheduleState["status"], rung: r.rung, intervalDays: r.intervalDays, dueAt: r.dueAt, forceDue: r.forceDue, lastReviewedAt: r.lastReviewedAt, lapses: r.lapses });

export type RowWrite = ScheduleState & { userId: string; subjectId: string; conceptId: string; conceptName: string; enrolment: Enrolment; pausedReason: PausedReason | null; policyVersion: number };

/**
 * B9's persistence. EVERY function takes the learner's id and filters by it: there is no query that reads or writes a row by its own id
 * alone, so a foreign id behaves exactly like an unknown one. Transactions are passed in (`Q`) by the engine, which owns atomicity.
 */
export class RetentionRepository {
  constructor(readonly db: Db) {}

  async subjectOwned(q: Q, userId: string, subjectId: string): Promise<boolean> {
    const [s] = await q.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))).limit(1);
    return Boolean(s);
  }

  /** One writer per subject at a time (sync, opt in and out, completion), held until the transaction ends. */
  async lockSubject(tx: Tx, subjectId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`retention:${subjectId}`}, 0))`);
  }

  // ---- schedule rows ----
  listRows(q: Q, userId: string, subjectId: string): Promise<RevisionRow[]> {
    return q.select().from(revisionStatus).where(and(eq(revisionStatus.userId, userId), eq(revisionStatus.subjectId, subjectId))).orderBy(asc(revisionStatus.dueAt), asc(revisionStatus.conceptName));
  }

  async getRow(q: Q, userId: string, conceptId: string): Promise<RevisionRow | null> {
    const [r] = await q.select().from(revisionStatus).where(and(eq(revisionStatus.userId, userId), eq(revisionStatus.conceptId, conceptId))).limit(1);
    return r ?? null;
  }

  /** Scheduled rows that can be due at `now` (forced, or past their date), optionally for one subject. The derivation in schedule.ts is the authority. */
  dueCandidates(q: Q, userId: string, subjectId: string | undefined, now: Date): Promise<RevisionRow[]> {
    const own = subjectId ? and(eq(revisionStatus.userId, userId), eq(revisionStatus.subjectId, subjectId)) : eq(revisionStatus.userId, userId);
    return q.select().from(revisionStatus).where(and(own, eq(revisionStatus.status, "scheduled"), sql`(${revisionStatus.forceDue} or ${revisionStatus.dueAt} <= ${now.toISOString()}::timestamptz)`));
  }

  async rowsByConcepts(q: Q, userId: string, conceptIds: string[]): Promise<RevisionRow[]> {
    if (conceptIds.length === 0) return [];
    return q.select().from(revisionStatus).where(and(eq(revisionStatus.userId, userId), inArray(revisionStatus.conceptId, conceptIds)));
  }

  /** Insert or replace the whole schedule of one concept. */
  async writeRow(q: Q, w: RowWrite): Promise<RevisionRow> {
    const values = { userId: w.userId, subjectId: w.subjectId, conceptId: w.conceptId, conceptName: w.conceptName, status: w.status, enrolment: w.enrolment, rung: w.rung, intervalDays: w.intervalDays, dueAt: w.dueAt, forceDue: w.forceDue, pausedReason: w.pausedReason, lastReviewedAt: w.lastReviewedAt, lapses: w.lapses, policyVersion: w.policyVersion };
    const [r] = await q
      .insert(revisionStatus)
      .values(values)
      .onConflictDoUpdate({ target: [revisionStatus.userId, revisionStatus.conceptId], set: { ...values, updatedAt: sql`now()` } })
      .returning();
    return r;
  }

  async renameRow(q: Q, userId: string, conceptId: string, name: string): Promise<void> {
    await q.update(revisionStatus).set({ conceptName: name }).where(and(eq(revisionStatus.userId, userId), eq(revisionStatus.conceptId, conceptId)));
  }

  async setForceDue(q: Q, userId: string, conceptId: string): Promise<void> {
    await q.update(revisionStatus).set({ forceDue: true, updatedAt: sql`now()` }).where(and(eq(revisionStatus.userId, userId), eq(revisionStatus.conceptId, conceptId), eq(revisionStatus.status, "scheduled")));
  }

  async deleteRow(q: Q, userId: string, conceptId: string): Promise<void> {
    await q.delete(revisionStatus).where(and(eq(revisionStatus.userId, userId), eq(revisionStatus.conceptId, conceptId)));
  }

  // ---- sessions ----
  async insertSession(q: Q, s: { id: string; userId: string; subjectId: string; assessmentId: string; attemptId: string; conceptIds: string[] }): Promise<SessionRow> {
    const [r] = await q.insert(reviewSessions).values({ id: s.id, userId: s.userId, subjectId: s.subjectId, assessmentId: s.assessmentId, attemptId: s.attemptId, conceptIds: s.conceptIds, status: "open" }).returning();
    return r;
  }

  async getSession(q: Q, userId: string, sessionId: string, o: { forUpdate?: boolean } = {}): Promise<SessionRow | null> {
    const base = q.select().from(reviewSessions).where(and(eq(reviewSessions.userId, userId), eq(reviewSessions.id, sessionId))).limit(1);
    const [r] = o.forUpdate ? await base.for("update") : await base;
    return r ?? null;
  }

  async findOpenByAssessment(q: Q, userId: string, assessmentId: string): Promise<SessionRow | null> {
    const [r] = await q.select().from(reviewSessions).where(and(eq(reviewSessions.userId, userId), eq(reviewSessions.assessmentId, assessmentId), eq(reviewSessions.status, "open"))).limit(1);
    return r ?? null;
  }

  async listSessions(q: Q, userId: string, subjectId: string, statuses: SessionStatus[], limit: number): Promise<SessionRow[]> {
    return q.select().from(reviewSessions).where(and(eq(reviewSessions.userId, userId), eq(reviewSessions.subjectId, subjectId), inArray(reviewSessions.status, statuses))).orderBy(desc(reviewSessions.createdAt)).limit(limit);
  }

  async listOpenSessions(q: Q, userId: string, subjectId?: string): Promise<SessionRow[]> {
    const where = subjectId ? and(eq(reviewSessions.userId, userId), eq(reviewSessions.subjectId, subjectId), eq(reviewSessions.status, "open")) : and(eq(reviewSessions.userId, userId), eq(reviewSessions.status, "open"));
    return q.select().from(reviewSessions).where(where).orderBy(asc(reviewSessions.createdAt));
  }

  async markCompleted(q: Q, userId: string, sessionId: string, at: Date): Promise<void> {
    await q.update(reviewSessions).set({ status: "completed", completedAt: at }).where(and(eq(reviewSessions.userId, userId), eq(reviewSessions.id, sessionId), eq(reviewSessions.status, "open")));
  }

  async markClosed(q: Q, userId: string, sessionId: string): Promise<void> {
    await q.update(reviewSessions).set({ status: "closed" }).where(and(eq(reviewSessions.userId, userId), eq(reviewSessions.id, sessionId), eq(reviewSessions.status, "open")));
  }

  // ---- outcomes ----
  async insertOutcome(q: Q, o: Omit<OutcomeRow, "id" | "createdAt">): Promise<void> {
    await q.insert(reviewOutcomes).values(o).onConflictDoNothing({ target: [reviewOutcomes.sessionId, reviewOutcomes.conceptId] });
  }

  async outcomesForSessions(q: Q, userId: string, sessionIds: string[]): Promise<OutcomeRow[]> {
    if (sessionIds.length === 0) return [];
    return q.select().from(reviewOutcomes).where(and(eq(reviewOutcomes.userId, userId), inArray(reviewOutcomes.sessionId, sessionIds))).orderBy(asc(reviewOutcomes.createdAt), asc(reviewOutcomes.conceptId));
  }

  /** The newest outcome of each concept in the subject, for "how it went last time". */
  async latestOutcomes(q: Q, userId: string, subjectId: string): Promise<Map<string, OutcomeRow["outcome"]>> {
    const rows = await q
      .selectDistinctOn([reviewOutcomes.conceptId], { conceptId: reviewOutcomes.conceptId, outcome: reviewOutcomes.outcome })
      .from(reviewOutcomes)
      .where(and(eq(reviewOutcomes.userId, userId), eq(reviewOutcomes.subjectId, subjectId)))
      .orderBy(reviewOutcomes.conceptId, desc(reviewOutcomes.createdAt));
    return new Map(rows.map((r) => [r.conceptId, r.outcome]));
  }
}
