import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbHandle } from "../../../src/server/db/client";
import { AccountService } from "../../../src/server/modules/auth/account-service";
import { AuthFlowError, AuthService, type AuthFlowFailure } from "../../../src/server/modules/auth/auth-service";
import { createGoogleIdTokenVerifier } from "../../../src/server/modules/auth/google-id-token";
import { OAuthStateRepository } from "../../../src/server/modules/auth/oauth-state-repository";
import { SessionRepository } from "../../../src/server/modules/auth/session-repository";
import { SessionService } from "../../../src/server/modules/auth/session-service";
import { hashSessionToken } from "../../../src/server/modules/auth/tokens";
import { UsersRepository } from "../../../src/server/modules/users/repository";
import { CLIENT_ID, FakeGoogle, makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { hasDb, resetAndMigrate } from "./helpers";

const SECRET = "s".repeat(40);
const HOUR = 3_600_000;

describe.skipIf(!hasDb)("Google sign-in flow (real PostgreSQL, mocked Google)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let google: FakeGoogle;
  let auth: AuthService;
  let sessions: SessionService;
  let users: UsersRepository;
  let now = new Date("2026-11-08T10:00:00Z");
  const advance = (ms: number) => void (now = new Date(now.getTime() + ms));
  const clock = () => now;

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("flow-key");
    users = new UsersRepository(h.db);
  });
  afterAll(async () => void (await h?.close()));

  beforeEach(async () => {
    now = new Date("2026-11-08T10:00:00Z");
    await h.pool.query("truncate users, oauth_states cascade");
    google = new FakeGoogle(keys, clock);
    sessions = new SessionService(new SessionRepository(h.db), { absoluteTtlHours: 24, idleTtlHours: 12, secret: SECRET }, clock);
    auth = new AuthService({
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
  });

  /** Runs a full sign-in: begin, then callback with the state cookie the route would have set. */
  async function signIn(spec: Parameters<FakeGoogle["issueCode"]>[0] = {}, opts: { next?: string; cookie?: string | null; state?: string } = {}) {
    const begin = await auth.beginLogin({ next: opts.next });
    const code = google.issueCode(spec);
    return auth.completeLogin({
      code,
      state: opts.state ?? begin.state,
      cookieState: opts.cookie === undefined ? begin.state : opts.cookie,
      userAgent: "TestAgent/1.0",
      ip: "203.0.113.9",
    });
  }
  async function failure(p: Promise<unknown>): Promise<AuthFlowError> {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(AuthFlowError);
      return e as AuthFlowError;
    }
    throw new Error("expected the sign-in to fail");
  }
  const counts = async () => ({
    users: (await h.pool.query("select count(*)::int n from users")).rows[0].n as number,
    identities: (await h.pool.query("select count(*)::int n from auth_identities")).rows[0].n as number,
    sessions: (await h.pool.query("select count(*)::int n from sessions")).rows[0].n as number,
  });

  describe("new user registration", () => {
    it("creates the user, the Google identity and a session, and sends the user to onboarding", async () => {
      const r = await signIn({ sub: "sub-new", email: "ada@example.com", name: "Ada Lovelace", picture: "https://lh3.example.com/a.png" });
      expect(r.newUser).toBe(true);
      expect(r.redirectTo).toBe("/onboarding");
      const user = (await h.pool.query("select * from users")).rows[0];
      expect(user).toMatchObject({ email: "ada@example.com", email_verified: true, name: "Ada Lovelace", status: "active", onboarded_at: null });
      expect(user.avatar_url).toBe("https://lh3.example.com/a.png");
      const ident = (await h.pool.query("select * from auth_identities")).rows[0];
      expect(ident).toMatchObject({ provider: "google", provider_subject: "sub-new", user_id: user.id });
      expect((await auth.authenticate(r.token))?.userId).toBe(user.id);
    });

    it("binds the PKCE verifier and nonce to the sign-in, and stores neither in the clear", async () => {
      const begin = await auth.beginLogin({});
      const row = (await h.pool.query("select * from oauth_states")).rows[0];
      expect(row.state_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(begin.state);
      expect(JSON.stringify(row)).not.toContain(google.last!.codeVerifier);
      expect(JSON.stringify(row)).not.toContain(google.last!.nonce);
      expect(row.code_verifier_enc.startsWith("v1.")).toBe(true);
      expect(google.last!.codeVerifier.length).toBeGreaterThanOrEqual(43);
      // the real exchange receives exactly the verifier from the authorization step
      const code = google.issueCode({});
      await auth.completeLogin({ code, state: begin.state, cookieState: begin.state });
      expect(google.exchanges[0].codeVerifier).toBe(google.last!.codeVerifier);
    });

    it("stores only the hash of the session token", async () => {
      const r = await signIn({});
      const dump = JSON.stringify((await h.pool.query("select * from sessions")).rows);
      expect(dump).not.toContain(r.token);
      expect(dump).toContain(hashSessionToken(r.token));
      expect(dump).not.toContain("203.0.113.9"); // IP kept only as a keyed hash
    });

    it("rejects an http avatar URL and truncates nothing it should not", async () => {
      await signIn({ picture: "http://insecure.example.com/a.png" });
      expect((await h.pool.query("select avatar_url from users")).rows[0].avatar_url).toBeNull();
    });
  });

  describe("returning users", () => {
    it("recognises the same Google account, creates no duplicate, and honours the saved destination after onboarding", async () => {
      const first = await signIn({ sub: "sub-r", email: "ret@example.com" });
      const userId = (await auth.authenticate(first.token))!.userId;
      await users.markOnboarded({ requestId: "r", userId });
      const again = await signIn({ sub: "sub-r", email: "ret@example.com" }, { next: "/dashboard/map" });
      expect(again.newUser).toBe(false);
      expect(again.redirectTo).toBe("/dashboard/map");
      expect(await counts()).toMatchObject({ users: 1, identities: 1, sessions: 2 });
      expect((await auth.authenticate(again.token))?.userId).toBe(userId);
    });

    it("sends a user who has not finished onboarding back to onboarding", async () => {
      await signIn({ sub: "sub-o" });
      expect((await signIn({ sub: "sub-o" }, { next: "/dashboard" })).redirectTo).toBe("/onboarding");
    });

    it("never overwrites a display name the user chose, but fills an empty one", async () => {
      const first = await signIn({ sub: "sub-n", name: "From Google" });
      const userId = (await auth.authenticate(first.token))!.userId;
      await users.updateName({ requestId: "r", userId }, "Chosen Name");
      await signIn({ sub: "sub-n", name: "Changed At Google" });
      expect((await h.pool.query("select name from users")).rows[0].name).toBe("Chosen Name");
      await h.pool.query("update users set name = null");
      await signIn({ sub: "sub-n", name: "Fresh Name" });
      expect((await h.pool.query("select name from users")).rows[0].name).toBe("Fresh Name");
    });

    it("follows an email change on the same Google account when the new address is free", async () => {
      await signIn({ sub: "sub-e", email: "old@example.com" });
      await signIn({ sub: "sub-e", email: "new@example.com" });
      expect((await h.pool.query("select email from users")).rows).toEqual([{ email: "new@example.com" }]);
    });

    it("keeps the old email when the new one already belongs to someone else", async () => {
      await signIn({ sub: "sub-a", email: "a@example.com" });
      await signIn({ sub: "sub-b", email: "b@example.com" });
      await signIn({ sub: "sub-b", email: "a@example.com" }); // b's Google account now reports a's address
      const rows = (await h.pool.query("select email from users order by email")).rows.map((r) => r.email);
      expect(rows).toEqual(["a@example.com", "b@example.com"]);
    });
  });

  describe("account-linking edge cases", () => {
    it("never links a different Google account to an existing email (no silent merge, no duplicate, no session)", async () => {
      await signIn({ sub: "sub-owner", email: "shared@example.com" });
      const before = await counts();
      const f = await failure(signIn({ sub: "sub-intruder", email: "shared@example.com" }));
      expect(f.code).toBe("account_conflict");
      expect(await counts()).toEqual(before);
    });

    it("treats email case differences as the same address", async () => {
      await signIn({ sub: "sub-1", email: "Case@Example.com" });
      expect((await failure(signIn({ sub: "sub-2", email: "case@example.COM" }))).code).toBe("account_conflict");
    });

    it("refuses suspended and deleting accounts without issuing a session", async () => {
      for (const status of ["suspended", "deleting"]) {
        await h.pool.query("truncate users cascade");
        await signIn({ sub: "sub-d", email: "d@example.com" });
        await h.pool.query("update users set status = $1", [status]);
        const before = await counts();
        expect((await failure(signIn({ sub: "sub-d", email: "d@example.com" }))).code, status).toBe("account_disabled");
        expect(await counts()).toEqual(before);
      }
    });

    it("creates exactly one account when the same person's first sign-ins run at the same moment (full flow)", async () => {
      const beginA = await auth.beginLogin({});
      const reqA = { ...google.last! };
      const beginB = await auth.beginLogin({});
      const reqB = { ...google.last! };
      const spec = { sub: "sub-race", email: "race@example.com" };
      const codeA = google.issueCode(spec, reqA);
      const codeB = google.issueCode(spec, reqB);
      const results = await Promise.all([
        auth.completeLogin({ code: codeA, state: beginA.state, cookieState: beginA.state }),
        auth.completeLogin({ code: codeB, state: beginB.state, cookieState: beginB.state }),
      ]);
      expect(results.filter((r) => r.newUser)).toHaveLength(1);
      expect(await counts()).toMatchObject({ users: 1, identities: 1, sessions: 2 });
      for (const r of results) expect(await auth.authenticate(r.token)).not.toBeNull();
    });

    it("resolves two truly concurrent first sign-ins for the same account to one user (account service level)", async () => {
      const accounts = new AccountService(h.db);
      const claims = { sub: "sub-concurrent", email: "conc@example.com", name: "C" } as const;
      const results = await Promise.all(Array.from({ length: 8 }, () => accounts.resolveGoogleLogin(claims)));
      expect(new Set(results.map((r) => ("userId" in r ? r.userId : "x"))).size).toBe(1);
      expect(results.filter((r) => r.kind === "created")).toHaveLength(1);
      expect(results.filter((r) => r.kind === "returning")).toHaveLength(7);
      expect(await counts()).toMatchObject({ users: 1, identities: 1 });
    });
  });

  describe("OAuth state, PKCE and callback validation", () => {
    const expectFailure = async (p: Promise<unknown>, code: AuthFlowFailure) => {
      expect((await failure(p)).code).toBe(code);
      expect((await counts()).sessions).toBe(0);
    };

    it("rejects a missing or mismatching state cookie (login CSRF)", async () => {
      await expectFailure(signIn({}, { cookie: null }), "invalid_state");
      await expectFailure(signIn({}, { cookie: "someone-elses-state" }), "invalid_state");
    });

    it("rejects an unknown state and a missing code or state", async () => {
      await expectFailure(signIn({}, { state: "forged", cookie: "forged" }), "invalid_state");
      await expectFailure(auth.completeLogin({ code: null, state: "x", cookieState: "x" }), "invalid_state");
      await expectFailure(auth.completeLogin({ code: "c", state: null, cookieState: null }), "invalid_state");
    });

    it("treats the state as single use: a replayed callback fails", async () => {
      const begin = await auth.beginLogin({});
      const code = google.issueCode({});
      await auth.completeLogin({ code, state: begin.state, cookieState: begin.state });
      const after = await counts();
      expect(after.sessions).toBe(1);
      expect((await failure(auth.completeLogin({ code: google.issueCode({}), state: begin.state, cookieState: begin.state }))).code).toBe("invalid_state");
      expect(await counts()).toEqual(after); // the replay created nothing
      expect((await h.pool.query("select count(*)::int n from oauth_states")).rows[0].n).toBe(0);
    });

    it("rejects an expired state and still consumes it", async () => {
      const begin = await auth.beginLogin({});
      advance(11 * 60_000);
      await expectFailure(auth.completeLogin({ code: google.issueCode({}), state: begin.state, cookieState: begin.state }), "expired_state");
      expect((await h.pool.query("select count(*)::int n from oauth_states")).rows[0].n).toBe(0);
    });

    it("rejects a tampered stored verifier", async () => {
      const begin = await auth.beginLogin({});
      await h.pool.query("update oauth_states set code_verifier_enc = 'v1.AAAA.AAAA.AAAA'");
      await expectFailure(auth.completeLogin({ code: google.issueCode({}), state: begin.state, cookieState: begin.state }), "invalid_state");
    });

    it("reports a provider-side denial without calling Google", async () => {
      const begin = await auth.beginLogin({});
      await expectFailure(auth.completeLogin({ error: "access_denied", state: begin.state, cookieState: begin.state }), "denied");
      expect(google.exchanges).toHaveLength(0);
    });

    it("reports a failed code exchange generically", async () => {
      await expectFailure(signIn("fail"), "exchange_failed");
    });

    it("cleans up expired state rows when a new sign-in begins", async () => {
      await auth.beginLogin({});
      advance(30 * 60_000);
      await auth.beginLogin({});
      expect((await h.pool.query("select count(*)::int n from oauth_states")).rows[0].n).toBe(1);
    });

    it("ignores an unsafe next destination", async () => {
      await signIn({ sub: "s-1" });
      await h.pool.query("update users set onboarded_at = now()");
      for (const bad of ["//evil.example.com", "https://evil.example.com", "/api/v1/me", "javascript:alert(1)"]) {
        expect((await signIn({ sub: "s-1" }, { next: bad })).redirectTo, bad).toBe("/dashboard");
      }
    });
  });

  describe("ID token failures surface as generic sign-in failures", () => {
    const cases: Array<[string, Parameters<FakeGoogle["issueCode"]>[0], AuthFlowFailure, string]> = [
      ["wrong issuer", { issuer: "https://evil.example.com" }, "invalid_token", "issuer"],
      ["wrong audience", { audience: "another.apps.googleusercontent.com" }, "invalid_token", "audience"],
      ["expired token", { expiresIn: -600, issuedAt: -4000 }, "invalid_token", "expired"],
      ["unverified email", { emailVerified: false }, "email_unverified", "email_unverified"],
      ["nonce from another sign-in", { nonce: "not-this-signin" }, "invalid_token", "nonce"],
      ["missing nonce", { nonce: null }, "invalid_token", "nonce"],
      ["missing subject", { sub: null }, "invalid_token", "claims"],
    ];
    it.each(cases)("%s", async (_n, spec, code, detail) => {
      const f = await failure(signIn(spec));
      expect(f.code).toBe(code);
      expect(f.detail).toBe(detail);
      expect(await counts()).toEqual({ users: 0, identities: 0, sessions: 0 });
    });

    it("rejects a token signed with a key Google did not publish", async () => {
      const f = await failure(signIn({ keys: await makeKeys("flow-key") }));
      expect(f.code).toBe("invalid_token");
      expect(f.detail).toBe("signature");
    });

    it("never puts token contents or provider detail in the error message", async () => {
      const f = await failure(signIn({ emailVerified: false, email: "leak@example.com" }));
      expect(f.message).not.toContain("leak@example.com");
      expect(f.message).not.toContain("eyJ");
    });
  });

  describe("sessions: rotation, expiry, revocation, sign-out", () => {
    it("rotates after the configured age, keeps the absolute expiry, and invalidates the old token", async () => {
      const r = await signIn({});
      advance(7 * HOUR);
      await sessions.validate(r.token); // keep it active (idle limit 12h)
      const a = await auth.authenticate(r.token);
      expect(a?.rotated).toBeDefined();
      expect(a!.rotated!.expiresAt.getTime()).toBe(r.expiresAt.getTime());
      expect(await auth.authenticate(r.token)).toBeNull();
      expect((await auth.authenticate(a!.rotated!.token))?.userId).toBe(a!.userId);
    });

    it("does not rotate a young session", async () => {
      const r = await signIn({});
      advance(HOUR);
      expect((await auth.authenticate(r.token))?.rotated).toBeUndefined();
    });

    it("expires by absolute age and by inactivity", async () => {
      const r = await signIn({});
      advance(13 * HOUR);
      expect(await auth.authenticate(r.token)).toBeNull(); // idle 13h > 12h
      const r2 = await signIn({ sub: "sub-x", email: "x@example.com" });
      for (let i = 0; i < 23; i++) {
        advance(HOUR);
        const a = await auth.authenticate(r2.token);
        if (a?.rotated) r2.token = a.rotated.token;
        expect(a, `hour ${i + 1}`).not.toBeNull();
      }
      advance(2 * HOUR);
      expect(await auth.authenticate(r2.token)).toBeNull(); // absolute 24h
    });

    it("signs out: the session stops working, repeated and unknown sign-outs are harmless", async () => {
      const r = await signIn({});
      await auth.signOut(r.token);
      expect(await auth.authenticate(r.token)).toBeNull();
      await expect(auth.signOut(r.token)).resolves.toBeUndefined();
      await expect(auth.signOut("x".repeat(43))).resolves.toBeUndefined();
      await expect(auth.signOut(null)).resolves.toBeUndefined();
    });

    it("signs out everywhere for one user only", async () => {
      const a1 = await signIn({ sub: "sub-a", email: "a@example.com" });
      const a2 = await signIn({ sub: "sub-a", email: "a@example.com" });
      const b1 = await signIn({ sub: "sub-b", email: "b@example.com" });
      const userA = (await auth.authenticate(a1.token))!.userId;
      expect(await auth.signOutEverywhere({ requestId: "r", userId: userA })).toBe(2);
      expect(await auth.authenticate(a1.token)).toBeNull();
      expect(await auth.authenticate(a2.token)).toBeNull();
      expect(await auth.authenticate(b1.token)).not.toBeNull();
    });

    it("rejects invalid, empty and forged tokens", async () => {
      for (const t of [null, undefined, "", "short", "x".repeat(43), "!".repeat(43)]) expect(await auth.authenticate(t)).toBeNull();
    });
  });
});
