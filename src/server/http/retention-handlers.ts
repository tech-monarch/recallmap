import { startSessionRequestSchema } from "../../contracts/retention-api";
import type { RetentionEngine } from "../modules/retention/engine";
import type { Logger } from "../platform/logger";
import type { AuthHandlers } from "./auth-handlers";
import { created, idParam, noContent } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";
import { parseJsonBody } from "./route";

export type RetentionHandlerDeps = { authed: AuthHandlers["authed"]; engine: RetentionEngine; limiter: (perMinute: number) => RateLimiter; logger: Logger };

/**
 * Thin HTTP layer for retention. Identity comes from the session only; a foreign subject, concept or session id is a 404, exactly like an
 * unknown one. The client never supplies due dates, rungs or outcomes: the only inputs are ids, an optional size, and the session's own id.
 */
export function createRetentionHandlers(d: RetentionHandlerDeps) {
  const { authed, engine } = d;
  const start = d.limiter(10);
  const write = d.limiter(30);
  return {
    overview: authed(async (_req, ctx, rc) => engine.overview(ctx.userId, await idParam(rc, "id"))),
    schedule: authed(async (_req, ctx, rc) => engine.schedule(ctx.userId, await idParam(rc, "id"))),
    startSession: authed(async (req, ctx, rc) => {
      start.check(`review-start:${ctx.userId}`);
      const subjectId = await idParam(rc, "id");
      return created(await engine.startSession(ctx.userId, subjectId, await parseJsonBody(req, startSessionRequestSchema)));
    }),
    getSession: authed(async (_req, ctx, rc) => engine.getSession(ctx.userId, await idParam(rc, "id"))),
    closeSession: authed(async (_req, ctx, rc) => {
      write.check(`review-write:${ctx.userId}`);
      return engine.closeSession(ctx.userId, await idParam(rc, "id"));
    }),
    optIn: authed(async (_req, ctx, rc) => {
      write.check(`review-write:${ctx.userId}`);
      return engine.optIn(ctx.userId, await idParam(rc, "id"), await idParam(rc, "conceptId"));
    }),
    optOut: authed(async (_req, ctx, rc) => {
      write.check(`review-write:${ctx.userId}`);
      await engine.optOut(ctx.userId, await idParam(rc, "id"), await idParam(rc, "conceptId"));
      return noContent();
    }),
  };
}
export type RetentionHandlers = ReturnType<typeof createRetentionHandlers>;
