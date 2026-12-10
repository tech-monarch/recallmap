import { timingSafeEqual } from "node:crypto";
import { generateCodeVerifier, generateState } from "arctic";
import type { UserContext } from "../../platform/request-context";
import type { AccountService } from "./account-service";
import { open, seal } from "./crypto-box";
import type { GoogleOAuthClient } from "./google-client";
import { IdTokenError, sha256Hex, type IdTokenVerifier } from "./google-id-token";
import type { OAuthStateRepository } from "./oauth-state-repository";
import { DEFAULT_AFTER_LOGIN, safeNextPath } from "./safe-redirect";
import type { SessionService } from "./session-service";

/** Stable, non-sensitive failure codes. The browser only ever sees these (as ?error=), never provider detail. */
export type AuthFlowFailure =
  | "denied"
  | "invalid_state"
  | "expired_state"
  | "exchange_failed"
  | "invalid_token"
  | "email_unverified"
  | "account_conflict"
  | "account_disabled";

export class AuthFlowError extends Error {
  readonly code: AuthFlowFailure;
  /** Internal detail for logs only (for example the ID-token rejection reason). Never shown to users. */
  readonly detail?: string;
  constructor(code: AuthFlowFailure, detail?: string) {
    super(`sign-in failed: ${code}`);
    this.name = "AuthFlowError";
    this.code = code;
    this.detail = detail;
  }
}

export type AuthServiceDeps = {
  oauth: GoogleOAuthClient;
  verifier: IdTokenVerifier;
  states: OAuthStateRepository;
  accounts: AccountService;
  sessions: SessionService;
  /** SESSION_SECRET: seals the PKCE verifier at rest. */
  secret: string;
  stateTtlMinutes: number;
  rotateAfterHours: number;
  now?: () => Date;
};

export type Authenticated = Readonly<{
  userId: string;
  sessionId: string;
  expiresAt: Date;
  /** Present when the session was rotated on this request; the caller must set the new cookie. */
  rotated?: Readonly<{ token: string; expiresAt: Date }>;
}>;

const HOUR = 3_600_000;

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export class AuthService {
  private readonly now: () => Date;
  constructor(private readonly d: AuthServiceDeps) {
    this.now = d.now ?? (() => new Date());
  }

  /** Step 1: create state, PKCE verifier and nonce; return where to send the browser and the state for the binding cookie. */
  async beginLogin(input: { next?: string | null }): Promise<{ authorizationUrl: string; state: string; stateTtlSeconds: number }> {
    const now = this.now();
    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    const nonce = generateState();
    await this.d.states.deleteExpired(now); // opportunistic housekeeping keeps the table tiny
    await this.d.states.insert({
      stateHash: sha256Hex(state),
      codeVerifierEnc: seal(codeVerifier, this.d.secret),
      nonceHash: sha256Hex(nonce),
      redirectTo: safeNextPath(input.next),
      expiresAt: new Date(now.getTime() + this.d.stateTtlMinutes * 60_000),
      now,
    });
    const url = this.d.oauth.createAuthorizationUrl({ state, codeVerifier, nonce });
    return { authorizationUrl: url.toString(), state, stateTtlSeconds: this.d.stateTtlMinutes * 60 };
  }

  /**
   * Step 2: validate the callback. The `state` must match BOTH the single-use server record and the cookie set in
   * step 1 (this binds the flow to the browser that started it and blocks login CSRF).
   */
  async completeLogin(input: {
    code?: string | null;
    state?: string | null;
    cookieState?: string | null;
    error?: string | null;
    userAgent?: string | null;
    ip?: string | null;
  }): Promise<{ token: string; expiresAt: Date; redirectTo: string; newUser: boolean }> {
    if (input.error) throw new AuthFlowError("denied", "provider returned an error");
    const { code, state, cookieState } = input;
    if (!code || !state || !cookieState || !sameString(state, cookieState)) throw new AuthFlowError("invalid_state", "missing or mismatched state");
    if (code.length > 2048 || state.length > 256) throw new AuthFlowError("invalid_state", "oversized parameter");

    const row = await this.d.states.consume(sha256Hex(state));
    if (!row) throw new AuthFlowError("invalid_state", "unknown or already used state");
    if (row.expiresAt.getTime() <= this.now().getTime()) throw new AuthFlowError("expired_state");
    const codeVerifier = open(row.codeVerifierEnc, this.d.secret);
    if (!codeVerifier) throw new AuthFlowError("invalid_state", "verifier could not be opened");

    let idToken: string;
    try {
      ({ idToken } = await this.d.oauth.exchangeCode(code, codeVerifier));
    } catch {
      throw new AuthFlowError("exchange_failed");
    }

    let claims;
    try {
      claims = await this.d.verifier.verify(idToken, row.nonceHash);
    } catch (err) {
      if (err instanceof IdTokenError) throw new AuthFlowError(err.reason === "email_unverified" ? "email_unverified" : "invalid_token", err.reason);
      throw new AuthFlowError("invalid_token", "verification error");
    }

    const resolution = await this.d.accounts.resolveGoogleLogin(claims);
    if (resolution.kind === "conflict") throw new AuthFlowError("account_conflict");
    if (resolution.kind === "disabled") throw new AuthFlowError("account_disabled");

    const session = await this.d.sessions.create({ userId: resolution.userId, userAgent: input.userAgent, ip: input.ip });
    const redirectTo = !resolution.onboarded ? "/onboarding" : (row.redirectTo ?? DEFAULT_AFTER_LOGIN);
    return { token: session.token, expiresAt: session.expiresAt, redirectTo, newUser: resolution.kind === "created" };
  }

  /** Resolves a session cookie to a user, rotating the session when it has reached the rotation age. */
  async authenticate(token: string | null | undefined): Promise<Authenticated | null> {
    const valid = await this.d.sessions.validate(token);
    if (!valid) return null;
    if (this.now().getTime() - valid.createdAt.getTime() >= this.d.rotateAfterHours * HOUR) {
      const next = await this.d.sessions.rotate(token as string);
      if (next) return { userId: valid.userId, sessionId: next.sessionId, expiresAt: next.expiresAt, rotated: { token: next.token, expiresAt: next.expiresAt } };
    }
    return { userId: valid.userId, sessionId: valid.sessionId, expiresAt: valid.expiresAt };
  }

  /**
   * Resolves a session cookie to a user WITHOUT rotating. For callers that cannot set cookies (server components):
   * rotating there would revoke the old token while the browser never receives the new one.
   */
  async identify(token: string | null | undefined): Promise<{ userId: string; sessionId: string } | null> {
    const valid = await this.d.sessions.validate(token);
    return valid ? { userId: valid.userId, sessionId: valid.sessionId } : null;
  }

  signOut(token: string | null | undefined): Promise<void> {
    return this.d.sessions.revokeToken(token);
  }

  signOutEverywhere(ctx: UserContext): Promise<number> {
    return this.d.sessions.revokeAll(ctx);
  }
}
