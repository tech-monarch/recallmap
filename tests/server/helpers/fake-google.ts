import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK, type JWTVerifyGetKey } from "jose";
import { OAuthExchangeError, type GoogleOAuthClient } from "../../../src/server/modules/auth/google-client";

export const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
export const ISSUER = "https://accounts.google.com";

export type KeyMaterial = { privateKey: CryptoKey; publicJwk: JWK; kid: string; getKey: JWTVerifyGetKey };
export async function makeKeys(kid = "test-key-1"): Promise<KeyMaterial> {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  return { privateKey, publicJwk, kid, getKey: createLocalJWKSet({ keys: [publicJwk] }) };
}

export type TokenSpec = {
  sub?: string | null;
  email?: string | null;
  emailVerified?: unknown;
  name?: string;
  picture?: string;
  nonce?: string | null;
  issuer?: string;
  audience?: string | string[];
  azp?: string;
  /** seconds relative to now; negative = already expired */
  expiresIn?: number;
  /** seconds relative to now when the token was issued (default 0) */
  issuedAt?: number;
  keys?: KeyMaterial;
};

export async function signIdToken(base: KeyMaterial, spec: TokenSpec & { nonce: string }, now = new Date()): Promise<string> {
  const keys = spec.keys ?? base;
  const nowSec = Math.floor(now.getTime() / 1000);
  const payload: Record<string, unknown> = {};
  if (spec.email !== null) payload.email = spec.email ?? "ada@example.com";
  if (spec.emailVerified !== undefined) payload.email_verified = spec.emailVerified;
  else payload.email_verified = true;
  if (spec.name) payload.name = spec.name;
  if (spec.picture) payload.picture = spec.picture;
  if (spec.nonce !== null) payload.nonce = spec.nonce;
  if (spec.azp) payload.azp = spec.azp;
  const jwt = new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: keys.kid })
    .setIssuer(spec.issuer ?? ISSUER)
    .setAudience(spec.audience ?? CLIENT_ID)
    .setIssuedAt(nowSec + (spec.issuedAt ?? 0))
    .setExpirationTime(nowSec + (spec.expiresIn ?? 3600));
  if (spec.sub !== null) jwt.setSubject(spec.sub ?? "google-sub-ada");
  return jwt.sign(keys.privateKey);
}

/**
 * Stand-in for Google. It behaves like the real provider where it matters to us: it remembers the PKCE verifier from
 * the authorization step and refuses a code exchange with a different one, binds the nonce into the ID token, and
 * can be told to issue deliberately bad tokens.
 */
export type AuthRequest = { state: string; codeVerifier: string; nonce: string };

export class FakeGoogle implements GoogleOAuthClient {
  last: AuthRequest | null = null;
  readonly exchanges: Array<{ code: string; codeVerifier: string }> = [];
  private codes = new Map<string, { spec: TokenSpec | "fail"; request: AuthRequest | null }>();
  private seq = 0;
  constructor(
    readonly keys: KeyMaterial,
    private readonly now: () => Date = () => new Date(),
  ) {}

  createAuthorizationUrl(input: { state: string; codeVerifier: string; nonce: string }): URL {
    this.last = input;
    const url = new URL("https://fake.google.test/o/oauth2/v2/auth");
    url.searchParams.set("state", input.state);
    url.searchParams.set("nonce", input.nonce);
    return url;
  }

  /** Register what exchanging the returned code will produce. By default it belongs to the latest authorization request. */
  issueCode(spec: TokenSpec | "fail" = {}, request: AuthRequest | null = this.last): string {
    const code = `code-${++this.seq}`;
    this.codes.set(code, { spec, request: request ? { ...request } : null });
    return code;
  }

  async exchangeCode(code: string, codeVerifier: string): Promise<{ idToken: string }> {
    this.exchanges.push({ code, codeVerifier });
    const entry = this.codes.get(code);
    if (!entry || entry.spec === "fail" || !entry.request || codeVerifier !== entry.request.codeVerifier) throw new OAuthExchangeError();
    this.codes.delete(code); // authorization codes are single use
    const spec = entry.spec;
    const nonce = spec.nonce === undefined ? entry.request.nonce : spec.nonce;
    return { idToken: await signIdToken(this.keys, { ...spec, nonce: nonce as string }, this.now()) };
  }
}
