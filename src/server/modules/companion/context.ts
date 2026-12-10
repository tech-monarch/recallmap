import type { GraphRepository } from "../graph/repository";
import { normalizeName } from "../graph/normalize";
import type { ConceptCtx } from "./types";

/**
 * The confirmed part of a subject's knowledge graph, and nothing else. Proposed and rejected concepts, and edges that are not
 * confirmed or that touch an unconfirmed concept, are filtered out HERE, once, so no later code can use them by accident.
 */
export type GraphContext = {
  concepts: Map<string, ConceptCtx>;
  names: Array<{ id: string; norm: string }>;
  prerequisitesOf: (id: string, limit?: number) => ConceptCtx[];
  dependentsOf: (id: string, limit?: number) => ConceptCtx[];
  relatedOf: (id: string, limit?: number) => ConceptCtx[];
  proposedCount: number;
};

export async function loadGraphContext(repo: GraphRepository, userId: string, subjectId: string): Promise<GraphContext> {
  const state = await repo.state(repo.db, userId, subjectId);
  const live = state.concepts.filter((c) => !c.mergedIntoId);
  const confirmed = live.filter((c) => c.reviewStatus === "confirmed");
  const concepts = new Map<string, ConceptCtx>(confirmed.map((c) => [c.id, { id: c.id, name: c.name, summary: c.summary, topic: c.topic, origin: c.origin as "ai" | "learner" }]));
  const names: GraphContext["names"] = [];
  for (const c of confirmed) {
    names.push({ id: c.id, norm: c.normalizedName });
    for (const a of state.aliases) if (a.conceptId === c.id && a.normalizedAlias.length >= 2) names.push({ id: c.id, norm: a.normalizedAlias });
  }
  const edges = state.edges.filter((e) => e.reviewStatus === "confirmed" && concepts.has(e.fromConceptId) && concepts.has(e.toConceptId));
  const pick = (ids: string[], limit: number) => ids.slice(0, limit).map((id) => concepts.get(id)!);
  const direct = (id: string) => edges.filter((e) => e.relation === "prerequisite" && e.toConceptId === id).map((e) => e.fromConceptId);
  return {
    concepts,
    names,
    proposedCount: live.filter((c) => c.reviewStatus === "proposed").length,
    // Prerequisites, then what those build on, two levels at most. The graph is acyclic, but the visited set makes this safe regardless.
    prerequisitesOf: (id, limit = 6) => {
      const seen = new Set<string>([id]);
      const out: string[] = [];
      let frontier = [id];
      for (let depth = 0; depth < 2; depth++) {
        const next: string[] = [];
        for (const f of frontier) for (const p of direct(f)) {
            if (seen.has(p)) continue;
            seen.add(p);
            out.push(p);
            next.push(p);
          }
        frontier = next;
      }
      return pick(out, limit);
    },
    dependentsOf: (id, limit = 5) => pick([...new Set(edges.filter((e) => e.relation === "prerequisite" && e.fromConceptId === id).map((e) => e.toConceptId))], limit),
    relatedOf: (id, limit = 5) => pick([...new Set(edges.filter((e) => e.relation === "related" && (e.fromConceptId === id || e.toConceptId === id)).map((e) => (e.fromConceptId === id ? e.toConceptId : e.fromConceptId)))], limit),
  };
}

const plurals = (n: string): string[] => [n, `${n}s`, `${n}es`, ...(/[^aeiou]y$/.test(n) ? [`${n.slice(0, -1)}ies`] : [])];

/** Confirmed concepts named in a question (name or alias, whole words, plural tolerant), longest name first, at most three. */
export function matchConcepts(question: string, g: GraphContext): ConceptCtx[] {
  const q = ` ${normalizeName(question)} `;
  const hits: Array<{ id: string; at: number; len: number }> = [];
  for (const n of g.names) {
    if (n.norm.length < 2) continue;
    for (const form of plurals(n.norm)) {
      const at = q.indexOf(` ${form} `);
      if (at >= 0) {
        hits.push({ id: n.id, at, len: form.length });
        break;
      }
    }
  }
  hits.sort((a, b) => b.len - a.len);
  const chosen: typeof hits = [];
  for (const h of hits) {
    if (chosen.some((c) => c.id === h.id || (h.at < c.at + c.len && h.at + h.len > c.at))) continue;
    chosen.push(h);
  }
  return chosen
    .sort((a, b) => a.at - b.at)
    .slice(0, 3)
    .map((h) => g.concepts.get(h.id)!);
}
