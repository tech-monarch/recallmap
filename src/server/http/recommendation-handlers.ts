import { z } from "zod";
import { AppError } from "../platform/errors";
import type { RecommendationService } from "../modules/recommendations/service";
import type { Authed } from "../phases/types";
import { body, created, idParam, noContent } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";

export type RecommendationHandlerDeps = { authed: Authed; service: RecommendationService; actLimiter: RateLimiter; goalLimiter: RateLimiter };

/** Thin HTTP layer for B8. Identity comes from the session only; ids in paths are untrusted and a foreign id is a 404. */
export function createRecommendationHandlers(d: RecommendationHandlerDeps) {
  const { authed } = d;
  return {
    list: authed(async (_req, ctx, rc) => d.service.list(ctx, await idParam(rc, "id"))),
    accept: authed(async (_req, ctx, rc) => {
      d.actLimiter.check(`b8act:${ctx.userId}`);
      return d.service.accept(ctx, await idParam(rc, "id"));
    }),
    dismiss: authed(async (req, ctx, rc) => {
      d.actLimiter.check(`b8act:${ctx.userId}`);
      const id = await idParam(rc, "id");
      return d.service.dismiss(ctx, id, await body(req));
    }),
    listGoals: authed(async (_req, ctx, rc) => d.service.listGoals(ctx, await idParam(rc, "id"))),
    createGoal: authed(async (req, ctx, rc) => {
      d.goalLimiter.check(`b8goal:${ctx.userId}`);
      const id = await idParam(rc, "id");
      return created(await d.service.createGoal(ctx, id, await body(req)));
    }),
    deleteGoal: authed(async (_req, ctx, rc) => {
      d.goalLimiter.check(`b8goal:${ctx.userId}`);
      await d.service.archiveGoal(ctx, await idParam(rc, "id"));
      return noContent();
    }),
    learningPath: authed(async (req, ctx, rc) => {
      const id = await idParam(rc, "id");
      const raw = new URL(req.url).searchParams.get("goalId");
      const goalId = raw === null || raw === "" ? null : z.string().uuid().safeParse(raw);
      if (goalId && !goalId.success) throw new AppError("validation_failed", "goalId must be an id.");
      return d.service.learningPath(ctx, id, goalId ? goalId.data : null);
    }),
  };
}
export type RecommendationHandlers = ReturnType<typeof createRecommendationHandlers>;
