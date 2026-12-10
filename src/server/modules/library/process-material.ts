import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { ObjectStore } from "../../providers/storage/types";
import { buildDocument } from "../ingestion/build-document";
import { IngestError } from "../ingestion/errors";
import { extractSegments } from "../ingestion/extract";
import { formatForFilename, validateContent } from "../ingestion/formats";
import type { IngestLimits } from "../ingestion/limits";
import type { MaterialsRepository } from "./materials-repository";

/** Bump when extraction output changes in a way that makes older extractions worth redoing. 2: ligature, hyphenation, running-header and table fixes. */
export const PIPELINE_VERSION = 2;

export type ProcessDeps = { repo: MaterialsRepository; store: ObjectStore; limits: IngestLimits; logger: Logger; signal?: AbortSignal; /** Called after a successful re-process so the knowledge graph can re-check its evidence against the new text. */ onProcessed?: (userId: string, materialId: string) => Promise<void> };

/**
 * The document pipeline for one material: claim, re-validate the stored bytes (magic bytes again, in the worker),
 * extract, section and chunk, and write everything in one transaction.
 *
 * Idempotent: a job for a material that is gone, finished, failed or cancelled does nothing; a re-run replaces earlier
 * output. Permanent problems end the material as `failed` with a stable code and a plain message and do NOT throw
 * (retrying cannot help). Unexpected errors propagate so the queue can retry. Logs never contain document content.
 */
export async function processMaterial(deps: ProcessDeps, payload: { materialId: string; userId: string }, requestId: string): Promise<"done" | "skipped" | "failed"> {
  const ctx = { requestId, userId: payload.userId } as const;
  const { repo, store, limits, logger, signal } = deps;
  const m = await repo.claim(ctx, payload.materialId);
  if (!m) {
    logger.info("material not processable, skipping", { materialId: payload.materialId });
    return "skipped";
  }
  let stage = "extracting";
  try {
    if (!m.storageKey) throw new IngestError("processing_failed", stage, "The original file is missing. Please add the material again.");
    const bytes = await store.get(m.storageKey);
    if (!bytes) throw new IngestError("processing_failed", stage, "The original file is missing. Please add the material again.");
    signal?.throwIfAborted();
    const format = m.kind === "pasted_text" ? "text" : m.originalFilename ? formatForFilename(m.originalFilename) : null;
    if (!format) throw new IngestError("unsupported_file", stage, "That file type is not supported.");
    const { detectedMime } = await validateContent(bytes, format);
    const extraction = await extractSegments(bytes, format, limits);
    signal?.throwIfAborted();

    stage = "chunking";
    if (!(await repo.setStage(ctx, m.id, stage))) return "skipped"; // cancelled or deleted meanwhile
    const doc = buildDocument(extraction.segments);
    if (doc.chunks.length === 0) throw new IngestError("unsupported_file", stage, "No readable text was found in this file.");
    signal?.throwIfAborted();

    const written = await repo.complete(ctx, m.id, doc, { pageCount: extraction.pageCount, method: extraction.method, detectedMime, pipelineVersion: PIPELINE_VERSION });
    logger.info("material processed", { materialId: m.id, sections: doc.sections.length, chunks: doc.chunks.length, method: extraction.method });
    if (written) await deps.onProcessed?.(payload.userId, m.id).catch((err) => logger.warn("evidence re-check failed", { materialId: m.id, err }));
    return written ? "done" : "skipped";
  } catch (err) {
    if (err instanceof IngestError || err instanceof AppError) {
      const code = err.code;
      await repo.markFailed(ctx, m.id, { stage: err instanceof IngestError ? err.stage : stage, code, message: err.message });
      logger.warn("material processing failed", { materialId: m.id, stage, code });
      return "failed";
    }
    throw err;
  }
}
