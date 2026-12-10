import type { Db } from "../../db/client";

export type RemovalTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * A phase's hook into material deletion. It runs INSIDE the deletion transaction, after the B4 and B5 hooks, so what a phase derived from
 * a material (quotes, question text) is erased atomically with the material. Registered through the phase's runtime, never by editing
 * MaterialsService.
 */
export interface MaterialRemovalHook {
  onRemoved(tx: RemovalTx, userId: string, materialId: string): Promise<void>;
}
