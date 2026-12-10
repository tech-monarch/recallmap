import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, type PolicyConfig } from "../../../src/server/modules/retention/policy";
import { addDays, deriveStatus, isDue, nextSchedule, overdueDaysOf, pauseSchedule, startSchedule, type ScheduleState } from "../../../src/server/modules/retention/schedule";

const T0 = new Date("2026-12-01T09:00:00.000Z");
const at = (days: number, from = T0) => addDays(from, days);
const row = (o: Partial<ScheduleState> = {}): ScheduleState => ({ status: "scheduled", rung: 0, intervalDays: 1, dueAt: at(1), forceDue: false, lastReviewedAt: null, lapses: 0, ...o });
const P = DEFAULT_POLICY;

describe("the interval ladder (pure)", () => {
  it("enrolment starts at rung 0 with the first interval from now", () => {
    const s = startSchedule({ lapses: 2, lastReviewedAt: null }, T0, P);
    expect(s.status).toBe("scheduled");
    expect(s.rung).toBe(0);
    expect(s.intervalDays).toBe(1);
    expect(s.dueAt?.toISOString()).toBe(at(1).toISOString());
    expect(s.lapses).toBe(2); // kept
  });

  it("recalled on or after the due instant climbs one rung and waits that rung's interval", () => {
    let r = row({ rung: 0, dueAt: at(1) });
    const climbed: number[] = [];
    let now = at(1);
    for (let i = 0; i < 7; i++) {
      r = nextSchedule(r, "recalled", now, P);
      climbed.push(r.rung);
      now = r.dueAt!;
    }
    expect(climbed).toEqual([1, 2, 3, 4, 5, 6, 6]); // capped at the top rung
    expect(r.intervalDays).toBe(120);
  });

  it("the interval after each rung follows the ladder 1, 3, 7, 14, 30, 60, 120", () => {
    const days: number[] = [];
    let r = row({ rung: 0, dueAt: at(1) });
    let now = at(1);
    for (let i = 0; i < 6; i++) {
      r = nextSchedule(r, "recalled", now, P);
      days.push(r.intervalDays);
      now = r.dueAt!;
    }
    expect(days).toEqual([3, 7, 14, 30, 60, 120]);
  });

  it("recalled exactly at the due boundary counts as a real review", () => {
    expect(nextSchedule(row({ rung: 1, intervalDays: 3, dueAt: at(3) }), "recalled", at(3), P).rung).toBe(2);
  });

  it("a review BEFORE the due date does not advance the rung: spacing needs time (mutation: early review advancing)", () => {
    const early = nextSchedule(row({ rung: 2, intervalDays: 7, dueAt: at(7) }), "recalled", at(3), P);
    expect(early.rung).toBe(2);
    expect(early.intervalDays).toBe(7);
    expect(early.dueAt?.toISOString()).toBe(at(7, at(3)).toISOString());
  });

  it("an early review advances only when the policy says so", () => {
    const eager: PolicyConfig = { ...P, earlyReviewAdvances: true };
    expect(nextSchedule(row({ rung: 2, dueAt: at(7) }), "recalled", at(3), eager).rung).toBe(3);
  });

  it("a forced-due review counts as a real one even before the stored due date", () => {
    expect(nextSchedule(row({ rung: 2, dueAt: at(7), forceDue: true }), "recalled", at(2), P).rung).toBe(3);
  });

  it("partial keeps the rung and waits half the interval (at least the minimum)", () => {
    const a = nextSchedule(row({ rung: 3, intervalDays: 14, dueAt: at(14) }), "partial", at(14), P);
    expect(a.rung).toBe(3);
    expect(a.intervalDays).toBe(7);
    expect(a.dueAt?.toISOString()).toBe(at(7, at(14)).toISOString());
    const b = nextSchedule(row({ rung: 0, intervalDays: 1, dueAt: at(1) }), "partial", at(1), P);
    expect(b.intervalDays).toBe(1); // never below the minimum
  });

  it("forgot returns to rung 0, counts one lapse and schedules tomorrow", () => {
    const f = nextSchedule(row({ rung: 4, intervalDays: 30, dueAt: at(30), lapses: 1 }), "forgot", at(31), P);
    expect(f.rung).toBe(0);
    expect(f.lapses).toBe(2);
    expect(f.intervalDays).toBe(1);
    expect(f.dueAt?.toISOString()).toBe(at(1, at(31)).toISOString());
  });

  it("every outcome clears force_due and stamps the review time", () => {
    for (const o of ["recalled", "partial", "forgot"] as const) {
      const n = nextSchedule(row({ forceDue: true }), o, at(2), P);
      expect(n.forceDue).toBe(false);
      expect(n.lastReviewedAt?.toISOString()).toBe(at(2).toISOString());
    }
  });

  it("a row that is not scheduled is returned unchanged (a pause survives an open review)", () => {
    const paused = pauseSchedule(row({ rung: 3, lapses: 2 }));
    expect(nextSchedule(paused, "recalled", at(9), P)).toBe(paused);
    expect(paused.rung).toBe(3);
    expect(paused.lapses).toBe(2);
    expect(paused.dueAt).toBeNull();
  });
});

describe("due and overdue are derived, never stored", () => {
  it("due exactly at the boundary, not one millisecond before", () => {
    const r = row({ dueAt: at(1) });
    expect(isDue(r, new Date(at(1).getTime() - 1))).toBe(false);
    expect(isDue(r, at(1))).toBe(true);
  });
  it("force_due makes a scheduled concept due before its date, with 0 days overdue", () => {
    const r = row({ dueAt: at(7), forceDue: true });
    expect(isDue(r, at(1))).toBe(true);
    expect(overdueDaysOf(r, at(1))).toBe(0);
  });
  it("overdue days are whole days past the due instant", () => {
    const r = row({ dueAt: at(1) });
    expect(overdueDaysOf(r, at(1))).toBe(0);
    expect(overdueDaysOf(r, new Date(at(2).getTime() - 1))).toBe(0);
    expect(overdueDaysOf(r, at(2))).toBe(1);
    expect(overdueDaysOf(r, at(11))).toBe(10);
  });
  it("a concept that is not scheduled is never due", () => {
    expect(isDue(pauseSchedule(row({ dueAt: at(-5) })), at(9))).toBe(false);
  });
  it("deriveStatus reports due, scheduled and not_scheduled with ISO timestamps", () => {
    const base = { subjectId: "s", conceptId: "c" };
    expect(deriveStatus({ ...base, ...row({ dueAt: at(1) }) }, at(3))).toMatchObject({ status: "due", overdueDays: 2, dueAt: at(1).toISOString(), lastReviewedAt: null });
    expect(deriveStatus({ ...base, ...row({ dueAt: at(5) }) }, at(1)).status).toBe("scheduled");
    const p = deriveStatus({ ...base, ...pauseSchedule(row({ rung: 2, lapses: 1 })) }, at(1));
    expect(p).toMatchObject({ status: "not_scheduled", dueAt: null, overdueDays: 0, rung: 2, lapses: 1 });
  });
  it("lateness alone changes nothing: deriving at any later time leaves rung and lapses alone", () => {
    const r = row({ rung: 3, lapses: 1, dueAt: at(14) });
    const d = deriveStatus({ subjectId: "s", conceptId: "c", ...r }, at(400));
    expect(d.rung).toBe(3);
    expect(d.lapses).toBe(1);
  });
});
