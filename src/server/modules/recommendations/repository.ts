import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { graphEvidence, learningGoals, recommendations, type GoalRow, type RecommendationRow } from "../../db/schema";
import { AppError } from "../../platform/errors";
import type { Tx } from "../graph/repository";

type Q = Db | Tx;
export type RecommendationInsert = Omit<typeof recommendations.$inferInsert, "id" | "createdAt" | "updatedAt" | "actedAt" | "status" | "dismissedReason" | "suppressUntil">;

/**
 * Every function takes the learner's id as its first argument and filters by it: there is deliberately no unscoped read or write.
 * A foreign id therefore behaves exactly like an unknown one. Time comes from the database (now()).
 */
export class RecommendationRepository {
  constructor(readonly db: Db) {}

  /** The database's clock, so comparisons never depend on the application host. */
  async now(q: Q = this.db): Promise<Date> {
    const r = await q.execute(sql`select now() as now`);
    return new Date((r.rows[0] as { now: Date | string }).now);
  }

  async getRecommendation(userId: string, id: string, q: Q = this.db): Promise<RecommendationRow | null> {
    const [r] = await q.select().from(recommendations).where(and(eq(recommendations.userId, userId), eq(recommendations.id, id))).limit(1);
    return r ?? null;
  }

  async listLive(userId: string, subjectId: string, q: Q = this.db): Promise<RecommendationRow[]> {
    return q
      .select()
      .from(recommendations)
      .where(and(eq(recommendations.userId, userId), eq(recommendations.subjectId, subjectId), inArray(recommendations.status, ["offered", "accepted"])))
      .orderBy(recommendations.rank, recommendations.createdAt, recommendations.id);
  }

  /** Recent rows of every status (for cooldowns, "already know this" and follow-ups). Bounded. */
  async listRecent(userId: string, subjectId: string, sinceDays: number, q: Q = this.db): Promise<RecommendationRow[]> {
    return q
      .select()
      .from(recommendations)
      .where(and(eq(recommendations.userId, userId), eq(recommendations.subjectId, subjectId), gt(recommendations.updatedAt, sql`now() - make_interval(days => ${sinceDays})`)))
      .orderBy(desc(recommendations.updatedAt))
      .limit(500);
  }

  async newestUpdate(userId: string, subjectId: string): Promise<Date | null> {
    const r = await this.db.execute(sql`select max(updated_at) as m from recommendations where user_id = ${userId} and subject_id = ${subjectId} and status in ('offered','accepted')`);
    const m = (r.rows[0] as { m: Date | string | null }).m;
    return m ? new Date(m) : null;
  }

  async insert(q: Q, userId: string, subjectId: string, v: RecommendationInsert): Promise<RecommendationRow> {
    const [row] = await q.insert(recommendations).values({ ...v, userId, subjectId }).returning();
    return row;
  }

  async update(q: Q, userId: string, id: string, set: Partial<typeof recommendations.$inferInsert>): Promise<void> {
    await q.update(recommendations).set({ ...set, updatedAt: sql`now()` }).where(and(eq(recommendations.userId, userId), eq(recommendations.id, id)));
  }

  /** Moves a LIVE row to a closing status. Returns false if it was no longer live (nothing changes). */
  async close(q: Q, userId: string, id: string, status: "completed" | "expired" | "superseded"): Promise<boolean> {
    const r = await q
      .update(recommendations)
      .set({ status, updatedAt: sql`now()` })
      .where(and(eq(recommendations.userId, userId), eq(recommendations.id, id), inArray(recommendations.status, ["offered", "accepted"])))
      .returning({ id: recommendations.id });
    return r.length > 0;
  }

  /** offered -> accepted, only if still offered (a concurrent dismiss or refresh wins). */
  async accept(userId: string, id: string): Promise<RecommendationRow | null> {
    const [r] = await this.db
      .update(recommendations)
      .set({ status: "accepted", actedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(recommendations.userId, userId), eq(recommendations.id, id), eq(recommendations.status, "offered")))
      .returning();
    return r ?? null;
  }

  /** offered -> dismissed with its cooldown, only if still offered. */
  async dismiss(userId: string, id: string, reason: NonNullable<RecommendationRow["dismissedReason"]>, cooldownDays: number): Promise<RecommendationRow | null> {
    const [r] = await this.db
      .update(recommendations)
      .set({ status: "dismissed", dismissedReason: reason, suppressUntil: sql`now() + make_interval(days => ${cooldownDays})`, actedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(recommendations.userId, userId), eq(recommendations.id, id), eq(recommendations.status, "offered")))
      .returning();
    return r ?? null;
  }

  /** Material to study for each concept: the earliest verified source (a quote that was checked against the material). Read only. */
  async sourceMaterials(userId: string, subjectId: string, conceptIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!conceptIds.length) return out;
    const rows = await this.db
      .select({ conceptId: graphEvidence.conceptId, materialId: graphEvidence.materialId, createdAt: graphEvidence.createdAt, id: graphEvidence.id })
      .from(graphEvidence)
      .where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.subjectId, subjectId), eq(graphEvidence.state, "verified"), inArray(graphEvidence.conceptId, conceptIds)))
      .orderBy(graphEvidence.createdAt, graphEvidence.id);
    for (const r of rows) if (r.conceptId && r.materialId && !out.has(r.conceptId)) out.set(r.conceptId, r.materialId);
    return out;
  }

  // ----- goals -----
  async listGoals(userId: string, subjectId: string, statuses: Array<GoalRow["status"]>, q: Q = this.db): Promise<GoalRow[]> {
    return q
      .select()
      .from(learningGoals)
      .where(and(eq(learningGoals.userId, userId), eq(learningGoals.subjectId, subjectId), inArray(learningGoals.status, statuses)))
      .orderBy(learningGoals.createdAt, learningGoals.id);
  }
  async getGoal(userId: string, id: string): Promise<GoalRow | null> {
    const [r] = await this.db.select().from(learningGoals).where(and(eq(learningGoals.userId, userId), eq(learningGoals.id, id))).limit(1);
    return r ?? null;
  }
  /** Creates a goal unless the learner already has `limit` active goals in the subject. Serialised per learner and subject. */
  async createGoalWithinLimit(userId: string, subjectId: string, v: { title: string; conceptIds: string[]; targetDate: string | null }, limit: number): Promise<GoalRow> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`b8goals:${userId}:${subjectId}`}, 0))`);
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(learningGoals).where(and(eq(learningGoals.userId, userId), eq(learningGoals.subjectId, subjectId), eq(learningGoals.status, "active")));
      if (n >= limit) throw new AppError("conflict", `You can have up to ${limit} active goals in a subject. Archive one to add another.`, { details: { reason: "goal_limit" } });
      const [row] = await tx.insert(learningGoals).values({ userId, subjectId, title: v.title, conceptIds: v.conceptIds, targetDate: v.targetDate }).returning();
      return row;
    });
  }
  /** active or achieved -> archived. Idempotent: an archived goal stays archived. */
  async archiveGoal(userId: string, id: string): Promise<boolean> {
    const r = await this.db
      .update(learningGoals)
      .set({ status: "archived", updatedAt: sql`now()` })
      .where(and(eq(learningGoals.userId, userId), eq(learningGoals.id, id)))
      .returning({ id: learningGoals.id });
    return r.length > 0;
  }
  /** active -> achieved, once (a goal that is not active is left alone). */
  async markAchieved(q: Q, userId: string, id: string): Promise<void> {
    await q
      .update(learningGoals)
      .set({ status: "achieved", achievedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(learningGoals.userId, userId), eq(learningGoals.id, id), eq(learningGoals.status, "active")));
  }
}
