import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { createRetentionHandlers, type RetentionHandlers } from "../http/retention-handlers";
import { createRetentionConsumer } from "../modules/retention/consumer";
import { RetentionEngine } from "../modules/retention/engine";
import { DEFAULT_POLICY } from "../modules/retention/policy";
import { RetentionReader } from "../modules/retention/reader";
import { RetentionRepository } from "../modules/retention/repository";
import type { PhaseDeps, PhaseRuntime } from "./types";

/**
 * B9 (Retention) entry point: the ONLY wiring file this phase edits. It builds the repository, the engine, the reader that provides the
 * `revisionStatus` port, the event consumer "b9" and the HTTP handlers. Nothing here is imported by another phase; B7 and B8 reach the
 * reader through the PortRegistry. B9 holds no learner content, so it registers no material deletion hook: a deleted subject cascades
 * its rows by foreign key, and a deleted concept is paused on the next sync.
 */
export type B9Runtime = PhaseRuntime & { handlers: RetentionHandlers; engine: RetentionEngine };

/** Database time (the kit's rule), so skew between the application host and the database cannot make a due date look early. */
const databaseClock = (db: Db) => async (): Promise<Date> => {
  const r = await db.execute(sql`select now() as now`);
  return new Date((r.rows[0] as { now: Date | string }).now);
};

export function createB9Runtime(deps: PhaseDeps): B9Runtime {
  const repo = new RetentionRepository(deps.db);
  const clock = databaseClock(deps.db);
  let info: Promise<{ version: number; status: string }> | null = null;
  const policyInfo = () => (info ??= deps.policy.ensure("retention", DEFAULT_POLICY, "B9 v1 DRAFT: ladder 1,3,7,14,30,60,120 days; recalled >= 0.8, forgot < 0.5 (PD-7)").catch((e) => { info = null; throw e; }));
  const engine = new RetentionEngine({ db: deps.db, repo, ports: deps.ports, events: deps.events, policy: DEFAULT_POLICY, policyInfo, clock, logger: deps.logger });
  const handlers = createRetentionHandlers({ authed: deps.authed, engine, limiter: deps.limiter, logger: deps.logger });
  return { handlers, consumers: [createRetentionConsumer(engine)], materialHooks: [], provides: { revisionStatus: new RetentionReader(repo, clock) }, engine };
}
