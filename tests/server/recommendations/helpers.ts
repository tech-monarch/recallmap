import type { KnowledgeState } from "../../../src/contracts/learning/common";
import type { RevisionStatusRow } from "../../../src/contracts/learning/retention";
import { FIXTURE_GRAPH, FX, revisionRow, stateDto } from "../../../src/testing/learning";
import { DEFAULT_POLICY } from "../../../src/server/modules/recommendations/policy";
import type { EligibilityInput } from "../../../src/server/modules/recommendations/types";
import type { ConfirmedGraph } from "../../../src/server/ports/ports";

export const C = FX.concept;
export const NAME: Record<string, string> = Object.fromEntries(FIXTURE_GRAPH.concepts.map((c) => [c.id, c.name]));
export const MATERIAL = "00000000-0000-4000-8000-00000000aaaa";

/**
 * Builds the pure rules' input over the shared fixture graph (Table -> Primary key -> Foreign key -> Join / Normalisation, Primary key -> Index,
 * Transaction connected to nothing). `states` lists the concepts that have a state; the others are not_assessed. A concept is given observed
 * answers unless its state is not_assessed (override with `observed`).
 */
export function mkInput(states: Partial<Record<string, KnowledgeState>> = {}, o: { graph?: ConfirmedGraph; due?: Record<string, number>; observed?: Record<string, number>; sources?: string[]; prefersReading?: boolean; preferCheck?: string[]; followUp?: string[] } = {}): EligibilityInput {
  const graph = o.graph ?? FIXTURE_GRAPH;
  const stateMap = new Map(graph.concepts.map((c) => [c.id, stateDto(c.id, states[c.id] ?? "not_assessed", { observed: o.observed?.[c.id] })]));
  const revs: RevisionStatusRow[] = Object.entries(o.due ?? {}).map(([id, days]) => revisionRow(id, "due", { overdueDays: days }));
  return {
    subjectId: FX.subject, graph, states: stateMap, revisions: new Map(revs.map((r) => [r.conceptId, r])),
    sources: new Map((o.sources ?? []).map((id) => [id, MATERIAL])), prefersReading: o.prefersReading ?? false,
    preferCheck: new Set(o.preferCheck ?? []), followUp: new Set(o.followUp ?? []),
  };
}
export const POLICY = DEFAULT_POLICY;
export const SUPPRESS_NONE: ReadonlySet<string> = new Set();
