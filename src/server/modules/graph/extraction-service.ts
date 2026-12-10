import { and, asc, count, eq, gte, inArray } from "drizzle-orm";
import type { RunDto } from "../../../contracts/graph";
import { startExtractionSchema } from "../../../contracts/graph";
import { chunks, extractionRuns, materialSections, materials, materialTexts } from "../../db/schema";
import type { ExtractionJobProducer } from "../../jobs/types";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import type { AiGateway } from "../../providers/ai/gateway";
import { requireUser } from "../shared";
import { buildExtractionPrompt, EXTRACTION_SYSTEM, type PromptChunk } from "./extractor";
import { locateQuote } from "./normalize";
import { BLOCKED_MESSAGE, extractionAllowed, STALE_QUEUED_MS, STALE_RUNNING_MS } from "./policy";
import { reconcile } from "./reconcile";
import type { GraphRepository, Tx } from "./repository";
import { toRunDto } from "./service";
import { LIMITS, PROMPT_VERSION, emptyReport, proposalSetSchema, type ProposalSet, type RunReport, type Staged, type StagedConcept, type StagedEdge, type StagedEvidence } from "./types";

export type ExtractionDeps = { repo: GraphRepository; gateway: AiGateway; providerName: string; jobs: ExtractionJobProducer; logger: Logger; /** True only when real AI is switched on (see policy.ts). Default false: synthetic material only. */ learnerContent?: boolean };
type Cursor = { items: Array<{ materialId: string; next: number }> };
type RunRow = typeof extractionRuns.$inferSelect;
type BatchChunk = { id: string; materialId: string; text: string; charStart: number; page: number | null; heading: string | null };

export class ExtractionService {
  constructor(private readonly d: ExtractionDeps) {}
  private allowed(dataSource: "synthetic" | "learner"): boolean {
    return extractionAllowed(dataSource, this.d.learnerContent === true);
  }
  private get db() {
    return this.d.repo.db;
  }

  /** Learner starts a run. The AI gate is checked here AND again by the worker AND by the gateway. */
  async start(ctx: UserContext, subjectId: string, input: unknown): Promise<RunDto> {
    const v = startExtractionSchema.parse(input ?? {});
    const run = await this.d.repo.locked(ctx, subjectId, async (tx, userId) => {
      await this.assertNoActiveRun(tx, userId, subjectId);
      const mats = await tx.select({ id: materials.id, title: materials.title, status: materials.status, dataSource: materials.dataSource }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId)));
      let chosen = mats.filter((m) => m.status === "ready" && this.allowed(m.dataSource as "synthetic" | "learner"));
      const blocked = mats.filter((m) => m.status === "ready" && !this.allowed(m.dataSource as "synthetic" | "learner")).length;
      if (v.materialIds?.length) {
        chosen = v.materialIds.map((id) => {
          const m = mats.find((x) => x.id === id);
          if (!m) throw new AppError("not_found", "Material not found.");
          if (m.status !== "ready") throw new AppError("validation_failed", `"${m.title}" has not finished processing yet.`);
          if (!this.allowed(m.dataSource as "synthetic" | "learner")) throw new AppError("forbidden", BLOCKED_MESSAGE);
          return m;
        });
      }
      if (!chosen.length) throw blocked > 0 ? new AppError("forbidden", BLOCKED_MESSAGE) : new AppError("validation_failed", "Add and process some material first.");
      const report = { ...emptyReport(), skippedBlockedMaterials: v.materialIds?.length ? 0 : blocked };
      const [row] = await tx
        .insert(extractionRuns)
        .values({ userId, subjectId, scopeMaterialIds: chosen.map((m) => m.id), provider: this.d.providerName, dataSource: chosen.some((m) => m.dataSource === "learner") ? "learner" : "synthetic", promptVersion: PROMPT_VERSION, cursor: { items: chosen.map((m) => ({ materialId: m.id, next: 0 })) } as never, report: report as never })
        .returning();
      return row;
    });
    return this.enqueue(ctx, run);
  }

  /** Continues a partial run (or retries a failed one): the pending proposals and unread input of the earlier run carry over. */
  async continueRun(ctx: UserContext, runId: string): Promise<RunDto> {
    const userId = requireUser(ctx);
    const [prior] = await this.db.select().from(extractionRuns).where(and(eq(extractionRuns.userId, userId), eq(extractionRuns.id, runId))).limit(1);
    if (!prior) throw new AppError("not_found", "Run not found.");
    const run = await this.d.repo.locked(ctx, prior.subjectId, async (tx) => {
      const [p] = await tx.select().from(extractionRuns).where(and(eq(extractionRuns.userId, userId), eq(extractionRuns.id, runId))).limit(1);
      const can = !!p && !p.resolved && (p.status === "partial" || (p.status === "failed" && (p.pending !== null || p.cursor !== null)));
      if (!p || !can) throw new AppError("conflict", "There is nothing left to continue from that run.");
      await this.assertNoActiveRun(tx, userId, p.subjectId);
      await tx.update(extractionRuns).set({ resolved: true }).where(eq(extractionRuns.id, p.id));
      const [row] = await tx
        .insert(extractionRuns)
        .values({ userId, subjectId: p.subjectId, scopeMaterialIds: p.scopeMaterialIds, provider: this.d.providerName, dataSource: p.dataSource === "learner" ? "learner" : "synthetic", promptVersion: PROMPT_VERSION, continuesRunId: p.id, cursor: p.cursor as never, pending: p.pending as never, report: ((p.report as RunReport | null) ? { ...emptyReport(), skippedBlockedMaterials: (p.report as RunReport).skippedBlockedMaterials } : emptyReport()) as never })
        .returning();
      return row;
    });
    return this.enqueue(ctx, run);
  }

  private async enqueue(ctx: UserContext, run: RunRow): Promise<RunDto> {
    try {
      await this.d.jobs.enqueueExtraction({ runId: run.id, userId: ctx.userId, subjectId: run.subjectId });
    } catch (err) {
      await this.fail(run.id, run.userId, err instanceof AppError ? err : new AppError("processing_failed", "The extraction could not be started."));
      throw err instanceof AppError ? err : new AppError("processing_failed", "The extraction could not be started.");
    }
    return toRunDto(run);
  }

  private async assertNoActiveRun(tx: Tx, userId: string, subjectId: string): Promise<void> {
    const runs = await tx.select().from(extractionRuns).where(and(eq(extractionRuns.userId, userId), eq(extractionRuns.subjectId, subjectId), inArray(extractionRuns.status, ["queued", "running"])));
    const now = Date.now();
    for (const r of runs) {
      const dead = r.status === "running" ? now - (r.startedAt ?? r.createdAt).getTime() > STALE_RUNNING_MS : now - r.createdAt.getTime() > STALE_QUEUED_MS;
      if (!dead) throw new AppError("conflict", "A run is already in progress for this subject.");
      await tx.update(extractionRuns).set({ status: "failed", errorCode: "processing_failed", errorMessage: "The run never finished (the worker may have stopped). The graph was not changed.", finishedAt: new Date() }).where(eq(extractionRuns.id, r.id));
    }
  }

  /* ------------------------------------------------------------ worker side */

  /** Runs one extraction. Stage 1 reads and calls the model and writes NOTHING to the graph; stage 2 writes everything in one locked transaction. */
  async execute(payload: { runId: string; userId: string }, signal?: AbortSignal): Promise<"done" | "skipped" | "failed"> {
    const [run] = await this.db.select().from(extractionRuns).where(and(eq(extractionRuns.userId, payload.userId), eq(extractionRuns.id, payload.runId))).limit(1);
    if (!run || (run.status !== "queued" && run.status !== "running")) return "skipped";
    const started = await this.db.update(extractionRuns).set({ status: "running", startedAt: new Date() }).where(and(eq(extractionRuns.id, run.id), inArray(extractionRuns.status, ["queued", "running"]))).returning({ id: extractionRuns.id });
    if (!started.length) return "skipped";
    const ctx: UserContext = { requestId: `job_${run.id.slice(0, 8)}`, userId: run.userId };
    try {
      const staged = await this.stage(run, signal);
      await this.persist(ctx, run, staged);
      return "done";
    } catch (err) {
      this.d.logger.warn("extraction run failed", { runId: run.id, err });
      await this.fail(run.id, run.userId, err);
      return "failed";
    }
  }

  private async fail(runId: string, userId: string, err: unknown): Promise<void> {
    const e = err instanceof AppError ? err : null;
    await this.db
      .update(extractionRuns)
      .set({ status: "failed", errorCode: e?.code ?? "processing_failed", errorMessage: (e?.message ?? "The extraction failed unexpectedly.") + " Your graph was not changed.", finishedAt: new Date() })
      .where(and(eq(extractionRuns.userId, userId), eq(extractionRuns.id, runId)));
  }

  private async stage(run: RunRow, signal?: AbortSignal) {
    const mats = await this.db.select({ id: materials.id, title: materials.title, status: materials.status, dataSource: materials.dataSource }).from(materials).where(and(eq(materials.userId, run.userId), eq(materials.subjectId, run.subjectId), inArray(materials.id, run.scopeMaterialIds.length ? run.scopeMaterialIds : ["00000000-0000-0000-0000-000000000000"])));
    // The AI gate again, at the moment of use, before any provider is called. Nothing from a learner's own material may pass.
    if (!this.allowed(run.dataSource as "synthetic" | "learner") || mats.some((m) => !this.allowed(m.dataSource as "synthetic" | "learner"))) throw new AppError("forbidden", BLOCKED_MESSAGE);
    const titles = new Map(mats.map((m) => [m.id, m.title]));
    const cursor: Cursor = { items: ((run.cursor as Cursor | null)?.items ?? []).filter((i) => titles.has(i.materialId)) }; // a material deleted since is simply gone
    const pending = (run.pending as Staged | null) ?? { concepts: [], edges: [] };
    const state = await this.d.repo.state(this.db, run.userId, run.subjectId);
    const existing = state.concepts.filter((c) => !c.mergedIntoId && c.reviewStatus !== "rejected").slice(0, 150).map((c) => ({ id: c.id, name: c.name }));

    const staged: Staged = { concepts: [], edges: [] };
    const dropped: RunReport["dropped"] = [];
    const reasons: Array<"input_batch_limit" | "stage_limit"> = [];
    let batches = 0;
    const size = () => pending.concepts.length + pending.edges.length + staged.concepts.length + staged.edges.length;
    while (cursor.items.length) {
      signal?.throwIfAborted();
      if (batches >= LIMITS.maxBatchesPerRun) { reasons.push("input_batch_limit"); break; }
      if (size() >= LIMITS.stageSoftLimit) { reasons.push("stage_limit"); break; }
      const batch = await this.nextBatch(run.userId, cursor);
      if (!batch.length) break;
      const refs = new Map(batch.map((c, i) => [`c${i + 1}`, c]));
      const prompt = buildExtractionPrompt([...refs].map(([ref, c]): PromptChunk => ({ ref, text: c.text })), existing);
      // The run's own data source goes to the gateway, which refuses "learner" unless its mode is "real" (a second, independent guard).
      const out = await this.d.gateway.generateStructured({ task: "concept_extraction", dataSource: run.dataSource === "learner" ? "learner" : "synthetic", system: prompt.system ?? EXTRACTION_SYSTEM, prompt: prompt.prompt, schema: proposalSetSchema, signal });
      const v = this.verify(out, refs, titles);
      staged.concepts.push(...v.concepts);
      staged.edges.push(...v.edges);
      dropped.push(...v.dropped);
      batches++;
    }
    return { staged, pending, cursor, dropped, reasons, batches, titles };
  }

  /** Next slice of unread chunks, up to the batch size, advancing the cursor. */
  private async nextBatch(userId: string, cursor: Cursor): Promise<BatchChunk[]> {
    const out: BatchChunk[] = [];
    let chars = 0;
    while (cursor.items.length) {
      const item = cursor.items[0];
      const rows = await this.db
        .select({ id: chunks.id, ordinal: chunks.ordinal, text: chunks.text, charStart: chunks.charStart, page: chunks.page, heading: materialSections.heading })
        .from(chunks)
        .innerJoin(materialSections, and(eq(materialSections.id, chunks.sectionId), eq(materialSections.userId, chunks.userId)))
        .where(and(eq(chunks.userId, userId), eq(chunks.materialId, item.materialId), gte(chunks.ordinal, item.next)))
        .orderBy(asc(chunks.ordinal))
        .limit(40);
      let full = false;
      for (const r of rows) {
        if (out.length && chars + r.text.length > LIMITS.batchChars) { full = true; break; }
        out.push({ id: r.id, materialId: item.materialId, text: r.text, charStart: r.charStart, page: r.page, heading: r.heading });
        chars += r.text.length;
        item.next = r.ordinal + 1;
      }
      if (full) break;
      if (rows.length < 40) cursor.items.shift(); // this material is fully read
      if (chars >= LIMITS.batchChars) break;
    }
    return out;
  }

  /** Quotes must be found, verbatim, in the chunk they cite. Whatever cannot be verified is dropped and reported. */
  private verify(out: ProposalSet, refs: Map<string, BatchChunk>, titles: Map<string, string>) {
    const dropped: RunReport["dropped"] = [];
    const evidence = (quotes: Array<{ chunk: string; quote: string }>): StagedEvidence[] => {
      const ev: StagedEvidence[] = [];
      for (const q of quotes) {
        const chunk = refs.get(q.chunk);
        const at = chunk ? locateQuote(chunk.text, q.quote) : null;
        if (!chunk || !at) continue;
        ev.push({ materialId: chunk.materialId, materialTitle: titles.get(chunk.materialId) ?? "Material", chunkId: chunk.id, sectionHeading: chunk.heading, page: chunk.page, quote: chunk.text.slice(at.start, at.end), charStart: chunk.charStart + at.start, charEnd: chunk.charStart + at.end });
      }
      return ev;
    };
    const concepts: StagedConcept[] = [];
    for (const c of out.concepts) {
      const ev = evidence(c.evidence);
      if (!ev.length) dropped.push({ kind: "concept", name: c.name, reason: "unverified_evidence", detail: "no supporting quote could be found in the material" });
      else concepts.push({ name: c.name, summary: c.summary, topic: c.topic ?? null, aliases: c.aliases, evidence: ev, claimedExistingId: c.matchesExistingId ?? null });
    }
    const edges: StagedEdge[] = [];
    for (const e of out.edges) {
      const ev = evidence(e.evidence);
      if (e.evidence.length && !ev.length) dropped.push({ kind: "edge", name: `${e.from} → ${e.to}`, reason: "unverified_evidence", detail: "the quoted passage could not be found in the material" });
      else edges.push({ from: e.from, to: e.to, relation: e.relation, rationale: e.rationale, confidence: e.confidence, evidence: ev });
    }
    return { concepts, edges, dropped };
  }

  /**
   * Stage 2. One transaction under the subject lock: re-read the graph as it is NOW, re-check every quote against the
   * current text, reconcile, write. If anything throws, nothing is written. A learner edit that landed while the model was
   * working is already committed, so reconcile sees and respects it.
   */
  private async persist(ctx: UserContext, run: RunRow, s: Awaited<ReturnType<ExtractionService["stage"]>>): Promise<void> {
    const repo = this.d.repo;
    await repo.locked(ctx, run.subjectId, async (tx, userId) => {
      const state = await repo.state(tx, userId, run.subjectId);
      const all: Staged = { concepts: [...s.pending.concepts, ...s.staged.concepts], edges: [...s.pending.edges, ...s.staged.edges] };
      const checked = await this.revalidate(tx, userId, all);
      const cur = repo.toCurrent(state);
      const plan = reconcile({ concepts: cur.concepts, edges: cur.edges, staged: checked.staged, newConceptsLeft: LIMITS.maxNewConceptsPerRun, conceptRoom: LIMITS.maxConceptsPerSubject - repo.activeConceptCount(state), dropped: [...s.dropped, ...checked.dropped] });
      const pendingTotal = plan.pending.concepts.length + plan.pending.edges.length;
      if (pendingTotal > LIMITS.maxPending) throw new AppError("processing_failed", "This run produced more than can be held for review.");

      const ids = new Map<string, string>();
      const idOf = (ref: string) => ids.get(ref) ?? ref;
      for (const nc of plan.newConcepts) {
        const row = await repo.insertConcept(tx, userId, run.subjectId, { name: nc.name, summary: nc.summary, topic: nc.topic, origin: "ai", reviewStatus: "proposed", runId: run.id });
        ids.set(nc.ref, row.id);
        await repo.addAliases(tx, userId, run.subjectId, row.id, nc.aliases.map((alias) => ({ alias, source: "ai" as const })));
        await repo.insertEvidence(tx, userId, run.subjectId, { conceptId: row.id }, nc.evidence, run.id);
        await repo.revision(tx, userId, run.subjectId, { conceptId: row.id, actor: "ai", action: "proposed", change: { run: run.id } });
      }
      for (const u of plan.updates) {
        if (u.summary || u.topic) {
          await repo.updateConcept(tx, userId, u.conceptId, { ...(u.summary ? { summary: u.summary } : {}), ...(u.topic ? { topic: u.topic } : {}) });
          await repo.revision(tx, userId, run.subjectId, { conceptId: u.conceptId, actor: "ai", action: "refreshed", change: { run: run.id } });
        }
        await repo.addAliases(tx, userId, run.subjectId, u.conceptId, u.aliasesToAdd.map((alias) => ({ alias, source: "ai" as const })));
        await repo.insertEvidence(tx, userId, run.subjectId, { conceptId: u.conceptId }, u.evidence, run.id);
      }
      for (const ne of plan.newEdges) {
        const row = await repo.insertEdge(tx, userId, run.subjectId, { from: idOf(ne.from), to: idOf(ne.to), relation: ne.relation, origin: "ai", reviewStatus: "proposed", basis: ne.basis, rationale: ne.rationale, confidence: ne.confidence, runId: run.id });
        await repo.insertEvidence(tx, userId, run.subjectId, { edgeId: row.id }, ne.evidence, run.id);
        await repo.revision(tx, userId, run.subjectId, { edgeId: row.id, actor: "ai", action: "proposed", change: { run: run.id } });
      }
      for (const ee of plan.edgeEvidence) await repo.insertEvidence(tx, userId, run.subjectId, { edgeId: ee.edgeId }, ee.evidence, run.id);
      let suggestions = 0;
      for (const sg of plan.suggestions) if (await repo.addSuggestion(tx, userId, run.subjectId, { conceptId: idOf(sg.conceptRef), candidateId: idOf(sg.candidateRef), score: sg.score, reason: sg.reason, runId: run.id })) suggestions++;

      const remainingChunks = await this.remainingChunks(tx, userId, s.cursor);
      const reasons = [...new Set([...plan.cappedReasons, ...s.reasons])];
      const report: RunReport = {
        ...plan.report,
        mergeSuggestions: suggestions,
        skippedBlockedMaterials: ((run.report as RunReport | null)?.skippedBlockedMaterials ?? 0),
        capped: pendingTotal || remainingChunks ? { pendingConcepts: plan.pending.concepts.length, pendingEdges: plan.pending.edges.length, remainingChunks, reasons } : null,
      };
      await tx
        .update(extractionRuns)
        .set({ status: report.capped ? "partial" : "succeeded", report: report as never, pending: (pendingTotal ? plan.pending : null) as never, cursor: (s.cursor.items.length ? s.cursor : null) as never, batchesDone: s.batches, finishedAt: new Date(), errorCode: null, errorMessage: null })
        .where(eq(extractionRuns.id, run.id));
    });
  }

  private async remainingChunks(tx: Tx, userId: string, cursor: Cursor): Promise<number> {
    let n = 0;
    for (const item of cursor.items) {
      const [r] = await tx.select({ n: count() }).from(chunks).where(and(eq(chunks.userId, userId), eq(chunks.materialId, item.materialId), gte(chunks.ordinal, item.next)));
      n += Number(r?.n ?? 0);
    }
    return n;
  }

  /** Last check before writing: the quote must still be at those offsets in the current text of a material that still exists. */
  private async revalidate(tx: Tx, userId: string, staged: Staged): Promise<{ staged: Staged; dropped: RunReport["dropped"] }> {
    const ids = [...new Set([...staged.concepts, ...staged.edges].flatMap((x) => x.evidence.map((e) => e.materialId)))];
    const texts = ids.length ? await tx.select({ id: materialTexts.materialId, text: materialTexts.text }).from(materialTexts).where(and(eq(materialTexts.userId, userId), inArray(materialTexts.materialId, ids))) : [];
    const textOf = new Map(texts.map((t) => [t.id, t.text]));
    const ok = (e: StagedEvidence) => textOf.get(e.materialId)?.slice(e.charStart, e.charEnd) === e.quote;
    const dropped: RunReport["dropped"] = [];
    const concepts: StagedConcept[] = [];
    for (const c of staged.concepts) {
      const ev = c.evidence.filter(ok);
      if (ev.length) concepts.push({ ...c, evidence: ev });
      else dropped.push({ kind: "concept", name: c.name, reason: "source_changed", detail: "the material changed or was removed while this was being prepared" });
    }
    const edges: StagedEdge[] = [];
    for (const e of staged.edges) {
      const ev = e.evidence.filter(ok);
      if (e.evidence.length && !ev.length) dropped.push({ kind: "edge", name: `${e.from} → ${e.to}`, reason: "source_changed", detail: "the material changed or was removed while this was being prepared" });
      else edges.push({ ...e, evidence: ev });
    }
    return { staged: { concepts, edges }, dropped };
  }
}

export type { RunRow };
