import type { DbHandle } from "../db/client";
import type { AppConfig } from "../platform/config";
import { getObjectStore } from "../providers/storage";
import { createGraphRuntime } from "../modules/graph/runtime";
import { createAiRuntime } from "../providers/ai/runtime";
import { createDocumentHandler } from "./document-handler";
import { createExtractionHandler } from "./extraction-handler";
import { pingHandler, type HandlerRegistry, type JobHandler } from "./handlers";
import { createLogger } from "../platform/logger";
import { QUEUES } from "./queues";

/** Every queue handler the worker runs, wired to its real dependencies. Used by the embedded and the standalone worker. */
export function createHandlers(config: AppConfig, workerDb: DbHandle): HandlerRegistry {
  // The worker only executes runs; it never enqueues them.
  const logger = createLogger({ level: config.logLevel });
  // Real AI (owner instruction 2026-12-09) is built from the same configuration as the web process; undefined keeps everything synthetic.
  const ai = createAiRuntime(config, logger);
  const graph = createGraphRuntime(workerDb.db, logger, { enqueueExtraction: async () => { throw new Error("The worker does not start extraction runs."); } }, ai);
  return {
    [QUEUES.ping]: pingHandler as JobHandler<unknown>,
    [QUEUES.documentProcess]: createDocumentHandler({
      db: workerDb.db,
      store: getObjectStore(config),
      limits: { maxBytes: config.limits.devMaxUploadMb * 1024 * 1024, maxPages: config.limits.devMaxPages },
      onProcessed: (userId, materialId) => graph.hooks.reverify(userId, materialId).then(() => undefined),
    }) as JobHandler<unknown>,
    [QUEUES.conceptExtract]: createExtractionHandler(graph.extraction) as JobHandler<unknown>,
  };
}
