import { createHash, randomUUID } from "node:crypto";
import {
  addPastedTextSchema,
  declareUploadSchema,
  type LibrarySnapshotDto,
  type MaterialDto,
  type MaterialListDto,
  type MaterialTextDto,
  type UploadIntentDto,
} from "../../../contracts/library";
import { QUEUES } from "../../jobs/queues";
import type { DocumentJobProducer } from "../../jobs/types";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import { originalObjectKey, type ObjectStore } from "../../providers/storage/types";
import { normalizeText } from "../ingestion/build-document";
import { formatForFilename, safeDisplayName, validateContent, validateDeclared } from "../ingestion/formats";
import { MAX_MATERIALS_PER_SUBJECT, type IngestLimits } from "../ingestion/limits";
import { toMaterialDto, type MaterialRow, type MaterialsRepository } from "./materials-repository";
import { PIPELINE_VERSION } from "./process-material";
import { removeObjects, type SubjectsService } from "./subjects-service";
import type { CompanionMaterialHooks } from "../companion/material-hooks";
import type { MaterialRemovalHook } from "./removal-hooks";
import type { GraphMaterialHooks, RemovalReport } from "../graph/material-hooks";

export type MaterialsDeps = {
  repo: MaterialsRepository;
  subjects: SubjectsService;
  store: ObjectStore;
  jobs: DocumentJobProducer;
  limits: IngestLimits;
  /** Whether a worker has reported recently. Used only to describe a waiting job honestly. */
  workerAlive: () => Promise<boolean>;
  logger: Logger;
  /** Keeps the knowledge graph honest when a material is deleted (optional so the library works without it). */
  graph?: GraphMaterialHooks;
  /** Erases the passages companion replies showed from this material (same transaction as the deletion). */
  companion?: CompanionMaterialHooks;
  /** Hooks registered by later phases (B6 to B9) through src/server/phases/. Same transaction as the deletion. */
  extraHooks?: MaterialRemovalHook[];
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const isUnique = (err: unknown): boolean => (err as { code?: string; cause?: { code?: string } })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505";

export class MaterialsService {
  constructor(private readonly d: MaterialsDeps) {}

  async list(ctx: UserContext, subjectId: string): Promise<MaterialListDto> {
    await this.d.subjects.get(ctx, subjectId); // 404 for a foreign or unknown subject
    const rows = await this.d.repo.listBySubject(ctx, subjectId);
    return { materials: rows.map(toMaterialDto), workerAlive: await this.d.workerAlive().catch(() => false) };
  }

  /** Subjects, materials and worker state in one response (the library screens poll this while anything is processing). */
  async snapshot(ctx: UserContext): Promise<LibrarySnapshotDto> {
    const [{ subjects }, rows, workerAlive] = await Promise.all([this.d.subjects.list(ctx), this.d.repo.listAll(ctx), this.d.workerAlive().catch(() => false)]);
    return { subjects, materials: rows.map(toMaterialDto), workerAlive };
  }

  async get(ctx: UserContext, id: string): Promise<MaterialDto> {
    return toMaterialDto(await this.mustGet(ctx, id));
  }

  async getText(ctx: UserContext, id: string): Promise<MaterialTextDto> {
    const t = await this.d.repo.getText(ctx, id);
    if (!t) throw new AppError("not_found", "Material not found.");
    return t;
  }

  /** Pasted text goes through the same pipeline as a file: stored as an original, then queued. */
  async addPastedText(ctx: UserContext, subjectId: string, input: unknown): Promise<MaterialDto> {
    return this.addText(ctx, subjectId, addPastedTextSchema.parse(input), "learner");
  }

  /** Sample content only. Never reachable from a request body: the data source is decided here, not by the caller. */
  async addSyntheticText(ctx: UserContext, subjectId: string, input: { title: string; text: string }): Promise<MaterialDto> {
    return this.addText(ctx, subjectId, input, "synthetic");
  }

  private async addText(ctx: UserContext, subjectId: string, v: { title: string; text: string }, dataSource: "learner" | "synthetic"): Promise<MaterialDto> {
    await this.assertRoom(ctx, subjectId);
    const text = normalizeText(v.text);
    if (text.length < 20) throw new AppError("validation_failed", "Paste a little more content.");
    const bytes = new TextEncoder().encode(text);
    const id = randomUUID();
    const key = originalObjectKey(ctx.userId, id);
    await this.d.store.put(key, bytes, "text/plain");
    let row: MaterialRow;
    try {
      row = await this.d.repo.insert(ctx, { id, subjectId, kind: "pasted_text", dataSource, title: v.title, originalFilename: null, declaredMime: "text/plain", sizeBytes: bytes.byteLength, sha256: sha256(bytes), detectedMime: "text/plain", storageKey: key, status: "queued" });
    } catch (err) {
      await this.d.store.delete(key).catch(() => undefined);
      throw this.insertError(err);
    }
    return this.start(ctx, row);
  }

  /** Step 1 of a file upload: validate what the learner says they are sending and reserve the material. No bytes yet. */
  async declareUpload(ctx: UserContext, subjectId: string, input: unknown): Promise<UploadIntentDto> {
    const v = declareUploadSchema.parse(input);
    validateDeclared({ filename: v.filename, contentType: v.contentType, size: v.size }, this.d.limits);
    await this.assertRoom(ctx, subjectId);
    const id = randomUUID();
    const filename = safeDisplayName(v.filename);
    let row: MaterialRow;
    try {
      row = await this.d.repo.insert(ctx, { id, subjectId, kind: "file", title: v.title ?? (filename.replace(/\.[^.]+$/, "") || filename), originalFilename: filename, declaredMime: v.contentType.split(";")[0].trim().toLowerCase() || null, sizeBytes: v.size, sha256: null, detectedMime: null, storageKey: originalObjectKey(ctx.userId, id), status: "awaiting_upload" });
    } catch (err) {
      throw this.insertError(err);
    }
    return { material: toMaterialDto(row), upload: { method: "PUT", url: `/api/v1/materials/${row.id}/content`, headers: { "content-type": "application/octet-stream" } } };
  }

  /**
   * Step 2: the bytes. Read at most the declared size, require the exact size, check the real magic bytes, store, record
   * the hash, queue. (With Cloudflare R2 this becomes a presigned direct upload plus a "complete" call; the checks stay.)
   */
  async receiveUpload(ctx: UserContext, id: string, body: ReadableStream<Uint8Array> | null, contentLength: number | null): Promise<MaterialDto> {
    const m = await this.mustGet(ctx, id);
    if (m.kind !== "file" || m.status !== "awaiting_upload" || !m.storageKey || !m.sizeBytes || !m.originalFilename) throw new AppError("conflict", "This material is not waiting for a file.");
    const format = formatForFilename(m.originalFilename);
    if (!format) throw new AppError("unsupported_file", "That file type is not supported.");
    let keep = false; // true when another request already took this upload: do not delete the row it now owns
    try {
      if (!body) throw new AppError("validation_failed", "The file was empty.");
      if (contentLength !== null && contentLength !== m.sizeBytes) throw new AppError("validation_failed", "The file size does not match what was declared.");
      const bytes = await readExactly(body, m.sizeBytes);
      const { detectedMime } = await validateContent(bytes, format);
      await this.d.store.put(m.storageKey, bytes, detectedMime);
      let row: MaterialRow | null;
      try {
        row = await this.d.repo.markUploaded(ctx, id, { sha256: sha256(bytes), detectedMime });
      } catch (err) {
        await this.d.store.delete(m.storageKey).catch(() => undefined);
        if (isUnique(err)) throw new AppError("conflict", "That file is already in this subject.");
        throw err;
      }
      if (!row) {
        keep = true;
        throw new AppError("conflict", "This material is not waiting for a file.");
      }
      return this.start(ctx, row);
    } catch (err) {
      if (!keep) await this.d.repo.delete(ctx, id).catch(() => undefined);
      throw err;
    }
  }

  async retry(ctx: UserContext, id: string): Promise<MaterialDto> {
    const row = await this.d.repo.requeue(ctx, id);
    if (!row) {
      await this.mustGet(ctx, id);
      throw new AppError("conflict", "Only a failed or cancelled material can be retried.");
    }
    return this.start(ctx, row);
  }

  async cancel(ctx: UserContext, id: string): Promise<MaterialDto> {
    const row = await this.d.repo.cancel(ctx, id);
    if (!row) {
      await this.mustGet(ctx, id);
      throw new AppError("conflict", "Only a material that is waiting or processing can be cancelled.");
    }
    return toMaterialDto(row);
  }

  /**
   * Deletes the material, its text, its stored file and (in the same transaction) the evidence in the knowledge graph that came
   * from it. With `removeConcepts`, AI concepts that came only from this material are deleted too (confirmed, edited and
   * connected ones are kept and counted).
   */
  async delete(ctx: UserContext, id: string, options: { removeConcepts?: boolean } = {}): Promise<RemovalReport> {
    let report: RemovalReport = { removedConcepts: 0, keptConcepts: 0 };
    const { graph, companion, extraHooks } = this.d;
    const r = await this.d.repo.delete(ctx, id, graph || companion || extraHooks?.length ? async (tx, userId) => {
      if (graph) report = await graph.onRemoved(tx, userId, id, options.removeConcepts ? "remove" : "keep");
      if (companion) await companion.onRemoved(tx, userId, id);
      for (const hook of extraHooks ?? []) await hook.onRemoved(tx, userId, id);
    } : undefined);
    if (!r) throw new AppError("not_found", "Material not found.");
    if (r.storageKey) await removeObjects(this.d.store, [r.storageKey], this.d.logger);
    return report;
  }

  /** Queue the job. A material is never left "queued" with no job: if the queue is unreachable it is marked failed so the learner can retry. */
  private async start(ctx: UserContext, row: MaterialRow): Promise<MaterialDto> {
    try {
      const jobId = await this.d.jobs.enqueueDocument({ materialId: row.id, userId: ctx.userId, pipelineVersion: PIPELINE_VERSION });
      await this.d.repo.attachJob(ctx, row.id, jobId);
      return toMaterialDto({ ...row, jobId });
    } catch (err) {
      this.d.logger.error("could not queue material", { err, queue: QUEUES.documentProcess });
      await this.d.repo.markFailed(ctx, row.id, { stage: "queue", code: "processing_failed", message: "Processing could not be started. Try again." });
      return toMaterialDto((await this.d.repo.get(ctx, row.id)) ?? row);
    }
  }

  private async mustGet(ctx: UserContext, id: string): Promise<MaterialRow> {
    const m = await this.d.repo.get(ctx, id);
    if (!m) throw new AppError("not_found", "Material not found.");
    return m;
  }

  private async assertRoom(ctx: UserContext, subjectId: string): Promise<void> {
    await this.d.subjects.get(ctx, subjectId);
    if ((await this.d.repo.countBySubject(ctx, subjectId)) >= MAX_MATERIALS_PER_SUBJECT) throw new AppError("conflict", `A subject can hold up to ${MAX_MATERIALS_PER_SUBJECT} materials.`);
  }

  private insertError(err: unknown): unknown {
    if (isUnique(err)) return new AppError("conflict", "That material is already in this subject.");
    if ((err as { code?: string; cause?: { code?: string } })?.code === "23503" || (err as { cause?: { code?: string } })?.cause?.code === "23503") return new AppError("not_found", "Subject not found.");
    return err;
  }
}

/** Reads exactly `size` bytes; stops and rejects as soon as the stream proves longer or shorter than declared. */
export async function readExactly(body: ReadableStream<Uint8Array>, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let n = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.byteLength > size) throw new AppError("payload_too_large", "The file is larger than declared.");
      out.set(value, n);
      n += value.byteLength;
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  if (n !== size) throw new AppError("validation_failed", "The file size does not match what was declared.");
  return out;
}
