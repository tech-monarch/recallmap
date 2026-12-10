import type { EventConsumer } from "../../events/learning-events";
import type { RecommendationEngine } from "./engine";

/**
 * The B8 event consumer. It registers for `learner_state.changed` (B7) and `review.completed` (B9). The payload is only a hint that something
 * changed: the engine re-reads the states through the port and rebuilds from the tables, so handling the same event twice is harmless and a
 * lost event is repaired by the next read. A failed refresh throws, so the dispatcher retries with backoff and keeps the order.
 */
export function createRecommendationConsumer(engine: RecommendationEngine): EventConsumer {
  return {
    id: "b8",
    types: ["learner_state.changed", "review.completed"],
    async handle(event) {
      await engine.refresh(event.userId, event.subjectId, { throwOnFailure: true });
    },
  };
}
