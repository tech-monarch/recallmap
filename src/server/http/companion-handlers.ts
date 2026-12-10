import { AppError } from "../platform/errors";
import type { Logger } from "../platform/logger";
import type { CompanionService } from "../modules/companion/service";
import type { AuthHandlers } from "./auth-handlers";
import { body, created, idParam, noContent } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";
import { route } from "./route";

export type CompanionHandlerDeps = { authed: AuthHandlers["authed"]; companion: CompanionService; limiter: RateLimiter; logger: Logger };

/** Thin HTTP layer for the companion. Identity comes from the session only; foreign ids are 404, exactly like unknown ones. */
export function createCompanionHandlers(d: CompanionHandlerDeps) {
  const { authed } = d;
  return {
    overview: authed(async (_req, ctx, rc) => d.companion.overview(ctx, await idParam(rc, "id"))),
    createConversation: authed(async (req, ctx, rc) => created(await d.companion.createConversation(ctx, await idParam(rc, "id"), await body(req).catch(() => ({}))))),
    getConversation: authed(async (_req, ctx, rc) => d.companion.getConversation(ctx, await idParam(rc, "id"))),
    deleteConversation: authed(async (_req, ctx, rc) => {
      await d.companion.deleteConversation(ctx, await idParam(rc, "id"));
      return noContent();
    }),
    send: authed(async (req, ctx, rc) => {
      d.limiter.check(`companion:${ctx.userId}`);
      return d.companion.send(ctx, await idParam(rc, "id"), await body(req));
    }),
    retry: authed(async (_req, ctx, rc) => {
      d.limiter.check(`companion:${ctx.userId}`);
      const r = rc as { params?: Promise<{ id?: string; messageId?: string }> } | undefined;
      const params = await r?.params;
      const messageId = params?.messageId;
      if (!messageId || !/^[0-9a-f-]{36}$/i.test(messageId)) throw new AppError("not_found", "Message not found.");
      return d.companion.retry(ctx, await idParam(rc, "id"), messageId);
    }),
  };
}
export type CompanionHandlers = ReturnType<typeof createCompanionHandlers>;

export function createDisabledCompanionHandlers(logger: Logger): CompanionHandlers {
  const off = route(async () => {
    throw new AppError("not_configured", "The learning companion is not configured on this server.");
  }, { logger });
  return { overview: off, createConversation: off, getConversation: off, deleteConversation: off, send: off, retry: off };
}
