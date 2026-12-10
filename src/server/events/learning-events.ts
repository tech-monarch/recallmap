import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { EVENT_TYPES, parseEventPayload, type EventPayload, type EventType, type LearningEvent } from "../../contracts/learning/events";
import type { Phase } from "../../contracts/learning/common";
import type { Db } from "../db/client";
import { learningEventDeliveries, learningEvents } from "../db/schema";
import type { Tx } from "../modules/graph/repository";
import type { Logger } from "../platform/logger";

export type ConsumerId = Extract<Phase, "b7" | "b8" | "b9">;
/** What a phase registers to receive events. handle() must be idempotent and must not throw for an event it has already applied. */
export type EventConsumer = { id: ConsumerId; types: EventType[]; handle(event: LearningEvent): Promise<void> };

export const MAX_DELIVERY_ATTEMPTS = 8;
const LEASE_SECONDS = 60;
const backoffSeconds = (attempts: number) => Math.min(900, 5 * 2 ** Math.max(0, attempts - 1));

/**
 * The learning event outbox and its dispatcher.
 *
 *  emit(tx, ...)   writes the event and one delivery per consumer of that type IN THE CALLER'S TRANSACTION. If the caller rolls back, there is
 *                  no event. A dedupeKey makes a repeated emit a no-op.
 *  drain(userId)   delivers pending events for ONE learner, in event order per consumer, one at a time, each under a lease. A failure stops
 *                  that consumer for that learner (order is kept), backs off, and after MAX_DELIVERY_ATTEMPTS marks the delivery dead (skipped
 *                  from then on; the consumer's reconcile path repairs its output). Errors are stored as codes, never messages.
 *
 * It needs no cron and no persistent worker: producers call drainAfterCommit(), and consumers' read paths call drain() before reading, so
 * the free-tier setup (no always-on worker, pg-boss schedule off) still converges. A worker may also call drain() for every active learner.
 */
export class LearningEvents {
  private readonly consumers: EventConsumer[] = [];
  /** `clock` exists for tests only. In the running application time comes from the database (now()), so skew between the app host and the database cannot make a due delivery look early. */
  constructor(private readonly db: Db, private readonly logger: Logger, private readonly clock?: () => Date) {}

  private nowSql() {
    return this.clock ? sql`${this.clock()}::timestamptz` : sql`now()`;
  }

  register(consumer: EventConsumer): void {
    if (this.consumers.some((c) => c.id === consumer.id)) throw new Error(`Consumer ${consumer.id} is already registered.`);
    for (const t of consumer.types) if (!(EVENT_TYPES[t].consumers as Phase[]).includes(consumer.id)) throw new Error(`${consumer.id} is not a registered consumer of ${t}.`);
    this.consumers.push(consumer);
  }

  async emit<T extends EventType>(tx: Tx, e: { type: T; userId: string; subjectId: string; payload: EventPayload<T>; dedupeKey?: string }): Promise<{ id: number | null }> {
    const payload = parseEventPayload(e.type, e.payload);
    const rows = await tx
      .insert(learningEvents)
      .values({ userId: e.userId, subjectId: e.subjectId, type: e.type, payload, dedupeKey: e.dedupeKey ?? null })
      .onConflictDoNothing({ target: [learningEvents.userId, learningEvents.dedupeKey] })
      .returning({ id: learningEvents.id });
    const id = rows[0]?.id;
    if (id === undefined) return { id: null };
    await tx.insert(learningEventDeliveries).values(EVENT_TYPES[e.type].consumers.map((consumer) => ({ eventId: id, consumer })));
    return { id };
  }

  /** Best-effort, bounded, never throws: the producer's transaction has already committed and its answer must not depend on a consumer. */
  async drainAfterCommit(userId: string): Promise<void> {
    try {
      await this.drain(userId, { maxDeliveries: 25 });
    } catch (err) {
      this.logger.warn("event drain after commit failed", { code: (err as { code?: string }).code ?? "unknown" });
    }
  }

  async drain(userId: string, o: { maxDeliveries?: number; consumer?: ConsumerId } = {}): Promise<{ delivered: number; failed: number; dead: number }> {
    const out = { delivered: 0, failed: 0, dead: 0 };
    const budget = o.maxDeliveries ?? 100;
    const active = this.consumers.filter((c) => !o.consumer || c.id === o.consumer);
    for (const consumer of active) {
      let guard = 0;
      while (out.delivered + out.failed < budget && guard++ < budget) {
        const claimed = await this.claimHead(userId, consumer.id);
        if (!claimed) break;
        const { event, attempts } = claimed;
        try {
          if (consumer.types.includes(event.type)) await consumer.handle(event);
          await this.finish(event.id, consumer.id, "done", null, attempts);
          out.delivered++;
        } catch (err) {
          const code = (err as { code?: string }).code ?? "handler_error";
          const dead = attempts >= MAX_DELIVERY_ATTEMPTS;
          await this.finish(event.id, consumer.id, dead ? "dead" : "pending", code, attempts);
          this.logger.warn("event delivery failed", { consumer: consumer.id, type: event.type, attempts, code, dead });
          if (dead) out.dead++;
          else {
            out.failed++;
            break; // keep order for this learner and consumer: later events wait
          }
        }
      }
    }
    return out;
  }

  /** The oldest pending delivery for this learner and consumer that is due and not leased, claimed under a lease. */
  private async claimHead(userId: string, consumer: ConsumerId): Promise<{ event: LearningEvent; attempts: number } | null> {
    const now = this.nowSql();
    const rows = await this.db.execute(sql`
      with head as (
        select d.event_id from learning_event_deliveries d join learning_events e on e.id = d.event_id
        where e.user_id = ${userId} and d.consumer = ${consumer} and d.status = 'pending'
        order by d.event_id asc limit 1
      )
      update learning_event_deliveries d
         set locked_until = ${now} + make_interval(secs => ${LEASE_SECONDS}), attempts = d.attempts + 1
       where d.consumer = ${consumer} and d.event_id in (select event_id from head)
         and d.next_attempt_at <= ${now} and (d.locked_until is null or d.locked_until < ${now})
       returning d.event_id as "eventId", d.attempts as "attempts"
    `);
    const row = rows.rows[0] as { eventId: number | string; attempts: number } | undefined;
    if (!row) return null;
    const [e] = await this.db.select().from(learningEvents).where(eq(learningEvents.id, Number(row.eventId))).limit(1);
    if (!e) return null;
    return {
      attempts: Number(row.attempts),
      event: { id: e.id, type: e.type as EventType, userId: e.userId, subjectId: e.subjectId, occurredAt: e.occurredAt.toISOString(), schemaVersion: 1, payload: e.payload as never },
    };
  }

  private async finish(eventId: number, consumer: ConsumerId, status: "done" | "pending" | "dead", lastError: string | null, attempts: number): Promise<void> {
    const now = this.nowSql();
    await this.db
      .update(learningEventDeliveries)
      .set({
        status,
        lastError,
        lockedUntil: null,
        doneAt: status === "pending" ? null : sql`${now}`,
        nextAttemptAt: status === "pending" ? sql`${now} + make_interval(secs => ${backoffSeconds(attempts)})` : sql`${now}`,
      })
      .where(and(eq(learningEventDeliveries.eventId, eventId), eq(learningEventDeliveries.consumer, consumer)));
  }

  /** For tests and the operator: how many deliveries are in each state for a learner. */
  async stats(userId: string): Promise<Record<string, number>> {
    const ids = this.db.select({ id: learningEvents.id }).from(learningEvents).where(eq(learningEvents.userId, userId));
    const rows = await this.db.select({ status: learningEventDeliveries.status, n: sql<number>`count(*)::int` }).from(learningEventDeliveries).where(inArray(learningEventDeliveries.eventId, ids)).groupBy(learningEventDeliveries.status);
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }
  async listEvents(userId: string): Promise<Array<{ id: number; type: string }>> {
    return this.db.select({ id: learningEvents.id, type: learningEvents.type }).from(learningEvents).where(eq(learningEvents.userId, userId)).orderBy(asc(learningEvents.id));
  }
}
