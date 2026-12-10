import type { ReviewOutcome } from "../../../contracts/learning/retention";
import { DAY_MS } from "./schedule";

/** Calm wording for review results (specification 10, 11). Never "failed", never blame, never a percentage as knowledge. */
export const inDays = (days: number): string => (days <= 1 ? "tomorrow" : `in ${days} days`);

export function outcomeText(name: string, outcome: ReviewOutcome, nextDueAt: Date | null, reviewedAt: Date): string {
  if (!nextDueAt) return `Your answers on ${name} are recorded. It is not on your review schedule right now.`;
  const days = Math.max(1, Math.round((nextDueAt.getTime() - reviewedAt.getTime()) / DAY_MS));
  if (outcome === "recalled") return `You remembered ${name}. Next review ${inDays(days)}.`;
  if (outcome === "partial") return `${name} was partly there. We'll look at it again ${inDays(days)}.`;
  return `We'll bring ${name} back ${inDays(days)}.`;
}
