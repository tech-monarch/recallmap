import { historyQuerySchema, historyResponseSchema, conceptStateResponseSchema, misconceptionsResponseSchema, recomputeResponseSchema, subjectStateResponseSchema, type PatternDto } from "../../contracts/learner-intelligence";
import type { LearningEvents } from "../events/learning-events";
import type { GraphRepository } from "../modules/graph/repository";
import { toPatternDto, toWindowEvidence } from "../modules/learner-intelligence/dto";
import type { LearnerStateEngine } from "../modules/learner-intelligence/engine";
import { buildProgressSummary } from "../modules/learner-intelligence/progress";
import type { LearnerStateProvider } from "../modules/learner-intelligence/reader";
import { decodeCursor, toTransitionDto, type LearnerIntelligenceRepository } from "../modules/learner-intelligence/repository";
import { AppError } from "../platform/errors";
import type { PortRegistry } from "../ports/ports";
import type { AuthHandlers } from "./auth-handlers";
import { idParam } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";

export type LearnerStateHandlerDeps = {
  authed: AuthHandlers["authed"];
  engine: LearnerStateEngine;
  reader: LearnerStateProvider;
  repo: LearnerIntelligenceRepository;
  events: LearningEvents;
  graphRepo: GraphRepository;
  ports: PortRegistry;
  recomputeLimiter: RateLimiter;
};

/**
 * Thin HTTP layer for B7. Identity comes from the session only; a foreign or malformed id is a plain 404. Nothing here accepts a state
 * from the request: there is no write endpoint other than "recompute", which takes no body and rebuilds from evidence.
 * Before every read: drain this learner's pending b7 events, then reconcile, so a read always reflects the evidence.
 */
export function createLearnerStateHandlers(d: LearnerStateHandlerDeps) {
  const { authed } = d;
  const fresh = async (userId: string, subjectId: string) => {
    await d.events.drain(userId, { consumer: "b7", maxDeliveries: 50 }).catch(() => undefined);
    const r = await d.engine.reconcile(userId, subjectId);
    if (r.touched.length) void d.events.drainAfterCommit(userId);
    return r;
  };
  const names = async (userId: string, subjectId: string) => new Map((await d.ports.require("confirmedGraph").getConfirmedGraph({ userId, subjectId })).concepts.map((c) => [c.id, c.name]));

  return {
    subjectState: authed(async (_req, ctx, rc) => {
      const subjectId = await idParam(rc, "id");
      await d.graphRepo.assertSubject(ctx, subjectId);
      const r = await fresh(ctx.userId, subjectId);
      const [concepts, policy] = await Promise.all([d.reader.getSubjectStates({ userId: ctx.userId, subjectId }), d.engine.activePolicy()]);
      return subjectStateResponseSchema.parse({ policy: { version: policy.version, status: policy.status, thresholdsHash: policy.hash }, summary: buildProgressSummary(concepts), concepts, stale: r.stale, generatedAt: new Date().toISOString() });
    }),

    conceptState: authed(async (_req, ctx, rc) => {
      const conceptId = await idParam(rc, "id");
      const subjectId = await d.graphRepo.subjectOfConcept(ctx, conceptId);
      if (!subjectId) throw new AppError("not_found", "Concept not found.");
      await fresh(ctx.userId, subjectId);
      const state = await d.reader.getConceptState({ userId: ctx.userId, conceptId });
      if (!state) throw new AppError("not_found", "Concept not found."); // not a confirmed concept of this learner
      const [policy, transitions, patternRows, nameMap, evidence] = await Promise.all([
        d.engine.activePolicy(), d.repo.transitionsForConcept(ctx.userId, state.conceptId, 50), d.repo.patternsForConcept(ctx.userId, state.conceptId), names(ctx.userId, subjectId),
        d.engine.windowEvidence(ctx.userId, subjectId, state.conceptId),
      ]);
      return conceptStateResponseSchema.parse({
        state, transitions: transitions.map(toTransitionDto), evidence: toWindowEvidence(evidence, state.derivation.items),
        patterns: patternRows.map((r) => toPatternDto(r, nameMap)).filter((p): p is PatternDto => p !== null), policy: { version: policy.version, status: policy.status, thresholdsHash: policy.hash },
      });
    }),

    history: authed(async (req, ctx, rc) => {
      const subjectId = await idParam(rc, "id");
      await d.graphRepo.assertSubject(ctx, subjectId);
      const q = historyQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
      if (!q.success || (q.data.cursor !== undefined && !decodeCursor(q.data.cursor))) throw new AppError("validation_failed", "The request is not valid.", { details: { fields: { query: "invalid" } } });
      await fresh(ctx.userId, subjectId);
      const page = await d.repo.transitionsForSubject(ctx.userId, subjectId, { limit: q.data.limit, cursor: q.data.cursor });
      return historyResponseSchema.parse({ items: page.items.map((t) => ({ ...toTransitionDto(t), conceptName: t.conceptName })), nextCursor: page.nextCursor });
    }),

    misconceptions: authed(async (_req, ctx, rc) => {
      const subjectId = await idParam(rc, "id");
      await d.graphRepo.assertSubject(ctx, subjectId);
      await fresh(ctx.userId, subjectId);
      const [rows, nameMap] = await Promise.all([d.repo.patternsForSubject(ctx.userId, subjectId), names(ctx.userId, subjectId)]);
      return misconceptionsResponseSchema.parse({ items: rows.map((r) => toPatternDto(r, nameMap)).filter((p): p is PatternDto => p !== null) });
    }),

    recompute: authed(async (_req, ctx, rc) => {
      const subjectId = await idParam(rc, "id");
      await d.graphRepo.assertSubject(ctx, subjectId);
      d.recomputeLimiter.check(`b7recompute:${ctx.userId}`);
      await d.events.drain(ctx.userId, { consumer: "b7", maxDeliveries: 50 }).catch(() => undefined);
      const r = await d.engine.recomputeSubject(ctx.userId, subjectId, "policy_recompute");
      void d.events.drainAfterCommit(ctx.userId);
      const policy = await d.engine.activePolicy();
      return recomputeResponseSchema.parse({ recomputed: r.recomputed, changed: r.changed, policy: { version: policy.version, status: policy.status, thresholdsHash: policy.hash } });
    }),
  };
}
export type LearnerStateHandlers = ReturnType<typeof createLearnerStateHandlers>;
