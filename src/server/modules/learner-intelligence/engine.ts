import { and, desc, eq } from "drizzle-orm";
import type { KnowledgeState } from "../../../contracts/learning/common";
import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { Db } from "../../db/client";
import { policyVersions } from "../../db/schema";
import { configHash, type PolicyStore } from "../../events/policy-store";
import type { LearningEvents } from "../../events/learning-events";
import type { Logger } from "../../platform/logger";
import type { PortRegistry } from "../../ports/ports";
import { deriveConceptState, type DerivedState } from "./derive";
import { explainDerivation } from "./explain";
import { detectPatterns, type PatternCandidate } from "./misconceptions";
import { DEFAULT_POLICY, policyConfigSchema, thresholdsHash, type PolicyConfig } from "./policy";
import type { LearnerIntelligenceRepository, StateRow, TransitionReason } from "./repository";

/** At most this many evidence rows per concept are read for one derivation (B7 spec 9.6). The window is 8, so only hysteresis history is bounded. */
export const EVIDENCE_CAP = 500;
const MAX_EVENT_CONCEPTS = 300;

export type ActivePolicy = { version: number; status: "draft" | "active"; config: PolicyConfig; hash: string };
export type RecomputeOutcome = { recomputed: number; changed: number; touched: string[] };
export type ReconcileOutcome = RecomputeOutcome & { stale: boolean };
export type EngineDeps = { db: Db; ports: PortRegistry; events: LearningEvents; policy: PolicyStore; repo: LearnerIntelligenceRepository; logger: Logger };

type Survey = { names: Map<string, string>; survivor: Map<string, string | null>; sources: Map<string, string[]>; observed: Map<string, number> };
type Plan = { targets: string[]; drops: string[]; reason: TransitionReason };

/**
 * The learner-state engine: all the I/O around the pure derivation. It reads evidence ONLY through the EvidenceReader port, with the
 * session learner's id; it never trusts an event beyond using its concept ids as a hint; and it writes states and transitions for the
 * exact evidence set it used, in one transaction per subject. Same evidence and policy always give the same rows (replay semantics).
 */
export class LearnerStateEngine {
  private ensured: Promise<{ version: number; status: "draft" | "active" | "retired" }> | null = null;
  private readonly chains = new Map<string, Promise<unknown>>();
  constructor(private readonly d: EngineDeps) {}

  /** Serialises work per learner and subject inside this process (the advisory lock in the transaction covers other processes). */
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.chains.set(key, next);
    void next.finally(() => { if (this.chains.get(key) === next) this.chains.delete(key); }).catch(() => undefined);
    return next;
  }

  /** The policy in force: the version the owner activated, otherwise the newest draft (the default registers itself on first use). */
  async activePolicy(): Promise<ActivePolicy> {
    this.ensured ??= this.d.policy.ensure("learner_state", DEFAULT_POLICY, "B7 draft v1: Choice A, sessionsDemo = 2 (PD-1, not approved)").catch((e) => { this.ensured = null; throw e; });
    const base = await this.ensured;
    const active = await this.d.policy.active("learner_state");
    if (active) {
      const config = policyConfigSchema.parse(active.config);
      return { version: active.version, status: "active", config, hash: thresholdsHash(config) };
    }
    const [draft] = await this.d.db.select().from(policyVersions).where(and(eq(policyVersions.kind, "learner_state"), eq(policyVersions.status, "draft"))).orderBy(desc(policyVersions.version)).limit(1);
    const config = policyConfigSchema.parse(draft ? draft.config : DEFAULT_POLICY);
    return { version: draft ? draft.version : base.version, status: "draft", config, hash: thresholdsHash(config) };
  }

  /** Confirmed concepts, merge resolution, and what evidence exists, all for one learner and subject. */
  private async survey(userId: string, subjectId: string, extraIds: string[] = []): Promise<Survey> {
    const graphReader = this.d.ports.require("confirmedGraph");
    const graph = await graphReader.getConfirmedGraph({ userId, subjectId });
    const names = new Map(graph.concepts.map((c) => [c.id, c.name]));
    const counts = await this.d.ports.require("evidence").countsBySubject({ userId, subjectId });
    const ids = [...new Set([...counts.map((c) => c.conceptId), ...extraIds])];
    const res = ids.length ? await graphReader.resolveConcepts({ userId, subjectId, conceptIds: ids }) : [];
    const survivor = new Map<string, string | null>();
    for (const r of res) survivor.set(r.requestedId, (r.status === "confirmed" || r.status === "merged") && r.resolvedId && names.has(r.resolvedId) ? r.resolvedId : null);
    const sources = new Map<string, string[]>();
    const observed = new Map<string, number>();
    for (const c of counts) {
      const s = survivor.get(c.conceptId);
      if (!s) continue; // deleted, proposed or rejected: outside progress
      sources.set(s, [...new Set([...(sources.get(s) ?? [s]), c.conceptId])]);
      observed.set(s, (observed.get(s) ?? 0) + c.observed);
    }
    return { names, survivor, sources, observed };
  }

  /** Recompute the given concepts (ids as recorded: a merged id is attributed to its survivor). */
  recomputeConcepts(userId: string, subjectId: string, conceptIds: string[], reason: TransitionReason): Promise<RecomputeOutcome> {
    return this.serial(`${userId}:${subjectId}`, async () => {
      const policy = await this.activePolicy();
      const sv = await this.survey(userId, subjectId, conceptIds);
      const targets = new Set<string>();
      const drops = new Set<string>();
      for (const id of conceptIds) {
        const s = sv.survivor.get(id) ?? null;
        if (s) targets.add(s);
        if (s !== id) drops.add(id); // gone, unconfirmed, or merged away: its own row (if any) leaves progress
      }
      return this.commit(userId, subjectId, policy, sv, { targets: [...targets], drops: [...drops], reason });
    });
  }

  /** Rebuild every concept of a subject from evidence under the active policy (the recompute endpoint, and a policy change). */
  recomputeSubject(userId: string, subjectId: string, reason: TransitionReason = "policy_recompute"): Promise<RecomputeOutcome> {
    return this.serial(`${userId}:${subjectId}`, async () => {
      const policy = await this.activePolicy();
      const sv = await this.survey(userId, subjectId);
      const stored = await this.d.repo.statesForSubject(this.d.db, userId, subjectId);
      const targets = [...sv.names.keys()].filter((id) => sv.sources.has(id) || stored.some((r) => r.conceptId === id));
      const drops = stored.filter((r) => !sv.names.has(r.conceptId)).map((r) => r.conceptId);
      return this.commit(userId, subjectId, policy, sv, { targets, drops, reason });
    });
  }

  /** The evidence rows behind one concept's state (its window), read through the evidence port for this learner only. Empty when the port is unavailable. */
  async windowEvidence(userId: string, subjectId: string, conceptId: string): Promise<AssessmentEvidence[]> {
    if (!this.d.ports.has("evidence")) return [];
    try {
      const sv = await this.survey(userId, subjectId, [conceptId]);
      const sources = (sv.sources.get(conceptId) ?? [conceptId]).slice(0, 200);
      const rows = await this.d.ports.require("evidence").listForConcepts({ userId, subjectId, conceptIds: sources, includeExcluded: false, limit: EVIDENCE_CAP });
      return rows.filter((e) => e.userId === userId && e.subjectId === subjectId);
    } catch (err) {
      this.d.logger.warn("window evidence unavailable", { code: (err as { code?: string }).code ?? "unknown" });
      return [];
    }
  }

  /**
   * The safety net, run before every read: compares what evidence exists with what each state was built from, and repairs only the
   * difference. A lost or dead event therefore only delays a state; it never corrupts one. If the evidence service is unavailable
   * it changes nothing and says the stored states may be out of date.
   */
  reconcile(userId: string, subjectId: string): Promise<ReconcileOutcome> {
    return this.serial(`${userId}:${subjectId}`, async () => {
      const none: ReconcileOutcome = { recomputed: 0, changed: 0, touched: [], stale: false };
      if (!this.d.ports.has("evidence")) return { ...none, stale: true };
      let policy: ActivePolicy;
      let sv: Survey;
      try {
        policy = await this.activePolicy();
        sv = await this.survey(userId, subjectId);
      } catch (err) {
        this.d.logger.warn("learner state reconcile could not read evidence", { code: (err as { code?: string }).code ?? "unknown" });
        return { ...none, stale: true };
      }
      const stored = new Map((await this.d.repo.statesForSubject(this.d.db, userId, subjectId)).map((r) => [r.conceptId, r]));
      const drops = [...stored.keys()].filter((id) => !sv.names.has(id));
      const fresh: string[] = [];
      const policyChanged: string[] = [];
      for (const id of sv.names.keys()) {
        const row = stored.get(id);
        if ((row?.observedAnswers ?? 0) !== (sv.observed.get(id) ?? 0)) fresh.push(id);
        else if (row && row.policyVersion !== policy.version) policyChanged.push(id);
      }
      const out = { ...none };
      const merge = (r: RecomputeOutcome) => { out.recomputed += r.recomputed; out.changed += r.changed; out.touched.push(...r.touched); };
      if (fresh.length || drops.length) merge(await this.commit(userId, subjectId, policy, sv, { targets: fresh, drops, reason: "reconcile" }));
      if (policyChanged.length) merge(await this.commit(userId, subjectId, policy, sv, { targets: policyChanged, drops: [], reason: "policy_recompute" }));
      return out;
    });
  }

  private async commit(userId: string, subjectId: string, policy: ActivePolicy, sv: Survey, plan: Plan): Promise<RecomputeOutcome> {
    const evidence = this.d.ports.require("evidence");
    type Computed = { derived: DerivedState; explanation: string[]; patterns: PatternCandidate[]; observed: number };
    const computed = new Map<string, Computed>();
    for (const id of plan.targets) {
      const sources = (sv.sources.get(id) ?? [id]).slice(0, 200);
      const rows = (await evidence.listForConcepts({ userId, subjectId, conceptIds: sources, includeExcluded: false, limit: EVIDENCE_CAP })).filter((e) => e.userId === userId && e.subjectId === subjectId);
      const derived = deriveConceptState(rows, policy.config);
      computed.set(id, { derived, explanation: explainDerivation(derived, policy.config), patterns: detectPatterns(rows, id), observed: Math.max(derived.observedAnswers, sv.observed.get(id) ?? 0) });
    }

    return this.d.db.transaction(async (tx) => {
      const repo = this.d.repo;
      await repo.lock(tx, userId, subjectId);
      const stored = new Map((await repo.statesForConcepts(tx, userId, [...plan.targets, ...plan.drops])).map((r) => [r.conceptId, r]));
      const touched: string[] = [];
      const changed: { conceptId: string; from: KnowledgeState | null; to: KnowledgeState }[] = [];
      let maxSeq = 0;

      for (const id of plan.drops) {
        const row = stored.get(id);
        if (!row || plan.targets.includes(id)) continue;
        await repo.deleteState(tx, userId, id);
        if (row.state !== "not_assessed") {
          await repo.insertTransition(tx, { userId, subjectId, conceptId: id, conceptName: row.conceptName, from: row.state as KnowledgeState, to: "not_assessed", policyVersion: policy.version, reason: "concept_changed", evidenceSeq: row.evidenceSeqThrough });
          changed.push({ conceptId: id, from: row.state as KnowledgeState, to: "not_assessed" });
        }
        touched.push(id);
      }

      for (const id of plan.targets) {
        const c = computed.get(id)!;
        const row = stored.get(id);
        const name = sv.names.get(id) ?? row?.conceptName ?? "Concept";
        const { derived } = c;
        maxSeq = Math.max(maxSeq, derived.evidenceSeqThrough);
        if (derived.state === "not_assessed" && c.observed === 0) {
          // Nothing counts any more (for example every answer came from a retired question): absence of a row means not assessed.
          if (row) {
            await repo.deleteState(tx, userId, id);
            if (row.state !== "not_assessed") {
              await repo.insertTransition(tx, { userId, subjectId, conceptId: id, conceptName: name, from: row.state as KnowledgeState, to: "not_assessed", policyVersion: policy.version, reason: plan.reason, evidenceSeq: row.evidenceSeqThrough });
              changed.push({ conceptId: id, from: row.state as KnowledgeState, to: "not_assessed" });
            }
            touched.push(id);
          }
          continue;
        }
        const next = { userId, subjectId, conceptId: id, conceptName: name, state: derived.state, policyVersion: policy.version, derivation: derived.derivation, explanation: c.explanation, conflicting: derived.conflicting, observedAnswers: c.observed, evidenceSeqThrough: derived.evidenceSeqThrough, lastEvidenceAt: derived.lastEvidenceAt ? new Date(derived.lastEvidenceAt) : null };
        const moved = row ? row.state !== derived.state : derived.state !== "not_assessed";
        if (moved) {
          await repo.insertTransition(tx, { userId, subjectId, conceptId: id, conceptName: name, from: (row?.state as KnowledgeState | undefined) ?? null, to: derived.state, policyVersion: policy.version, reason: plan.reason, evidenceSeq: derived.evidenceSeqThrough });
          changed.push({ conceptId: id, from: (row?.state as KnowledgeState | undefined) ?? null, to: derived.state });
        }
        if (row && sameContent(row, next)) {
          if (row.conceptName !== name) await repo.renameState(tx, userId, id, name); // a rename is not a change of understanding: no event
          continue;
        }
        await repo.upsertState(tx, next);
        await repo.syncPatterns(tx, userId, subjectId, id, c.patterns);
        touched.push(id);
      }

      if (touched.length) {
        const summary = [...touched].sort().map((id) => `${id}:${computed.get(id)?.derived.state ?? "gone"}:${computed.get(id)?.observed ?? 0}`);
        const key = `state:${subjectId}:${maxSeq}:${policy.version}:${configHash(summary).slice(0, 12)}`;
        for (let i = 0; i < touched.length; i += MAX_EVENT_CONCEPTS) {
          const slice = touched.slice(i, i + MAX_EVENT_CONCEPTS);
          await this.d.events.emit(tx, { type: "learner_state.changed", userId, subjectId, payload: { touched: slice, changed: changed.filter((c) => slice.includes(c.conceptId)), policyVersion: policy.version }, dedupeKey: i === 0 ? key : `${key}:${i / MAX_EVENT_CONCEPTS}` });
        }
      }
      return { recomputed: plan.targets.length, changed: changed.length, touched };
    });
  }
}

/** JSON with sorted keys: PostgreSQL's jsonb does not keep key order, so equality must not depend on it. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
}

/** True when nothing about the derivation changed, so a repeated event or reconcile writes nothing. */
function sameContent(row: StateRow, n: { state: string; policyVersion: number; derivation: unknown; explanation: string[]; conflicting: boolean; observedAnswers: number; evidenceSeqThrough: number; lastEvidenceAt: Date | null }): boolean {
  return (
    row.state === n.state && row.policyVersion === n.policyVersion && row.conflicting === n.conflicting && row.observedAnswers === n.observedAnswers && row.evidenceSeqThrough === n.evidenceSeqThrough &&
    (row.lastEvidenceAt?.getTime() ?? null) === (n.lastEvidenceAt?.getTime() ?? null) && stable(row.derivation) === stable(n.derivation) && stable(row.explanation) === stable(n.explanation)
  );
}
