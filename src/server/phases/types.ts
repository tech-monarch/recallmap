import type { Db } from "../db/client";
import type { EventConsumer, LearningEvents } from "../events/learning-events";
import type { PolicyStore } from "../events/policy-store";
import type { AuthHandlers } from "../http/auth-handlers";
import type { RateLimiter } from "../http/rate-limiter";
import type { MaterialRemovalHook } from "../modules/library/removal-hooks";
import type { GraphRepository } from "../modules/graph/repository";
import type { PreferencesService } from "../modules/preferences/service";
import type { AppConfig } from "../platform/config";
import type { Logger } from "../platform/logger";
import type { PortMap, PortRegistry } from "../ports/ports";

export type Authed = AuthHandlers["authed"];
export type RouteFn = ReturnType<Authed>;

/** Everything a phase may use. Other phases are reached ONLY through `ports` and `events`, never by import. */
export type PhaseDeps = Readonly<{
  db: Db;
  logger: Logger;
  config: AppConfig;
  authed: Authed;
  ports: PortRegistry;
  events: LearningEvents;
  policy: PolicyStore;
  /** B4's repository, for the phases that must read the graph beyond the ConfirmedGraphReader port (read only). */
  graphRepo: GraphRepository;
  prefs: PreferencesService;
  /** A per-learner limiter with the given requests per minute. */
  limiter: (perMinute: number) => RateLimiter;
}>;

/** What a phase hands back to the composition root. Nothing else about a phase is visible outside its own files. */
export type PhaseRuntime = {
  /** HTTP handlers, called from the phase's own route files: getAuthRuntime().phases.bN.handlers.<name>(req, routeCtx). */
  handlers: Record<string, RouteFn>;
  /** Event consumers (B7, B8, B9). Registered with the dispatcher at composition. */
  consumers: EventConsumer[];
  /** Material deletion hooks, run inside the deletion transaction. */
  materialHooks: MaterialRemovalHook[];
  /** Ports this phase provides (see src/contracts/learning/registry.ts). */
  provides: Partial<PortMap>;
};

export const emptyRuntime = (): PhaseRuntime => ({ handlers: {}, consumers: [], materialHooks: [], provides: {} });
