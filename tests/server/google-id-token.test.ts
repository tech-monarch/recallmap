import { beforeAll, describe, expect, it } from "vitest";
import { createGoogleIdTokenVerifier, IdTokenError, sha256Hex, type IdTokenFailure } from "../../src/server/modules/auth/google-id-token";
import { CLIENT_ID, makeKeys, signIdToken, type KeyMaterial } from "./helpers/fake-google";
import { SignJWT, UnsecuredJWT } from "jose";

const NONCE = "nonce-value-123";
const NONCE_HASH = sha256Hex(NONCE);
let keys: KeyMaterial;
let otherKeys: KeyMaterial;
const NOW = new Date("2026-11-08T12:00:00Z");

beforeAll(async () => {
  keys = await makeKeys("k1");
  otherKeys = await makeKeys("k1"); // same kid, different key: a forged token claiming our key id
});

const verifier = () => createGoogleIdTokenVerifier({ clientId: CLIENT_ID, getKey: keys.getKey, now: () => NOW });
const sign = (spec = {}) => signIdToken(keys, { nonce: NONCE, ...spec }, NOW);
async function reason(promise: Promise<unknown>): Promise<IdTokenFailure | "no error"> {
  try {
    await promise;
    return "no error";
  } catch (e) {
    expect(e).toBeInstanceOf(IdTokenError);
    return (e as IdTokenError).reason;
  }
}

describe("Google ID token verification", () => {
  it("accepts a valid token and returns only the fields we use", async () => {
    const claims = await verifier().verify(await sign({ sub: "s-1", email: "Ada@Example.com", name: "Ada L", picture: "https://x.test/a.png" }), NONCE_HASH);
    expect(claims).toEqual({ sub: "s-1", email: "Ada@Example.com", name: "Ada L", picture: "https://x.test/a.png" });
  });

  it("accepts the legacy issuer form without the scheme", async () => {
    await expect(verifier().verify(await sign({ issuer: "accounts.google.com" }), NONCE_HASH)).resolves.toMatchObject({ sub: "google-sub-ada" });
  });

  it("rejects a wrong issuer", async () => {
    expect(await reason(verifier().verify(await sign({ issuer: "https://evil.example.com" }), NONCE_HASH))).toBe("issuer");
  });

  it("rejects a wrong audience, including a token minted for another client", async () => {
    expect(await reason(verifier().verify(await sign({ audience: "someone-else.apps.googleusercontent.com" }), NONCE_HASH))).toBe("audience");
  });

  it("requires the authorized party to be us when there are several audiences", async () => {
    const multi = { audience: [CLIENT_ID, "other-aud"] };
    expect(await reason(verifier().verify(await sign(multi), NONCE_HASH))).toBe("audience");
    expect(await reason(verifier().verify(await sign({ ...multi, azp: "other-aud" }), NONCE_HASH))).toBe("audience");
    expect(await reason(verifier().verify(await sign({ ...multi, azp: CLIENT_ID }), NONCE_HASH))).toBe("no error");
  });

  it("rejects expired tokens, allows 60 s of clock skew, and rejects tokens issued too long ago", async () => {
    expect(await reason(verifier().verify(await sign({ expiresIn: -120, issuedAt: -3600 }), NONCE_HASH))).toBe("expired");
    expect(await reason(verifier().verify(await sign({ expiresIn: -30, issuedAt: -3000 }), NONCE_HASH))).toBe("no error");
    expect(await reason(verifier().verify(await sign({ expiresIn: 3000, issuedAt: -7200 }), NONCE_HASH))).toBe("expired");
  });

  it("rejects a token signed by a different key (forged, same key id)", async () => {
    expect(await reason(verifier().verify(await signIdToken(keys, { nonce: NONCE, keys: otherKeys }, NOW), NONCE_HASH))).toBe("signature");
  });

  it("rejects algorithm-confusion and unsigned tokens", async () => {
    const hs = await new SignJWT({ email: "a@b.co", email_verified: true, nonce: NONCE })
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuer("https://accounts.google.com").setAudience(CLIENT_ID).setSubject("x").setIssuedAt(Math.floor(NOW.getTime() / 1000)).setExpirationTime(Math.floor(NOW.getTime() / 1000) + 600)
      .sign(new TextEncoder().encode(JSON.stringify(keys.publicJwk)));
    expect(await reason(verifier().verify(hs, NONCE_HASH))).not.toBe("no error");
    const none = new UnsecuredJWT({ email: "a@b.co", email_verified: true, nonce: NONCE }).setIssuer("https://accounts.google.com").setAudience(CLIENT_ID).setSubject("x").setIssuedAt().setExpirationTime("1h").encode();
    expect(await reason(verifier().verify(none, NONCE_HASH))).not.toBe("no error");
  });

  it("rejects malformed input", async () => {
    for (const junk of ["", "not-a-jwt", "a.b.c", "eyJhbGciOiJSUzI1NiJ9.e30."]) expect(await reason(verifier().verify(junk, NONCE_HASH))).not.toBe("no error");
  });

  it("requires a subject", async () => {
    expect(await reason(verifier().verify(await sign({ sub: null }), NONCE_HASH))).toBe("claims");
  });

  it("requires an email", async () => {
    expect(await reason(verifier().verify(await sign({ email: null }), NONCE_HASH))).toBe("claims");
  });

  it("requires email_verified to be exactly true", async () => {
    expect(await reason(verifier().verify(await sign({ emailVerified: false }), NONCE_HASH))).toBe("email_unverified");
    expect(await reason(verifier().verify(await sign({ emailVerified: "true" }), NONCE_HASH))).toBe("email_unverified");
    expect(await reason(verifier().verify(await sign({ emailVerified: undefined }), NONCE_HASH))).toBe("no error"); // helper defaults to true
  });

  it("rejects a nonce that is not the one bound to this sign-in", async () => {
    expect(await reason(verifier().verify(await sign(), sha256Hex("another-nonce")))).toBe("nonce");
    expect(await reason(verifier().verify(await sign({ nonce: null }), NONCE_HASH))).toBe("nonce");
  });

  it("truncates an oversized display name instead of trusting its length", async () => {
    const claims = await verifier().verify(await sign({ name: "N".repeat(500) }), NONCE_HASH);
    expect(claims.name).toHaveLength(100);
  });
});
