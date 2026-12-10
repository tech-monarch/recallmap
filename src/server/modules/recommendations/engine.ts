import { sql } from "drizzle-orm";
import type { KnowledgeState } from "../../../contracts/learning/common";
import type { LearnerConceptStateDto } from "../../../contracts/learning/learner-state";
import type { RuleCode } from "../../../contracts/learning/recommendations";
import type { RevisionStatusRow } from "../../../contracts/learning/retention";
import type { PolicyStore } from "../../events/policy-store";
import type { Logger } from "../../platform/logger";
import type { PortRegistry } from "../../ports/ports";
import type { PreferencesService } from "../preferences/service";
import { diffLive, type LiveRow, type Op } from "./lifecycle";
import { DEFAULT_POLICY, policyConfigSchema, type PolicyConfig } from "./policy";
import { goalClosure } from "./path";
import { plan, type Plan } from "./plan";
import type { GoalRow } from "../../db/schema";
import type { RecommendationRepository } from "./repository";
import type { EligibilityInput } from "./types";

export type EngineDeps = { repo: RecommendationRepository; ports: PortRegistry; policy: PolicyStore; prefs: PreferencesService; logger: Logger };
export type PolicyInfo = { version: number; status: "draft" | "active" | "retired"; config: PolicyConfig };
export type RefreshResult = { ok: boolean; applied: boolean; ops: number; basis: Plan["basis"]; graphEmpty: boolean; policy: Pick<PolicyInfo, "version" | "status"> | null };

const HISTORY_DAYS = 60;
const POLICY_CACHE_MS = 30_000;

/**
 * THE ENGINE. refresh(userId, subjectId) reads the learner's inputs once (confirmed graph, states, revisions, goals, history, sources), runs the
 * pure pipeline (plan.ts), diffs the result against the stored live rows (lifecycle.ts) and applies only the difference, in one transaction under
 * a per-learner-and-subject advisory lock. Events are triggers, tables are truth: the same call is the reconcile path, so a lost or dead event only
 * delays. Other phases are reached only through `ports`; a port that is unavailable makes the refresh fail without touching stored rows.
 */
export class RecommendationEngine {
  private readonly queue = new Map<string, Promise<unknown>>();
  private policyCache: { at: number; value: PolicyInfo } | null = null;

  constructor(private readonly d: EngineDeps) {}

  /** The active `recommendation` policy if the owner activated one, otherwise the registered v1 draft. Cached briefly. */
  async policyInfo(): Promise<PolicyInfo> {
    if (this.policyCache && Date.now() - this.policyCache.at < POLICY_CACHE_MS) return this.policyCache.value;
    let value: PolicyInfo | null = null;
    const active = await this.d.policy.active("recommendation");
    if (active) {
      const parsed = policyConfigSchema.safeParse(active.config);
      if (parsed.success) value = { version: active.version, status: "active", config: parsed.data };
      else this.d.logger.warn("active recommendation policy is invalid; using the draft", { version: active.version });
    }
    if (!value) {
      const e = await this.d.policy.ensure("recommendation", DEFAULT_POLICY, "B8 v1 draft: PD-8 defaults (cap 5, one per concept, cooldowns 3/14/14/30 days)");
      value = { version: e.version, status: e.status, config: DEFAULT_POLICY };
    }
    this.policyCache = { at: Date.now(), value };
    return value;
  }

  /** Serialises refreshes of one learner and subject inside this process (the advisory lock covers other processes). */
  private async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queue.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.queue.set(key, next);
    try {
      return await next;
    } finally {
      if (this.queue.get(key) === next) this.queue.delete(key);
    }
  }

  refresh(userId: string, subjectId: string, o: { throwOnFailure?: boolean } = {}): Promise<RefreshResult> {
    return this.serial(`${userId}:${subjectId}`, async () => {
      try {
        return await this.refreshOnce(userId, subjectId);
      } catch (err) {
        this.d.logger.warn("recommendation refresh failed", { code: (err as { code?: string }).code ?? "unknown" });
        if (o.throwOnFailure) throw err;
        return { ok: false, applied: false, ops: 0, basis: "nothing_needed", graphEmpty: false, policy: null };
      }
    });
  }

  /** The repair path: rebuild this subject's recommendations from the tables, ignoring whatever events did or did not arrive. */
  reconcile(userId: string, subjectId: string): Promise<RefreshResult> {
    return this.refresh(userId, subjectId, { throwOnFailure: true });
  }

  private async refreshOnce(userId: string, subjectId: string): Promise<RefreshResult> {
    const { repo, ports } = this.d;
    const pol = await this.policyInfo();
    // One read of each port per refresh.
    const [graph, stateList, revisionList] = await Promise.all([
      ports.require("confirmedGraph").getConfirmedGraph({ userId, subjectId }),
      ports.require("learnerState").getSubjectStates({ userId, subjectId }),
      ports.require("revisionStatus").getSubjectRevisions({ userId, subjectId }),
    ]);
    const conceptIds = graph.concepts.map((c) => c.id);
    const [now, live, recent, goals, sources, learning] = await Promise.all([
      repo.now(),
      repo.listLive(userId, subjectId),
      repo.listRecent(userId, subjectId, HISTORY_DAYS),
      repo.listGoals(userId, subjectId, ["active"]),
      repo.sourceMaterials(userId, subjectId, conceptIds),
      this.d.prefs.getLearning({ requestId: "b8-engine", userId }),
    ]);

    const states = new Map<string, LearnerConceptStateDto>(stateList.map((s) => [s.conceptId, s]));
    const revisions = new Map<string, RevisionStatusRow>(revisionList.map((r) => [r.conceptId, r]));

    // Goals may name a concept that was merged since: follow the merge, drop what no longer exists.
    const goalIds: string[] = [...new Set(goals.flatMap((g: GoalRow) => g.conceptIds as string[]))];
    const resolved = goalIds.length ? await ports.require("confirmedGraph").resolveConcepts({ userId, subjectId, conceptIds: goalIds }) : [];
    const live_ = new Set(conceptIds);
    const resolveMap = new Map<string, string>(resolved.filter((r) => r.resolvedId && live_.has(r.resolvedId) && (r.status === "confirmed" || r.status === "merged")).map((r) => [r.requestedId, r.resolvedId as string]));
    const closure = goalClosure(graph, [...resolveMap.values()]);

    const suppressed = new Set<string>();
    const preferCheck = new Set<string>();
    const followUp = new Set<string>();
    for (const r of recent) {
      if (r.status === "dismissed") {
        if (r.suppressUntil && r.suppressUntil.getTime() > now.getTime()) suppressed.add(`${r.conceptId}|${r.ruleCode}`);
        if (r.dismissedReason === "already_know_this") preferCheck.add(r.conceptId);
      }
      // A "talk it through" suggestion the learner took up and that has since ended: the next step is a short check.
      if (r.ruleCode === "R3_repeated_difficulty" && r.actedAt && (r.status === "expired" || r.status === "completed" || r.status === "superseded")) followUp.add(r.conceptId);
    }

    const input: EligibilityInput = {
      subjectId, graph, states, revisions, sources,
      // ASSUMPTION (see B8_DELIVERY.md): the learning preferences have no "reading" field, so a learner opts in through revisionPreferences.preferReading.
      prefersReading: learning.revisionPreferences?.preferReading === true,
      preferCheck, followUp,
    };
    const result = plan(input, pol.config, { goalClosure: closure, suppressed, policyVersion: pol.version });

    const actedSince = (conceptId: string, since: Date): boolean => {
      const e = states.get(conceptId)?.lastEvidenceAt;
      const r = revisions.get(conceptId)?.lastReviewedAt;
      return Boolean((e && new Date(e).getTime() > since.getTime()) || (r && new Date(r).getTime() > since.getTime()));
    };
    const inGraph = new Set(conceptIds);
    const toLive = (rows: typeof live): LiveRow[] => rows.map((r) => ({ id: r.id, conceptId: r.conceptId, ruleCode: r.ruleCode as RuleCode, status: r.status as "offered" | "accepted", factsHash: r.factsHash, rank: r.rank, policyVersion: r.policyVersion, actedAt: r.actedAt }));
    const opts = { now, expireAfterDays: pol.config.expireAfterDays, policyVersion: pol.version, actedSince };
    // A live row about a concept that is no longer confirmed (deleted, merged, un-confirmed) must go even if some rule still names it.
    const items = result.items.filter((i) => inGraph.has(i.conceptId));
    const pre = diffLive(toLive(live), items, opts);
    const goalsToAchieve = goals.filter((g: GoalRow) => {
      const ids = [...new Set((g.conceptIds as string[]).map((c: string) => resolveMap.get(c)).filter((x): x is string => Boolean(x)))];
      return ids.length > 0 && ids.every((id) => (states.get(id)?.state as KnowledgeState | undefined) === "demonstrated");
    });
    const summary = { ok: true, basis: result.basis, graphEmpty: conceptIds.length === 0, policy: { version: pol.version, status: pol.status } } as const;
    if (!pre.length && !goalsToAchieve.length) return { ...summary, applied: false, ops: 0 };

    // Something changed: take the lock, re-read the stored rows (another refresh may have run), recompute the difference, apply it.
    const applied = await repo.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`b8:${userId}:${subjectId}`}, 0))`);
      const fresh = await repo.listLive(userId, subjectId, tx);
      const ops: Op[] = diffLive(toLive(fresh), items, opts);
      for (const op of ops) {
        if (op.kind === "close") await repo.close(tx, userId, op.id, op.status);
        else if (op.kind === "update") {
          const i = op.item;
          await repo.update(tx, userId, op.id, op.rewrite ? { rank: i.rank, conceptName: i.conceptName, title: i.title, explanation: { text: i.text, basis: "deterministic", facts: i.facts }, action: i.action, factsHash: i.factsHash, policyVersion: pol.version } : { rank: i.rank });
        } else {
          const i = op.item;
          await repo.insert(tx, userId, subjectId, { userId, subjectId, conceptId: i.conceptId, conceptName: i.conceptName, ruleCode: i.rule, rank: i.rank, title: i.title, explanation: { text: i.text, basis: "deterministic", facts: i.facts }, action: i.action, factsHash: i.factsHash, policyVersion: pol.version });
        }
      }
      // A goal is achieved once, when every one of its (still existing) concepts is demonstrated.
      for (const g of goalsToAchieve) await repo.markAchieved(tx, userId, g.id);
      return ops.length + goalsToAchieve.length;
    });
    return { ...summary, applied: applied > 0, ops: applied };
  }
}
