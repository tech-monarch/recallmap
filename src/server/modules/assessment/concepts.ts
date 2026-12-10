import type { ConceptResolution, ConfirmedGraphReader } from "../../ports/ports";

/**
 * Concept handling shared by the services (master plan section 4): a concept id is stored as recorded, and resolved through the
 * ConfirmedGraphReader when read. A merged concept resolves to its survivor; a deleted one to null; a proposed or rejected one is not confirmed.
 */
export type Resolved = { recordedId: string; status: ConceptResolution["status"]; resolvedId: string | null; /** Usable for questions: confirmed, or merged into a confirmed concept. */ live: boolean };

export async function resolveRecorded(graph: ConfirmedGraphReader, userId: string, subjectId: string, ids: string[]): Promise<Map<string, Resolved>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, Resolved>();
  for (let i = 0; i < unique.length; i += 200) {
    const part = unique.slice(i, i + 200);
    const res = await graph.resolveConcepts({ userId, subjectId, conceptIds: part });
    for (const r of res) out.set(r.requestedId, { recordedId: r.requestedId, status: r.status, resolvedId: r.resolvedId, live: (r.status === "confirmed" || r.status === "merged") && r.resolvedId !== null });
  }
  return out;
}
