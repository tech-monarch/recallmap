import { z } from "zod";

/**
 * Environment configuration, validated with Zod. Nothing here reads the browser or Next.js.
 * Error messages never include variable values (they may be secrets).
 */

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const boolFlag = (fallback: boolean) =>
  z
    .preprocess(emptyToUndefined, z.enum(["true", "false"]).optional())
    .transform((v) => (v === undefined ? fallback : v === "true"));
const intFlag = (fallback: number, min: number, max: number) =>
  z
    .preprocess(emptyToUndefined, z.coerce.number().int().min(min).max(max).optional())
    .transform((v) => v ?? fallback);
/** Enum that treats an empty value (for example `WORKER_MODE=` in a .env file) as unset. */
const enumFlag = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(emptyToUndefined, z.enum(values).optional()).transform((v) => (v ?? fallback) as T[number]);
const isOrigin = (v: string) => {
  try {
    const u = new URL(v);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password && !u.search && !u.hash && (u.pathname === "/" || u.pathname === "") && v.replace(/\/$/, "") === u.origin;
  } catch {
    return false;
  }
};
const originUrl = z
  .string()
  .refine(isOrigin, { message: "must be an origin such as https://example.com (no path, query or credentials)" })
  .transform((v) => v.replace(/\/$/, ""));
const postgresUrl = z
  .string()
  .refine((v) => /^postgres(ql)?:\/\/.+/.test(v), { message: "must be a postgres:// or postgresql:// URL" });

const envSchema = z
  .object({
    APP_ENV: enumFlag(["local", "cloud-dev", "production"] as const, "local"),
    NODE_ENV: enumFlag(["development", "test", "production"] as const, "development"),
    LOG_LEVEL: enumFlag(["debug", "info", "warn", "error", "silent"] as const, "info"),

    DATABASE_URL: z.preprocess(emptyToUndefined, postgresUrl.optional()),
    DATABASE_POOLED_URL: z.preprocess(emptyToUndefined, postgresUrl.optional()),
    DB_CONNECTION_BUDGET: intFlag(17, 3, 500),
    DB_POOL_MAX_API: intFlag(5, 1, 100),
    DB_POOL_MAX_WORKER: intFlag(2, 1, 50),
    PGBOSS_POOL_MAX: intFlag(3, 1, 50),

    WORKER_MODE: enumFlag(["embedded", "standalone", "off"] as const, "off"),
    WORKER_CONSUMERS: intFlag(2, 1, 8),
    WORKER_SHUTDOWN_TIMEOUT_MS: intFlag(25_000, 1_000, 120_000),

    AI_DATA_MODE: enumFlag(["synthetic", "real"] as const, "synthetic"),
    AI_REAL_DATA_APPROVAL_REF: optionalString,
    GEMINI_API_KEY_PRIMARY: optionalString,
    /** Model id used by the Gemini adapter. Check the current names in Google AI Studio; an unknown id answers 404. */
    GEMINI_MODEL: optionalString,
    GEMINI_API_KEY_SECONDARY: optionalString,
    GEMINI_PRIMARY_ENABLED: boolFlag(true),
    GEMINI_SECONDARY_ENABLED: boolFlag(false),

    APP_ORIGIN: z.preprocess(emptyToUndefined, originUrl.optional()),
    GOOGLE_OAUTH_CLIENT_ID: optionalString,
    GOOGLE_OAUTH_CLIENT_SECRET: optionalString,
    GOOGLE_OAUTH_REDIRECT_URI: z.preprocess(emptyToUndefined, z.string().url().optional()),
    GOOGLE_JWKS_URI: z.preprocess(emptyToUndefined, z.string().url().default("https://www.googleapis.com/oauth2/v3/certs")),
    SESSION_ROTATE_AFTER_HOURS: intFlag(12, 1, 720),
    OAUTH_STATE_TTL_MINUTES: intFlag(10, 1, 30),
    AUTH_RATE_LIMIT_PER_MINUTE: intFlag(30, 1, 1000),
    PROTECT_APP_ROUTES: boolFlag(true),

    SESSION_SECRET: optionalString,
    SESSION_ABSOLUTE_TTL_HOURS: intFlag(24 * 14, 1, 24 * 90),
    SESSION_IDLE_TTL_HOURS: intFlag(24 * 7, 1, 24 * 30),

    /** local: files on this machine's disk (development). memory: tests only. An R2 adapter is not built yet. */
    STORAGE_DRIVER: enumFlag(["local", "memory"] as const, "local"),
    STORAGE_LOCAL_DIR: optionalString,

    DEV_MAX_UPLOAD_MB: intFlag(5, 1, 100),
    DEV_MAX_PAGES: intFlag(20, 1, 500),
  })
  .superRefine((env, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

    // Connection budget (Aiven free: 20 connections, no pooling, about 17 usable).
    const needed =
      env.WORKER_MODE === "off"
        ? env.DB_POOL_MAX_API + 1 // +1: producer-only queue client (enqueue and status reads, no worker)
        : env.WORKER_MODE === "embedded"
          ? env.DB_POOL_MAX_API + env.DB_POOL_MAX_WORKER + env.PGBOSS_POOL_MAX
          : env.DB_POOL_MAX_WORKER + env.PGBOSS_POOL_MAX;
    if (needed > env.DB_CONNECTION_BUDGET) {
      add("DB_POOL_MAX_API", `configured pools need ${needed} connections but DB_CONNECTION_BUDGET is ${env.DB_CONNECTION_BUDGET}`);
    }

    if (env.WORKER_MODE !== "off" && !env.DATABASE_URL) add("DATABASE_URL", "required when WORKER_MODE is embedded or standalone");
    if (env.APP_ENV === "production" && !env.DATABASE_URL) add("DATABASE_URL", "required when APP_ENV is production");
    if (env.APP_ENV === "production" && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
      add("SESSION_SECRET", "required (at least 32 characters) when APP_ENV is production");
    }
    if (env.SESSION_SECRET !== undefined && env.SESSION_SECRET.length < 32) add("SESSION_SECRET", "must be at least 32 characters");
    if (env.SESSION_IDLE_TTL_HOURS > env.SESSION_ABSOLUTE_TTL_HOURS) {
      add("SESSION_IDLE_TTL_HOURS", "must not exceed SESSION_ABSOLUTE_TTL_HOURS");
    }

    // Google sign-in: all-or-nothing, and only with the pieces it needs.
    const anyGoogle = Boolean(env.GOOGLE_OAUTH_CLIENT_ID || env.GOOGLE_OAUTH_CLIENT_SECRET);
    if (anyGoogle) {
      if (!env.GOOGLE_OAUTH_CLIENT_ID) add("GOOGLE_OAUTH_CLIENT_ID", "required when Google sign-in is configured");
      if (!env.GOOGLE_OAUTH_CLIENT_SECRET) add("GOOGLE_OAUTH_CLIENT_SECRET", "required when Google sign-in is configured");
      if (!env.APP_ORIGIN) add("APP_ORIGIN", "required when Google sign-in is configured");
      if (!env.SESSION_SECRET) add("SESSION_SECRET", "required when Google sign-in is configured");
      if (!env.DATABASE_URL) add("DATABASE_URL", "required when Google sign-in is configured");
      if (env.APP_ORIGIN && env.GOOGLE_OAUTH_REDIRECT_URI && !env.GOOGLE_OAUTH_REDIRECT_URI.startsWith(`${env.APP_ORIGIN}/`)) {
        add("GOOGLE_OAUTH_REDIRECT_URI", "must be on APP_ORIGIN");
      }
    }
    if (env.APP_ENV === "production" && env.APP_ORIGIN && !env.APP_ORIGIN.startsWith("https://")) add("APP_ORIGIN", "must use https when APP_ENV is production");
    if (!env.GOOGLE_JWKS_URI.startsWith("https://")) add("GOOGLE_JWKS_URI", "must use https");
    if (env.SESSION_ROTATE_AFTER_HOURS > env.SESSION_ABSOLUTE_TTL_HOURS) add("SESSION_ROTATE_AFTER_HOURS", "must not exceed SESSION_ABSOLUTE_TTL_HOURS");

    // DR-18 guard: real learner data may only reach an AI provider with an explicit approval reference.
    if (env.AI_DATA_MODE === "real") {
      // Owner instruction 2026-12-09: the owner may use their own notes with a real model in local development as well as production.
      // cloud-dev (shared, other people may sign in) stays synthetic-only. The approval reference is the owner's written record that
      // this use is permitted; production use of real learner data remains subject to DR-18 (Gemini terms, under-18 audience).
      if (env.APP_ENV !== "production" && env.APP_ENV !== "local") add("AI_DATA_MODE", "real is only allowed when APP_ENV is local or production");
      if (!env.AI_REAL_DATA_APPROVAL_REF) add("AI_REAL_DATA_APPROVAL_REF", "required when AI_DATA_MODE is real");
      if (env.GEMINI_PRIMARY_ENABLED && !env.GEMINI_API_KEY_PRIMARY) add("GEMINI_API_KEY_PRIMARY", "required when AI_DATA_MODE is real and the primary key is enabled");
    }
    if (env.GEMINI_SECONDARY_ENABLED && !env.GEMINI_API_KEY_SECONDARY) {
      add("GEMINI_API_KEY_SECONDARY", "required when GEMINI_SECONDARY_ENABLED is true");
    }
    if (env.GEMINI_PRIMARY_ENABLED && env.GEMINI_API_KEY_PRIMARY === undefined && env.GEMINI_SECONDARY_ENABLED) {
      add("GEMINI_API_KEY_PRIMARY", "the secondary key is a fallback and cannot be enabled without a primary key");
    }
  });

export type AppConfig = Readonly<{
  appEnv: "local" | "cloud-dev" | "production";
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  logLevel: "debug" | "info" | "warn" | "error" | "silent";
  database: Readonly<{
    url?: string;
    pooledUrl?: string;
    budget: number;
    pool: Readonly<{ api: number; worker: number; pgboss: number }>;
  }>;
  worker: Readonly<{ mode: "embedded" | "standalone" | "off"; consumers: number; shutdownTimeoutMs: number }>;
  ai: Readonly<{
    dataMode: "synthetic" | "real";
    realDataApprovalRef?: string;
    geminiPrimaryKey?: string;
    geminiSecondaryKey?: string;
    geminiModel: string;
    primaryEnabled: boolean;
    secondaryEnabled: boolean;
  }>;
  session: Readonly<{ secret?: string; absoluteTtlHours: number; idleTtlHours: number; rotateAfterHours: number }>;
  auth: Readonly<{
    /** True only when Google sign-in is fully configured. Otherwise the auth routes answer not_configured. */
    enabled: boolean;
    appOrigin?: string;
    secureCookies: boolean;
    google?: Readonly<{ clientId: string; clientSecret: string; redirectUri: string; jwksUri: string }>;
    stateTtlMinutes: number;
    rateLimitPerMinute: number;
    /** Effective route protection: requested AND sign-in configured. */
    protectAppRoutes: boolean;
  }>;
  limits: Readonly<{ devMaxUploadMb: number; devMaxPages: number }>;
  storage: Readonly<{ driver: "local" | "memory"; localDir: string }>;
}>;

export class ConfigError extends Error {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;
  constructor(issues: ReadonlyArray<{ path: string; message: string }>) {
    super(`Invalid configuration: ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => ({ path: i.path.join(".") || "(env)", message: i.message })));
  }
  const e = parsed.data;
  const googleEnabled = Boolean(e.GOOGLE_OAUTH_CLIENT_ID && e.GOOGLE_OAUTH_CLIENT_SECRET && e.APP_ORIGIN && e.SESSION_SECRET && e.DATABASE_URL);
  return Object.freeze({
    appEnv: e.APP_ENV,
    nodeEnv: e.NODE_ENV,
    isProduction: e.APP_ENV === "production",
    logLevel: e.LOG_LEVEL,
    database: Object.freeze({
      url: e.DATABASE_URL,
      pooledUrl: e.DATABASE_POOLED_URL,
      budget: e.DB_CONNECTION_BUDGET,
      pool: Object.freeze({ api: e.DB_POOL_MAX_API, worker: e.DB_POOL_MAX_WORKER, pgboss: e.PGBOSS_POOL_MAX }),
    }),
    worker: Object.freeze({ mode: e.WORKER_MODE, consumers: e.WORKER_CONSUMERS, shutdownTimeoutMs: e.WORKER_SHUTDOWN_TIMEOUT_MS }),
    ai: Object.freeze({
      dataMode: e.AI_DATA_MODE,
      realDataApprovalRef: e.AI_REAL_DATA_APPROVAL_REF,
      geminiPrimaryKey: e.GEMINI_API_KEY_PRIMARY,
      geminiSecondaryKey: e.GEMINI_API_KEY_SECONDARY,
      geminiModel: e.GEMINI_MODEL ?? "gemini-2.5-flash",
      primaryEnabled: e.GEMINI_PRIMARY_ENABLED,
      secondaryEnabled: e.GEMINI_SECONDARY_ENABLED,
    }),
    session: Object.freeze({
      secret: e.SESSION_SECRET,
      absoluteTtlHours: e.SESSION_ABSOLUTE_TTL_HOURS,
      idleTtlHours: e.SESSION_IDLE_TTL_HOURS,
      rotateAfterHours: e.SESSION_ROTATE_AFTER_HOURS,
    }),
    auth: Object.freeze({
      enabled: googleEnabled,
      appOrigin: e.APP_ORIGIN,
      secureCookies: Boolean(e.APP_ORIGIN?.startsWith("https://")),
      google: googleEnabled
        ? Object.freeze({
            clientId: e.GOOGLE_OAUTH_CLIENT_ID as string,
            clientSecret: e.GOOGLE_OAUTH_CLIENT_SECRET as string,
            redirectUri: e.GOOGLE_OAUTH_REDIRECT_URI ?? `${e.APP_ORIGIN}/api/v1/auth/google/callback`,
            jwksUri: e.GOOGLE_JWKS_URI,
          })
        : undefined,
      stateTtlMinutes: e.OAUTH_STATE_TTL_MINUTES,
      rateLimitPerMinute: e.AUTH_RATE_LIMIT_PER_MINUTE,
      protectAppRoutes: googleEnabled && e.PROTECT_APP_ROUTES,
    }),
    limits: Object.freeze({ devMaxUploadMb: e.DEV_MAX_UPLOAD_MB, devMaxPages: e.DEV_MAX_PAGES }),
    storage: Object.freeze({ driver: e.STORAGE_DRIVER, localDir: e.STORAGE_LOCAL_DIR ?? ".data/objects" }),
  });
}

/** Safe-to-log summary: presence flags only, never values. */
export function describeConfig(c: AppConfig) {
  return {
    appEnv: c.appEnv,
    workerMode: c.worker.mode,
    aiDataMode: c.ai.dataMode,
    databaseConfigured: Boolean(c.database.url),
    pooledUrlConfigured: Boolean(c.database.pooledUrl),
    pools: c.database.pool,
    geminiPrimaryKeyPresent: Boolean(c.ai.geminiPrimaryKey),
    geminiSecondaryEnabled: c.ai.secondaryEnabled,
    sessionSecretPresent: Boolean(c.session.secret),
    authEnabled: c.auth.enabled,
    protectAppRoutes: c.auth.protectAppRoutes,
    secureCookies: c.auth.secureCookies,
    storageDriver: c.storage.driver,
  };
}

let cached: AppConfig | undefined;
export function getConfig(): AppConfig {
  return (cached ??= loadConfig());
}
/** Test hook. */
export function resetConfigCache(): void {
  cached = undefined;
}
