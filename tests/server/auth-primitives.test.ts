import { describe, expect, it } from "vitest";
import { open, seal } from "../../src/server/modules/auth/crypto-box";
import { DEFAULT_AFTER_LOGIN, safeNextPath } from "../../src/server/modules/auth/safe-redirect";
import { loadConfig } from "../../src/server/platform/config";

const SECRET = "s".repeat(40);

describe("crypto box (PKCE verifier at rest)", () => {
  it("round-trips and never stores plaintext", () => {
    const sealed = seal("verifier-abc", SECRET);
    expect(sealed).not.toContain("verifier-abc");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(open(sealed, SECRET)).toBe("verifier-abc");
  });
  it("uses a fresh IV each time", () => expect(seal("x", SECRET)).not.toBe(seal("x", SECRET)));
  it("fails closed on a wrong secret, tampering and junk", () => {
    const sealed = seal("verifier-abc", SECRET);
    expect(open(sealed, "t".repeat(40))).toBeNull();
    const parts = sealed.split(".");
    expect(open([parts[0], parts[1], parts[2], Buffer.from("tampered").toString("base64url")].join("."), SECRET)).toBeNull();
    expect(open([parts[0], parts[1], Buffer.alloc(16).toString("base64url"), parts[3]].join("."), SECRET)).toBeNull();
    for (const junk of ["", "v1", "v2.a.b.c", "v1...", "not sealed"]) expect(open(junk, SECRET)).toBeNull();
  });
});

describe("post-login redirect safety", () => {
  it("allows plain same-site paths", () => {
    expect(safeNextPath("/dashboard/map")).toBe("/dashboard/map");
    expect(safeNextPath("/onboarding?x=1")).toBe("/onboarding?x=1");
    expect(DEFAULT_AFTER_LOGIN).toBe("/dashboard");
  });
  it("rejects anything that could leave the site or loop into auth/API", () => {
    for (const bad of [null, undefined, "", "dashboard", "//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "/ok\nSet-Cookie: x=1", "/ok\u0000", "/auth/login", "/api/v1/me", "/" + "a".repeat(600)]) {
      expect(safeNextPath(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });
});

describe("auth configuration rules", () => {
  const base = { DATABASE_URL: "postgres://u:p@localhost/db", SESSION_SECRET: SECRET, APP_ORIGIN: "http://localhost:3000", GOOGLE_OAUTH_CLIENT_ID: "id", GOOGLE_OAUTH_CLIENT_SECRET: "secret" };
  it("is disabled with no Google settings and the app stays open", () => {
    const c = loadConfig({});
    expect(c.auth.enabled).toBe(false);
    expect(c.auth.protectAppRoutes).toBe(false);
  });
  it("is enabled only when everything needed is present, with a derived callback URL", () => {
    const c = loadConfig(base);
    expect(c.auth.enabled).toBe(true);
    expect(c.auth.google?.redirectUri).toBe("http://localhost:3000/api/v1/auth/google/callback");
    expect(c.auth.protectAppRoutes).toBe(true);
    expect(c.auth.secureCookies).toBe(false);
    expect(loadConfig({ ...base, PROTECT_APP_ROUTES: "false" }).auth.protectAppRoutes).toBe(false);
  });
  it("requires every piece once any Google setting is present", () => {
    for (const drop of ["DATABASE_URL", "SESSION_SECRET", "APP_ORIGIN", "GOOGLE_OAUTH_CLIENT_SECRET"] as const) {
      const env: Record<string, string> = { ...base };
      delete env[drop];
      expect(() => loadConfig(env), drop).toThrow(new RegExp(drop));
    }
    expect(() => loadConfig({ DATABASE_URL: base.DATABASE_URL, SESSION_SECRET: SECRET, APP_ORIGIN: base.APP_ORIGIN, GOOGLE_OAUTH_CLIENT_SECRET: "x" })).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
  });
  it("validates the origin and the redirect URI", () => {
    expect(() => loadConfig({ ...base, APP_ORIGIN: "http://localhost:3000/app" })).toThrow(/APP_ORIGIN/);
    expect(() => loadConfig({ ...base, APP_ORIGIN: "ftp://x.test" })).toThrow(/APP_ORIGIN/);
    expect(loadConfig({ ...base, APP_ORIGIN: "http://localhost:3000/" }).auth.appOrigin).toBe("http://localhost:3000");
    expect(() => loadConfig({ ...base, GOOGLE_OAUTH_REDIRECT_URI: "https://evil.example.com/cb" })).toThrow(/GOOGLE_OAUTH_REDIRECT_URI/);
  });
  it("uses secure cookies for https origins and requires https in production", () => {
    expect(loadConfig({ ...base, APP_ORIGIN: "https://app.example.com" }).auth.secureCookies).toBe(true);
    expect(() => loadConfig({ ...base, APP_ENV: "production" })).toThrow(/https/);
  });
  it("requires the JWKS URI to be https", () => {
    expect(() => loadConfig({ ...base, GOOGLE_JWKS_URI: "http://keys.example.com/certs" })).toThrow(/GOOGLE_JWKS_URI/);
  });
});
