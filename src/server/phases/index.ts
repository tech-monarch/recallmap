import { LearningEvents } from "../events/learning-events";
import { PolicyStore } from "../events/policy-store";
import type { Db } from "../db/client";
import { AppError } from "../platform/errors";
import type { Logger } from "../platform/logger";
import { route } from "../http/route";
import type { GraphRepository } from "../modules/graph/repository";
import type { MaterialRemovalHook } from "../modules/library/removal-hooks";
import { GraphRepositoryConfirmedReader } from "../ports/graph-reader";
import { PortRegistry, type PortName } from "../ports/ports";
import { createB6Runtime, type B6Runtime } from "./b6";
import { createB7Runtime, type B7Runtime } from "./b7";
import { createB8Runtime, type B8Runtime } from "./b8";
import { createB9Runtime, type B9Runtime } from "./b9";
import { emptyRuntime, type PhaseDeps, type PhaseRuntime } from "./types";

export type PhaseRuntimes = Readonly<{ b6: B6Runtime; b7: B7Runtime; b8: B8Runtime; b9: B9Runtime; ports: PortRegistry; events: LearningEvents; policy: PolicyStore; materialHooks: MaterialRemovalHook[] }>;

/**
 * INTEGRATION OWNER ONLY. Builds the shared kit (ports, event outbox, policy store) and the four phase runtimes in a fixed order, then
 * wires what each provides (ports, event consumers, deletion hooks). Port lookups are late-bound, so a phase that consumes another's
 * port (B7 reads B9's revision status, B9 reads B7's state) works regardless of construction order.
 */
export function createPhaseRuntimes(base: Omit<PhaseDeps, "ports" | "events" | "policy">): PhaseRuntimes {
  const ports = new PortRegistry();
  ports.provide("confirmedGraph", new GraphRepositoryConfirmedReader(base.graphRepo));
  const events = new LearningEvents(base.db, base.logger);
  const policy = new PolicyStore(base.db);
  const deps: PhaseDeps = { ...base, ports, events, policy };
  const runtimes = { b6: createB6Runtime(deps), b7: createB7Runtime(deps), b8: createB8Runtime(deps), b9: createB9Runtime(deps) };
  const materialHooks: MaterialRemovalHook[] = [];
  for (const r of [runtimes.b6, runtimes.b7, runtimes.b8, runtimes.b9] as PhaseRuntime[]) {
    for (const [name, impl] of Object.entries(r.provides)) ports.provide(name as PortName, impl as never);
    for (const c of r.consumers) events.register(c);
    materialHooks.push(...r.materialHooks);
  }
  return Object.freeze({ ...runtimes, ports, events, policy, materialHooks });
}

/** When sign-in is not configured every phase route answers "not configured", like the rest of the API. */
export function disabledPhaseRuntimes(logger: Logger, db?: Db): PhaseRuntimes {
  const off = route(async () => {
    throw new AppError("not_configured", "This part of the application is not configured on this server.");
  }, { logger });
  const dead = (): PhaseRuntime => ({ ...emptyRuntime(), handlers: new Proxy({}, { get: () => off }) as PhaseRuntime["handlers"] });
  void db;
  // Each phase types its own handlers precisely (B6Runtime and so on); the disabled stand-in answers "not configured" for any handler name,
  // so it is cast to each phase's own runtime type. This keeps a phase free to refine its type without editing this file.
  return Object.freeze({ b6: dead() as unknown as B6Runtime, b7: dead() as unknown as B7Runtime, b8: dead() as unknown as B8Runtime, b9: dead() as unknown as B9Runtime, ports: new PortRegistry(), events: null as never, policy: null as never, materialHooks: [] });
}
export { emptyRuntime };
export type { GraphRepository };
