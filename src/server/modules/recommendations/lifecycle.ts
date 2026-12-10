import type { RuleCode } from "../../../contracts/learning/recommendations";
import { candidateKey } from "./rank";
import type { PlannedRecommendation } from "./types";

/** The part of a stored live row the lifecycle needs. */
export type LiveRow = { id: string; conceptId: string; ruleCode: RuleCode; status: "offered" | "accepted"; factsHash: string; rank: number; policyVersion: number; actedAt: Date | null };

export type Op =
  | { kind: "close"; id: string; status: "completed" | "expired" | "superseded" }
  | { kind: "update"; id: string; item: PlannedRecommendation; /** false: only the rank moved (an accepted row keeps its wording). */ rewrite: boolean }
  | { kind: "insert"; item: PlannedRecommendation };

const DAY_MS = 86_400_000;
const keyOf = (r: LiveRow) => candidateKey({ conceptId: r.conceptId, rule: r.ruleCode });

/**
 * LIFECYCLE (pure). Compares what is stored (live = offered or accepted) with what the engine now computes, and returns the writes needed:
 *  - unchanged facts and rank  -> nothing (no new row, no churn);
 *  - changed facts             -> update the text, facts and action of the SAME row (the id stays);
 *  - no longer eligible        -> `superseded` if a different rule now applies to the concept, else `expired`;
 *  - accepted and the learner then acted (new evidence or a review) -> `completed`; accepted and older than `expireAfterDays` -> `expired`;
 *  - new                       -> insert as offered.
 * Rows are never deleted: history is kept. An empty result means a refresh with these inputs writes nothing (idempotence).
 */
export function diffLive(live: readonly LiveRow[], items: readonly PlannedRecommendation[], o: { now: Date; expireAfterDays: number; policyVersion: number; actedSince: (conceptId: string, since: Date) => boolean }): Op[] {
  const byKey = new Map(items.map((i) => [candidateKey(i), i]));
  const conceptsWithItem = new Set(items.map((i) => i.conceptId));
  const closes: Op[] = [];
  const updates: Op[] = [];
  const inserts: Op[] = [];
  const kept = new Set<string>();

  for (const row of live) {
    const key = keyOf(row);
    const item = byKey.get(key);
    const acted = row.status === "accepted" && row.actedAt ? row.actedAt : null;
    const done = acted ? o.actedSince(row.conceptId, acted) : false;
    const old = acted ? o.now.getTime() - acted.getTime() > o.expireAfterDays * DAY_MS : false;

    if (acted && done) { closes.push({ kind: "close", id: row.id, status: "completed" }); continue; }
    if (acted && old) { closes.push({ kind: "close", id: row.id, status: "expired" }); continue; }
    if (!item) {
      const replaced = conceptsWithItem.has(row.conceptId);
      closes.push({ kind: "close", id: row.id, status: replaced ? "superseded" : "expired" });
      continue;
    }
    kept.add(key);
    if (row.status === "offered") {
      if (row.factsHash !== item.factsHash || row.rank !== item.rank || row.policyVersion !== o.policyVersion) updates.push({ kind: "update", id: row.id, item, rewrite: true });
    } else if (row.rank !== item.rank) {
      updates.push({ kind: "update", id: row.id, item, rewrite: false });
    }
  }
  for (const item of items) if (!kept.has(candidateKey(item))) inserts.push({ kind: "insert", item });
  return [...closes, ...updates, ...inserts];
}
