import { and, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { conceptEdges, concepts, extractionRuns, graphEvidence, materialTexts } from "../../db/schema";
import { locateQuote } from "./normalize";
import type { GraphRepository, Tx } from "./repository";
import type { Staged } from "./types";

export type RemovalReport = { removedConcepts: number; keptConcepts: number };

/**
 * What happens to the graph when a source material changes.
 *
 * REMOVED (the learner deleted it): every piece of evidence from it is rewritten, in the SAME transaction as the deletion, to
 * "source_removed" with the quote, offsets and ids erased (the database refuses anything else). Only a title snapshot stays so the
 * learner can see what the evidence used to be. Pending proposals and unread input that came from it are scrubbed too.
 * With `remove`, AI concepts that came ONLY from this material are deleted as well, unless the learner confirmed, edited or
 * connected them; those are kept and counted.
 *
 * REPROCESSED (the text was re-extracted): each stored quote is looked up again in the new text. Found: verified at the new
 * offsets. Not found: "unverifiable", shown as history and never as current proof.
 */
export class GraphMaterialHooks {
  constructor(private readonly repo: GraphRepository) {}

  async onRemoved(tx: Tx, userId: string, materialId: string, mode: "keep" | "remove"): Promise<RemovalReport> {
    const rows = await tx.select().from(graphEvidence).where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.materialId, materialId)));
    const touched = [...new Set(rows.flatMap((r) => (r.conceptId ? [r.conceptId] : [])))];
    let removed = 0;
    if (mode === "remove" && touched.length) {
      const cs = await tx.select().from(concepts).where(and(eq(concepts.userId, userId), inArray(concepts.id, touched)));
      for (const c of cs) {
        if (c.origin !== "ai" || c.reviewStatus !== "proposed" || c.lockedFields.length > 0 || c.mergedIntoId) continue;
        const [other] = await tx.select({ id: graphEvidence.id }).from(graphEvidence).where(and(eq(graphEvidence.conceptId, c.id), or(ne(graphEvidence.materialId, materialId), sql`${graphEvidence.materialId} is null`))).limit(1);
        if (other) continue; // it has support from elsewhere (or earlier history we must not erase silently)
        const [engaged] = await tx.select({ id: conceptEdges.id }).from(conceptEdges).where(and(or(eq(conceptEdges.fromConceptId, c.id), eq(conceptEdges.toConceptId, c.id)), or(eq(conceptEdges.origin, "learner"), eq(conceptEdges.reviewStatus, "confirmed")))).limit(1);
        if (engaged) continue;
        await tx.delete(concepts).where(and(eq(concepts.userId, userId), eq(concepts.id, c.id))); // cascades its edges, aliases and evidence
        removed++;
      }
    }
    // Erase the content of whatever evidence is left. The CHECK constraint on the table makes anything less impossible.
    await tx
      .update(graphEvidence)
      .set({ state: "source_removed", quote: null, charStart: null, charEnd: null, materialId: null, chunkId: null, sectionHeading: null, page: null, stateChangedAt: new Date() })
      .where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.materialId, materialId)));
    await this.scrubRuns(tx, userId, materialId);
    return { removedConcepts: removed, keptConcepts: Math.max(0, touched.length - removed) };
  }

  /** Pending proposals and unread input from the deleted material must not outlive it (they hold its quotes). */
  private async scrubRuns(tx: Tx, userId: string, materialId: string): Promise<void> {
    const runs = await tx.select().from(extractionRuns).where(and(eq(extractionRuns.userId, userId), or(isNotNull(extractionRuns.pending), isNotNull(extractionRuns.cursor), sql`${materialId}::uuid = any(${extractionRuns.scopeMaterialIds})`)));
    for (const r of runs) {
      const pending = r.pending as Staged | null;
      const cursor = r.cursor as { items: Array<{ materialId: string; next: number }> } | null;
      const without = <T extends { evidence: Array<{ materialId: string }> }>(x: T): T => ({ ...x, evidence: x.evidence.filter((e) => e.materialId !== materialId) });
      // A concept always had evidence, so one left with none is gone. An edge that was quoted only from this material is gone too
      // (it must not quietly turn into an unquoted "inferred" edge); an edge with no quotes to begin with is untouched.
      const nextPending = pending
        ? { concepts: pending.concepts.map(without).filter((c) => c.evidence.length > 0), edges: pending.edges.filter((e) => !(e.evidence.length > 0 && e.evidence.every((x) => x.materialId === materialId))).map(without) }
        : null;
      const nextCursor = cursor ? { items: cursor.items.filter((i) => i.materialId !== materialId) } : null;
      await tx
        .update(extractionRuns)
        .set({
          pending: (nextPending && nextPending.concepts.length + nextPending.edges.length ? nextPending : null) as never,
          cursor: (nextCursor && nextCursor.items.length ? nextCursor : null) as never,
          scopeMaterialIds: r.scopeMaterialIds.filter((m) => m !== materialId),
        })
        .where(eq(extractionRuns.id, r.id));
    }
  }

  /** After a material is re-processed: re-check its evidence against the new text. Safe to run at any time; reading re-verifies too. */
  async reverify(userId: string, materialId: string): Promise<{ verified: number; unverifiable: number }> {
    const db = this.repo.db;
    const rows = await db.select().from(graphEvidence).where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.materialId, materialId), inArray(graphEvidence.state, ["verified", "unverifiable"])));
    if (!rows.length) return { verified: 0, unverifiable: 0 };
    const [t] = await db.select({ text: materialTexts.text }).from(materialTexts).where(and(eq(materialTexts.userId, userId), eq(materialTexts.materialId, materialId))).limit(1);
    let verified = 0;
    let unverifiable = 0;
    for (const r of rows) {
      if (!r.quote) continue;
      const at = t ? locateQuote(t.text, r.quote) : null;
      try {
        if (at && t) {
          await db.update(graphEvidence).set({ state: "verified", charStart: at.start, charEnd: at.end, quote: t.text.slice(at.start, at.end), chunkId: null, stateChangedAt: new Date() }).where(eq(graphEvidence.id, r.id));
          verified++;
        } else {
          await db.update(graphEvidence).set({ state: "unverifiable", stateChangedAt: new Date() }).where(eq(graphEvidence.id, r.id));
          unverifiable++;
        }
      } catch {
        // Two pieces of evidence relocated to the same place: keep the later one as history rather than fail the reprocess.
        await db.update(graphEvidence).set({ state: "unverifiable", stateChangedAt: new Date() }).where(eq(graphEvidence.id, r.id)).catch(() => undefined);
        unverifiable++;
      }
    }
    return { verified, unverifiable };
  }
}
