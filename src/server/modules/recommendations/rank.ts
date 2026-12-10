import type { RuleCode } from "../../../contracts/learning/recommendations";
import type { PolicyConfig } from "./policy";

/** The identity of a candidate: one live recommendation exists per concept and rule. */
export const candidateKey = (c: { conceptId: string; rule: RuleCode }): string => `${c.conceptId}|${c.rule}`;

type Rankable = { rule: RuleCode; conceptId: string; conceptName: string; topic: string | null; overdueDays: number; depth: number };

/** score = base[rule] + (concept in the goal closure ? goalBoost : 0) + (R4 ? min(overdueDays x perDay, cap) : 0). */
export function scoreOf(c: Rankable, policy: PolicyConfig, goalClosure: ReadonlySet<string>): number {
  const boost = goalClosure.has(c.conceptId) ? policy.goalBoost : 0;
  const overdue = c.rule === "R4_revision_due" ? Math.min(c.overdueDays * policy.overdueBonusPerDay, policy.overdueBonusCap) : 0;
  return policy.base[c.rule] + boost + overdue;
}

/**
 * RANKING (pure). Drops candidates inside a dismissal cooldown; orders by score (desc), prerequisite depth (shallower first), name; then keeps at
 * most `perConceptLimit` per concept, `perTopicLimit` per topic (a concept without a topic belongs to no group) and `maxActive` overall.
 * A goal only BOOSTS: candidates outside the goal closure are never hidden.
 */
export function rank<T extends Rankable>(items: readonly T[], policy: PolicyConfig, o: { goalClosure: ReadonlySet<string>; suppressed: ReadonlySet<string> }): Array<T & { score: number; rank: number }> {
  const live = items.filter((c) => !o.suppressed.has(candidateKey(c)));
  const scored = live.map((c) => ({ ...c, score: scoreOf(c, policy, o.goalClosure) }));
  scored.sort((a, b) => b.score - a.score || a.depth - b.depth || a.conceptName.localeCompare(b.conceptName) || a.conceptId.localeCompare(b.conceptId) || a.rule.localeCompare(b.rule));
  const perConcept = new Map<string, number>();
  const perTopic = new Map<string, number>();
  const out: Array<T & { score: number; rank: number }> = [];
  for (const c of scored) {
    if (out.length >= policy.maxActive) break;
    if ((perConcept.get(c.conceptId) ?? 0) >= policy.perConceptLimit) continue;
    if (c.topic !== null && (perTopic.get(c.topic) ?? 0) >= policy.perTopicLimit) continue;
    
    perConcept.set(c.conceptId, (perConcept.get(c.conceptId) ?? 0) + 1);
    if (c.topic !== null) perTopic.set(c.topic, (perTopic.get(c.topic) ?? 0) + 1);
    out.push({ ...c, rank: out.length + 1 });
  }
  return out;
}

export class IneligibleSelectionError extends Error {
  constructor(readonly outside: string[]) {
    super("A selection contained a recommendation that is not in the eligible set.");
    this.name = "IneligibleSelectionError";
  }
}

/**
 * The AI guard (LEARNER_STATE_POLICY LS-21). If an AI step ever ranks or rewords recommendations, it may only choose from the eligible set; the
 * server rejects any key outside it. No AI step exists (DR-18); this guard exists so that adding one cannot add a recommendation.
 */
export function selectFromEligible(selected: readonly string[], eligibleKeys: Iterable<string>): string[] {
  const allowed = new Set(eligibleKeys);
  const outside = selected.filter((k) => !allowed.has(k));
  if (outside.length) throw new IneligibleSelectionError(outside);
  return [...new Set(selected)];
}
