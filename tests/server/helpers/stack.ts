import { errorBodySchema } from "../../../src/contracts/errors";
import type { DbHandle } from "../../../src/server/db/client";
import { createAuthHandlers } from "../../../src/server/http/auth-handlers";
import { createCompanionHandlers } from "../../../src/server/http/companion-handlers";
import { createCompanionRuntime } from "../../../src/server/modules/companion/runtime";
import type { CompanionEngine } from "../../../src/server/modules/companion/types";
import { createGraphHandlers } from "../../../src/server/http/graph-handlers";
import { createLibraryHandlers } from "../../../src/server/http/library-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import type { ConceptExtractPayload, DocumentProcessPayload } from "../../../src/server/jobs/payloads";
import { AccountService } from "../../../src/server/modules/auth/account-service";
import { AuthService } from "../../../src/server/modules/auth/auth-service";
import { createGoogleIdTokenVerifier } from "../../../src/server/modules/auth/google-id-token";
import { OAuthStateRepository } from "../../../src/server/modules/auth/oauth-state-repository";
import { SessionRepository } from "../../../src/server/modules/auth/session-repository";
import { SessionService } from "../../../src/server/modules/auth/session-service";
import { ExtractionService } from "../../../src/server/modules/graph/extraction-service";
import { createGraphRuntime } from "../../../src/server/modules/graph/runtime";
import { CurriculumRepository } from "../../../src/server/modules/library/curriculum-repository";
import { MaterialsRepository } from "../../../src/server/modules/library/materials-repository";
import { MaterialsService } from "../../../src/server/modules/library/materials-service";
import { processMaterial } from "../../../src/server/modules/library/process-material";
import { SampleService } from "../../../src/server/modules/library/sample-service";
import { SubjectsRepository } from "../../../src/server/modules/library/subjects-repository";
import { SubjectsService } from "../../../src/server/modules/library/subjects-service";
import { PreferencesRepository } from "../../../src/server/modules/preferences/repository";
import { PreferencesService } from "../../../src/server/modules/preferences/service";
import { UsersRepository } from "../../../src/server/modules/users/repository";
import { UsersService } from "../../../src/server/modules/users/service";
import { createLogger } from "../../../src/server/platform/logger";
import { InMemoryObjectStore } from "../../../src/server/providers/storage";
import { AiGateway } from "../../../src/server/providers/ai/gateway";
import type { AiProvider } from "../../../src/server/providers/ai/types";
import { CLIENT_ID, FakeGoogle, makeKeys, type KeyMaterial } from "./fake-google";

const SECRET = "s".repeat(40);
export const ORIGIN = "http://localhost:3000";
export const limits = { maxBytes: 5 * 1024 * 1024, maxPages: 20 };
const silent = createLogger({ level: "silent" });

export type Opts = { method?: string; cookie?: string; json?: unknown; csrf?: boolean };

/** Everything a graph test needs: the real session path, the real services, a recording job queue, two signed-in users. */
export async function buildStack(h: DbHandle, keys?: KeyMaterial) {
  const k = keys ?? (await makeKeys("stack-key"));
  const google = new FakeGoogle(k);
  const sessions = new SessionService(new SessionRepository(h.db), { absoluteTtlHours: 24, idleTtlHours: 12, secret: SECRET });
  const authSvc = new AuthService({ oauth: google, verifier: createGoogleIdTokenVerifier({ clientId: CLIENT_ID, getKey: k.getKey }), states: new OAuthStateRepository(h.db), accounts: new AccountService(h.db), sessions, secret: SECRET, stateTtlMinutes: 10, rotateAfterHours: 6 });
  const prefs = new PreferencesService(new PreferencesRepository(h.db));
  const auth = createAuthHandlers({ auth: authSvc, users: new UsersService(new UsersRepository(h.db), prefs), prefs, sessions, appOrigin: ORIGIN, secureCookies: false, limiter: new RateLimiter(10_000, 60_000), logger: silent });

  const store = new InMemoryObjectStore();
  const docJobs: DocumentProcessPayload[] = [];
  const extractJobs: ConceptExtractPayload[] = [];
  const queue = { down: false };
  const jobs = {
    async enqueueDocument(p: DocumentProcessPayload) { if (queue.down) throw new Error("queue unreachable"); docJobs.push(p); return `doc-${docJobs.length}`; },
    async enqueueExtraction(p: ConceptExtractPayload) { if (queue.down) throw new Error("queue unreachable"); extractJobs.push(p); return `ext-${extractJobs.length}`; },
  };
  const curriculum = new CurriculumRepository(h.db);
  const subjects = new SubjectsService(new SubjectsRepository(h.db), curriculum, store, silent);
  const materialsRepo = new MaterialsRepository(h.db);
  const rt = createGraphRuntime(h.db, silent, jobs);
  const crt = createCompanionRuntime(h.db, silent, rt.repo, prefs);
  const materials = new MaterialsService({ repo: materialsRepo, subjects, store, jobs, limits, workerAlive: async () => true, logger: silent, graph: rt.hooks, companion: crt.hooks });
  const companionHandlers = (engine?: CompanionEngine, perMinute = 10_000) => {
    const r = engine ? createCompanionRuntime(h.db, silent, rt.repo, prefs, engine) : crt;
    return { svc: r.service, ...createCompanionHandlers({ authed: auth.authed, companion: r.service, limiter: new RateLimiter(perMinute, 60_000), logger: silent }) };
  };
  const companion = companionHandlers();
  const lib = createLibraryHandlers({ authed: auth.authed, subjects, materials, curriculum, limiter: new RateLimiter(10_000, 60_000), logger: silent });
  const graph = createGraphHandlers({ authed: auth.authed, graph: rt.graph, extraction: rt.extraction, sample: new SampleService(subjects, materials), limiter: new RateLimiter(10_000, 60_000), logger: silent });

  function req(path: string, o: Opts = {}): Request {
    const method = o.method ?? "GET";
    const headers: Record<string, string> = {};
    if (o.cookie) headers.cookie = o.cookie;
    if (method !== "GET") { headers.origin = ORIGIN; if (o.csrf !== false) headers["x-recallmap-client"] = "web"; }
    let body: BodyInit | undefined;
    if (o.json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(o.json); }
    return new Request(`${ORIGIN}${path}`, { method, headers, body });
  }
  async function signIn(sub: string, email: string) {
    const start = await auth.start(req("/api/v1/auth/google/start"));
    const stateCookie = start.headers.getSetCookie().find((c) => c.startsWith("rm_oauth="))!.split(";")[0];
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const cb = await auth.callback(req(`/api/v1/auth/google/callback?code=${google.issueCode({ sub, email, name: sub })}&state=${state}`, { cookie: stateCookie }));
    const cookie = cb.headers.getSetCookie().find((c) => c.startsWith("rm_session="))!.split(";")[0];
    const id = (await (await auth.me(req("/api/v1/me", { cookie }))).json()).id as string;
    return { cookie, id };
  }
  const call = (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, o: Opts = {}, id?: Record<string, string>) => fn(req(path, o), id ? { params: Promise.resolve(id) } : undefined);
  const code = async (res: Response) => errorBodySchema.parse(await res.json()).error.code;
  const work = (userId: string, materialId: string) => processMaterial({ repo: materialsRepo, store, limits, logger: silent, onProcessed: (u, m) => rt.hooks.reverify(u, m).then(() => undefined) }, { materialId, userId }, "req_stack001");

  /** An extraction service over a custom provider (to inject behaviour mid-run or count calls). Same rules, same gateway guard. */
  function extractionWith(provider: AiProvider, repo = rt.repo) {
    return new ExtractionService({ repo, gateway: new AiGateway({ primary: provider, dataMode: "synthetic", secondaryEnabled: false, logger: silent }), providerName: provider.name, jobs, logger: silent });
  }
  return { h, auth, lib, graph, companion, companionHandlers, crt, store, rt, subjects, materials, materialsRepo, docJobs, extractJobs, queue, req, signIn, call, code, work, extractionWith, jobs };
}
export type Stack = Awaited<ReturnType<typeof buildStack>>;
