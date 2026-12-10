import { z } from "zod";
import type { SessionSummary } from "../../contracts/me";
import { toErrorBody } from "../platform/errors";
import { AppError, isDatabaseUnavailable } from "../platform/errors";
import type { Logger } from "../platform/logger";
import type { UserContext } from "../platform/request-context";
import { AuthFlowError, type AuthService } from "../modules/auth/auth-service";
import { buildSessionCookie, buildStateCookie, clearSessionCookie, clearStateCookie, readSessionCookie, readStateCookie } from "../modules/auth/session-cookie";
import type { SessionService } from "../modules/auth/session-service";
import type { PreferencesService } from "../modules/preferences/service";
import type { UsersService } from "../modules/users/service";
import { assertSameOrigin } from "./csrf";
import { clientKey, type RateLimiter } from "./rate-limiter";
import { parseJsonBody, route } from "./route";

export type AuthHandlerDeps = {
  auth: AuthService;
  users: UsersService;
  prefs: PreferencesService;
  sessions: SessionService;
  /** Our own origin (APP_ORIGIN). Redirects are built from it, never from the request's Host header. */
  appOrigin: string;
  secureCookies: boolean;
  limiter: RateLimiter;
  logger: Logger;
  now?: () => Date;
};

type RouteParams = { params?: Promise<Record<string, string>> | Record<string, string> };
const bodySchema = z.record(z.string(), z.unknown());

function redirect(location: string, cookies: string[]): Response {
  const res = new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}

function noContent(cookies: string[] = []): Response {
  const res = new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}

/** Maps any callback failure to a short code the sign-in page can show. Provider and token detail never reach the browser. */
function failureCode(err: unknown, log: Logger): string {
  if (err instanceof AuthFlowError) {
    log.warn("sign-in rejected", { code: err.code, detail: err.detail });
    return err.code;
  }
  if (err instanceof AppError && err.code === "rate_limited") return "rate_limited";
  if (isDatabaseUnavailable(err) || (err instanceof AppError && err.code === "database_unavailable")) {
    log.error("sign-in failed: database unavailable", { err });
    return "unavailable";
  }
  log.error("sign-in failed unexpectedly", { err });
  return "server_error";
}

export function createAuthHandlers(d: AuthHandlerDeps) {
  const now = d.now ?? (() => new Date());
  const opts = { logger: d.logger };
  const sessionCookie = (token: string, expiresAt: Date) =>
    buildSessionCookie(token, { secure: d.secureCookies, maxAgeSeconds: (expiresAt.getTime() - now().getTime()) / 1000 });
  const clearCookies = () => [clearSessionCookie(d.secureCookies)];

  /**
   * Wrapper for endpoints that need a signed-in user. It (1) checks origin for state-changing requests,
   * (2) resolves the session cookie on the SERVER, never trusting any client-sent user id, (3) rotates the session when
   * due and sets the new cookie, and (4) hands the handler an authenticated UserContext.
   */
  function authed(fn: (req: Request, ctx: UserContext, routeCtx: unknown, session: { sessionId: string }) => Promise<Response | Record<string, unknown> | unknown[]>) {
    const inner = route(async (req, rctx, routeCtx) => {
      assertSameOrigin(req, d.appOrigin);
      const token = readSessionCookie(req.headers.get("cookie"), d.secureCookies);
      const a = await d.auth.authenticate(token);
      if (!a) {
        const res = Response.json(toErrorBody(new AppError("unauthenticated", "Sign in to continue."), rctx.requestId), { status: 401, headers: { "cache-control": "no-store" } });
        if (token) for (const c of clearCookies()) res.headers.append("set-cookie", c); // drop a dead or forged cookie
        return res;
      }
      const result = await fn(req, { requestId: rctx.requestId, userId: a.userId }, routeCtx, { sessionId: a.sessionId });
      const res = result instanceof Response ? result : Response.json(result);
      res.headers.set("cache-control", "no-store");
      if (a.rotated) res.headers.append("set-cookie", sessionCookie(a.rotated.token, a.rotated.expiresAt));
      return res;
    }, opts);
    return inner;
  }

  const paramsOf = async (routeCtx: unknown): Promise<Record<string, string>> => ((await (routeCtx as RouteParams | undefined)?.params) ?? {}) as Record<string, string>;

  return {
    /** The authenticated-route wrapper, shared with the library handlers so there is exactly one session and CSRF path. */
    authed,

    /** GET /api/v1/auth/google/start?next=/path */
    start: route(async (req) => {
      d.limiter.check(clientKey(req, "auth-start"));
      const next = new URL(req.url).searchParams.get("next");
      const begin = await d.auth.beginLogin({ next });
      return redirect(begin.authorizationUrl, [buildStateCookie(begin.state, { secure: d.secureCookies, maxAgeSeconds: begin.stateTtlSeconds })]);
    }, opts),

    /** GET /api/v1/auth/google/callback: success sets the session cookie; every failure redirects to the sign-in page with a short code. */
    callback: route(async (req, rctx) => {
      const log = d.logger.child({ requestId: rctx.requestId });
      const clearState = clearStateCookie(d.secureCookies);
      try {
        d.limiter.check(clientKey(req, "auth-callback"));
        const url = new URL(req.url);
        const result = await d.auth.completeLogin({
          code: url.searchParams.get("code"),
          state: url.searchParams.get("state"),
          cookieState: readStateCookie(req.headers.get("cookie"), d.secureCookies),
          error: url.searchParams.get("error"),
          userAgent: req.headers.get("user-agent"),
          ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
        });
        log.info("sign-in succeeded", { newUser: result.newUser });
        return redirect(`${d.appOrigin}${result.redirectTo}`, [sessionCookie(result.token, result.expiresAt), clearState]);
      } catch (err) {
        return redirect(`${d.appOrigin}/auth/login?error=${failureCode(err, log)}`, [clearState]);
      }
    }, opts),

    /** POST /api/v1/auth/signout: revokes the current session if there is one; always succeeds. */
    signout: route(async (req) => {
      assertSameOrigin(req, d.appOrigin);
      await d.auth.signOut(readSessionCookie(req.headers.get("cookie"), d.secureCookies));
      return noContent(clearCookies());
    }, opts),

    /** POST /api/v1/auth/signout-all */
    signoutAll: authed(async (_req, ctx) => {
      await d.auth.signOutEverywhere(ctx);
      return noContent(clearCookies());
    }),

    /** GET /api/v1/me */
    me: authed((_req, ctx) => d.users.getMe(ctx)),

    /** PATCH /api/v1/me (display name only) */
    updateMe: authed(async (req, ctx) => d.users.updateProfile(ctx, await parseBody(req))),

    updateAppPreferences: authed(async (req, ctx) => d.prefs.updateApp(ctx, await parseBody(req))),
    updateLearningPreferences: authed(async (req, ctx) => d.prefs.updateLearning(ctx, await parseBody(req))),

    /** POST /api/v1/me/onboarding/complete */
    completeOnboarding: authed((_req, ctx) => d.users.completeOnboarding(ctx)),

    /** GET /api/v1/me/sessions */
    listSessions: authed(async (_req, ctx, _rc, session) => {
      const rows = await d.sessions.list(ctx);
      const sessions: SessionSummary[] = rows
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((r) => ({
          id: r.idHash,
          createdAt: r.createdAt.toISOString(),
          lastSeenAt: r.lastSeenAt.toISOString(),
          expiresAt: r.expiresAt.toISOString(),
          current: r.idHash === session.sessionId,
          userAgent: r.userAgent,
        }));
      return { sessions };
    }),

    /** DELETE /api/v1/me/sessions/:id. Another user's session id is indistinguishable from an unknown one (404). */
    revokeSession: authed(async (_req, ctx, routeCtx, session) => {
      const { id } = await paramsOf(routeCtx);
      if (!id || !/^[0-9a-f]{64}$/.test(id)) throw new AppError("not_found", "Session not found.");
      if (!(await d.sessions.revoke(ctx, id))) throw new AppError("not_found", "Session not found.");
      return noContent(id === session.sessionId ? clearCookies() : []);
    }),
  };
}

function parseBody(req: Request): Promise<Record<string, unknown>> {
  return parseJsonBody(req, bodySchema);
}

export type AuthHandlers = ReturnType<typeof createAuthHandlers>;

/** Used when Google sign-in is not configured: every auth endpoint answers 503 not_configured. */
export function createDisabledHandlers(logger: Logger): AuthHandlers {
  const off = route(async () => {
    throw new AppError("not_configured", "Sign-in is not configured on this server.");
  }, { logger });
  return { authed: () => off, start: off, callback: off, signout: off, signoutAll: off, me: off, updateMe: off, updateAppPreferences: off, updateLearningPreferences: off, completeOnboarding: off, listSessions: off, revokeSession: off };
}
