import type { PatternDto, WindowEvidence } from "../../../contracts/learner-intelligence";
import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { StateDerivation } from "../../../contracts/learning/learner-state";
import type { PatternKind } from "./misconceptions";
import { patternText } from "./misconceptions";
import type { PatternRow } from "./repository";

/** A pattern as the API shows it. Names are read live from the confirmed graph; a pattern of a concept that is not confirmed is not shown. */
export function toPatternDto(r: PatternRow, names: ReadonlyMap<string, string>): PatternDto | null {
  const conceptName = names.get(r.conceptId);
  if (!conceptName) return null;
  const relatedConceptName = r.relatedConceptId ? (names.get(r.relatedConceptId) ?? null) : null;
  return {
    id: r.id, kind: r.kind as PatternKind, conceptId: r.conceptId, conceptName, relatedConceptId: r.relatedConceptId, relatedConceptName, occurrences: r.occurrences, sittings: r.sittings,
    firstSeenAt: r.firstSeenAt.toISOString(), lastSeenAt: r.lastSeenAt.toISOString(), status: r.status as "active" | "resolved",
    text: patternText(r.kind as PatternKind, { sittings: r.sittings, conceptName, relatedName: relatedConceptName }),
  };
}

/** The answers behind a state (its window), with the weight each carried. Never any quote or question text: B7 does not hold those. */
export function toWindowEvidence(rows: readonly AssessmentEvidence[], items: StateDerivation["items"]): WindowEvidence[] {
  const weight = new Map(items.map((i) => [i.evidenceId, i.weight]));
  return rows
    .filter((e) => weight.has(e.id))
    .sort((a, b) => a.seq - b.seq)
    .map((e) => ({ id: e.id, observation: e.observation, score: e.score, format: e.format, difficulty: e.difficulty, presentationNumber: e.presentationNumber, context: e.context, observedAt: e.observedAt, weight: weight.get(e.id) ?? null }));
}
