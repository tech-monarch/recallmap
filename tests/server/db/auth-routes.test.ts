import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { errorBodySchema } from "../../../src/contracts/errors";
import { meResponseSchema, sessionSummarySchema } from "../../../src/contracts/me";
import type { DbHandle } from "../../../src/server/db/client";
import { createAuthHandlers, createDisabledHandlers, type AuthHandlers } from "../../../src/server/http/auth-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import { AccountService } from "../../../src/server/modules/auth/account-service";
import { AuthService } from "../../../src/server/modules/auth/auth-service";
import { createGoogleIdTokenVerifier } from "../../../src/server/modules/auth/google-id-token";
import { OAuthStateRepository } from "../../../src/server/modules/auth/oauth-state-repository";
import { SessionRepository } from "../../../src/server/modules/auth/session-repository";
import { SessionService } from "../../../src/server/modules/auth/session-service";
import { PreferencesRepository } from "../../../src/server/modules/preferences/repository";
import { PreferencesService } from "../../../src/server/modules/preferences/service";
import { UsersRepository } from "../../../src/server/modules/users/repository";
import { UsersService } from "../../../src/server/modules/users/service";
import { createLogger } from "../../../src/server/platform/logger";
import { CLIENT_ID, FakeGoogle, makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { hasDb, resetAndMigrate } from "./helpers";

const SECRET = "s".repeat(40);
const ORIGIN = "http://localhost:3000";
const HOUR = 3_600_000;

type CallOpts = { method?: string; cookie?: string; body?: unknown; csrf?: boolean; origin?: string | null; headers?: Record<string, string> };

describe.skipIf(!hasDb)("auth and user HTTP endpoints (real PostgreSQL, mocked Google)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let google: FakeGoogle;
  let handlers: AuthHandlers;
  let limiter: RateLimiter;
  let logs: string[];
  let secure = false;
  let now = new Date("2026-11-08T10:00:00Z");
  const clock = () => now;
  const advance = (ms: number) => void (now = new Date(now.getTime() + ms));

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("routes-key");
  });
  afterAll(async () => void (await h?.close()));

  function build(opts: { secure?: boolean; rateLimit?: number } = {}) {
    secure = opts.secure ?? false;
    logs = [];
    google = new FakeGoogle(keys, clock);
    const sessions = new SessionService(new SessionRepository(h.db), { absoluteTtlHours: 24, idleTtlHours: 12, secret: SECRET }, clock);
    const auth = new AuthService({
      oauth: google,
      verifier: createGoogleIdTokenVerifier({ clientId: CLIENT_ID, getKey: keys.getKey, now: clock }),
      states: new OAuthStateRepository(h.db),
      accounts: new AccountService(h.db),
      sessions,
      secret: SECRET,
      stateTtlMinutes: 10,
      rotateAfterHours: 6,
      now: clock,
    });
    const prefs = new PreferencesService(new PreferencesRepository(h.db));
    limiter = new RateLimiter(opts.rateLimit ?? 1000, 60_000, () => now.getTime());
    handlers = createAuthHandlers({
      auth,
      users: new UsersService(new UsersRepository(h.db), prefs),
      prefs,
      sessions,
      appOrigin: secure ? "https://app.example.com" : ORIGIN,
      secureCookies: secure,
      limiter,
      logger: createLogger({ level: "debug", sink: (l) => logs.push(l) }),
      now: clock,
    });
  }
  beforeEach(async () => {
    now = new Date("2026-11-08T10:00:00Z");
    await h.pool.query("truncate users, oauth_states cascade");
    build();
  });

  const origin = () => (secure ? "https://app.example.com" : ORIGIN);
  function req(path: string, o: CallOpts = {}): Request {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.cookie) headers.cookie = o.cookie;
    const method = o.method ?? "GET";
    if (method !== "GET") {
      if (o.csrf !== false) headers["x-recallmap-client"] = "web";
      if (o.origin !== null) headers.origin = o.origin ?? origin();
      if (o.body !== undefined) headers["content-type"] = "application/json";
    }
    return new Request(`${origin()}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  }
  const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  const sessionName = () => (secure ? "__Host-rm_session" : "rm_session");
  const stateName = () => (secure ? "__Host-rm_oauth" : "rm_oauth");
  const valueOf = (setCookie: string) => setCookie.split(";")[0].split("=")[1];

  /** Real flow through start and callback. Returns the Cookie header to use afterwards. */
  async function signIn(spec: Parameters<FakeGoogle["issueCode"]>[0] = {}, next?: string) {
    const start = await handlers.start(req(`/api/v1/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`));
    expect(start.status).toBe(302);
    const stateCookie = cookieOf(start, stateName())!;
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const code = google.issueCode(spec);
    const cb = await handlers.callback(req(`/api/v1/auth/google/callback?code=${code}&state=${state}`, { cookie: `${stateName()}=${valueOf(stateCookie)}` }));
    const sc = cookieOf(cb, sessionName());
    return { cb, session: sc ? `${sessionName()}=${valueOf(sc)}` : null, token: sc ? valueOf(sc) : null };
  }
  async function me(cookie: string) {
    const res = await handlers.me(req("/api/v1/me", { cookie }));
    return { res, body: res.status === 200 ? meResponseSchema.parse(await res.json()) : errorBodySchema.parse(await res.json()) };
  }
  const errorCode = async (res: Response) => errorBodySchema.parse(await res.json()).error.code;

  describe("start", () => {
    it("redirects to the provider and sets a short-lived state cookie with safe attributes", async () => {
      const res = await handlers.start(req("/api/v1/auth/google/start?next=/dashboard/map"));
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toContain("fake.google.test");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const c = cookieOf(res, "rm_oauth")!;
      for (const part of ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=600"]) expect(c).toContain(part);
      expect(c).not.toContain("Secure");
      expect(c).not.toContain("Domain");
      expect(c).toContain(new URL(res.headers.get("location")!).searchParams.get("state")!);
    });

    it("uses __Host- and Secure when the app is served over https", async () => {
      build({ secure: true });
      const res = await handlers.start(req("/api/v1/auth/google/start"));
      const c = cookieOf(res, "__Host-rm_oauth")!;
      for (const part of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"]) expect(c).toContain(part);
      expect(c).not.toContain("Domain");
    });

    it("rate limits repeated starts from one client with a retry hint", async () => {
      build({ rateLimit: 3 });
      for (let i = 0; i < 3; i++) expect((await handlers.start(req("/api/v1/auth/google/start", { headers: { "x-forwarded-for": "198.51.100.7" } }))).status).toBe(302);
      const blocked = await handlers.start(req("/api/v1/auth/google/start", { headers: { "x-forwarded-for": "198.51.100.7" } }));
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(await errorCode(blocked)).toBe("rate_limited");
      expect((await handlers.start(req("/api/v1/auth/google/start", { headers: { "x-forwarded-for": "198.51.100.8" } }))).status).toBe(302); // another client is unaffected
    });
  });

  describe("callback", () => {
    it("registers a new user: session cookie with safe attributes, state cookie cleared, onboarding redirect", async () => {
      const { cb } = await signIn({ sub: "g-new", email: "new@example.com", name: "New User" });
      expect(cb.status).toBe(302);
      expect(cb.headers.get("location")).toBe(`${ORIGIN}/onboarding`);
      const s = cookieOf(cb, "rm_session")!;
      for (const part of ["HttpOnly", "SameSite=Lax", "Path=/"]) expect(s).toContain(part);
      expect(s).not.toContain("Domain");
      const maxAge = Number(/Max-Age=(\d+)/.exec(s)![1]);
      expect(maxAge).toBeGreaterThan(24 * 3600 - 5);
      expect(maxAge).toBeLessThanOrEqual(24 * 3600);
      expect(cookieOf(cb, "rm_oauth")).toContain("Max-Age=0");
      expect((await h.pool.query("select email, email_verified from users")).rows).toEqual([{ email: "new@example.com", email_verified: true }]);
    });

    it("session cookie is __Host- prefixed and Secure over https, and redirects stay on the configured origin", async () => {
      build({ secure: true });
      const { cb } = await signIn({});
      const s = cookieOf(cb, "__Host-rm_session")!;
      for (const part of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"]) expect(s).toContain(part);
      expect(s).not.toContain("Domain");
      expect(cb.headers.get("location")!.startsWith("https://app.example.com/")).toBe(true);
    });

    it("recognises a returning user and honours the saved destination once onboarded", async () => {
      const first = await signIn({ sub: "g-ret", email: "ret@example.com" });
      expect((await handlers.completeOnboarding(req("/api/v1/me/onboarding/complete", { method: "POST", cookie: first.session! }))).status).toBe(200);
      const again = await signIn({ sub: "g-ret", email: "ret@example.com" }, "/dashboard/map");
      expect(again.cb.headers.get("location")).toBe(`${ORIGIN}/dashboard/map`);
      expect((await h.pool.query("select count(*)::int n from users")).rows[0].n).toBe(1);
    });

    it("builds redirects from the configured origin, never from a spoofed Host header", async () => {
      const start = await handlers.start(req("/api/v1/auth/google/start"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const code = google.issueCode({});
      // Next.js derives req.url from the Host header, so a spoofed Host yields an attacker-controlled URL origin.
      const spoofed = new Request(`https://evil.example.com/api/v1/auth/google/callback?code=${code}&state=${state}`, {
        headers: { cookie: `rm_oauth=${state}`, host: "evil.example.com", "x-forwarded-host": "evil.example.com" },
      });
      const cb = await handlers.callback(spoofed);
      expect(cb.headers.get("location")!.startsWith(`${ORIGIN}/`)).toBe(true);
      expect(cb.headers.get("location")).not.toContain("evil.example.com");
      const failed = await handlers.callback(new Request("https://evil.example.com/api/v1/auth/google/callback?error=access_denied"));
      expect(failed.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=denied`);
    });

    const failures: Array<[string, () => Promise<Response>, string]> = [];
    const fail = (name: string, code: string, run: () => Promise<Response>) => failures.push([name, run, code]);
    fail("state cookie missing", "invalid_state", async () => {
      const start = await handlers.start(req("/api/v1/auth/google/start"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      return handlers.callback(req(`/api/v1/auth/google/callback?code=${google.issueCode({})}&state=${state}`));
    });
    fail("state cookie belongs to another flow", "invalid_state", async () => {
      const start = await handlers.start(req("/api/v1/auth/google/start"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      return handlers.callback(req(`/api/v1/auth/google/callback?code=${google.issueCode({})}&state=${state}`, { cookie: "rm_oauth=forged" }));
    });
    fail("unknown state", "invalid_state", () => handlers.callback(req("/api/v1/auth/google/callback?code=abc&state=forged", { cookie: "rm_oauth=forged" })));
    fail("no parameters", "invalid_state", () => handlers.callback(req("/api/v1/auth/google/callback")));
    fail("user denied consent", "denied", () => handlers.callback(req("/api/v1/auth/google/callback?error=access_denied")));
    fail("code exchange fails", "exchange_failed", async () => {
      const start = await handlers.start(req("/api/v1/auth/google/start"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      return handlers.callback(req(`/api/v1/auth/google/callback?code=${google.issueCode("fail")}&state=${state}`, { cookie: `rm_oauth=${state}` }));
    });
    it.each(failures)("%s: redirects to sign-in with a short code, clears the state cookie, sets no session", async (_n, run, code) => {
      const res = await run();
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=${code}`);
      expect(cookieOf(res, "rm_oauth")).toContain("Max-Age=0");
      expect(cookieOf(res, "rm_session")).toBeUndefined();
      expect((await h.pool.query("select count(*)::int n from sessions")).rows[0].n).toBe(0);
    });

    it("rejects invalid ID tokens and unverified email, with no session", async () => {
      const bad = [{ issuer: "https://evil.example.com" }, { audience: "other" }, { expiresIn: -600, issuedAt: -4000 }, { nonce: "other-flow" }];
      for (const spec of bad) expect((await signIn(spec)).cb.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=invalid_token`);
      expect((await signIn({ emailVerified: false })).cb.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=email_unverified`);
      expect((await h.pool.query("select count(*)::int n from sessions")).rows[0].n).toBe(0);
    });

    it("refuses to merge a different Google account into an existing email", async () => {
      await signIn({ sub: "g-owner", email: "same@example.com" });
      const res = (await signIn({ sub: "g-other", email: "same@example.com" })).cb;
      expect(res.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=account_conflict`);
      expect((await h.pool.query("select count(*)::int n from users")).rows[0].n).toBe(1);
    });

    it("reports infrastructure failures as 'unavailable' or 'server_error' without leaking detail", async () => {
      const mk = (err: Error) =>
        createAuthHandlers({
          auth: { completeLogin: async () => { throw err; } } as unknown as AuthService,
          users: {} as UsersService, prefs: {} as PreferencesService, sessions: {} as SessionService,
          appOrigin: ORIGIN, secureCookies: false, limiter, logger: createLogger({ level: "silent" }),
        });
      const down = await mk(Object.assign(new Error("connect ECONNREFUSED postgres://u:secretpw@db/x"), { code: "ECONNREFUSED" })).callback(req("/api/v1/auth/google/callback?code=a&state=b", { cookie: "rm_oauth=b" }));
      expect(down.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=unavailable`);
      const boom = await mk(new Error("SELECT secret FROM users")).callback(req("/api/v1/auth/google/callback?code=a&state=b", { cookie: "rm_oauth=b" }));
      expect(boom.headers.get("location")).toBe(`${ORIGIN}/auth/login?error=server_error`);
      expect(`${down.headers.get("location")}${boom.headers.get("location")}`).not.toContain("secretpw");
    });
  });

  describe("authenticated user endpoints", () => {
    it("rejects requests without a valid session (401, standard envelope, no data)", async () => {
      const none = await handlers.me(req("/api/v1/me"));
      expect(none.status).toBe(401);
      expect(await errorCode(none)).toBe("unauthenticated");
      expect(cookieOf(none, "rm_session")).toBeUndefined();
      const forged = await handlers.me(req("/api/v1/me", { cookie: `rm_session=${"x".repeat(43)}` }));
      expect(forged.status).toBe(401);
      expect(cookieOf(forged, "rm_session")).toContain("Max-Age=0"); // dead cookie is cleared
    });

    it("returns the signed-in user's profile and defaults, uncached, with a request id", async () => {
      const { session } = await signIn({ sub: "g-1", email: "me@example.com", name: "Me" });
      const { res, body } = await me(session!);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-request-id")).toMatch(/^req_/);
      expect(body).toMatchObject({ email: "me@example.com", name: "Me", onboarded: false, emailVerified: true });
      expect((body as { appPreferences: { theme: string } }).appPreferences.theme).toBe("system");
    });

    it("never trusts a user id supplied by the client", async () => {
      const a = await signIn({ sub: "g-a", email: "a@example.com", name: "Alice" });
      const b = await signIn({ sub: "g-b", email: "b@example.com", name: "Bob" });
      const idB = ((await me(b.session!)).body as { id: string }).id;
      const viaQuery = await handlers.me(req(`/api/v1/me?userId=${idB}&id=${idB}`, { cookie: a.session!, headers: { "x-user-id": idB } }));
      expect((await viaQuery.json()).name).toBe("Alice");
      for (const body of [{ userId: idB, name: "X" }, { id: idB, name: "X" }, { email: "evil@example.com" }, { name: "X", onboardedAt: "2020-01-01" }]) {
        const res = await handlers.updateMe(req("/api/v1/me", { method: "PATCH", cookie: a.session!, body }));
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      expect(((await me(b.session!)).body as { name: string }).name).toBe("Bob");
    });

    it("updates only the display name, validated", async () => {
      const { session } = await signIn({ name: "Old" });
      const ok = await handlers.updateMe(req("/api/v1/me", { method: "PATCH", cookie: session!, body: { name: "  New Name  " } }));
      expect(ok.status).toBe(200);
      expect((await ok.json()).name).toBe("New Name");
      for (const name of ["", "   ", "x".repeat(101), 5]) expect((await handlers.updateMe(req("/api/v1/me", { method: "PATCH", cookie: session!, body: { name } }))).status).toBe(400);
      expect((await handlers.updateMe(req("/api/v1/me", { method: "PATCH", cookie: session!, body: "not json" as unknown as object }))).status).toBe(400);
    });

    it("saves app and learning preferences for the caller only, and rejects bad or smuggled input", async () => {
      const a = await signIn({ sub: "g-a", email: "a@example.com" });
      const b = await signIn({ sub: "g-b", email: "b@example.com" });
      const put = await handlers.updateAppPreferences(req("/api/v1/me/app-preferences", { method: "PUT", cookie: a.session!, body: { theme: "dark", mapLayout: "dynamic" } }));
      expect(put.status).toBe(200);
      expect(await put.json()).toMatchObject({ theme: "dark", mapLayout: "dynamic" });
      const lp = await handlers.updateLearningPreferences(req("/api/v1/me/learning-preferences", { method: "PUT", cookie: a.session!, body: { goals: "Pass the exam", explanationStyle: ["examples"] } }));
      expect(lp.status).toBe(200);
      const bMe = (await me(b.session!)).body as { appPreferences: { theme: string }; learningPreferences: { goals: string } };
      expect(bMe.appPreferences.theme).toBe("system");
      expect(bMe.learningPreferences.goals).toBe("");
      for (const body of [{ theme: "neon" }, { mapLayout: "circle" }, { userId: "x", theme: "dark" }]) {
        expect((await handlers.updateAppPreferences(req("/api/v1/me/app-preferences", { method: "PUT", cookie: a.session!, body }))).status).toBe(400);
      }
      expect((await handlers.updateLearningPreferences(req("/api/v1/me/learning-preferences", { method: "PUT", cookie: a.session!, body: { goals: "g".repeat(301) } }))).status).toBe(400);
    });

    it("completes onboarding idempotently and then sends the user to the dashboard on the next sign-in", async () => {
      const { session } = await signIn({ sub: "g-ob", email: "ob@example.com" });
      const first = await handlers.completeOnboarding(req("/api/v1/me/onboarding/complete", { method: "POST", cookie: session! }));
      const stamp = (await h.pool.query("select onboarded_at from users")).rows[0].onboarded_at as Date;
      expect((await first.json()).onboarded).toBe(true);
      advance(HOUR);
      await handlers.completeOnboarding(req("/api/v1/me/onboarding/complete", { method: "POST", cookie: session! }));
      expect((await h.pool.query("select onboarded_at from users")).rows[0].onboarded_at).toEqual(stamp);
      expect((await signIn({ sub: "g-ob", email: "ob@example.com" })).cb.headers.get("location")).toBe(`${ORIGIN}/dashboard`);
    });
  });

  describe("CSRF protection on state-changing requests", () => {
    it.each([
      ["no Origin header", { origin: null }],
      ["a foreign Origin", { origin: "https://evil.example.com" }],
      ["a lookalike Origin", { origin: "http://localhost:3000.evil.example.com" }],
      ["no client header", { csrf: false }],
    ] as Array<[string, CallOpts]>)("rejects %s", async (_n, opts) => {
      const { session } = await signIn({ name: "Keep" });
      for (const call of [
        () => handlers.updateMe(req("/api/v1/me", { method: "PATCH", cookie: session!, body: { name: "Hacked" }, ...opts })),
        () => handlers.completeOnboarding(req("/api/v1/me/onboarding/complete", { method: "POST", cookie: session!, ...opts })),
        () => handlers.signout(req("/api/v1/auth/signout", { method: "POST", cookie: session!, ...opts })),
        () => handlers.signoutAll(req("/api/v1/auth/signout-all", { method: "POST", cookie: session!, ...opts })),
      ]) {
        const res = await call();
        expect(res.status).toBe(403);
        expect(await errorCode(res)).toBe("forbidden");
      }
      const after = await me(session!);
      expect((after.body as { name: string }).name).toBe("Keep"); // nothing changed and the session still works
    });
  });

  describe("sessions, sign-out and cross-user attempts", () => {
    it("lists only the caller's sessions and marks the current one", async () => {
      const a1 = await signIn({ sub: "g-a", email: "a@example.com" });
      await signIn({ sub: "g-a", email: "a@example.com" });
      await signIn({ sub: "g-b", email: "b@example.com" });
      const res = await handlers.listSessions(req("/api/v1/me/sessions", { cookie: a1.session! }));
      const { sessions } = (await res.json()) as { sessions: unknown[] };
      const parsed = sessions.map((s) => sessionSummarySchema.parse(s));
      expect(parsed).toHaveLength(2);
      expect(parsed.filter((s) => s.current)).toHaveLength(1);
      expect(JSON.stringify(parsed)).not.toContain("ip_hash");
    });

    it("cannot revoke another user's session by guessing or copying its id", async () => {
      const a = await signIn({ sub: "g-a", email: "a@example.com" });
      const b = await signIn({ sub: "g-b", email: "b@example.com" });
      const bId = (await (await handlers.listSessions(req("/api/v1/me/sessions", { cookie: b.session! }))).json()).sessions[0].id as string;
      const res = await handlers.revokeSession(req(`/api/v1/me/sessions/${bId}`, { method: "DELETE", cookie: a.session! }), { params: Promise.resolve({ id: bId }) });
      expect(res.status).toBe(404);
      expect((await me(b.session!)).res.status).toBe(200); // still valid
      for (const bad of ["../../etc", "x", "G".repeat(64), "0".repeat(64)]) {
        expect((await handlers.revokeSession(req(`/api/v1/me/sessions/${bad}`, { method: "DELETE", cookie: a.session! }), { params: Promise.resolve({ id: bad }) })).status).toBe(404);
      }
    });

    it("revokes one of the caller's own sessions, and revoking the current one clears the cookie", async () => {
      const first = await signIn({ sub: "g-a", email: "a@example.com" });
      const second = await signIn({ sub: "g-a", email: "a@example.com" });
      const list = (await (await handlers.listSessions(req("/api/v1/me/sessions", { cookie: first.session! }))).json()).sessions as Array<{ id: string; current: boolean }>;
      const other = list.find((s) => !s.current)!;
      const del = await handlers.revokeSession(req(`/api/v1/me/sessions/${other.id}`, { method: "DELETE", cookie: first.session! }), { params: Promise.resolve({ id: other.id }) });
      expect(del.status).toBe(204);
      expect((await me(second.session!)).res.status).toBe(401);
      const current = list.find((s) => s.current)!;
      const selfDel = await handlers.revokeSession(req(`/api/v1/me/sessions/${current.id}`, { method: "DELETE", cookie: first.session! }), { params: Promise.resolve({ id: current.id }) });
      expect(selfDel.status).toBe(204);
      expect(cookieOf(selfDel, "rm_session")).toContain("Max-Age=0");
      expect((await me(first.session!)).res.status).toBe(401);
    });

    it("signs out: 204, cookie cleared, session dead; repeat and sessionless sign-outs are harmless", async () => {
      const { session } = await signIn({});
      const out = await handlers.signout(req("/api/v1/auth/signout", { method: "POST", cookie: session! }));
      expect(out.status).toBe(204);
      expect(cookieOf(out, "rm_session")).toContain("Max-Age=0");
      expect((await me(session!)).res.status).toBe(401);
      expect((await handlers.signout(req("/api/v1/auth/signout", { method: "POST", cookie: session! }))).status).toBe(204);
      expect((await handlers.signout(req("/api/v1/auth/signout", { method: "POST" }))).status).toBe(204);
    });

    it("signs out everywhere for the caller only", async () => {
      const a1 = await signIn({ sub: "g-a", email: "a@example.com" });
      const a2 = await signIn({ sub: "g-a", email: "a@example.com" });
      const b = await signIn({ sub: "g-b", email: "b@example.com" });
      expect((await handlers.signoutAll(req("/api/v1/auth/signout-all", { method: "POST", cookie: a1.session! }))).status).toBe(204);
      expect((await me(a1.session!)).res.status).toBe(401);
      expect((await me(a2.session!)).res.status).toBe(401);
      expect((await me(b.session!)).res.status).toBe(200);
    });

    it("treats expired and idle sessions as signed out", async () => {
      const { session } = await signIn({});
      advance(13 * HOUR);
      expect((await me(session!)).res.status).toBe(401);
    });

    it("rotates an old session: new cookie issued, old token stops working, absolute expiry unchanged", async () => {
      const { session, token } = await signIn({});
      const before = (await h.pool.query("select expires_at from sessions")).rows[0].expires_at as Date;
      advance(7 * HOUR);
      await h.pool.query("update sessions set last_seen_at = $1", [now]); // user is active, so only age triggers rotation
      const res = await handlers.me(req("/api/v1/me", { cookie: session! }));
      expect(res.status).toBe(200);
      const fresh = cookieOf(res, "rm_session")!;
      expect(valueOf(fresh)).not.toBe(token);
      expect((await me(session!)).res.status).toBe(401);
      expect((await me(`rm_session=${valueOf(fresh)}`)).res.status).toBe(200);
      const alive = (await h.pool.query("select expires_at from sessions where revoked_at is null")).rows;
      expect(alive).toHaveLength(1);
      expect(alive[0].expires_at).toEqual(before);
    });
  });

  describe("when sign-in is not configured", () => {
    it("every endpoint answers 503 not_configured", async () => {
      const off = createDisabledHandlers(createLogger({ level: "silent" }));
      for (const call of [off.start, off.callback, off.me, off.signout, off.listSessions]) {
        const res = await call(req("/api/v1/me"));
        expect(res.status).toBe(503);
        expect(await errorCode(res)).toBe("not_configured");
      }
    });
  });

  describe("logging hygiene", () => {
    it("never writes tokens, codes, states, ID tokens or emails to the logs", async () => {
      const start = await handlers.start(req("/api/v1/auth/google/start"));
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const code = google.issueCode({ email: "private.person@example.com", name: "Private Person" });
      const cb = await handlers.callback(req(`/api/v1/auth/google/callback?code=${code}&state=${state}`, { cookie: `rm_oauth=${state}` }));
      const token = valueOf(cookieOf(cb, "rm_session")!);
      await handlers.me(req("/api/v1/me", { cookie: `rm_session=${token}` }));
      await handlers.callback(req("/api/v1/auth/google/callback?code=zzz&state=forged", { cookie: "rm_oauth=forged" }));
      const all = logs.join("\n");
      expect(all.length).toBeGreaterThan(0);
      for (const secret of [token, state, code, "private.person@example.com", "Private Person", google.last!.codeVerifier, google.last!.nonce, "eyJ"]) expect(all, secret).not.toContain(secret);
    });
  });
});
