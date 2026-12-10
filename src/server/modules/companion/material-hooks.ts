import { and, eq } from "drizzle-orm";
import { messageSources } from "../../db/schema";
import type { Tx } from "../graph/repository";

/**
 * When the learner deletes a material, every passage of it that a companion reply showed is erased in the SAME transaction as the
 * deletion: quote, offsets and ids are removed (the database refuses anything less), and only a title snapshot stays so the
 * conversation can say what its source used to be. The companion's own wording stays, like a concept's summary in the graph.
 */
export class CompanionMaterialHooks {
  async onRemoved(tx: Tx, userId: string, materialId: string): Promise<{ erasedSources: number }> {
    const rows = await tx
      .update(messageSources)
      .set({ state: "source_removed", quote: null, charStart: null, charEnd: null, materialId: null, chunkId: null, sectionHeading: null, page: null, stateChangedAt: new Date() })
      .where(and(eq(messageSources.userId, userId), eq(messageSources.materialId, materialId)))
      .returning({ id: messageSources.id });
    return { erasedSources: rows.length };
  }
}
