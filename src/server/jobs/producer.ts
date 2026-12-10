import type { PgBoss } from "pg-boss";
import { getConfig } from "../platform/config";
import { createLogger } from "../platform/logger";
import { AppError } from "../platform/errors";
import { startEmbeddedWorkerOnce } from "./embedded";
import type { DocumentJobProducer, ExtractionJobProducer } from "./types";
import { QUEUES } from "./queues";
import { ensureQueues, startQueueClient } from "./runtime";

const KEY = Symbol.for("recallmap.job.producer");

/**
 * pg-boss producer for the web process: reuses the embedded worker's connection when there is one, otherwise a
 * producer-only client (1 connection). The queue's singleton key is the material id, so one material is never
 * queued twice while a job for it is waiting or running.
 */
export function getPgBossProducer(): DocumentJobProducer & ExtractionJobProducer {
  const g = globalThis as unknown as Record<symbol, (DocumentJobProducer & ExtractionJobProducer) | undefined>;
  return (g[KEY] ??= createPgBossProducer());
}

function createPgBossProducer(): DocumentJobProducer & ExtractionJobProducer {
  let boss: Promise<PgBoss> | undefined;
  const get = () =>
    (boss ??= (async () => {
      const config = getConfig();
      const logger = createLogger({ level: config.logLevel });
      const embedded = await startEmbeddedWorkerOnce();
      if (embedded) return embedded.boss;
      const client = await startQueueClient(config, logger);
      await ensureQueues(client);
      return client;
    })().catch((err) => {
      boss = undefined; // allow a later retry
      throw err;
    }));
  return {
    async enqueueDocument(payload) {
      const b = await get();
      const id = await b.send(QUEUES.documentProcess, payload, { singletonKey: payload.materialId });
      if (!id) throw new AppError("conflict", "This material is already waiting to be processed.");
      return id;
    },
    async enqueueExtraction(payload) {
      const b = await get();
      const id = await b.send(QUEUES.conceptExtract, payload, { singletonKey: payload.subjectId });
      if (!id) throw new AppError("conflict", "An extraction is already running for this subject.");
      return id;
    },
  };
}
