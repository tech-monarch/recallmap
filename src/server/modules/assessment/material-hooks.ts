import type { MaterialRemovalHook, RemovalTx } from "../library/removal-hooks";
import type { AssessmentRepository } from "./repository";

/**
 * When a material is deleted, every quote and every question text derived from it is erased in the SAME transaction (spec 9.11).
 * Evidence is untouched: what the learner demonstrated stays (PD-2). Runs after the B4 and B5 hooks, inside the deletion transaction.
 */
export class AssessmentMaterialHook implements MaterialRemovalHook {
  constructor(private readonly repo: AssessmentRepository) {}
  async onRemoved(tx: RemovalTx, userId: string, materialId: string): Promise<void> {
    await this.repo.eraseMaterial(tx, userId, materialId);
  }
}
