import type { KnowledgeState } from "../../../contracts/learning/common";
import { buildDag, byName, depths, reachable, type Dag } from "./graph";
import type { PolicyConfig } from "./policy";
import type { ActionMode, Candidate, EligibilityInput } from "./types";

/**
 * ELIGIBILITY (pure). Rules R0 to R5. Every rule fires only on stated facts (a state, a revision status, the confirmed prerequisites).
 * "Not assessed is never a weakness": R1, R2 and R3 can never be raised for a not_assessed concept, and a not_assessed concept is never
 * described as a problem. A concept may be eligible under several rules; rank.ts keeps the highest.
 */
export const stateOf = (input: EligibilityInput, id: string): KnowledgeState => input.states.get(id)?.state ?? "not_assessed";
const observedOf = (input: EligibilityInput, id: string): number => input.states.get(id)?.observedAnswers ?? 0;

/** True when the subject has confirmed concepts and the learner has no recorded answer for any of them. */
export function hasNoEvidence(input: EligibilityInput): boolean {
  return input.graph.concepts.length > 0 && input.graph.concepts.every((c) => stateOf(input, c.id) === "not_assessed" && observedOf(input, c.id) === 0);
}

/**
 * The frontier prerequisite of a concept that is partial or a suspected gap: among its undemonstrated prerequisites (transitively, passing
 * only through undemonstrated ones), one whose own prerequisites are all demonstrated. If several, the one that most undemonstrated
 * concepts build on; then the shallower; then by name. Null when every prerequisite is demonstrated.
 */
export function frontierPrerequisite(input: EligibilityInput, dag: Dag, conceptId: string, depth: Map<string, number>, nameOf: (id: string) => string): string | null {
  const undemo = (id: string) => stateOf(input, id) !== "demonstrated";
  const found = new Set<string>();
  const stack = [...(dag.prereqs.get(conceptId) ?? [])];
  while (stack.length) {
    const p = stack.pop()!;
    if (found.has(p) || !undemo(p)) continue; // a demonstrated prerequisite ends the walk on this path
    found.add(p);
    for (const q of dag.prereqs.get(p) ?? []) stack.push(q);
  }
  const frontier = [...found].filter((u) => (dag.prereqs.get(u) ?? []).every((p) => !undemo(p)));
  if (!frontier.length) return null;
  const weight = (u: string) => [...reachable(u, dag.dependents)].filter(undemo).length;
  return frontier
    .map((id) => ({ id, w: weight(id), d: depth.get(id) ?? 0, name: nameOf(id) }))
    .sort((a, b) => b.w - a.w || a.d - b.d || byName({ name: a.name, id: a.id }, { name: b.name, id: b.id }))[0].id;
}

export function eligible(input: EligibilityInput, policy: Pick<PolicyConfig, "startConcepts">): Candidate[] {
  const concepts = input.graph.concepts;
  if (!concepts.length) return [];
  const dag = buildDag(input.graph);
  const depth = depths(dag);
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const nameOf = (id: string) => byId.get(id)?.name ?? "this concept";

  const base = (rule: Candidate["rule"], id: string, mode: ActionMode, extra: Partial<Candidate> = {}): Candidate => {
    const c = byId.get(id)!;
    return {
      rule, conceptId: id, conceptName: c.name, topic: c.topic, state: stateOf(input, id), observedAnswers: observedOf(input, id), overdueDays: 0,
      becauseOf: [], prerequisiteNames: [], mode, materialId: input.sources.get(id) ?? null, depth: depth.get(id) ?? 0, ...extra,
    };
  };
  const studyOrCompanion = (id: string): ActionMode => (input.sources.has(id) ? "study" : "companion");

  // R0: nothing recorded anywhere. Only R0 is offered: the learner is not told anything about what they know.
  if (hasNoEvidence(input)) {
    const roots = concepts.filter((c) => (dag.prereqs.get(c.id) ?? []).length === 0);
    return roots
      .map((c) => ({ c, n: reachable(c.id, dag.dependents).size }))
      .sort((a, b) => b.n - a.n || byName(a.c, b.c))
      .slice(0, policy.startConcepts)
      .map(({ c }) => base("R0_get_started", c.id, input.prefersReading && input.sources.has(c.id) && !input.preferCheck.has(c.id) ? "study" : "check"));
  }

  const out: Candidate[] = [];
  const r1: Map<string, Set<string>> = new Map(); // frontier prerequisite -> the mixed concepts that point at it

  for (const c of concepts) {
    const st = stateOf(input, c.id);
    // R4 revision due: only for a concept the learner has shown (demonstrated or partial). A due not_assessed concept is not a thing.
    const rev = input.revisions.get(c.id);
    if (rev?.status === "due" && (st === "demonstrated" || st === "partial")) out.push(base("R4_revision_due", c.id, "review", { overdueDays: Math.max(0, rev.overdueDays) }));
    // R3 repeated difficulty: by definition at least two sittings (decided by B7).
    if (st === "suspected_gap") out.push(base("R3_repeated_difficulty", c.id, input.followUp.has(c.id) ? "follow_up_check" : "companion"));
    // R1 source: only partial and suspected_gap targets. Never not_assessed.
    if (st === "partial" || st === "suspected_gap") {
      const f = frontierPrerequisite(input, dag, c.id, depth, nameOf);
      if (f) r1.set(f, (r1.get(f) ?? new Set()).add(c.id));
    }
  }

  for (const [prereqId, because] of r1) {
    const mode: ActionMode = input.preferCheck.has(prereqId) ? "check" : studyOrCompanion(prereqId);
    out.push(
      base("R1_prerequisite", prereqId, mode, {
        becauseOf: [...because].map((id) => ({ id, name: nameOf(id), state: stateOf(input, id) })).sort((a, b) => byName(a, b)),
      }),
    );
  }

  for (const c of concepts) {
    const st = stateOf(input, c.id);
    // R2 partial: not when the same concept is already the target of R1.
    if (st === "partial" && !r1.has(c.id)) out.push(base("R2_partial", c.id, "follow_up_check"));
    // R5 ready to proceed: not assessed, and every confirmed prerequisite (possibly none) is demonstrated.
    if (st === "not_assessed") {
      const ps = dag.prereqs.get(c.id) ?? [];
      if (ps.every((p) => stateOf(input, p) === "demonstrated")) out.push(base("R5_ready_to_proceed", c.id, "check", { prerequisiteNames: ps.map(nameOf).sort((a, b) => a.localeCompare(b)) }));
    }
  }
  return out;
}
