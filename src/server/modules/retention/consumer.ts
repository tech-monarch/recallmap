import type { EventConsumer } from "../../events/learning-events";
import type { RetentionEngine } from "./engine";

/**
 * B9's event consumer (id "b9"). It acts only on `evidence.recorded` for a retention_check assessment (completing the review session)
 * and on `learner_state.changed` (syncing the schedule from states). Both paths are idempotent and tolerate an unknown assessment: the
 * pull reconcile on every read repairs anything a dropped event missed, so a dead event only delays.
 */
export function createRetentionConsumer(engine: RetentionEngine): EventConsumer {
  return { id: "b9", types: ["evidence.recorded", "learner_state.changed"], handle: (event) => engine.onEvent(event) };
}
