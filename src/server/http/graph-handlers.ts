import { z } from "zod";
import { AppError } from "../platform/errors";
import type { Logger } from "../platform/logger";
import type { ExtractionService } from "../modules/graph/extraction-service";
import type { GraphService } from "../modules/graph/service";
import type { SampleService } from "../modules/library/sample-service";
import type { AuthHandlers } from "./auth-handlers";
import { body, created, idParam, noContent } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";
import { route } from "./route";

export type GraphHandlerDeps = { authed: AuthHandlers["authed"]; graph: GraphService; extraction: ExtractionService; sample: SampleService; limiter: RateLimiter; logger: Logger };

/** Thin HTTP layer for the knowledge graph. Identity comes from the session only; foreign ids are 404, exactly like unknown ones. */
export function createGraphHandlers(d: GraphHandlerDeps) {
  const { authed } = d;
  const evidenceQuery = z.object({ conceptId: z.string().uuid().optional(), edgeId: z.string().uuid().optional() });
  return {
    getGraph: authed(async (_req, ctx, rc) => d.graph.getGraph(ctx, await idParam(rc, "id"))),
    createConcept: authed(async (req, ctx, rc) => created(await d.graph.createConcept(ctx, await idParam(rc, "id"), await body(req)))),
    updateConcept: authed(async (req, ctx, rc) => d.graph.updateConcept(ctx, await idParam(rc, "id"), await body(req))),
    deleteConcept: authed(async (_req, ctx, rc) => {
      await d.graph.deleteConcept(ctx, await idParam(rc, "id"));
      return noContent();
    }),
    reviewConcept: authed(async (req, ctx, rc) => d.graph.reviewConcept(ctx, await idParam(rc, "id"), await body(req))),
    mergeConcept: authed(async (req, ctx, rc) => d.graph.mergeConcepts(ctx, await idParam(rc, "id"), await body(req))),
    createEdge: authed(async (req, ctx, rc) => created(await d.graph.createEdge(ctx, await idParam(rc, "id"), await body(req)))),
    reviewEdge: authed(async (req, ctx, rc) => d.graph.reviewEdge(ctx, await idParam(rc, "id"), await body(req))),
    deleteEdge: authed(async (_req, ctx, rc) => {
      await d.graph.deleteEdge(ctx, await idParam(rc, "id"));
      return noContent();
    }),
    bulkReview: authed(async (req, ctx, rc) => d.graph.bulkReview(ctx, await idParam(rc, "id"), await body(req))),
    resolveSuggestion: authed(async (req, ctx, rc) => d.graph.resolveSuggestion(ctx, await idParam(rc, "id"), await body(req))),
    getEvidence: authed(async (req, ctx) => {
      const q = evidenceQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));
      if (!q.success) throw new AppError("validation_failed", "Ask for the evidence of one concept or one connection.");
      return { evidence: await d.graph.evidence(ctx, q.data) };
    }),
    clearRemovedEvidence: authed(async (req, ctx) => {
      const q = z.object({ conceptId: z.string().uuid() }).safeParse(Object.fromEntries(new URL(req.url).searchParams));
      if (!q.success) throw new AppError("validation_failed", "Say which concept to clear.");
      return d.graph.clearRemovedEvidence(ctx, q.data.conceptId);
    }),
    startExtraction: authed(async (req, ctx, rc) => {
      d.limiter.check(`extract:${ctx.userId}`);
      return Response.json(await d.extraction.start(ctx, await idParam(rc, "id"), await body(req).catch(() => ({}))), { status: 202 });
    }),
    continueExtraction: authed(async (_req, ctx, rc) => {
      d.limiter.check(`extract:${ctx.userId}`);
      return Response.json(await d.extraction.continueRun(ctx, await idParam(rc, "id")), { status: 202 });
    }),
    createSample: authed(async (_req, ctx) => created(await d.sample.create(ctx))),
  };
}
export type GraphHandlers = ReturnType<typeof createGraphHandlers>;

export function createDisabledGraphHandlers(logger: Logger): GraphHandlers {
  const off = route(async () => {
    throw new AppError("not_configured", "The knowledge graph is not configured on this server.");
  }, { logger });
  return {
    getGraph: off, createConcept: off, updateConcept: off, deleteConcept: off, reviewConcept: off, mergeConcept: off, createEdge: off, reviewEdge: off,
    deleteEdge: off, bulkReview: off, resolveSuggestion: off, getEvidence: off, clearRemovedEvidence: off, startExtraction: off, continueExtraction: off, createSample: off,
  };
}
