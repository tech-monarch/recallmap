import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import type { Tx } from "../graph/repository";
import { chunks, materialSections, materials, materialTexts } from "../../db/schema";
import type { MaterialDto, MaterialStatus, MaterialTextDto } from "../../../contracts/library";
import type { ErrorCode } from "../../../contracts/errors";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";
import { formatForFilename } from "../ingestion/formats";
import type { BuiltDocument } from "../ingestion/build-document";

export type MaterialRow = typeof materials.$inferSelect;

export type NewMaterial = {
  id: string;
  subjectId: string;
  kind: "file" | "pasted_text";
  dataSource?: "learner" | "synthetic";
  title: string;
  originalFilename: string | null;
  declaredMime: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  detectedMime: string | null;
  storageKey: string;
  status: "awaiting_upload" | "queued";
};

export function toMaterialDto(r: MaterialRow): MaterialDto {
  return {
    id: r.id,
    subjectId: r.subjectId,
    kind: r.kind as MaterialDto["kind"],
    dataSource: r.dataSource as MaterialDto["dataSource"],
    title: r.title,
    originalFilename: r.originalFilename,
    format: r.kind === "pasted_text" ? "text" : r.originalFilename ? formatForFilename(r.originalFilename) : null,
    sizeBytes: r.sizeBytes,
    status: r.status as MaterialStatus,
    stage: r.stage,
    errorCode: (r.errorCode as ErrorCode | null) ?? null,
    errorMessage: r.errorMessage,
    pageCount: r.pageCount,
    charCount: r.charCount,
    createdAt: r.createdAt.toISOString(),
    processedAt: r.processedAt?.toISOString() ?? null,
  };
}

const owned = (userId: string, id: string) => and(eq(materials.userId, userId), eq(materials.id, id));

/** Every function takes a UserContext and filters by it. A foreign id is indistinguishable from an unknown one. */
export class MaterialsRepository {
  constructor(private readonly db: Db) {}

  async listBySubject(ctx: UserContext, subjectId: string): Promise<MaterialRow[]> {
    const userId = requireUser(ctx);
    return this.db.select().from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId))).orderBy(desc(materials.createdAt)).limit(500);
  }

  async listAll(ctx: UserContext): Promise<MaterialRow[]> {
    const userId = requireUser(ctx);
    return this.db.select().from(materials).where(eq(materials.userId, userId)).orderBy(desc(materials.createdAt)).limit(1000);
  }

  async get(ctx: UserContext, id: string): Promise<MaterialRow | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select().from(materials).where(owned(userId, id)).limit(1);
    return r ?? null;
  }

  async countBySubject(ctx: UserContext, subjectId: string): Promise<number> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select({ n: count() }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId)));
    return Number(r?.n ?? 0);
  }

  /** Throws a Postgres unique violation (23505) for a duplicate in the same subject, and a foreign-key error for a foreign subject. */
  async insert(ctx: UserContext, m: NewMaterial): Promise<MaterialRow> {
    const userId = requireUser(ctx);
    const [r] = await this.db.insert(materials).values({ ...m, userId }).returning();
    return r;
  }

  /** Bytes received and validated: record what was really stored and make the material ready for the queue. */
  async markUploaded(ctx: UserContext, id: string, v: { sha256: string; detectedMime: string }): Promise<MaterialRow | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db
      .update(materials)
      .set({ ...v, status: "queued", updatedAt: sql`now()` })
      .where(and(owned(userId, id), eq(materials.status, "awaiting_upload")))
      .returning();
    return r ?? null;
  }

  async attachJob(ctx: UserContext, id: string, jobId: string): Promise<void> {
    const userId = requireUser(ctx);
    await this.db.update(materials).set({ jobId, updatedAt: sql`now()` }).where(owned(userId, id));
  }

  /** failed or cancelled -> queued again. Returns null when the material is not in a retryable state. */
  async requeue(ctx: UserContext, id: string): Promise<MaterialRow | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db
      .update(materials)
      .set({ status: "queued", stage: null, errorCode: null, errorMessage: null, jobId: null, updatedAt: sql`now()` })
      .where(and(owned(userId, id), inArray(materials.status, ["failed", "cancelled"])))
      .returning();
    return r ?? null;
  }

  async cancel(ctx: UserContext, id: string): Promise<MaterialRow | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db
      .update(materials)
      .set({ status: "cancelled", stage: null, updatedAt: sql`now()` })
      .where(and(owned(userId, id), inArray(materials.status, ["queued", "processing"])))
      .returning();
    return r ?? null;
  }

  /** Worker: take the material for processing. Null when it is gone, finished, failed or cancelled (the job is then a no-op). */
  async claim(ctx: UserContext, id: string): Promise<MaterialRow | null> {
    const userId = requireUser(ctx);
    const [r] = await this.db
      .update(materials)
      .set({ status: "processing", stage: "extracting", attempts: sql`${materials.attempts} + 1`, updatedAt: sql`now()` })
      .where(and(owned(userId, id), inArray(materials.status, ["queued", "processing"])))
      .returning();
    return r ?? null;
  }

  async setStage(ctx: UserContext, id: string, stage: string): Promise<boolean> {
    const userId = requireUser(ctx);
    const rows = await this.db.update(materials).set({ stage, updatedAt: sql`now()` }).where(and(owned(userId, id), eq(materials.status, "processing"))).returning({ id: materials.id });
    return rows.length > 0;
  }

  async markFailed(ctx: UserContext, id: string, f: { stage: string; code: ErrorCode; message: string }): Promise<void> {
    const userId = requireUser(ctx);
    await this.db
      .update(materials)
      .set({ status: "failed", stage: f.stage, errorCode: f.code, errorMessage: f.message.slice(0, 300), updatedAt: sql`now()` })
      .where(and(owned(userId, id), inArray(materials.status, ["queued", "processing"])));
  }

  /**
   * One transaction: replace any earlier output (so re-running is idempotent), write text, sections and chunks, and
   * only then mark the material ready. A crash leaves "not done" or "done", never half of each. Returns false when the
   * material was deleted or cancelled while processing (nothing is written).
   */
  async complete(ctx: UserContext, id: string, doc: BuiltDocument, meta: { pageCount: number | null; method: string; detectedMime: string; pipelineVersion: number }): Promise<boolean> {
    const userId = requireUser(ctx);
    return this.db.transaction(async (tx) => {
      const [m] = await tx.select().from(materials).where(and(owned(userId, id), eq(materials.status, "processing"))).for("update").limit(1);
      if (!m) return false;
      await tx.delete(chunks).where(and(eq(chunks.userId, userId), eq(chunks.materialId, id)));
      await tx.delete(materialSections).where(and(eq(materialSections.userId, userId), eq(materialSections.materialId, id)));
      await tx.delete(materialTexts).where(and(eq(materialTexts.userId, userId), eq(materialTexts.materialId, id)));
      await tx.insert(materialTexts).values({ materialId: id, userId, text: doc.text });
      const sectionIds = new Map<number, string>();
      if (doc.sections.length) {
        const inserted = await tx
          .insert(materialSections)
          .values(doc.sections.map((s) => ({ materialId: id, userId, ordinal: s.ordinal, heading: s.heading, pageStart: s.pageStart, pageEnd: s.pageEnd, charStart: s.charStart, charEnd: s.charEnd })))
          .returning({ id: materialSections.id, ordinal: materialSections.ordinal });
        for (const s of inserted) sectionIds.set(s.ordinal, s.id);
      }
      for (let i = 0; i < doc.chunks.length; i += 200) {
        await tx.insert(chunks).values(
          doc.chunks.slice(i, i + 200).map((c) => ({
            materialId: id,
            sectionId: sectionIds.get(c.sectionOrdinal)!,
            userId,
            subjectId: m.subjectId,
            ordinal: c.ordinal,
            text: c.text,
            tokenEstimate: c.tokenEstimate,
            charStart: c.charStart,
            charEnd: c.charEnd,
            page: c.page,
          })),
        );
      }
      await tx
        .update(materials)
        .set({ status: "ready", stage: null, errorCode: null, errorMessage: null, pageCount: meta.pageCount, charCount: doc.text.length, extractionMethod: meta.method, detectedMime: meta.detectedMime, pipelineVersion: meta.pipelineVersion, processedAt: sql`now()`, updatedAt: sql`now()` })
        .where(owned(userId, id));
      return true;
    });
  }

  async getText(ctx: UserContext, id: string): Promise<MaterialTextDto | null> {
    const userId = requireUser(ctx);
    const m = await this.get(ctx, id);
    if (!m) return null;
    const [t] = await this.db.select().from(materialTexts).where(and(eq(materialTexts.userId, userId), eq(materialTexts.materialId, id))).limit(1);
    const secs = t ? await this.db.select().from(materialSections).where(and(eq(materialSections.userId, userId), eq(materialSections.materialId, id))).orderBy(asc(materialSections.ordinal)) : [];
    return {
      material: toMaterialDto(m),
      sections: secs.map((s) => ({ id: s.id, ordinal: s.ordinal, heading: s.heading, pageStart: s.pageStart, pageEnd: s.pageEnd, text: t!.text.slice(s.charStart, s.charEnd) })),
    };
  }

  /**
   * Returns the stored-file key to remove, or null when the material is not the caller's. `beforeDelete` runs in the SAME
   * transaction (the graph uses it to erase evidence that came from this material), so a failure undoes the deletion too.
   */
  async delete(ctx: UserContext, id: string, beforeDelete?: (tx: Tx, userId: string) => Promise<void>): Promise<{ storageKey: string | null } | null> {
    const userId = requireUser(ctx);
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select({ key: materials.storageKey }).from(materials).where(owned(userId, id)).for("update").limit(1);
      if (!row) return null;
      if (beforeDelete) await beforeDelete(tx, userId);
      await tx.delete(materials).where(owned(userId, id));
      return { storageKey: row.key };
    });
  }
}
