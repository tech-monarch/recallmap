import { createLearnerStateHandlers, type LearnerStateHandlers } from "../http/learner-state-handlers";
import { createLearnerStateConsumer } from "../modules/learner-intelligence/consumer";
import { LearnerStateEngine } from "../modules/learner-intelligence/engine";
import { LearnerStateProvider } from "../modules/learner-intelligence/reader";
import { LearnerIntelligenceRepository } from "../modules/learner-intelligence/repository";
import type { PhaseDeps, PhaseRuntime } from "./types";

/**
 * B7 (Learner Intelligence) entry point: the ONLY wiring file this phase edits. It builds the engine, the LearnerStateReader provider
 * (registered as the `learnerState` port at composition), the b7 event consumer and the five handlers. It reaches other phases only
 * through `deps.ports` and `deps.events`; it imports nothing from B6, B8 or B9.
 */
export type B7Runtime = Omit<PhaseRuntime, "handlers"> & { handlers: LearnerStateHandlers };

export function createB7Runtime(deps: PhaseDeps): B7Runtime {
  const repo = new LearnerIntelligenceRepository(deps.db);
  const engine = new LearnerStateEngine({ db: deps.db, ports: deps.ports, events: deps.events, policy: deps.policy, repo, logger: deps.logger });
  const reader = new LearnerStateProvider({ db: deps.db, ports: deps.ports, repo, engine, graphRepo: deps.graphRepo, logger: deps.logger });
  const handlers = createLearnerStateHandlers({ authed: deps.authed, engine, reader, repo, events: deps.events, graphRepo: deps.graphRepo, ports: deps.ports, recomputeLimiter: deps.limiter(6) });
  return { handlers, consumers: [createLearnerStateConsumer(engine)], materialHooks: [], provides: { learnerState: reader } };
}
