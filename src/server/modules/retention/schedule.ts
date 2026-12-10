import type { ReviewOutcome, RevisionStatusRow } from "../../../contracts/learning/retention";
import { intervalForRung, maxRung, type PolicyConfig } from "./policy";
import type { StoredStatus } from "./types";

/** PURE. The interval ladder: no I/O, no clock (time is an argument), no randomness. */
export const DAY_MS = 86_400_000;
export const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * DAY_MS);

export type ScheduleState = {
  status: StoredStatus;
  rung: number;
  intervalDays: number;
  dueAt: Date | null;
  forceDue: boolean;
  lastReviewedAt: Date | null;
  lapses: number;
};

/** Enrolment and resumption: rung 0, first interval from `now`. Lapses and the last review time are kept by the caller. */
export function startSchedule(prev: Pick<ScheduleState, "lapses" | "lastReviewedAt">, now: Date, policy: PolicyConfig): ScheduleState {
  const interval = intervalForRung(policy, 0);
  return { status: "scheduled", rung: 0, intervalDays: interval, dueAt: addDays(now, interval), forceDue: false, lastReviewedAt: prev.lastReviewedAt, lapses: prev.lapses };
}

/** A row that is not on the schedule keeps its rung and lapses but has no due date and is never forced due. */
export function pauseSchedule(row: ScheduleState): ScheduleState {
  return { ...row, status: "not_scheduled", dueAt: null, forceDue: false };
}

/** Derived, never stored: scheduled and (forced or past its due instant). The boundary counts as due. */
export function isDue(row: Pick<ScheduleState, "status" | "dueAt" | "forceDue">, now: Date): boolean {
  return row.status === "scheduled" && (row.forceDue || (row.dueAt !== null && row.dueAt.getTime() <= now.getTime()));
}

/** Whole days past the due instant; 0 when not past it. Lateness is information only: it never demotes a rung or a state. */
export function overdueDaysOf(row: Pick<ScheduleState, "status" | "dueAt" | "forceDue">, now: Date): number {
  if (!isDue(row, now) || row.dueAt === null) return 0;
  return Math.max(0, Math.floor((now.getTime() - row.dueAt.getTime()) / DAY_MS));
}

export function deriveStatus(row: ScheduleState & { subjectId: string; conceptId: string }, now: Date): RevisionStatusRow {
  const due = isDue(row, now);
  return {
    subjectId: row.subjectId,
    conceptId: row.conceptId,
    status: due ? "due" : row.status,
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    lastReviewedAt: row.lastReviewedAt ? row.lastReviewedAt.toISOString() : null,
    rung: row.rung,
    intervalDays: row.intervalDays,
    lapses: row.lapses,
    overdueDays: overdueDaysOf(row, now),
  };
}

/**
 * The schedule after a review at `reviewedAt` (specification 9.6). Only a SCHEDULED row moves; any other row is returned unchanged
 * (a concept paused while its review was open keeps its pause).
 *  recalled: a real review (due, or forced due, or early reviews allowed) climbs one rung; an early one waits a full interval at the same rung.
 *  partial:  same rung, a shorter wait.
 *  forgot:   back to rung 0, one lapse, the first interval again.
 */
export function nextSchedule(row: ScheduleState, outcome: ReviewOutcome, reviewedAt: Date, policy: PolicyConfig): ScheduleState {
  if (row.status !== "scheduled") return row;
  const top = maxRung(policy);
  const base = { status: "scheduled" as const, forceDue: false, lastReviewedAt: reviewedAt };
  if (outcome === "recalled") {
    const realReview = row.forceDue || (row.dueAt !== null && reviewedAt.getTime() >= row.dueAt.getTime());
    const rung = realReview || policy.earlyReviewAdvances ? Math.min(row.rung + 1, top) : Math.min(row.rung, top);
    const interval = intervalForRung(policy, rung);
    return { ...base, rung, intervalDays: interval, dueAt: addDays(reviewedAt, interval), lapses: row.lapses };
  }
  if (outcome === "partial") {
    const rung = Math.min(row.rung, top);
    const interval = Math.max(policy.minIntervalDays, Math.round(intervalForRung(policy, rung) * policy.partialIntervalFactor));
    return { ...base, rung, intervalDays: interval, dueAt: addDays(reviewedAt, interval), lapses: row.lapses };
  }
  const interval = intervalForRung(policy, 0);
  return { ...base, rung: 0, intervalDays: interval, dueAt: addDays(reviewedAt, interval), lapses: row.lapses + 1 };
}
