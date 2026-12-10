import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { AttemptSummary } from "../../../contracts/assessment";
import type { AssessmentKind } from "../../../contracts/learning/common";
import type { Db } from "../../db/client";
import { assessmentAnswers, assessmentAttempts, assessmentEvidence, assessmentItems, assessmentQuestionSources, assessmentQuestions, assessmentQuestionVersions, assessments, conceptAliases, graphEvidence, materials, subjects } from "../../db/schema";
import type { Tx } from "../graph/repository";
import type { QuestionCandidate, SourcePassage } from "./generator";
import type { AnswerKey, ClientResponse, McOption, VersionContent } from "./question-types";
import type { RejectCode } from "./validate";

export type Q = Db | Tx;
export type QuestionRow = typeof assessmentQuestions.$inferSelect;
export type VersionRow = typeof assessmentQuestionVersions.$inferSelect;
export type SourceRow = typeof assessmentQuestionSources.$inferSelect;
export type AssessmentRow = typeof assessments.$inferSelect;
export type AttemptRow = typeof assessmentAttempts.$inferSelect;
export type AnswerRow = typeof assessmentAnswers.$inferSelect;

export const contentOfVersion = (v: VersionRow): VersionContent => ({ format: v.format as VersionContent["format"], difficulty: v.difficulty as VersionContent["difficulty"], prompt: v.prompt, options: (v.options as McOption[] | null) ?? null, answerKey: v.answerKey as AnswerKey, explanation: v.explanation });

/** A question that can be offered: validated, its current version live, with how often this learner has already answered it. */
export type ServableQuestion = { question: QuestionRow; version: VersionRow; seenCount: number; lastSeenAt: Date | null };
export type AttemptContextRow = { answer: AnswerRow; version: VersionRow; question: QuestionRow; conceptId: string };

/** The cursor of every list: opaque, and only ever decoded here. */
export const encodeCursor = (t: Date, id: string): string => Buffer.from(JSON.stringify({ t: t.toISOString(), id })).toString("base64url");
export function decodeCursor(c: string | undefined): { t: Date; id: string } | null {
  if (!c) return null;
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as { t?: string; id?: string };
    const t = new Date(v.t ?? "");
    return Number.isNaN(t.getTime()) || !v.id || !/^[0-9a-f-]{36}$/i.test(v.id) ? null : { t, id: v.id };
  } catch {
    return null;
  }
}

/**
 * Persistence for the assessment engine. EVERY function takes the user id and filters by it: there is no unscoped read or write of
 * learner data (a mutation check proves a test notices if one is removed). Functions take `q`, the database or an open transaction.
 */
export class AssessmentRepository {
  constructor(readonly db: Db) {}

  // ---- subjects, materials and the graph (read only) --------------------------------------------------------------------------------

  async subjectOwned(q: Q, userId: string, subjectId: string): Promise<boolean> {
    const [r] = await q.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, subjectId))).limit(1);
    return Boolean(r);
  }

  async readyMaterialCount(q: Q, userId: string, subjectId: string): Promise<number> {
    const [r] = await q.select({ n: sql<number>`count(*)::int` }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId), eq(materials.status, "ready")));
    return r?.n ?? 0;
  }

  async aliasesOf(q: Q, userId: string, subjectId: string, conceptIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!conceptIds.length) return out;
    const rows = await q.select({ conceptId: conceptAliases.conceptId, alias: conceptAliases.alias }).from(conceptAliases).where(and(eq(conceptAliases.userId, userId), eq(conceptAliases.subjectId, subjectId), inArray(conceptAliases.conceptId, conceptIds))).orderBy(asc(conceptAliases.alias));
    for (const r of rows) out.set(r.conceptId, [...(out.get(r.conceptId) ?? []), r.alias]);
    return out;
  }

  /** Verified graph passages per concept (at most `perConcept`), each re-checked against the material's text now (never trust offsets alone). */
  async passagesOf(q: Q, userId: string, subjectId: string, conceptIds: string[], perConcept = 2): Promise<Map<string, SourcePassage[]>> {
    const out = new Map<string, SourcePassage[]>();
    if (!conceptIds.length) return out;
    const rows = await q
      .select({ conceptId: graphEvidence.conceptId, materialId: graphEvidence.materialId, chunkId: graphEvidence.chunkId, title: graphEvidence.materialTitle, heading: graphEvidence.sectionHeading, page: graphEvidence.page, quote: graphEvidence.quote, start: graphEvidence.charStart, end: graphEvidence.charEnd })
      .from(graphEvidence)
      .innerJoin(materials, and(eq(materials.id, graphEvidence.materialId), eq(materials.userId, graphEvidence.userId)))
      .where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.subjectId, subjectId), inArray(graphEvidence.conceptId, conceptIds), eq(graphEvidence.state, "verified"), eq(materials.status, "ready")))
      .orderBy(graphEvidence.createdAt, graphEvidence.id);
    const taken = new Map<string, number>();
    const cands = rows.filter((r) => {
      if (!r.conceptId || !r.materialId || !r.quote || r.start === null || r.end === null) return false;
      const n = taken.get(r.conceptId) ?? 0;
      if (n >= perConcept) return false;
      taken.set(r.conceptId, n + 1);
      return true;
    });
    const ok = await this.quotesExist(q, userId, cands.map((r) => ({ materialId: r.materialId!, quote: r.quote! })));
    cands.forEach((r, i) => {
      if (!ok[i]) return;
      out.set(r.conceptId!, [...(out.get(r.conceptId!) ?? []), { materialId: r.materialId!, chunkId: r.chunkId, materialTitle: r.title, sectionHeading: r.heading, page: r.page, quote: r.quote!, charStart: r.start!, charEnd: r.end! }]);
    });
    return out;
  }

  /** For each item: is `quote` in that material's current text? One query, compared in the database. A foreign learner's material never matches. */
  async quotesExist(q: Q, userId: string, items: Array<{ materialId: string; quote: string }>): Promise<boolean[]> {
    if (!items.length) return [];
    const payload = JSON.stringify(items.map((it, idx) => ({ idx, mid: it.materialId, q: it.quote })));
    const rows = await q.execute(sql`
      select i.idx, strpos(mt.text, i.q) > 0 as ok
      from jsonb_to_recordset(${payload}::jsonb) as i(idx int, mid uuid, q text)
      join material_texts mt on mt.material_id = i.mid and mt.user_id = ${userId}
    `);
    const ok = new Array<boolean>(items.length).fill(false);
    for (const r of rows.rows as Array<{ idx: number; ok: boolean }>) ok[Number(r.idx)] = r.ok === true;
    return ok;
  }

  // ---- locks --------------------------------------------------------------------------------------------------------------------------

  /** Two requests generating for the same learner and subject do not race. Held until the transaction ends. */
  async lockGeneration(tx: Tx, userId: string, subjectId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`b6gen:${userId}:${subjectId}`}, 0))`);
  }
  /**
   * Evidence ordering. `seq` is assigned at insert, but two transactions can commit in the opposite order, and a consumer reading
   * "seq greater than my cursor" would then skip the one that committed late. Every transaction that inserts evidence for a learner and
   * subject takes this lock first and holds it until commit, so for one learner and subject the order of seq IS the order of commit.
   */
  async lockEvidenceStream(tx: Tx, userId: string, subjectId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`b6ev:${userId}:${subjectId}`}, 0))`);
  }

  // ---- questions ----------------------------------------------------------------------------------------------------------------------

  async existingDedupeKeys(q: Q, userId: string, subjectId: string, keys: string[]): Promise<Set<string>> {
    if (!keys.length) return new Set();
    const rows = await q.select({ k: assessmentQuestions.dedupeKey }).from(assessmentQuestions).where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.subjectId, subjectId), inArray(assessmentQuestions.dedupeKey, keys)));
    return new Set(rows.map((r) => r.k));
  }

  async insertQuestion(tx: Tx, userId: string, subjectId: string, c: QuestionCandidate, dedupeKey: string, checks: RejectCode[]): Promise<{ questionId: string; versionId: string } | null> {
    const inserted = await tx
      .insert(assessmentQuestions)
      .values({ userId, subjectId, conceptId: c.conceptId, conceptName: c.conceptName, origin: c.origin, generatorVersion: c.generatorVersion, dedupeKey })
      .onConflictDoNothing({ target: [assessmentQuestions.userId, assessmentQuestions.subjectId, assessmentQuestions.dedupeKey] })
      .returning({ id: assessmentQuestions.id });
    const questionId = inserted[0]?.id;
    if (!questionId) return null;
    const [v] = await tx.insert(assessmentQuestionVersions).values({ userId, subjectId, questionId, versionNo: 1, format: c.format, difficulty: c.difficulty, prompt: c.prompt, options: c.options, answerKey: c.answerKey, explanation: c.explanation, validation: checks }).returning({ id: assessmentQuestionVersions.id });
    for (const s of c.sources) {
      await tx.insert(assessmentQuestionSources).values({ userId, subjectId, versionId: v.id, role: s.role, materialId: s.materialId, chunkId: s.chunkId, materialTitle: s.materialTitle, sectionHeading: s.sectionHeading, page: s.page, quote: s.quote, charStart: s.charStart, charEnd: s.charEnd, state: "verified" });
    }
    return { questionId, versionId: v.id };
  }

  /** The distinct concept ids (as recorded) of the subject's validated questions. */
  async questionConceptIds(q: Q, userId: string, subjectId: string): Promise<string[]> {
    const rows = await q.selectDistinct({ c: assessmentQuestions.conceptId }).from(assessmentQuestions).where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.subjectId, subjectId), eq(assessmentQuestions.status, "validated")));
    return rows.map((r) => r.c);
  }

  async retireQuestions(q: Q, userId: string, ids: string[], reason: NonNullable<QuestionRow["retiredReason"]>): Promise<number> {
    if (!ids.length) return 0;
    const rows = await q.update(assessmentQuestions).set({ status: "retired", retiredReason: reason, retiredAt: sql`now()`, updatedAt: sql`now()` }).where(and(eq(assessmentQuestions.userId, userId), inArray(assessmentQuestions.id, ids), eq(assessmentQuestions.status, "validated"))).returning({ id: assessmentQuestions.id });
    return rows.length;
  }

  /** Validated questions with a live current version for these recorded concept ids, with this learner's history of each. */
  async servable(q: Q, userId: string, subjectId: string, recordedConceptIds: string[]): Promise<ServableQuestion[]> {
    if (!recordedConceptIds.length) return [];
    const rows = await q
      .select({ question: assessmentQuestions, version: assessmentQuestionVersions })
      .from(assessmentQuestions)
      .innerJoin(assessmentQuestionVersions, and(eq(assessmentQuestionVersions.questionId, assessmentQuestions.id), eq(assessmentQuestionVersions.userId, assessmentQuestions.userId), eq(assessmentQuestionVersions.versionNo, assessmentQuestions.currentVersionNo)))
      .where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.subjectId, subjectId), eq(assessmentQuestions.status, "validated"), eq(assessmentQuestionVersions.contentState, "live"), inArray(assessmentQuestions.conceptId, recordedConceptIds)))
      .orderBy(asc(assessmentQuestions.createdAt), asc(assessmentQuestions.id));
    if (!rows.length) return [];
    const seen = await q
      .select({ questionId: assessmentAnswers.questionId, n: sql<number>`count(*)::int`, last: sql<Date | null>`max(${assessmentAnswers.gradedAt})` })
      .from(assessmentAnswers)
      .where(and(eq(assessmentAnswers.userId, userId), eq(assessmentAnswers.subjectId, subjectId), eq(assessmentAnswers.status, "graded"), inArray(assessmentAnswers.questionId, rows.map((r) => r.question.id))))
      .groupBy(assessmentAnswers.questionId);
    const by = new Map(seen.map((s) => [s.questionId, s]));
    return rows.map((r) => ({ ...r, seenCount: by.get(r.question.id)?.n ?? 0, lastSeenAt: by.get(r.question.id)?.last ? new Date(by.get(r.question.id)!.last as Date) : null }));
  }

  async sourcesOf(q: Q, userId: string, versionIds: string[]): Promise<SourceRow[]> {
    if (!versionIds.length) return [];
    return q.select().from(assessmentQuestionSources).where(and(eq(assessmentQuestionSources.userId, userId), inArray(assessmentQuestionSources.versionId, versionIds))).orderBy(asc(assessmentQuestionSources.role));
  }

  /** Which of these versions still have at least one verified source whose quote is in the material now? */
  async groundedVersions(q: Q, userId: string, versionIds: string[]): Promise<Set<string>> {
    const sources = (await this.sourcesOf(q, userId, versionIds)).filter((s) => s.state === "verified" && s.materialId && s.quote);
    const ok = await this.quotesExist(q, userId, sources.map((s) => ({ materialId: s.materialId!, quote: s.quote! })));
    return new Set(sources.filter((_, i) => ok[i]).map((s) => s.versionId));
  }

  async questionById(q: Q, userId: string, id: string): Promise<{ question: QuestionRow; version: VersionRow } | null> {
    const [r] = await q
      .select({ question: assessmentQuestions, version: assessmentQuestionVersions })
      .from(assessmentQuestions)
      .innerJoin(assessmentQuestionVersions, and(eq(assessmentQuestionVersions.questionId, assessmentQuestions.id), eq(assessmentQuestionVersions.userId, assessmentQuestions.userId), eq(assessmentQuestionVersions.versionNo, assessmentQuestions.currentVersionNo)))
      .where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.id, id)))
      .limit(1);
    return r ?? null;
  }

  async listQuestions(q: Q, userId: string, subjectId: string, o: { conceptIds?: string[]; status?: "validated" | "retired"; limit: number; cursor: { t: Date; id: string } | null }): Promise<Array<{ question: QuestionRow; version: VersionRow }>> {
    const cur = o.cursor;
    return q
      .select({ question: assessmentQuestions, version: assessmentQuestionVersions })
      .from(assessmentQuestions)
      .innerJoin(assessmentQuestionVersions, and(eq(assessmentQuestionVersions.questionId, assessmentQuestions.id), eq(assessmentQuestionVersions.userId, assessmentQuestions.userId), eq(assessmentQuestionVersions.versionNo, assessmentQuestions.currentVersionNo)))
      .where(
        and(
          eq(assessmentQuestions.userId, userId),
          eq(assessmentQuestions.subjectId, subjectId),
          o.status ? eq(assessmentQuestions.status, o.status) : undefined,
          o.conceptIds ? inArray(assessmentQuestions.conceptId, o.conceptIds.length ? o.conceptIds : ["00000000-0000-0000-0000-000000000000"]) : undefined,
          cur ? or(lt(assessmentQuestions.createdAt, cur.t), and(eq(assessmentQuestions.createdAt, cur.t), lt(assessmentQuestions.id, cur.id))) : undefined,
        ),
      )
      .orderBy(desc(assessmentQuestions.createdAt), desc(assessmentQuestions.id))
      .limit(o.limit);
  }

  /** Per recorded concept id: validated question counts by format and difficulty. */
  async validatedCounts(q: Q, userId: string, subjectId: string): Promise<Array<{ conceptId: string; format: string; difficulty: string; n: number }>> {
    return q
      .select({ conceptId: assessmentQuestions.conceptId, format: assessmentQuestionVersions.format, difficulty: assessmentQuestionVersions.difficulty, n: sql<number>`count(*)::int` })
      .from(assessmentQuestions)
      .innerJoin(assessmentQuestionVersions, and(eq(assessmentQuestionVersions.questionId, assessmentQuestions.id), eq(assessmentQuestionVersions.userId, assessmentQuestions.userId), eq(assessmentQuestionVersions.versionNo, assessmentQuestions.currentVersionNo)))
      .where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.subjectId, subjectId), eq(assessmentQuestions.status, "validated"), eq(assessmentQuestionVersions.contentState, "live")))
      .groupBy(assessmentQuestions.conceptId, assessmentQuestionVersions.format, assessmentQuestionVersions.difficulty);
  }

  /** Per recorded concept id: answers recorded and sittings (excluded evidence is not counted). */
  async evidenceTotals(q: Q, userId: string, subjectId: string): Promise<Array<{ conceptId: string; answers: number; sittings: number }>> {
    return q
      .select({ conceptId: assessmentEvidence.conceptId, answers: sql<number>`count(*)::int`, sittings: sql<number>`count(distinct ${assessmentEvidence.attemptId})::int` })
      .from(assessmentEvidence)
      .where(and(eq(assessmentEvidence.userId, userId), eq(assessmentEvidence.subjectId, subjectId), sql`${assessmentEvidence.excludedReason} is null`))
      .groupBy(assessmentEvidence.conceptId);
  }

  // ---- flagging -----------------------------------------------------------------------------------------------------------------------

  /** Lock the question row for the flag transaction. */
  async lockQuestion(tx: Tx, userId: string, id: string): Promise<QuestionRow | null> {
    const rows = await tx.execute(sql`select id from assessment_questions where id = ${id} and user_id = ${userId} for update`);
    if (!rows.rows.length) return null;
    const [r] = await tx.select().from(assessmentQuestions).where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.id, id))).limit(1);
    return r ?? null;
  }

  async flagQuestion(tx: Tx, userId: string, id: string, reason: NonNullable<QuestionRow["flagReason"]>): Promise<void> {
    await tx.update(assessmentQuestions).set({ status: "retired", retiredReason: "quality_flag", flagReason: reason, retiredAt: sql`now()`, updatedAt: sql`now()` }).where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.id, id)));
  }

  /** One-way exclusion of every evidence row of a question that is not already excluded. */
  async excludeEvidenceOfQuestion(tx: Tx, userId: string, questionId: string, reason: "question_flagged" | "question_invalid"): Promise<Array<{ id: string; conceptId: string }>> {
    return tx
      .update(assessmentEvidence)
      .set({ excludedReason: reason, excludedAt: sql`now()` })
      .where(and(eq(assessmentEvidence.userId, userId), eq(assessmentEvidence.questionId, questionId), sql`${assessmentEvidence.excludedReason} is null`))
      .returning({ id: assessmentEvidence.id, conceptId: assessmentEvidence.conceptId });
  }

  // ---- assessments and attempts -------------------------------------------------------------------------------------------------------

  async insertAssessment(tx: Tx, v: { userId: string; subjectId: string; kind: AssessmentKind; originType: "learner" | "recommendation" | "review_session"; originId: string | null; title: string; size: number; concepts: Array<{ id: string; name: string }> }): Promise<string> {
    const [r] = await tx.insert(assessments).values(v).returning({ id: assessments.id });
    return r.id;
  }
  async insertItems(tx: Tx, rows: Array<{ assessmentId: string; userId: string; subjectId: string; position: number; questionId: string; questionVersionId: string; conceptId: string }>): Promise<void> {
    if (rows.length) await tx.insert(assessmentItems).values(rows);
  }
  async itemsOf(q: Q, userId: string, assessmentId: string) {
    return q.select().from(assessmentItems).where(and(eq(assessmentItems.userId, userId), eq(assessmentItems.assessmentId, assessmentId))).orderBy(asc(assessmentItems.position));
  }
  async insertAttempt(tx: Tx, v: { userId: string; subjectId: string; assessmentId: string; seed: number }): Promise<AttemptRow> {
    const [m] = await tx.select({ n: sql<number>`coalesce(max(${assessmentAttempts.attemptNo}), 0)::int` }).from(assessmentAttempts).where(and(eq(assessmentAttempts.userId, v.userId), eq(assessmentAttempts.assessmentId, v.assessmentId)));
    const [r] = await tx.insert(assessmentAttempts).values({ ...v, attemptNo: (m?.n ?? 0) + 1 }).returning();
    return r;
  }
  async insertAnswers(tx: Tx, rows: Array<{ userId: string; subjectId: string; attemptId: string; position: number; questionId: string; questionVersionId: string; optionOrder: string[] | null }>): Promise<void> {
    if (rows.length) await tx.insert(assessmentAnswers).values(rows);
  }

  async assessmentById(q: Q, userId: string, id: string): Promise<AssessmentRow | null> {
    const [r] = await q.select().from(assessments).where(and(eq(assessments.userId, userId), eq(assessments.id, id))).limit(1);
    return r ?? null;
  }
  async attemptById(q: Q, userId: string, id: string): Promise<AttemptRow | null> {
    const [r] = await q.select().from(assessmentAttempts).where(and(eq(assessmentAttempts.userId, userId), eq(assessmentAttempts.id, id))).limit(1);
    return r ?? null;
  }
  async attemptsOf(q: Q, userId: string, assessmentIds: string[]): Promise<AttemptRow[]> {
    if (!assessmentIds.length) return [];
    return q.select().from(assessmentAttempts).where(and(eq(assessmentAttempts.userId, userId), inArray(assessmentAttempts.assessmentId, assessmentIds))).orderBy(asc(assessmentAttempts.attemptNo));
  }
  async listAssessments(q: Q, userId: string, subjectId: string, o: { limit: number; cursor: { t: Date; id: string } | null }): Promise<AssessmentRow[]> {
    const cur = o.cursor;
    return q
      .select()
      .from(assessments)
      .where(and(eq(assessments.userId, userId), eq(assessments.subjectId, subjectId), cur ? or(lt(assessments.createdAt, cur.t), and(eq(assessments.createdAt, cur.t), lt(assessments.id, cur.id))) : undefined))
      .orderBy(desc(assessments.createdAt), desc(assessments.id))
      .limit(o.limit);
  }

  /** The answers of an attempt with everything needed to serve or grade them. */
  async attemptContext(q: Q, userId: string, attemptId: string): Promise<AttemptContextRow[]> {
    const rows = await q
      .select({ answer: assessmentAnswers, version: assessmentQuestionVersions, question: assessmentQuestions, conceptId: assessmentItems.conceptId })
      .from(assessmentAnswers)
      .innerJoin(assessmentQuestionVersions, and(eq(assessmentQuestionVersions.id, assessmentAnswers.questionVersionId), eq(assessmentQuestionVersions.userId, assessmentAnswers.userId)))
      .innerJoin(assessmentQuestions, and(eq(assessmentQuestions.id, assessmentAnswers.questionId), eq(assessmentQuestions.userId, assessmentAnswers.userId)))
      .innerJoin(assessmentAttempts, and(eq(assessmentAttempts.id, assessmentAnswers.attemptId), eq(assessmentAttempts.userId, assessmentAnswers.userId)))
      .innerJoin(assessmentItems, and(eq(assessmentItems.assessmentId, assessmentAttempts.assessmentId), eq(assessmentItems.position, assessmentAnswers.position), eq(assessmentItems.userId, assessmentAnswers.userId)))
      .where(and(eq(assessmentAnswers.userId, userId), eq(assessmentAnswers.attemptId, attemptId)))
      .orderBy(asc(assessmentAnswers.position));
    return rows;
  }

  async lockAttempt(tx: Tx, userId: string, id: string): Promise<AttemptRow | null> {
    const rows = await tx.execute(sql`select id from assessment_attempts where id = ${id} and user_id = ${userId} for update`);
    if (!rows.rows.length) return null;
    return this.attemptById(tx, userId, id);
  }

  /** Saves a draft only while the answer is still a draft (a submit that won the race turns it into something else): returns false when nothing was written. */
  async saveDraft(q: Q, userId: string, attemptId: string, position: number, response: ClientResponse | null): Promise<boolean> {
    const rows = await q
      .update(assessmentAnswers)
      .set({ response, answeredAt: response ? sql`now()` : null })
      .where(and(eq(assessmentAnswers.userId, userId), eq(assessmentAnswers.attemptId, attemptId), eq(assessmentAnswers.position, position), eq(assessmentAnswers.status, "draft"), sql`exists (select 1 from assessment_attempts t where t.id = ${attemptId} and t.user_id = ${userId} and t.status = 'in_progress')`))
      .returning({ id: assessmentAnswers.id });
    return rows.length > 0;
  }

  async markAnswer(tx: Tx, userId: string, id: string, v: Partial<typeof assessmentAnswers.$inferInsert>): Promise<void> {
    await tx.update(assessmentAnswers).set(v).where(and(eq(assessmentAnswers.userId, userId), eq(assessmentAnswers.id, id)));
  }

  async evidencePresentations(q: Q, userId: string, questionVersionId: string): Promise<number> {
    const [r] = await q.select({ n: sql<number>`count(*)::int` }).from(assessmentEvidence).where(and(eq(assessmentEvidence.userId, userId), eq(assessmentEvidence.questionVersionId, questionVersionId)));
    return r?.n ?? 0;
  }

  async insertEvidence(tx: Tx, v: typeof assessmentEvidence.$inferInsert): Promise<{ id: string; seq: number }> {
    const [r] = await tx.insert(assessmentEvidence).values(v).returning({ id: assessmentEvidence.id, seq: assessmentEvidence.seq });
    return r;
  }

  async gradeAttempt(tx: Tx, userId: string, id: string, summary: AttemptSummary): Promise<AttemptRow> {
    const [r] = await tx.update(assessmentAttempts).set({ status: "graded", summary, submittedAt: sql`now()`, gradedAt: sql`now()` }).where(and(eq(assessmentAttempts.userId, userId), eq(assessmentAttempts.id, id))).returning();
    return r;
  }

  async abandonAttempt(q: Q, userId: string, id: string): Promise<boolean> {
    const rows = await q.update(assessmentAttempts).set({ status: "abandoned" }).where(and(eq(assessmentAttempts.userId, userId), eq(assessmentAttempts.id, id), eq(assessmentAttempts.status, "in_progress"))).returning({ id: assessmentAttempts.id });
    return rows.length > 0;
  }

  // ---- material deletion --------------------------------------------------------------------------------------------------------------

  /**
   * Erase everything derived from a deleted material, in the caller's transaction:
   *  1. every source of that material becomes source_removed with its quote, offsets and ids erased
   *  2. a version with no remaining live source is scrubbed (content cleared) and its question retired source_removed
   * Evidence is not touched (PD-2).
   */
  async eraseMaterial(tx: Tx, userId: string, materialId: string): Promise<{ sources: number; versions: number; questions: number }> {
    const erased = await tx
      .update(assessmentQuestionSources)
      .set({ state: "source_removed", quote: null, charStart: null, charEnd: null, materialId: null, chunkId: null, sectionHeading: null, page: null, stateChangedAt: sql`now()` })
      .where(and(eq(assessmentQuestionSources.userId, userId), eq(assessmentQuestionSources.materialId, materialId)))
      .returning({ versionId: assessmentQuestionSources.versionId });
    const versionIds = [...new Set(erased.map((e) => e.versionId))];
    if (!versionIds.length) return { sources: 0, versions: 0, questions: 0 };
    const orphan = await tx.execute(sql`
      select v.id from assessment_question_versions v
      where v.user_id = ${userId} and v.id in (${sql.join(versionIds.map((i) => sql`${i}::uuid`), sql`, `)}) and v.content_state = 'live'
        and not exists (select 1 from assessment_question_sources s where s.version_id = v.id and s.user_id = v.user_id and s.state <> 'source_removed')
    `);
    const orphanIds = (orphan.rows as Array<{ id: string }>).map((r) => r.id);
    if (!orphanIds.length) return { sources: erased.length, versions: 0, questions: 0 };
    const scrubbed = await tx
      .update(assessmentQuestionVersions)
      .set({ contentState: "scrubbed", prompt: "", options: null, answerKey: {}, explanation: null })
      .where(and(eq(assessmentQuestionVersions.userId, userId), inArray(assessmentQuestionVersions.id, orphanIds)))
      .returning({ questionId: assessmentQuestionVersions.questionId });
    const retired = await this.retireQuestions(tx, userId, [...new Set(scrubbed.map((s) => s.questionId))], "source_removed");
    return { sources: erased.length, versions: scrubbed.length, questions: retired };
  }
}
