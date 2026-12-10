import type { ExtractionService } from "../modules/graph/extraction-service";
import type { JobHandler } from "./handlers";
import type { ConceptExtractPayload } from "./payloads";

/**
 * Queue handler for concept extraction. ExtractionService.execute records every outcome on the run itself (a failure leaves
 * the graph untouched), so this never rethrows: there is no automatic retry, the learner starts a new run.
 */
export function createExtractionHandler(service: ExtractionService): JobHandler<ConceptExtractPayload> {
  return async (payload, ctx) => {
    await service.execute({ runId: payload.runId, userId: payload.userId }, ctx.signal);
  };
}
