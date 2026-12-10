import type { RevisionStatusRow } from "../../../contracts/learning/retention";
import type { RevisionStatusReader } from "../../ports/ports";
import { scheduleOf, type RetentionRepository, type RevisionRow } from "./repository";
import { deriveStatus } from "./schedule";

/**
 * B9's implementation of the RevisionStatusReader port (consumed by B7 for the "needs review" label and by B8 for rule R4).
 * Rows exist only for scheduled or paused concepts (a concept with no row is not_scheduled by definition). `status` and `overdueDays` are
 * derived from the clock at read time; `due` is never stored. Every call is scoped by the learner.
 */
export class RetentionReader implements RevisionStatusReader {
  constructor(private readonly repo: RetentionRepository, private readonly clock: () => Promise<Date>) {}

  private derive(rows: RevisionRow[], now: Date): RevisionStatusRow[] {
    return rows.filter((r) => r.status === "scheduled" || r.pausedReason !== null).map((r) => deriveStatus({ ...scheduleOf(r), subjectId: r.subjectId, conceptId: r.conceptId }, now));
  }

  async getSubjectRevisions(q: { userId: string; subjectId: string; now?: Date }): Promise<RevisionStatusRow[]> {
    const now = q.now ?? (await this.clock());
    return this.derive(await this.repo.listRows(this.repo.db, q.userId, q.subjectId), now);
  }

  async getDue(q: { userId: string; subjectId?: string; now?: Date; limit?: number }): Promise<RevisionStatusRow[]> {
    const now = q.now ?? (await this.clock());
    const rows = await this.repo.dueCandidates(this.repo.db, q.userId, q.subjectId, now);
    return this.derive(rows, now)
      .filter((r) => r.status === "due")
      .sort((a, b) => b.overdueDays - a.overdueDays || (a.dueAt ?? "").localeCompare(b.dueAt ?? ""))
      .slice(0, q.limit ?? 50);
  }
}
