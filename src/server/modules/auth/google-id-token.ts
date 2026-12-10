import { createHash, timingSafeEqual } from "node:crypto";
import { errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * Verification of Google ID tokens. Arctic only DECODES a token (`decodeIdToken` checks nothing), so every check
 * the owner asked for is done here with `jose`: signature (RS256 only), issuer, audience, expiry, issued-at age,
 * verified email, and the nonce we bound to this sign-in.
 */
export type IdTokenFailure = "malformed" | "signature" | "issuer" | "audience" | "expired" | "claims" | "email_unverified" | "nonce";

export class IdTokenError extends Error {
  readonly reason: IdTokenFailure;
  constructor(reason: IdTokenFailure) {
    super(`id token rejected: ${reason}`);
    this.name = "IdTokenError";
    this.reason = reason;
  }
}

export type GoogleClaims = Readonly<{ sub: string; email: string; name?: string; picture?: string }>;
export interface IdTokenVerifier {
  verify(idToken: string, expectedNonceHash: string): Promise<GoogleClaims>;
}

export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
export const sha256Hex = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createGoogleIdTokenVerifier(opts: { clientId: string; getKey: JWTVerifyGetKey; now?: () => Date }): IdTokenVerifier {
  return {
    async verify(idToken, expectedNonceHash) {
      let payload;
      try {
        ({ payload } = await jwtVerify(idToken, opts.getKey, {
          issuer: GOOGLE_ISSUERS,
          audience: opts.clientId,
          algorithms: ["RS256"],
          clockTolerance: 60,
          maxTokenAge: "1h",
          currentDate: opts.now?.(),
          requiredClaims: ["iss", "aud", "exp", "iat", "sub"],
        }));
      } catch (err) {
        if (err instanceof joseErrors.JWTExpired) throw new IdTokenError("expired");
        if (err instanceof joseErrors.JWTClaimValidationFailed) {
          if (err.claim === "iss") throw new IdTokenError("issuer");
          if (err.claim === "aud") throw new IdTokenError("audience");
          if (err.claim === "exp") throw new IdTokenError("expired");
          throw new IdTokenError("claims");
        }
        if (err instanceof joseErrors.JWSSignatureVerificationFailed || err instanceof joseErrors.JWKSNoMatchingKey || err instanceof joseErrors.JOSEAlgNotAllowed) {
          throw new IdTokenError("signature");
        }
        throw new IdTokenError("malformed");
      }

      const { sub, email, email_verified: emailVerified, nonce, name, picture, azp } = payload as Record<string, unknown>;
      if (typeof sub !== "string" || sub.length === 0 || sub.length > 255) throw new IdTokenError("claims");
      // With more than one audience, Google's guidance is that the authorized party must be us.
      if (Array.isArray(payload.aud) && payload.aud.length > 1 && azp !== opts.clientId) throw new IdTokenError("audience");
      if (typeof email !== "string" || email.length === 0 || email.length > 320) throw new IdTokenError("claims");
      if (emailVerified !== true) throw new IdTokenError("email_unverified");
      if (typeof nonce !== "string" || nonce.length === 0 || !safeEqualHex(sha256Hex(nonce), expectedNonceHash)) throw new IdTokenError("nonce");

      return {
        sub,
        email: email.trim(),
        name: typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : undefined,
        picture: typeof picture === "string" ? picture : undefined,
      };
    },
  };
}
