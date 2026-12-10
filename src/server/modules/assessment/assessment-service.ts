import { randomInt } from "node:crypto";
import { ASSESSMENT_LIMITS, composeRequest, listQuery, saveAnswerRequest, type AssessmentDto, type AttemptBriefDto, type AttemptDto, type AttemptSummary, type ComposeResponse, type ResponseDto, type ResultItemDto, type ServedItemDto } from "../../../contracts/assessment";
import type { AssessmentKind } from "../../../contracts/learning/common";
import type { ConfirmedGraphReader } from "../../ports/ports";
import type { Db } from "../../db/client";
import type { LearningEvents } from "../../events/learning-events";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";
import { resolveRecorded } from "./concepts";
import type { AnswerGrader } from "./graders";
import { contentOfVersion, decodeCursor, encodeCursor, type AssessmentRepository, type AttemptContextRow, type AttemptRow, type ServableQuestion } from "./repository";
import { handlerFor, type ClientResponse } from "./question-types";
import type { QuestionService } from "./question-service";
import { hash32, seededOrder } from "./text";

export type AssessmentServiceDeps = { repo: AssessmentRepository; db: Db; graph: () => ConfirmedGraphReader; questions: QuestionService; grader: AnswerGrader; events: LearningEvents; logger: Logger };
export type ComposeInput = { subjectId: string; conceptIds: string[]; kind: AssessmentKind; size: number; origin?: { type: "learner" | "recommendation" | "review_session"; id: string | null } };
export type SkipReason = "concept_not_confirmed" | "no_validated_questions";
export type ComposeOutcome = { assessmentId: string; attemptId: string; kind: AssessmentKind; questionCount: number; generated: number; skipped: Array<{ conceptId: string; reason: SkipReason }> };

/**
 * Order items so that two questions about one concept are never adjacent when that is possible. Input order is the seeded order and is kept
 * as the tie-break. Always take, from a concept different from the previous item's, the concept with the most items left: this succeeds
 * whenever no concept has more than ceil(n / 2) items (and otherwise leaves the unavoidable repeats at the end).
 */
export function spreadByConcept<T extends { conceptId: string }>(xs: readonly T[]): T[] {
  const rest = [...xs];
  const out: T[] = [];
  while (rest.length) {
    const prev = out.length ? out[out.length - 1].conceptId : null;
    const left = new Map<string, number>();
    for (const x of rest) left.set(x.conceptId, (left.get(x.conceptId) ?? 0) + 1);
    let best = -1;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i].conceptId === prev) continue;
      if (best === -1 || left.get(rest[i].conceptId)! > left.get(rest[best].conceptId)!) best = i;
    }
    out.push(rest.splice(best === -1 ? 0 : best, 1)[0]);
  }
  return out;
}

/** Retired for these reasons the question can no longer be answered or graded: its content is wrong, ungrounded, or gone. */
const UNGRADABLE_RETIREMENT = new Set(["quality_flag", "invalid", "source_removed", "source_changed"]);
const REMOVED_PROMPT = "This question is no longer available.";
const KIND_TITLE: Record<AssessmentKind, string> = { practice: "Practice", check: "Check", follow_up: "Follow-up", retention_check: "Review" };
const MIN_PER_CONCEPT = 3;

/** Assessments, attempts, answers, grading and evidence. Every method is scoped to the signed-in learner. */
export class AssessmentService {
  constructor(private readonly d: AssessmentServiceDeps) {}

  private async owned(userId: string, subjectId: string): Promise<void> {
    if (!(await this.d.repo.subjectOwned(this.d.db, userId, subjectId))) throw new AppError("not_found", "Subject not found.");
  }

  // ---- composing ----------------------------------------------------------------------------------------------------------------------

  async composeHttp(ctx: UserContext, subjectId: string, input: unknown): Promise<ComposeResponse> {
    const userId = requireUser(ctx);
    const v = composeRequest.parse(input ?? {});
    if (v.size > ASSESSMENT_LIMITS.maxSize) throw new AppError("validation_failed", `An assessment can have at most ${ASSESSMENT_LIMITS.maxSize} questions.`, { details: { reason: "assessment_too_large", max: ASSESSMENT_LIMITS.maxSize } });
    const out = await this.compose(userId, { subjectId, conceptIds: v.conceptIds, kind: v.kind, size: v.size });
    return { assessment: await this.assessmentDto(userId, out.assessmentId), attempt: await this.attemptDto(userId, out.attemptId), generated: out.generated, skipped: out.skipped };
  }

  /**
   * Compose an assessment and open its first attempt (spec 9.3). The same code serves the HTTP endpoint and the AssessmentComposer port.
   * When nothing at all can be asked it FAILS (validation_failed with a reason, never an empty assessment).
   */
  async compose(userId: string, input: ComposeInput): Promise<ComposeOutcome> {
    const { repo, db } = this.d;
    if (input.size < 1 || input.size > ASSESSMENT_LIMITS.maxSize) throw new AppError("validation_failed", `An assessment has 1 to ${ASSESSMENT_LIMITS.maxSize} questions.`, { details: { reason: "assessment_too_large", max: ASSESSMENT_LIMITS.maxSize } });
    await this.owned(userId, input.subjectId);
    const graph = this.d.graph();
    const skipped: Array<{ conceptId: string; reason: SkipReason }> = [];

    // 1. Requested concepts to confirmed concepts (a merged one stands for its survivor).
    const requested = [...new Set(input.conceptIds)];
    const res = await resolveRecorded(graph, userId, input.subjectId, requested);
    const targets: string[] = [];
    for (const id of requested) {
      const r = res.get(id);
      if (r?.live) {
        if (!targets.includes(r.resolvedId!)) targets.push(r.resolvedId!);
      } else skipped.push({ conceptId: id, reason: "concept_not_confirmed" });
    }
    if (!targets.length) throw new AppError("validation_failed", "None of these concepts is confirmed, so no questions can be asked about them.", { details: { reason: "concept_not_confirmed", skipped } });
    const cg = await graph.getConfirmedGraph({ userId, subjectId: input.subjectId });
    const names = new Map(cg.concepts.map((c) => [c.id, c.name]));

    // 2-3. Group the learner's questions by the concept they now stand for; generate where fewer than three are available.
    let generated = 0;
    const load = async () => this.groupByConcept(userId, input.subjectId, targets);
    let groups = await load();
    const short = targets.filter((id) => (groups.get(id)?.length ?? 0) < MIN_PER_CONCEPT);
    if (short.length) {
      generated = (await this.d.questions.generateFor(userId, input.subjectId, short, ASSESSMENT_LIMITS.defaultPerConcept)).validated;
      if (generated) groups = await load();
    }

    // 4. Only questions still grounded in the material today (a vanished quote retires the question; nothing ungrounded is ever offered).
    const all = [...groups.values()].flat();
    const grounded = await repo.groundedVersions(db, userId, all.map((s) => s.version.id));
    const stale = all.filter((s) => !grounded.has(s.version.id)).map((s) => s.question.id);
    if (stale.length) await repo.retireQuestions(db, userId, stale, "source_changed");
    const pools = new Map<string, ServableQuestion[]>();
    for (const id of targets) {
      const live = (groups.get(id) ?? []).filter((s) => grounded.has(s.version.id));
      if (live.length) pools.set(id, live);
      else skipped.push({ conceptId: id, reason: "no_validated_questions" });
    }
    if (!pools.size) throw new AppError("validation_failed", "No validated questions are available for these concepts yet.", { details: { reason: "no_validated_questions", skipped } });

    // 5. Round robin over the concepts, preferring questions seen least and formats not yet used, in a seeded order.
    const seed = randomInt(1, 2 ** 31 - 1);
    const picked = this.select([...pools.entries()], Math.min(input.size, ASSESSMENT_LIMITS.maxSize), seed);
    const ordered = this.spread(seededOrder(picked, `${seed}`, (p) => p.question.id));

    // 6. Store the assessment, its items and the first attempt in one transaction.
    const kind = input.kind;
    const conceptsCovered = [...new Set(ordered.map((p) => p.conceptId))].map((id) => ({ id, name: names.get(id) ?? "" }));
    const label = conceptsCovered.slice(0, 3).map((c) => c.name).join(", ") + (conceptsCovered.length > 3 ? ` and ${conceptsCovered.length - 3} more` : "");
    const out = await db.transaction(async (tx) => {
      const assessmentId = await repo.insertAssessment(tx, { userId, subjectId: input.subjectId, kind, originType: input.origin?.type ?? "learner", originId: input.origin?.id ?? null, title: `${KIND_TITLE[kind]}: ${label}`.slice(0, 200), size: ordered.length, concepts: conceptsCovered });
      await repo.insertItems(tx, ordered.map((p, i) => ({ assessmentId, userId, subjectId: input.subjectId, position: i + 1, questionId: p.question.id, questionVersionId: p.version.id, conceptId: p.conceptId })));
      const attemptId = await this.openAttempt(tx, userId, input.subjectId, assessmentId, ordered.map((p) => ({ questionId: p.question.id, versionId: p.version.id, optionKeys: (p.version.options as Array<{ key: string }> | null)?.map((o) => o.key) ?? null })));
      return { assessmentId, attemptId };
    });
    return { ...out, kind, questionCount: ordered.length, generated, skipped };
  }

  /** Questions recorded under any concept that now resolves to one of `targets`, grouped by that target. Questions of deleted concepts are retired. */
  private async groupByConcept(userId: string, subjectId: string, targets: string[]): Promise<Map<string, ServableQuestion[]>> {
    const { repo, db } = this.d;
    const recorded = await repo.questionConceptIds(db, userId, subjectId);
    const res = await resolveRecorded(this.d.graph(), userId, subjectId, recorded);
    const gone = [...res.values()].filter((r) => r.status === "deleted").map((r) => r.recordedId);
    if (gone.length) {
      const dead = await repo.servable(db, userId, subjectId, gone);
      await repo.retireQuestions(db, userId, dead.map((d) => d.question.id), "concept_removed");
    }
    const mine = recorded.filter((id) => res.get(id)?.live && targets.includes(res.get(id)!.resolvedId!));
    const rows = await repo.servable(db, userId, subjectId, mine);
    const out = new Map<string, ServableQuestion[]>();
    for (const r of rows) {
      const t = res.get(r.question.conceptId)!.resolvedId!;
      out.set(t, [...(out.get(t) ?? []), r]);
    }
    return out;
  }

  private select(pools: Array<[string, ServableQuestion[]]>, size: number, seed: number): Array<ServableQuestion & { conceptId: string }> {
    const left = new Map(pools.map(([id, qs]) => [id, [...qs]]));
    const formatsUsed = new Map<string, Map<string, number>>();
    const out: Array<ServableQuestion & { conceptId: string }> = [];
    while (out.length < size) {
      let progressed = false;
      for (const [id] of pools) {
        if (out.length >= size) break;
        const rest = left.get(id)!;
        if (!rest.length) continue;
        const used = formatsUsed.get(id) ?? new Map<string, number>();
        rest.sort((a, b) =>
          a.seenCount - b.seenCount ||
          (used.get(a.version.format) ?? 0) - (used.get(b.version.format) ?? 0) ||
          (a.lastSeenAt?.getTime() ?? 0) - (b.lastSeenAt?.getTime() ?? 0) ||
          hash32(`${seed}|${a.question.id}`) - hash32(`${seed}|${b.question.id}`) ||
          a.question.id.localeCompare(b.question.id),
        );
        const pick = rest.shift()!;
        used.set(pick.version.format, (used.get(pick.version.format) ?? 0) + 1);
        formatsUsed.set(id, used);
        out.push({ ...pick, conceptId: id });
        progressed = true;
      }
      if (!progressed) break;
    }
    return out;
  }

  private spread<T extends { conceptId: string }>(xs: T[]): T[] {
    return spreadByConcept(xs);
  }

  private async openAttempt(tx: Parameters<AssessmentRepository["insertAttempt"]>[0], userId: string, subjectId: string, assessmentId: string, items: Array<{ questionId: string; versionId: string; optionKeys: string[] | null }>): Promise<string> {
    const seed = randomInt(1, 2 ** 31 - 1);
    let attempt: AttemptRow;
    try {
      attempt = await this.d.repo.insertAttempt(tx, { userId, subjectId, assessmentId, seed });
    } catch (e) {
      if ((e as { cause?: { code?: string }; code?: string }).cause?.code === "23505" || (e as { code?: string }).code === "23505") throw new AppError("conflict", "This assessment already has an attempt in progress.", { details: { reason: "attempt_already_in_progress" } });
      throw e;
    }
    await this.d.repo.insertAnswers(tx, items.map((it, i) => ({ userId, subjectId, attemptId: attempt.id, position: i + 1, questionId: it.questionId, questionVersionId: it.versionId, optionOrder: it.optionKeys ? seededOrder(it.optionKeys, `${seed}|${i + 1}`, (k) => k) : null })));
    return attempt.id;
  }

  /** Retake: a new attempt of the same assessment with a new seed and a new option order. */
  async startAttempt(ctx: UserContext, assessmentId: string): Promise<AttemptDto> {
    const userId = requireUser(ctx);
    const a = await this.d.repo.assessmentById(this.d.db, userId, assessmentId);
    if (!a) throw new AppError("not_found", "Assessment not found.");
    const open = (await this.d.repo.attemptsOf(this.d.db, userId, [a.id])).find((x) => x.status === "in_progress");
    if (open) throw new AppError("conflict", "This assessment already has an attempt in progress.", { details: { reason: "attempt_already_in_progress", attemptId: open.id } });
    const items = await this.d.repo.itemsOf(this.d.db, userId, a.id);
    const id = await this.d.db.transaction(async (tx) => {
      const versions = await Promise.all(items.map((it) => this.d.repo.questionById(tx, userId, it.questionId)));
      return this.openAttempt(tx, userId, a.subjectId, a.id, items.map((it, i) => ({ questionId: it.questionId, versionId: it.questionVersionId, optionKeys: (versions[i] && (versions[i]!.version.id === it.questionVersionId) ? ((versions[i]!.version.options as Array<{ key: string }> | null)?.map((o) => o.key) ?? null) : null) })));
    });
    return this.attemptDto(userId, id);
  }

  // ---- reading ------------------------------------------------------------------------------------------------------------------------

  async getAttempt(ctx: UserContext, id: string): Promise<AttemptDto> {
    return this.attemptDto(requireUser(ctx), id);
  }
  async getAssessment(ctx: UserContext, id: string): Promise<AssessmentDto> {
    return this.assessmentDto(requireUser(ctx), id);
  }

  async history(ctx: UserContext, subjectId: string, rawQuery: unknown): Promise<{ items: AssessmentDto[]; nextCursor: string | null }> {
    const userId = requireUser(ctx);
    const q = listQuery.parse(rawQuery ?? {});
    await this.owned(userId, subjectId);
    const rows = await this.d.repo.listAssessments(this.d.db, userId, subjectId, { limit: q.limit + 1, cursor: decodeCursor(q.cursor) });
    const page = rows.slice(0, q.limit);
    const attempts = await this.d.repo.attemptsOf(this.d.db, userId, page.map((r) => r.id));
    return { items: page.map((r) => this.toAssessmentDto(r, attempts.filter((a) => a.assessmentId === r.id))), nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1].id) : null };
  }

  private brief(a: AttemptRow): AttemptBriefDto {
    return { id: a.id, attemptNo: a.attemptNo, status: a.status as AttemptBriefDto["status"], startedAt: a.startedAt.toISOString(), submittedAt: a.submittedAt?.toISOString() ?? null, summary: (a.summary as AttemptSummary | null) ?? null };
  }
  private toAssessmentDto(r: NonNullable<Awaited<ReturnType<AssessmentRepository["assessmentById"]>>>, attempts: AttemptRow[]): AssessmentDto {
    return { id: r.id, subjectId: r.subjectId, kind: r.kind as AssessmentKind, title: r.title, size: r.size, concepts: r.concepts as Array<{ id: string; name: string }>, origin: { type: r.originType as AssessmentDto["origin"]["type"], id: r.originId }, createdAt: r.createdAt.toISOString(), attempts: attempts.map((a) => this.brief(a)) };
  }
  private async assessmentDto(userId: string, id: string): Promise<AssessmentDto> {
    const r = await this.d.repo.assessmentById(this.d.db, userId, id);
    if (!r) throw new AppError("not_found", "Assessment not found.");
    return this.toAssessmentDto(r, await this.d.repo.attemptsOf(this.d.db, userId, [id]));
  }

  private isRemoved(c: AttemptContextRow): boolean {
    return c.version.contentState === "scrubbed" || (c.question.status === "retired" && UNGRADABLE_RETIREMENT.has(c.question.retiredReason ?? ""));
  }

  async attemptDto(userId: string, attemptId: string): Promise<AttemptDto> {
    const { repo, db } = this.d;
    const att = await repo.attemptById(db, userId, attemptId);
    if (!att) throw new AppError("not_found", "Attempt not found.");
    const as = await repo.assessmentById(db, userId, att.assessmentId);
    if (!as) throw new AppError("not_found", "Attempt not found.");
    const head = { id: att.id, assessmentId: as.id, subjectId: att.subjectId, kind: as.kind as AssessmentKind, title: as.title, attemptNo: att.attemptNo, status: att.status as AttemptDto["status"], startedAt: att.startedAt.toISOString(), submittedAt: att.submittedAt?.toISOString() ?? null, summary: (att.summary as AttemptSummary | null) ?? null };
    if (att.status === "abandoned") return { ...head, items: null, results: null };
    const ctxRows = await repo.attemptContext(db, userId, attemptId);
    if (att.status === "in_progress") return { ...head, items: ctxRows.map((c) => this.served(c)), results: null };
    return { ...head, items: null, results: await this.results(userId, ctxRows) };
  }

  private concept(c: AttemptContextRow) {
    return { id: c.conceptId, name: c.question.conceptName };
  }

  /** What a learner sees while answering: the prompt and options, never a key, a score or a source. */
  private served(c: AttemptContextRow): ServedItemDto {
    const removed = this.isRemoved(c);
    const v = contentOfVersion(c.version);
    const base = { position: c.answer.position, questionId: c.question.id, concept: this.concept(c), format: v.format, difficulty: v.difficulty };
    if (removed) return { ...base, prompt: REMOVED_PROMPT, options: null, response: null, removed: true };
    const s = handlerFor(v.format).serve(v, (c.answer.optionOrder as string[] | null) ?? null);
    return { ...base, prompt: s.prompt, options: s.options, response: (c.answer.response as ResponseDto | null) ?? null, removed: false };
  }

  private async results(userId: string, rows: AttemptContextRow[]): Promise<ResultItemDto[]> {
    const live = rows.filter((r) => r.version.contentState === "live");
    const sources = await this.d.repo.sourcesOf(this.d.db, userId, live.map((r) => r.version.id));
    const dtoSources = await this.d.questions.sourceDtos(userId, sources);
    return rows.map((c) => {
      const v = contentOfVersion(c.version);
      const a = c.answer;
      const fb = (a.feedback as { fuzzyMatch?: boolean; reason?: string } | null) ?? {};
      const scrubbed = c.version.contentState === "scrubbed";
      const base = { position: a.position, questionId: c.question.id, concept: this.concept(c), format: v.format, difficulty: v.difficulty };
      const resp = (a.response as ResponseDto | null) ?? null;
      if (scrubbed || (a.status === "ungradable" && fb.reason === "removed")) {
        return { ...base, prompt: scrubbed ? REMOVED_PROMPT : v.prompt, options: null, yourResponse: resp, outcome: "removed" as const, score: null, correctAnswer: null, feedback: { note: "This question was removed, so it is not counted." }, canFlag: false };
      }
      const outcome = a.status === "graded" ? (a.observation as "correct" | "partial" | "incorrect") : a.status === "skipped" ? "skipped" : "ungradable";
      const source = (() => { const i = sources.findIndex((s) => s.versionId === c.version.id); return i >= 0 ? dtoSources[i] : null; })();
      const order = (a.optionOrder as string[] | null) ?? v.options?.map((o) => o.key) ?? [];
      const chosen = resp?.kind === "option" ? resp.optionKey : null;
      const options = v.format === "multiple_choice" ? order.map((k) => v.options!.find((o) => o.key === k)).filter((o): o is NonNullable<typeof o> => Boolean(o)).map((o) => ({ key: o.key, text: o.text, isCorrect: o.key === (v.answerKey as { optionKey: string }).optionKey, wasChosen: o.key === chosen })) : null;
      const note = outcome === "correct" ? (fb.fuzzyMatch ? "Accepted with a small spelling difference." : "Correct.") : outcome === "partial" ? "Partly correct." : outcome === "incorrect" ? "Not quite." : outcome === "skipped" ? "Skipped. A skipped question is not counted either way." : "This answer could not be graded, so it is not counted.";
      return { ...base, prompt: v.prompt, options, yourResponse: resp, outcome, score: a.score === null ? null : Number(a.score), correctAnswer: handlerFor(v.format).correctAnswerText(v) || null, feedback: { ...(fb.fuzzyMatch ? { fuzzyMatch: true } : {}), note, source: source ?? null }, canFlag: c.question.status === "validated" };
    });
  }

  // ---- answering ----------------------------------------------------------------------------------------------------------------------

  async saveAnswer(ctx: UserContext, attemptId: string, position: number, input: unknown): Promise<ServedItemDto> {
    const userId = requireUser(ctx);
    if (!Number.isInteger(position) || position < 1) throw new AppError("validation_failed", "Invalid position.", { details: { reason: "invalid_response" } });
    const body = saveAnswerRequest.parse(input ?? {});
    const { repo, db } = this.d;
    const att = await repo.attemptById(db, userId, attemptId);
    if (!att) throw new AppError("not_found", "Attempt not found.");
    if (att.status !== "in_progress") throw new AppError("conflict", "This attempt is no longer in progress.", { details: { reason: "attempt_not_in_progress" } });
    const row = (await repo.attemptContext(db, userId, attemptId)).find((r) => r.answer.position === position);
    if (!row) throw new AppError("not_found", "Question not found in this attempt.");
    if (this.isRemoved(row)) throw new AppError("conflict", "This question was removed.", { details: { reason: "question_retired" } });
    let response: ClientResponse | null = body.response;
    if (response) {
      const v = contentOfVersion(row.version);
      const h = handlerFor(v.format);
      const err = h.checkResponse(v, (row.answer.optionOrder as string[] | null) ?? null, response);
      if (err) throw new AppError("validation_failed", err, { details: { reason: "invalid_response" } });
      if (h.isBlank(response)) response = null;
      else if (response.kind === "text") response = { kind: "text", text: response.text.trim() };
    }
    const saved = await repo.saveDraft(db, userId, attemptId, position, response);
    if (!saved) throw new AppError("conflict", "This attempt is no longer in progress.", { details: { reason: "attempt_not_in_progress" } });
    const fresh = (await repo.attemptContext(db, userId, attemptId)).find((r) => r.answer.position === position)!;
    return this.served(fresh);
  }

  /**
   * Submit and grade (spec 9.7), atomic and idempotent. One transaction: lock the attempt, grade every answer, write evidence for the
   * graded ones, set the summary, emit ONE event. A second submit (or a concurrent one) returns the stored result and writes nothing.
   * The evidence-stream lock makes seq order equal commit order for the learner and subject.
   */
  async submit(ctx: UserContext, attemptId: string): Promise<AttemptDto> {
    const userId = requireUser(ctx);
    const { repo, db } = this.d;
    const wrote = await db.transaction(async (tx) => {
      const att = await repo.lockAttempt(tx, userId, attemptId);
      if (!att) throw new AppError("not_found", "Attempt not found.");
      if (att.status === "graded") return false;
      if (att.status === "abandoned") throw new AppError("conflict", "This attempt was abandoned.", { details: { reason: "attempt_not_in_progress" } });
      const as = (await repo.assessmentById(tx, userId, att.assessmentId))!;
      await repo.lockEvidenceStream(tx, userId, att.subjectId);

      const rows = await repo.attemptContext(tx, userId, attemptId);
      // Re-verify the sources now: a quote that has left the material means the question is no longer grounded (PD-3).
      const grounded = await repo.groundedVersions(tx, userId, rows.filter((r) => r.version.contentState === "live").map((r) => r.version.id));
      const lost = rows.filter((r) => r.version.contentState === "live" && !grounded.has(r.version.id) && r.question.status === "validated").map((r) => r.question.id);
      if (lost.length) await repo.retireQuestions(tx, userId, lost, "source_changed");

      const evidenceIds: string[] = [];
      const conceptIds = new Set<string>();
      let maxSeq = 0;
      const sum = { total: rows.length, answered: 0, skipped: 0, correct: 0, partial: 0, incorrect: 0, ungraded: 0, earned: 0, possible: 0 };
      for (const r of rows) {
        const a = r.answer;
        const removed = this.isRemoved(r) || lost.includes(r.question.id) || !grounded.has(r.version.id);
        if (removed) {
          await repo.markAnswer(tx, userId, a.id, { status: "ungradable", feedback: { reason: "removed" } });
          sum.ungraded++;
          continue;
        }
        const v = contentOfVersion(r.version);
        const stored = (a.response as ClientResponse | null) ?? null;
        const g = await this.d.grader.grade(v, stored);
        if (g.status === "skipped") {
          await repo.markAnswer(tx, userId, a.id, { status: "skipped", response: null });
          sum.skipped++;
        } else if (g.status === "ungradable") {
          await repo.markAnswer(tx, userId, a.id, { status: "ungradable", feedback: { reason: g.reason } });
          sum.ungraded++;
        } else {
          const present = (await repo.evidencePresentations(tx, userId, r.version.id)) + 1;
          const opt = stored?.kind === "option" ? v.options?.find((o) => o.key === stored.optionKey) : undefined;
          const evidenceResponse = stored?.kind === "option" ? { kind: "option" as const, optionKey: stored.optionKey, ...(opt ? { optionText: opt.text.slice(0, 120) } : {}), ...(opt?.conceptId ? { chosenConceptId: opt.conceptId } : {}) } : stored;
          const score = g.result.score;
          await repo.markAnswer(tx, userId, a.id, { status: "graded", gradingMethod: g.method, observation: g.result.outcome, score: String(score), gradingConfidence: String(g.confidence), feedback: g.result.fuzzyMatch ? { fuzzyMatch: true } : {}, presentationNumber: present, gradedAt: new Date(), response: evidenceResponse });
          const ev = await repo.insertEvidence(tx, { userId, subjectId: att.subjectId, conceptId: r.conceptId, conceptName: r.question.conceptName, attemptId, assessmentId: as.id, answerId: a.id, questionId: r.question.id, questionVersionId: r.version.id, observation: g.result.outcome, score: String(score), format: v.format, gradingMethod: g.method, gradingConfidence: String(g.confidence), difficulty: v.difficulty, presentationNumber: present, context: as.kind, response: evidenceResponse as object, origin: r.question.origin, sourceGrounded: true, generatorVersion: r.question.generatorVersion });
          evidenceIds.push(ev.id);
          conceptIds.add(r.conceptId);
          maxSeq = Math.max(maxSeq, ev.seq);
          sum.answered++;
          sum.possible++;
          sum.earned += score;
          sum[g.result.outcome as "correct" | "partial" | "incorrect"]++;
        }
      }
      sum.earned = Math.round(sum.earned * 1000) / 1000;
      await repo.gradeAttempt(tx, userId, attemptId, sum);
      if (evidenceIds.length) {
        await this.d.events.emit(tx, { type: "evidence.recorded", userId, subjectId: att.subjectId, payload: { attemptId, assessmentId: as.id, assessmentKind: as.kind as AssessmentKind, evidenceIds, conceptIds: [...conceptIds], maxSeq }, dedupeKey: `attempt:${attemptId}` });
      }
      return evidenceIds.length > 0;
    });
    if (wrote) await this.d.events.drainAfterCommit(userId);
    return this.attemptDto(userId, attemptId);
  }

  async abandon(ctx: UserContext, attemptId: string): Promise<AttemptDto> {
    const userId = requireUser(ctx);
    const att = await this.d.repo.attemptById(this.d.db, userId, attemptId);
    if (!att) throw new AppError("not_found", "Attempt not found.");
    if (att.status === "graded") throw new AppError("conflict", "A graded attempt cannot be abandoned.", { details: { reason: "attempt_not_in_progress" } });
    if (att.status === "in_progress" && !(await this.d.repo.abandonAttempt(this.d.db, userId, attemptId))) {
      const now = await this.d.repo.attemptById(this.d.db, userId, attemptId);
      if (now?.status === "graded") throw new AppError("conflict", "A graded attempt cannot be abandoned.", { details: { reason: "attempt_not_in_progress" } });
    }
    return this.attemptDto(userId, attemptId);
  }
}
