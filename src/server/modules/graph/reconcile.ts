import { findPath, normalizeName, similarity } from "./normalize";
import { LIMITS, emptyReport, type RunReport, type Staged, type StagedConcept, type StagedEdge, type StagedEvidence } from "./types";

export type CurrentConcept = {
  id: string;
  name: string;
  normalizedName: string;
  /** Normalised names the learner retired by renaming or merging. These count as the same concept (a strong alias). */
  strongAliases: string[];
  /** Every normalised alias including weak ones suggested by the extractor. Used only to avoid alias collisions. */
  allAliases: string[];
  reviewStatus: "proposed" | "confirmed" | "rejected";
  origin: "ai" | "learner";
  lockedFields: string[];
  summary: string;
  topic: string | null;
};
export type CurrentEdge = { id: string; fromId: string; toId: string; relation: "prerequisite" | "related"; reviewStatus: "proposed" | "confirmed" | "rejected" };

export type PlannedConcept = { ref: string; name: string; normalizedName: string; summary: string; topic: string | null; aliases: string[]; evidence: StagedEvidence[] };
export type PlannedUpdate = { conceptId: string; summary: string | null; topic: string | null; aliasesToAdd: string[]; evidence: StagedEvidence[] };
export type PlannedEdge = { from: string; to: string; relation: "prerequisite" | "related"; basis: "stated" | "inferred"; rationale: string; confidence: number; evidence: StagedEvidence[] };
export type Plan = {
  newConcepts: PlannedConcept[];
  updates: PlannedUpdate[];
  newEdges: PlannedEdge[];
  edgeEvidence: Array<{ edgeId: string; evidence: StagedEvidence[] }>;
  suggestions: Array<{ conceptRef: string; candidateRef: string; score: number; reason: string }>;
  pending: Staged;
  cappedReasons: Array<"run_proposal_cap" | "subject_concept_cap" | "related_edge_cap">;
  report: RunReport;
};
export type ReconcileInput = {
  concepts: CurrentConcept[];
  edges: CurrentEdge[];
  staged: Staged;
  /** How many new concepts this run may still create (per-run cap) and how many the subject has room for (subject cap). */
  newConceptsLeft: number;
  conceptRoom: number;
  /** Output already rejected before reconciliation (for example quotes that could not be verified). Carried into the report. */
  dropped?: RunReport["dropped"];
};

const unionEvidence = (a: StagedEvidence[], b: StagedEvidence[]) => {
  const seen = new Set(a.map((e) => `${e.materialId}:${e.charStart}:${e.charEnd}`));
  return [...a, ...b.filter((e) => !seen.has(`${e.materialId}:${e.charStart}:${e.charEnd}`))];
};
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Pure planning step of regeneration. Rules (owner-approved):
 *  - Automatic matching is EXACT only: same normalised name, or a name the learner retired (rename or merge). Similar
 *    names never merge; they become a merge suggestion for the learner.
 *  - A rejected concept or edge is a tombstone: the proposal is skipped (and listed), never re-created.
 *  - Confirmed and learner-made concepts are never changed by the extractor, only given extra evidence. An unreviewed
 *    proposal is refreshed except for fields the learner locked.
 *  - Nothing valid is discarded: output over a cap becomes `pending`. Invalid output is dropped WITH a reason.
 *  - Prerequisite edges that would close a cycle are dropped (with the cycle), so the graph stays acyclic.
 */
export function reconcile(input: ReconcileInput): Plan {
  const report = emptyReport();
  report.dropped.push(...(input.dropped ?? []));
  const cappedReasons = new Set<Plan["cappedReasons"][number]>();
  const pending: Staged = { concepts: [], edges: [] };

  const byName = new Map(input.concepts.map((c) => [c.normalizedName, c]));
  const byId = new Map(input.concepts.map((c) => [c.id, c]));
  const strongOwners = new Map<string, CurrentConcept[]>();
  for (const c of input.concepts) for (const a of c.strongAliases) strongOwners.set(a, [...(strongOwners.get(a) ?? []), c]);
  const aliasOwner = new Map<string, CurrentConcept>();
  for (const c of input.concepts) for (const a of c.allAliases) aliasOwner.set(a, c);

  /** Exact match only. Returns "ambiguous" when retired names point at several concepts. */
  const exactMatch = (norm: string): CurrentConcept | "ambiguous" | null => {
    const byN = byName.get(norm);
    if (byN) return byN;
    const owners = strongOwners.get(norm) ?? [];
    if (owners.length === 1) return owners[0];
    return owners.length > 1 ? "ambiguous" : null;
  };

  // 1. Staged duplicates within one run are one concept with combined evidence (not a drop, nothing is lost).
  const staged = new Map<string, StagedConcept>();
  for (const sc of input.staged.concepts) {
    const norm = normalizeName(sc.name);
    const prev = staged.get(norm);
    staged.set(norm, prev ? { ...prev, summary: sc.summary.length > prev.summary.length ? sc.summary : prev.summary, aliases: [...new Set([...prev.aliases, ...sc.aliases])], evidence: unionEvidence(prev.evidence, sc.evidence) } : sc);
  }
  report.proposedConcepts = staged.size;

  type Resolution = { kind: "existing"; id: string } | { kind: "rejected"; id: string } | { kind: "new"; ref: string } | { kind: "pending" };
  const resolution = new Map<string, Resolution>();
  const updates: PlannedUpdate[] = [];
  const fresh: Array<{ norm: string; sc: StagedConcept; ambiguousWith: CurrentConcept[] }> = [];

  // 2. Classify each proposed concept.
  for (const [norm, sc] of staged) {
    const m = exactMatch(norm);
    if (m && m !== "ambiguous") {
      if (m.reviewStatus === "rejected") {
        report.skippedRejected.push({ kind: "concept", name: m.name });
        resolution.set(norm, { kind: "rejected", id: m.id });
        continue;
      }
      resolution.set(norm, { kind: "existing", id: m.id });
      report.matchedExisting++;
      const editable = m.reviewStatus === "proposed" && m.origin === "ai";
      const summary = editable && !m.lockedFields.includes("summary") && sc.summary !== m.summary ? sc.summary : null;
      const topic = editable && !m.lockedFields.includes("topic") && sc.topic && sc.topic !== m.topic ? sc.topic : null;
      const aliasesToAdd = editable ? sc.aliases.filter((a) => { const n = normalizeName(a); return n && n !== m.normalizedName && !aliasOwner.has(n) && !byName.has(n); }) : [];
      if (summary || topic) report.refreshedProposals++;
      updates.push({ conceptId: m.id, summary, topic, aliasesToAdd, evidence: sc.evidence });
      continue;
    }
    fresh.push({ norm, sc, ambiguousWith: m === "ambiguous" ? (strongOwners.get(norm) ?? []) : [] });
  }

  // 3. Caps. New concepts beyond them are kept as pending, never dropped.
  const allowed = Math.max(0, Math.min(input.newConceptsLeft, input.conceptRoom));
  const ranked = fresh.map((f, i) => ({ ...f, i })).sort((a, b) => b.sc.evidence.length - a.sc.evidence.length || a.i - b.i);
  const keep = new Set(ranked.slice(0, allowed).map((r) => r.i));
  if (ranked.length > allowed) cappedReasons.add(input.conceptRoom <= input.newConceptsLeft ? "subject_concept_cap" : "run_proposal_cap");
  const newConcepts: PlannedConcept[] = [];
  const names = new Map<string, string>(input.concepts.map((c) => [c.id, c.name]));
  for (const f of fresh.map((x, i) => ({ ...x, i }))) {
    if (!keep.has(f.i)) {
      pending.concepts.push(f.sc);
      resolution.set(f.norm, { kind: "pending" });
      continue;
    }
    const ref = `new:${newConcepts.length}`;
    names.set(ref, f.sc.name);
    resolution.set(f.norm, { kind: "new", ref });
    newConcepts.push({ ref, name: f.sc.name, normalizedName: f.norm, summary: f.sc.summary, topic: f.sc.topic, aliases: [], evidence: f.sc.evidence });
    report.createdConcepts++;
  }

  // 4. Aliases and merge suggestions for new concepts (suggestions only, never merges).
  const stagedPairs = new Set<string>();
  const nameRef = (n: string): string | null => {
    const r = resolution.get(normalizeName(n));
    if (r?.kind === "existing") return r.id;
    if (r?.kind === "new") return r.ref;
    const m = exactMatch(normalizeName(n));
    return m && m !== "ambiguous" ? m.id : null;
  };
  for (const e of input.staged.edges) {
    const a = nameRef(e.from);
    const b = nameRef(e.to);
    if (a && b) stagedPairs.add(pairKey(a, b));
  }
  for (const e of input.edges) if (e.reviewStatus !== "rejected") stagedPairs.add(pairKey(e.fromId, e.toId));

  const suggestions: Plan["suggestions"] = [];
  const taken = new Set<string>([...byName.keys(), ...aliasOwner.keys(), ...newConcepts.map((c) => c.normalizedName)]);
  for (const nc of newConcepts) {
    const source = staged.get(nc.normalizedName)!;
    const found = new Map<string, { score: number; reason: string }>();
    const consider = (ref: string, name: string, claim = false) => {
      if (ref === nc.ref || stagedPairs.has(pairKey(nc.ref, ref))) return;
      const s = similarity(nc.name, name);
      const score = claim ? Math.max(s.score, 0.5) : s.score;
      if (score >= (claim ? 0.5 : LIMITS.suggestionThreshold) && score > (found.get(ref)?.score ?? 0)) found.set(ref, { score, reason: claim && s.score < LIMITS.suggestionThreshold ? "the extractor considered it the same concept" : s.reason });
    };
    for (const c of input.concepts) if (c.reviewStatus !== "rejected") consider(c.id, c.name);
    for (const other of newConcepts) if (other.ref < nc.ref) consider(other.ref, other.name);
    if (source.claimedExistingId && byId.get(source.claimedExistingId)?.reviewStatus !== "rejected" && byId.has(source.claimedExistingId)) consider(source.claimedExistingId, byId.get(source.claimedExistingId)!.name, true);
    for (const a of source.aliases) {
      const n = normalizeName(a);
      if (!n) continue;
      const owner = byName.get(n) ?? aliasOwner.get(n);
      if (owner && owner.reviewStatus !== "rejected") {
        if (!found.has(owner.id)) found.set(owner.id, { score: 0.65, reason: `its alias "${a}" is the name of an existing concept` });
      } else if (!taken.has(n) && !nc.aliases.some((x) => normalizeName(x) === n)) nc.aliases.push(a);
    }
    for (const [ref, v] of [...found].sort((x, y) => y[1].score - x[1].score).slice(0, 3)) suggestions.push({ conceptRef: nc.ref, candidateRef: ref, ...v });
  }
  report.mergeSuggestions = suggestions.length;

  // 5. Edges.
  const resolveEndpoint = (n: string): Resolution | null => {
    const norm = normalizeName(n);
    const r = resolution.get(norm);
    if (r) return r;
    const m = exactMatch(norm);
    if (m && m !== "ambiguous") return m.reviewStatus === "rejected" ? { kind: "rejected", id: m.id } : { kind: "existing", id: m.id };
    return null;
  };
  const refOf = (r: Resolution) => (r.kind === "existing" || r.kind === "rejected" ? r.id : r.kind === "new" ? r.ref : "");

  const existing = new Map<string, CurrentEdge>();
  const adj = new Map<string, string[]>();
  const relatedCount = new Map<string, number>();
  for (const e of input.edges) {
    existing.set(e.relation === "related" ? `r:${pairKey(e.fromId, e.toId)}` : `p:${e.fromId}>${e.toId}`, e);
    if (e.reviewStatus === "rejected") continue;
    if (e.relation === "prerequisite") adj.set(e.fromId, [...(adj.get(e.fromId) ?? []), e.toId]);
    else for (const id of [e.fromId, e.toId]) relatedCount.set(id, (relatedCount.get(id) ?? 0) + 1);
  }

  const newEdges: PlannedEdge[] = [];
  const planned = new Map<string, PlannedEdge>();
  const edgeEvidence: Plan["edgeEvidence"] = [];
  const edgeLabel = (e: StagedEdge) => `${e.from} → ${e.to}`;
  for (const e of [...input.staged.edges].sort((a, b) => b.confidence - a.confidence)) {
    const a = resolveEndpoint(e.from);
    const b = resolveEndpoint(e.to);
    if (!a || !b) {
      report.dropped.push({ kind: "edge", name: edgeLabel(e), reason: "unknown_endpoint", detail: !a && !b ? "neither concept was found" : `"${!a ? e.from : e.to}" was not found` });
      continue;
    }
    if (a.kind === "rejected" || b.kind === "rejected") {
      report.skippedRejected.push({ kind: "edge", name: edgeLabel(e) });
      continue;
    }
    if (a.kind === "pending" || b.kind === "pending") {
      pending.edges.push(e);
      continue;
    }
    const from = refOf(a);
    const to = refOf(b);
    if (from === to) {
      report.dropped.push({ kind: "edge", name: edgeLabel(e), reason: "self_reference" });
      continue;
    }
    if (e.confidence < LIMITS.minConfidence[e.relation]) {
      report.dropped.push({ kind: "edge", name: edgeLabel(e), reason: "low_confidence", detail: `confidence ${e.confidence.toFixed(2)}` });
      continue;
    }
    const basis = e.evidence.length ? "stated" : "inferred";
    if (basis === "inferred" && e.rationale.trim().length < 10) {
      report.dropped.push({ kind: "edge", name: edgeLabel(e), reason: "inferred_without_rationale" });
      continue;
    }
    const key = e.relation === "related" ? `r:${pairKey(from, to)}` : `p:${from}>${to}`;
    const prior = existing.get(key);
    if (prior) {
      if (prior.reviewStatus === "rejected") report.skippedRejected.push({ kind: "edge", name: edgeLabel(e) });
      else if (e.evidence.length) edgeEvidence.push({ edgeId: prior.id, evidence: e.evidence });
      continue;
    }
    const dup = planned.get(key);
    if (dup) {
      dup.evidence = unionEvidence(dup.evidence, e.evidence);
      continue;
    }
    if (e.relation === "prerequisite") {
      const cycle = findPath(adj, to, from);
      if (cycle) {
        report.dropped.push({ kind: "edge", name: edgeLabel(e), reason: "would_create_cycle", detail: [...cycle, to].map((id) => names.get(id) ?? "?").join(" → ") });
        continue;
      }
    } else if ((relatedCount.get(from) ?? 0) >= LIMITS.relatedPerConcept || (relatedCount.get(to) ?? 0) >= LIMITS.relatedPerConcept) {
      pending.edges.push(e);
      cappedReasons.add("related_edge_cap");
      continue;
    }
    const pe: PlannedEdge = { from, to, relation: e.relation, basis, rationale: e.rationale, confidence: e.confidence, evidence: e.evidence };
    newEdges.push(pe);
    planned.set(key, pe);
    if (e.relation === "prerequisite") adj.set(from, [...(adj.get(from) ?? []), to]);
    else for (const id of [from, to]) relatedCount.set(id, (relatedCount.get(id) ?? 0) + 1);
  }
  report.createdEdges = newEdges.length;
  report.addedEvidence =
    updates.reduce((n, u) => n + u.evidence.length, 0) + newConcepts.reduce((n, c) => n + c.evidence.length, 0) + edgeEvidence.reduce((n, x) => n + x.evidence.length, 0) + newEdges.reduce((n, x) => n + x.evidence.length, 0);

  return { newConcepts, updates, newEdges, edgeEvidence, suggestions, pending, cappedReasons: [...cappedReasons], report };
}
