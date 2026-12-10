import type { OutcomeDto, ReviewSessionDto } from "../../../contracts/retention-api";
import { SESSION_STALE_HOURS } from "../../../contracts/retention-api";
import type { OutcomeRow, SessionRow } from "./repository";
import { outcomeText } from "./text";

const HOUR_MS = 3_600_000;
export const conceptIdsOf = (s: SessionRow): string[] => (Array.isArray(s.conceptIds) ? (s.conceptIds as string[]) : []);
const nameOf = (names: Map<string, string>, id: string) => names.get(id) ?? "This concept";

export function toOutcomeDto(o: OutcomeRow, names: Map<string, string>, reviewedAt: Date): OutcomeDto {
  const name = nameOf(names, o.conceptId);
  return {
    conceptId: o.conceptId,
    name,
    outcome: o.outcome as OutcomeDto["outcome"],
    meanScore: Number(o.meanScore),
    rungBefore: o.rungBefore,
    rungAfter: o.rungAfter,
    nextDueAt: o.nextDueAt ? o.nextDueAt.toISOString() : null,
    text: outcomeText(name, o.outcome as OutcomeDto["outcome"], o.nextDueAt, reviewedAt),
  };
}

export function toSessionDto(s: SessionRow, outcomes: OutcomeRow[], names: Map<string, string>, now: Date, skipped?: Array<{ id: string; name: string }>): ReviewSessionDto {
  const reviewedAt = s.completedAt ?? now;
  return {
    id: s.id,
    assessmentId: s.assessmentId,
    attemptId: s.attemptId,
    concepts: conceptIdsOf(s).map((id) => ({ id, name: nameOf(names, id) })),
    status: s.status as ReviewSessionDto["status"],
    createdAt: s.createdAt.toISOString(),
    completedAt: s.completedAt ? s.completedAt.toISOString() : null,
    stale: s.status === "open" && now.getTime() - s.createdAt.getTime() > SESSION_STALE_HOURS * HOUR_MS,
    outcomes: outcomes.filter((o) => o.sessionId === s.id).map((o) => toOutcomeDto(o, names, reviewedAt)),
    ...(skipped ? { skipped } : {}),
  };
}
