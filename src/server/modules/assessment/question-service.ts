import { generateQuestionsRequest, questionListQuery, type CoverageDto, type GenerateQuestionsResponse, type QuestionDetailDto, type QuestionSummaryDto, type SourceDto, FLAG_REASONS, flagQuestionRequest, ASSESSMENT_LIMITS } from "../../../contracts/assessment";
import type { ConfirmedGraphReader } from "../../ports/ports";
import { links } from "../../../contracts/learning/routes";
import type { Db } from "../../db/client";
import type { LearningEvents } from "../../events/learning-events";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";
import { resolveRecorded } from "./concepts";
import type { QuestionGenerator } from "./generator";
import { contentOfVersion, decodeCursor, encodeCursor, type AssessmentRepository, type QuestionRow, type SourceRow, type VersionRow } from "./repository";
import { dedupeKeyOf, validateCandidate } from "./validate";

export type QuestionServiceDeps = { repo: AssessmentRepository; db: Db; graph: () => ConfirmedGraphReader; generator: QuestionGenerator; events: LearningEvents; logger: Logger };

const trunc = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const UNKNOWN_CONCEPT = "Not a confirmed concept";

/** Questions: generation (validated, grounded, idempotent), the bank, flagging, and concept coverage. */
export class QuestionService {
  constructor(private readonly d: QuestionServiceDeps) {}

  get info() {
    return this.d.generator.info;
  }

  private async owned(userId: string, subjectId: string): Promise<void> {
    if (!(await this.d.repo.subjectOwned(this.d.db, userId, subjectId))) throw new AppError("not_found", "Subject not found.");
  }

  async generate(ctx: UserContext, subjectId: string, input: unknown): Promise<GenerateQuestionsResponse> {
    const userId = requireUser(ctx);
    const v = generateQuestionsRequest.parse(input ?? {});
    await this.owned(userId, subjectId);
    return this.generateFor(userId, subjectId, v.conceptIds, v.perConcept);
  }

  /**
   * Generate for these concepts (all confirmed concepts when none are given). Under an advisory lock per learner and subject so two
   * requests do not race; idempotent through the dedupe key; a failure on one concept never fails another.
   */
  async generateFor(userId: string, subjectId: string, requested: string[] | undefined, perConcept: number): Promise<GenerateQuestionsResponse> {
    const { repo, db } = this.d;
    const graph = await this.d.graph().getConfirmedGraph({ userId, subjectId });
    const byId = new Map(graph.concepts.map((c) => [c.id, c]));
    const concepts: GenerateQuestionsResponse["concepts"] = [];
    let targetIds: string[];
    if (requested) {
      const res = await resolveRecorded(this.d.graph(), userId, subjectId, requested);
      targetIds = [];
      for (const id of requested) {
        const r = res.get(id);
        if (r?.live && byId.has(r.resolvedId!)) {
          if (!targetIds.includes(r.resolvedId!)) targetIds.push(r.resolvedId!);
        } else concepts.push({ conceptId: id, name: UNKNOWN_CONCEPT, validated: 0, rejected: 0, existing: 0, reasons: ["concept_not_confirmed"] });
      }
    } else targetIds = graph.concepts.map((c) => c.id);

    const tally = new Map<string, { validated: number; rejected: number; existing: number; reasons: Set<string>; candidates: number }>(targetIds.map((id) => [id, { validated: 0, rejected: 0, existing: 0, reasons: new Set(), candidates: 0 }]));
    if (targetIds.length) {
      await db.transaction(async (tx) => {
        await repo.lockGeneration(tx, userId, subjectId);
        const aliases = await repo.aliasesOf(tx, userId, subjectId, graph.concepts.map((c) => c.id));
        const toGc = (c: (typeof graph.concepts)[number]) => ({ id: c.id, name: c.name, topic: c.topic, aliases: (aliases.get(c.id) ?? []).slice(0, 3) });
        const passages = await repo.passagesOf(tx, userId, subjectId, targetIds, 2);
        const candidates = await this.d.generator.generate({ targets: targetIds.map((id) => toGc(byId.get(id)!)), universe: graph.concepts.map(toGc), edges: graph.edges.map((e) => ({ from: e.fromConceptId, to: e.toConceptId })), passages, perConcept });

        // Facts the pure validator needs, each checked in the database against the learner's own material text.
        const sourceItems = candidates.flatMap((c) => c.sources.map((s) => ({ materialId: s.materialId, quote: s.quote })));
        const sourceOk = await repo.quotesExist(tx, userId, sourceItems);
        const okMap = new Map(sourceItems.map((it, i) => [`${it.materialId}|${it.quote}`, sourceOk[i]]));
        const falseIdx = candidates.map((c, i) => (c.grounding.kind === "statement" && !c.grounding.truth ? i : -1)).filter((i) => i >= 0);
        const falseHits = await repo.quotesExist(tx, userId, falseIdx.map((i) => ({ materialId: candidates[i].sources[0].materialId, quote: candidates[i].stem })));
        const falseFound = new Set(falseIdx.filter((_, k) => falseHits[k]));
        const keys = new Set(await repo.existingDedupeKeys(tx, userId, subjectId, candidates.map(dedupeKeyOf)));

        for (const [i, c] of candidates.entries()) {
          const t = tally.get(c.conceptId);
          if (!t) continue;
          t.candidates++;
          const r = validateCandidate(c, { conceptConfirmed: byId.has(c.conceptId), quoteExists: (m, q) => okMap.get(`${m}|${q}`) === true, falseStatementInMaterial: falseFound.has(i), existingDedupeKeys: keys });
          if (!r.ok) {
            if (r.rejectedBecause.length === 1 && r.rejectedBecause[0] === "duplicate") t.existing++;
            else {
              t.rejected++;
              r.rejectedBecause.forEach((x) => t.reasons.add(x));
            }
            continue;
          }
          const key = dedupeKeyOf(c);
          const stored = await repo.insertQuestion(tx, userId, subjectId, c, key, r.checks);
          if (stored) {
            keys.add(key);
            t.validated++;
          } else t.existing++;
        }
      });
    }
    for (const id of targetIds) {
      const t = tally.get(id)!;
      concepts.push({ conceptId: id, name: byId.get(id)!.name, validated: t.validated, rejected: t.rejected, existing: t.existing, reasons: t.candidates === 0 ? ["no_usable_passage"] : [...t.reasons] });
    }
    const sum = (k: "validated" | "rejected" | "existing") => concepts.reduce((a, c) => a + c[k], 0);
    return { generated: sum("validated") + sum("rejected") + sum("existing"), validated: sum("validated"), rejected: sum("rejected"), existing: sum("existing"), concepts, generator: this.info };
  }

  // ---- the bank -----------------------------------------------------------------------------------------------------------------------

  private summary(q: QuestionRow, v: VersionRow, src: SourceRow | undefined): QuestionSummaryDto {
    return { id: q.id, conceptId: q.conceptId, conceptName: q.conceptName, format: v.format as QuestionSummaryDto["format"], difficulty: v.difficulty as QuestionSummaryDto["difficulty"], status: q.status as QuestionSummaryDto["status"], retiredReason: q.retiredReason, origin: q.origin as QuestionSummaryDto["origin"], promptPreview: trunc(v.prompt, 140), source: src ? { materialTitle: src.materialTitle, state: src.state as SourceDto["state"] } : null, createdAt: q.createdAt.toISOString() };
  }

  async list(ctx: UserContext, subjectId: string, rawQuery: unknown): Promise<{ items: QuestionSummaryDto[]; nextCursor: string | null }> {
    const userId = requireUser(ctx);
    const query = questionListQuery.parse(rawQuery ?? {});
    await this.owned(userId, subjectId);
    let conceptIds: string[] | undefined;
    if (query.conceptId) {
      // The learner asks for one concept: include questions recorded under concepts that have merged into it.
      const recorded = await this.d.repo.questionConceptIds(this.d.db, userId, subjectId);
      const res = await resolveRecorded(this.d.graph(), userId, subjectId, [query.conceptId, ...recorded]);
      const target = res.get(query.conceptId)?.resolvedId ?? query.conceptId;
      conceptIds = [...res.values()].filter((r) => r.resolvedId === target).map((r) => r.recordedId);
      if (!conceptIds.includes(query.conceptId)) conceptIds.push(query.conceptId);
    }
    const rows = await this.d.repo.listQuestions(this.d.db, userId, subjectId, { conceptIds, status: query.status, limit: query.limit + 1, cursor: decodeCursor(query.cursor) });
    const page = rows.slice(0, query.limit);
    const srcs = await this.d.repo.sourcesOf(this.d.db, userId, page.map((r) => r.version.id));
    return { items: page.map((r) => this.summary(r.question, r.version, srcs.find((s) => s.versionId === r.version.id))), nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1].question.createdAt, page[page.length - 1].question.id) : null };
  }

  async detail(ctx: UserContext, id: string): Promise<QuestionDetailDto> {
    const userId = requireUser(ctx);
    const r = await this.d.repo.questionById(this.d.db, userId, id);
    if (!r) throw new AppError("not_found", "Question not found.");
    const srcs = await this.d.repo.sourcesOf(this.d.db, userId, [r.version.id]);
    const src = srcs[0];
    const sourceDetail = src ? (await this.sourceDtos(userId, [src]))[0] : null;
    return { ...this.summary(r.question, r.version, src), prompt: r.version.prompt, options: contentOfVersion(r.version).options?.map((o) => ({ text: o.text })) ?? null, sourceDetail, checks: Array.isArray(r.version.validation) ? (r.version.validation as string[]) : [] };
  }

  /** Sources as shown to the learner: the quote only while it is still in the material (re-checked on every read). */
  async sourceDtos(userId: string, srcs: SourceRow[]): Promise<SourceDto[]> {
    const ok = await this.d.repo.quotesExist(this.d.db, userId, srcs.map((s) => ({ materialId: s.materialId ?? "00000000-0000-0000-0000-000000000000", quote: s.quote ?? "" })));
    return srcs.map((s, i) => {
      const verified = s.state === "verified" && ok[i] && s.materialId && s.quote;
      return { materialTitle: s.materialTitle, sectionHeading: verified ? s.sectionHeading : null, page: verified ? s.page : null, quote: verified ? s.quote : null, state: verified ? "verified" : s.state === "source_removed" ? "source_removed" : "unverifiable", href: verified ? links.studyMaterial(s.materialId!, s.quote!) : null };
    });
  }

  /**
   * Flag a question (spec 9.10): in one transaction retire it, exclude every evidence row for it, and tell B7. Idempotent: an already
   * retired question answers the same with nothing newly excluded.
   */
  async flag(ctx: UserContext, id: string, input: unknown): Promise<{ questionId: string; status: "retired"; excludedEvidence: number }> {
    const userId = requireUser(ctx);
    const body = flagQuestionRequest.parse(input ?? {});
    void FLAG_REASONS;
    const out = await this.d.db.transaction(async (tx) => {
      const q = await this.d.repo.lockQuestion(tx, userId, id);
      if (!q) throw new AppError("not_found", "Question not found.");
      if (q.status === "retired") return { questionId: id, status: "retired" as const, excludedEvidence: 0 };
      await this.d.repo.flagQuestion(tx, userId, id, body.reason);
      const excluded = await this.d.repo.excludeEvidenceOfQuestion(tx, userId, id, "question_flagged");
      if (excluded.length) {
        await this.d.events.emit(tx, { type: "evidence.exclusion_changed", userId, subjectId: q.subjectId, payload: { evidenceIds: excluded.map((e) => e.id), conceptIds: [...new Set(excluded.map((e) => e.conceptId))], reason: "question_flagged" }, dedupeKey: `flag:${id}` });
      }
      return { questionId: id, status: "retired" as const, excludedEvidence: excluded.length };
    });
    if (out.excludedEvidence) await this.d.events.drainAfterCommit(userId);
    return out;
  }

  // ---- coverage -----------------------------------------------------------------------------------------------------------------------

  async coverage(ctx: UserContext, subjectId: string): Promise<CoverageDto> {
    const userId = requireUser(ctx);
    await this.owned(userId, subjectId);
    const { repo, db } = this.d;
    const graph = await this.d.graph().getConfirmedGraph({ userId, subjectId });
    const [counts, totals, readyMaterials] = await Promise.all([repo.validatedCounts(db, userId, subjectId), repo.evidenceTotals(db, userId, subjectId), repo.readyMaterialCount(db, userId, subjectId)]);
    const res = await resolveRecorded(this.d.graph(), userId, subjectId, [...counts.map((c) => c.conceptId), ...totals.map((t) => t.conceptId)]);
    const target = (recorded: string) => res.get(recorded)?.resolvedId ?? recorded;
    return {
      generator: this.info,
      proposedConcepts: graph.proposedCount,
      readyMaterials,
      concepts: graph.concepts
        .map((c) => {
          const mine = counts.filter((x) => target(x.conceptId) === c.id);
          const ev = totals.filter((x) => target(x.conceptId) === c.id);
          const byFormat: Record<string, number> = {};
          const byDifficulty: Record<string, number> = {};
          for (const m of mine) {
            byFormat[m.format] = (byFormat[m.format] ?? 0) + m.n;
            byDifficulty[m.difficulty] = (byDifficulty[m.difficulty] ?? 0) + m.n;
          }
          return { conceptId: c.id, name: c.name, validated: { total: mine.reduce((a, m) => a + m.n, 0), byFormat, byDifficulty }, answers: ev.reduce((a, e) => a + e.answers, 0), sittings: ev.reduce((a, e) => a + e.sittings, 0) };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
}
export { ASSESSMENT_LIMITS };
