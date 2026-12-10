import type { Db } from "../db/client";
import type { IngestLimits } from "../modules/ingestion/limits";
import { MaterialsRepository } from "../modules/library/materials-repository";
import { processMaterial } from "../modules/library/process-material";
import type { ObjectStore } from "../providers/storage/types";
import type { DocumentProcessPayload } from "./payloads";
import type { JobHandler } from "./handlers";
import { QUEUE_DEFINITIONS, QUEUES } from "./queues";

const RETRY_LIMIT = QUEUE_DEFINITIONS.find((q) => q.name === QUEUES.documentProcess)?.options?.retryLimit ?? 0;

/**
 * Queue handler for document processing. Known failures are recorded by processMaterial. An unexpected error is
 * rethrown so pg-boss retries (the pipeline is idempotent); on the last attempt the material is marked failed so the
 * learner is never left looking at a spinner.
 */
export function createDocumentHandler(deps: { db: Db; store: ObjectStore; limits: IngestLimits; onProcessed?: (userId: string, materialId: string) => Promise<void> }): JobHandler<DocumentProcessPayload> {
  const repo = new MaterialsRepository(deps.db);
  return async (payload, ctx) => {
    const requestId = `job_${ctx.jobId}`;
    try {
      await processMaterial({ repo, store: deps.store, limits: deps.limits, logger: ctx.logger, signal: ctx.signal, onProcessed: deps.onProcessed }, payload, requestId);
    } catch (err) {
      ctx.logger.error("document job error", { err, attempt: ctx.attempt });
      if (ctx.attempt >= RETRY_LIMIT) {
        await repo.markFailed({ requestId, userId: payload.userId }, payload.materialId, { stage: "processing", code: "processing_failed", message: "Processing failed unexpectedly. You can retry." });
        return;
      }
      throw err;
    }
  };
}
