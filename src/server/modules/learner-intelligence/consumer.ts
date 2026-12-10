import { parseEventPayload } from "../../../contracts/learning/events";
import type { EventConsumer } from "../../events/learning-events";
import type { LearnerStateEngine } from "./engine";

/**
 * B7's event consumer (id b7). An event is a TRIGGER: only its concept ids are used, as a hint of what to recompute. The engine re-reads
 * the evidence itself, so a crafted or stale event can never forge a state. Idempotent: a repeat finds an identical derivation and writes nothing.
 */
export function createLearnerStateConsumer(engine: LearnerStateEngine): EventConsumer {
  return {
    id: "b7",
    types: ["evidence.recorded", "evidence.exclusion_changed"],
    async handle(event) {
      if (event.type === "evidence.recorded") {
        const p = parseEventPayload("evidence.recorded", event.payload);
        await engine.recomputeConcepts(event.userId, event.subjectId, p.conceptIds, "new_evidence");
      } else if (event.type === "evidence.exclusion_changed") {
        const p = parseEventPayload("evidence.exclusion_changed", event.payload);
        await engine.recomputeConcepts(event.userId, event.subjectId, p.conceptIds, "question_retired");
      }
    },
  };
}
