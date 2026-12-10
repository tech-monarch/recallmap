import type { ConfirmedGraph } from "../../ports/ports";

/**
 * The confirmed prerequisite structure as an acyclic graph. `from` is a prerequisite OF `to` (the B4 meaning). The confirmed graph is
 * acyclic by construction, but a bad edge must never hang or mislead the rules: an edge that would close a cycle is ignored (edges are taken in
 * id order, so the result is deterministic). `related` edges are not prerequisites and are ignored here.
 */
export type Dag = {
  ids: string[];
  /** concept -> its direct prerequisites */
  prereqs: Map<string, string[]>;
  /** concept -> the concepts that directly build on it */
  dependents: Map<string, string[]>;
  ignoredEdges: number;
};

export function buildDag(graph: ConfirmedGraph): Dag {
  const ids = graph.concepts.map((c) => c.id);
  const known = new Set(ids);
  const prereqs = new Map<string, string[]>(ids.map((i) => [i, []]));
  const dependents = new Map<string, string[]>(ids.map((i) => [i, []]));
  let ignoredEdges = 0;
  const reaches = (start: string, target: string): boolean => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      if (n === target) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      for (const d of dependents.get(n) ?? []) stack.push(d);
    }
    return false;
  };
  const edges = graph.edges.filter((e) => e.relation === "prerequisite").sort((a, b) => a.id.localeCompare(b.id));
  for (const e of edges) {
    const ok = known.has(e.fromConceptId) && known.has(e.toConceptId) && e.fromConceptId !== e.toConceptId && !prereqs.get(e.toConceptId)!.includes(e.fromConceptId);
    // Adding from -> to closes a cycle exactly when `to` can already reach `from` through dependents.
    if (!ok || reaches(e.toConceptId, e.fromConceptId)) {
      ignoredEdges++;
      continue;
    }
    prereqs.get(e.toConceptId)!.push(e.fromConceptId);
    dependents.get(e.fromConceptId)!.push(e.toConceptId);
  }
  return { ids, prereqs, dependents, ignoredEdges };
}

/** Every concept reachable by following `next` from `id` (excluding `id`). */
export function reachable(id: string, next: Map<string, string[]>): Set<string> {
  const out = new Set<string>();
  const stack = [...(next.get(id) ?? [])];
  while (stack.length) {
    const n = stack.pop()!;
    if (out.has(n) || n === id) continue;
    out.add(n);
    for (const m of next.get(n) ?? []) stack.push(m);
  }
  return out;
}

/** Length of the longest chain of prerequisites below each concept (a root has depth 0). The graph is acyclic here, so the recursion ends. */
export function depths(dag: Dag): Map<string, number> {
  const memo = new Map<string, number>();
  const depth = (id: string): number => {
    const m = memo.get(id);
    if (m !== undefined) return m;
    const ps = dag.prereqs.get(id) ?? [];
    const d = ps.length ? 1 + Math.max(...ps.map(depth)) : 0;
    memo.set(id, d);
    return d;
  };
  for (const id of dag.ids) depth(id);
  return memo;
}

export const byName = (a: { name: string; id: string }, b: { name: string; id: string }) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
