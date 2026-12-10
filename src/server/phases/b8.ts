import { createRecommendationConsumer } from "../modules/recommendations/consumer";
import { RecommendationEngine } from "../modules/recommendations/engine";
import { RecommendationRepository } from "../modules/recommendations/repository";
import { RecommendationService } from "../modules/recommendations/service";
import { createRecommendationHandlers, type RecommendationHandlers } from "../http/recommendation-handlers";
import { emptyRuntime, type PhaseDeps, type PhaseRuntime } from "./types";

/**
 * B8 (Adaptive Recommendation Engine) entry point: the ONLY wiring file this phase edits. It builds the engine, the service and the HTTP
 * handlers, registers one event consumer (`b8`: learner_state.changed, review.completed), provides no port and emits no event. It reaches
 * B7 and B9 only through `deps.ports` (late-bound, so construction order does not matter) and `deps.events`.
 */
export type B8Runtime = Omit<PhaseRuntime, "handlers"> & { handlers: RecommendationHandlers; engine: RecommendationEngine; service: RecommendationService };

export function createB8Runtime(deps: PhaseDeps): B8Runtime {
  const repo = new RecommendationRepository(deps.db);
  const engine = new RecommendationEngine({ repo, ports: deps.ports, policy: deps.policy, prefs: deps.prefs, logger: deps.logger });
  const service = new RecommendationService({ repo, engine, ports: deps.ports, events: deps.events, graphRepo: deps.graphRepo, logger: deps.logger });
  const handlers = createRecommendationHandlers({ authed: deps.authed, service, actLimiter: deps.limiter(60), goalLimiter: deps.limiter(30) });
  return { ...emptyRuntime(), handlers, consumers: [createRecommendationConsumer(engine)], engine, service };
}
