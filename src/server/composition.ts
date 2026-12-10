import { createRemoteJWKSet } from "jose";
import { getDbHandle } from "./db/client";
import { createAuthHandlers, createDisabledHandlers, type AuthHandlers } from "./http/auth-handlers";
import { createCompanionHandlers, createDisabledCompanionHandlers, type CompanionHandlers } from "./http/companion-handlers";
import { GatewayCompanionEngine } from "./modules/companion/ai-engine";
import { createCompanionRuntime } from "./modules/companion/runtime";
import { createAiRuntime } from "./providers/ai/runtime";
import { createDisabledGraphHandlers, createGraphHandlers, type GraphHandlers } from "./http/graph-handlers";
import { createGraphRuntime } from "./modules/graph/runtime";
import { createPhaseRuntimes, disabledPhaseRuntimes, type PhaseRuntimes } from "./phases";
import { SampleService } from "./modules/library/sample-service";
import { createDisabledLibraryHandlers, createLibraryHandlers, type LibraryHandlers } from "./http/library-handlers";
import { RateLimiter } from "./http/rate-limiter";
import { isWorkerAlive } from "./jobs/heartbeat";
import { getPgBossProducer } from "./jobs/producer";
import { AccountService } from "./modules/auth/account-service";
import { AuthService } from "./modules/auth/auth-service";
import { createArcticGoogleClient } from "./modules/auth/google-client";
import { createGoogleIdTokenVerifier } from "./modules/auth/google-id-token";
import { OAuthStateRepository } from "./modules/auth/oauth-state-repository";
import { SessionRepository } from "./modules/auth/session-repository";
import { SessionService } from "./modules/auth/session-service";
import { CurriculumRepository } from "./modules/library/curriculum-repository";
import { MaterialsRepository } from "./modules/library/materials-repository";
import { MaterialsService } from "./modules/library/materials-service";
import { SubjectsRepository } from "./modules/library/subjects-repository";
import { SubjectsService } from "./modules/library/subjects-service";
import { UPLOAD_RATE_LIMIT_PER_MINUTE } from "./modules/ingestion/limits";
import { getObjectStore } from "./providers/storage";
import { PreferencesRepository } from "./modules/preferences/repository";
import { PreferencesService } from "./modules/preferences/service";
import { UsersRepository } from "./modules/users/repository";
import { UsersService } from "./modules/users/service";
import { getConfig, type AppConfig } from "./platform/config";
import { createLogger } from "./platform/logger";

/**
 * Composition root: the only place that wires real adapters (database, Arctic, Google keys) into the framework-free
 * services. Built lazily on first use so the frontend still runs with no environment, and cached per process.
 */
export type AuthRuntime = Readonly<{
  config: AppConfig;
  enabled: boolean;
  handlers: AuthHandlers;
  library: LibraryHandlers;
  graph: GraphHandlers;
  companion: CompanionHandlers;
  /** The B6 to B9 phase runtimes (see src/server/phases/). Their route files call getAuthRuntime().phases.bN.handlers.<name>. */
  phases: PhaseRuntimes;
  /** Present only when sign-in is configured. Used by server components that guard pages. */
  auth?: AuthService;
  users?: UsersService;
}>;

const COMPANION_RATE_LIMIT_PER_MINUTE = 20;
const KEY = Symbol.for("recallmap.auth.runtime");

function build(): AuthRuntime {
  const config = getConfig();
  const logger = createLogger({ level: config.logLevel, includeStack: config.appEnv !== "production" });
  const g = config.auth.google;
  if (!config.auth.enabled || !g || !config.auth.appOrigin || !config.session.secret) {
    return Object.freeze({ config, enabled: false, handlers: createDisabledHandlers(logger), library: createDisabledLibraryHandlers(logger), graph: createDisabledGraphHandlers(logger), companion: createDisabledCompanionHandlers(logger), phases: disabledPhaseRuntimes(logger) });
  }
  const { db } = getDbHandle("api", logger);
  const sessions = new SessionService(new SessionRepository(db), {
    absoluteTtlHours: config.session.absoluteTtlHours,
    idleTtlHours: config.session.idleTtlHours,
    secret: config.session.secret,
  });
  const auth = new AuthService({
    oauth: createArcticGoogleClient({ clientId: g.clientId, clientSecret: g.clientSecret, redirectUri: g.redirectUri }),
    // Google's signing keys are fetched from its published JWKS URL and cached by jose.
    verifier: createGoogleIdTokenVerifier({ clientId: g.clientId, getKey: createRemoteJWKSet(new URL(g.jwksUri)) }),
    states: new OAuthStateRepository(db),
    accounts: new AccountService(db),
    sessions,
    secret: config.session.secret,
    stateTtlMinutes: config.auth.stateTtlMinutes,
    rotateAfterHours: config.session.rotateAfterHours,
  });
  const prefs = new PreferencesService(new PreferencesRepository(db));
  const users = new UsersService(new UsersRepository(db), prefs);
  const handlers = createAuthHandlers({
    auth,
    users,
    prefs,
    sessions,
    appOrigin: config.auth.appOrigin,
    secureCookies: config.auth.secureCookies,
    limiter: new RateLimiter(config.auth.rateLimitPerMinute, 60_000),
    logger,
  });
  const store = getObjectStore(config);
  const curriculum = new CurriculumRepository(db);
  const subjectsService = new SubjectsService(new SubjectsRepository(db), curriculum, store, logger);
  const jobs = getPgBossProducer();
  // Real AI is OFF unless the owner switched it on (AI_DATA_MODE=real + approval reference + key, validated in config.ts). When off, the
  // knowledge graph uses the synthetic-only test extractor and the companion is the simulated one, exactly as before.
  const ai = createAiRuntime(config, logger);
  const graphRuntime = createGraphRuntime(db, logger, jobs, ai);
  const companionRuntime = createCompanionRuntime(db, logger, graphRuntime.repo, prefs, ai ? new GatewayCompanionEngine(ai.gateway, { name: ai.providerName, model: ai.model }) : undefined);
  const phases = createPhaseRuntimes({ db, logger, config, authed: handlers.authed, graphRepo: graphRuntime.repo, prefs, limiter: (perMinute) => new RateLimiter(perMinute, 60_000) });
  const materials = new MaterialsService({
    repo: new MaterialsRepository(db),
    subjects: subjectsService,
    store,
    jobs,
    limits: { maxBytes: config.limits.devMaxUploadMb * 1024 * 1024, maxPages: config.limits.devMaxPages },
    workerAlive: () => isWorkerAlive(db),
    logger,
    graph: graphRuntime.hooks,
    companion: companionRuntime.hooks,
    extraHooks: phases.materialHooks,
  });
  const library = createLibraryHandlers({
    authed: handlers.authed,
    subjects: subjectsService,
    materials,
    curriculum,
    limiter: new RateLimiter(UPLOAD_RATE_LIMIT_PER_MINUTE, 60_000),
    logger,
  });
  const graph = createGraphHandlers({
    authed: handlers.authed,
    graph: graphRuntime.graph,
    extraction: graphRuntime.extraction,
    sample: new SampleService(subjectsService, materials),
    limiter: new RateLimiter(UPLOAD_RATE_LIMIT_PER_MINUTE, 60_000),
    logger,
  });
  const companion = createCompanionHandlers({ authed: handlers.authed, companion: companionRuntime.service, limiter: new RateLimiter(COMPANION_RATE_LIMIT_PER_MINUTE, 60_000), logger });
  return Object.freeze({ config, enabled: true, handlers, library, graph, companion, phases, auth, users });
}

export function getAuthRuntime(): AuthRuntime {
  const g = globalThis as unknown as Record<symbol, AuthRuntime | undefined>;
  return (g[KEY] ??= build());
}

/** Test hook. */
export function resetAuthRuntime(): void {
  (globalThis as unknown as Record<symbol, AuthRuntime | undefined>)[KEY] = undefined;
}
