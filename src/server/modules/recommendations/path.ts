import type { KnowledgeState } from "../../../contracts/learning/common";
import type { ConfirmedGraph } from "../../ports/ports";
import { buildDag, byName, reachable } from "./graph";

export type PathStep = { conceptId: string; name: string; state: KnowledgeState; prerequisites: string[]; isNext: boolean; inGoal: boolean };

/** At most this many concepts are marked "Next". */
export const MAX_NEXT = 3;

/** A goal's closure: the goal's concepts plus everything they transitively build on. Used for the path and for the ranking boost. */
export function goalClosure(graph: ConfirmedGraph, goalConceptIds: Iterable<string>): Set<string> {
  const dag = buildDag(graph);
  const out = new Set<string>();
  for (const id of goalConceptIds) {
    if (!dag.prereqs.has(id)) continue;
    out.add(id);
    for (const p of reachable(id, dag.prereqs)) out.add(p);
  }
  return out;
}

/**
 * LEARNING PATH (pure, computed on read). The goal closure (or the whole confirmed graph without a goal) in prerequisite order, ties by name.
 * `isNext` marks, in path order, up to three concepts that are not demonstrated and whose prerequisites all are. An edge that would close a
 * cycle is ignored (see graph.ts), so ordering always terminates.
 */
export function learningPath(graph: ConfirmedGraph, states: ReadonlyMap<string, KnowledgeState>, goalConceptIds: readonly string[] | null): PathStep[] {
  const dag = buildDag(graph);
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const inGoalSet = new Set(goalConceptIds ?? []);
  const scope = goalConceptIds ? goalClosure(graph, goalConceptIds) : new Set(dag.ids);
  const stateOf = (id: string): KnowledgeState => states.get(id) ?? "not_assessed";

  // Kahn's algorithm over the scope, taking the alphabetically first ready concept each time.
  const remaining = new Map<string, number>();
  for (const id of scope) remaining.set(id, (dag.prereqs.get(id) ?? []).filter((p) => scope.has(p)).length);
  const order: string[] = [];
  while (remaining.size) {
    const ready = [...remaining].filter(([, n]) => n === 0).map(([id]) => ({ id, name: byId.get(id)?.name ?? id }));
    if (!ready.length) break; // unreachable for an acyclic graph; never loops
    ready.sort(byName);
    const next = ready[0].id;
    remaining.delete(next);
    order.push(next);
    for (const d of dag.dependents.get(next) ?? []) if (remaining.has(d)) remaining.set(d, remaining.get(d)! - 1);
  }

  let nextCount = 0;
  return order.map((id) => {
    const prereqs = (dag.prereqs.get(id) ?? []).filter((p) => scope.has(p));
    const isNext = nextCount < MAX_NEXT && stateOf(id) !== "demonstrated" && (dag.prereqs.get(id) ?? []).every((p) => stateOf(p) === "demonstrated");
    if (isNext) nextCount++;
    return { conceptId: id, name: byId.get(id)!.name, state: stateOf(id), prerequisites: prereqs, isNext, inGoal: inGoalSet.has(id) };
  });
}
