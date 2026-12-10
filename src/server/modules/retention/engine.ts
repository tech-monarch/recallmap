import { randomUUID } from "node:crypto";
import { parseEventPayload, type LearningEvent } from "../../../contracts/learning/events";
import type { KnowledgeState } from "../../../contracts/learning/common";
import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { RevisionStatusRow } from "../../../contracts/learning/retention";
import type { DueConceptDto, EligibleDto, ReviewOverviewResponse, ReviewSessionDto, ScheduleResponse, StartSessionRequest, UpcomingDto } from "../../../contracts/retention-api";
import type { Db } from "../../db/client";
import type { LearningEvents } from "../../events/learning-events";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import { PortUnavailableError, type PortMap, type PortName, type PortRegistry } from "../../ports/ports";
import type { Tx } from "../graph/repository";
import { conceptIdsOf, toSessionDto } from "./dto";
import { eligibility, isManualAddState, type RowFacts } from "./eligibility";
import { firstAttemptOf, outcomesForSession } from "./outcomes";
import { intervalForRung, type PolicyConfig } from "./policy";
import { scheduleOf, type RetentionRepository, type RevisionRow, type RowWrite, type SessionRow } from "./repository";
import { deriveStatus, isDue, nextSchedule, overdueDaysOf, pauseSchedule, startSchedule, type ScheduleState } from "./schedule";

export type EngineDeps = {
  db: Db;
  repo: RetentionRepository;
  ports: PortRegistry;
  events: LearningEvents;
  policy: PolicyConfig;
  /** The registered policy version and status (PolicyStore). Resolved lazily so construction needs no database. */
  policyInfo: () => Promise<{ version: number; status: string }>;
  /** Time. In the running application this is the database's now() (the kit's rule); tests pass a fixed clock. */
  clock: () => Promise<Date>;
  logger: Logger;
};

export type SyncResult = { synced: boolean; enrolled: number; resumed: number; forced: number; paused: number; merged: number };
const NOT_SYNCED: SyncResult = { synced: false, enrolled: 0, resumed: 0, forced: 0, paused: 0, merged: 0 };
const UNAVAILABLE_NOTICE = "Some details are not available right now, so your saved review schedule is shown as it was.";

const notFound = () => new AppError("not_found", "Not found.");
const notEligible = (message: string, status: "conflict" | "validation_failed", extra: Record<string, unknown> = {}) => new AppError(status, message, { details: { reason: "concept_not_eligible_for_review", ...extra } });
const isUniqueViolation = (e: unknown): boolean => {
  for (let x: unknown = e, i = 0; x instanceof Error && i < 4; x = x.cause, i++) if ((x as { code?: unknown }).code === "23505") return true;
  return false;
};
const facts = (r: RevisionRow): RowFacts => ({ status: r.status as RowFacts["status"], enrolment: r.enrolment as RowFacts["enrolment"], pausedReason: r.pausedReason as RowFacts["pausedReason"], forceDue: r.forceDue, lastReviewedAt: r.lastReviewedAt });
const mostOverdueFirst = (now: Date) => (a: RevisionRow, b: RevisionRow) => overdueDaysOf(scheduleOf(b), now) - overdueDaysOf(scheduleOf(a), now) || (a.dueAt?.getTime() ?? 0) - (b.dueAt?.getTime() ?? 0) || a.conceptName.localeCompare(b.conceptName);

/**
 * The retention engine. It owns schedules (revision_status), review sessions and their outcomes, and nothing else: questions, grading and
 * evidence are B6's, states are B7's. Other phases are reached ONLY through ports (late-bound, so a missing provider degrades a read to
 * "stored schedules, with a note" instead of failing) and events. Every public method takes the learner's id; nothing trusts a client id.
 */
export class RetentionEngine {
  constructor(private readonly d: EngineDeps) {}

  // ------------------------------------------------------------------ helpers
  private port<K extends PortName>(name: K): PortMap[K] | null {
    try {
      return this.d.ports.require(name);
    } catch (e) {
      if (e instanceof PortUnavailableError) return null;
      throw e;
    }
  }
  private async requireSubject(userId: string, subjectId: string): Promise<void> {
    if (!(await this.d.repo.subjectOwned(this.d.db, userId, subjectId))) throw notFound();
  }
  private writeFor(row: { userId: string; subjectId: string; conceptId: string; conceptName: string; enrolment: RowWrite["enrolment"] }, s: ScheduleState, pausedReason: RowWrite["pausedReason"], policyVersion: number): RowWrite {
    return { ...s, userId: row.userId, subjectId: row.subjectId, conceptId: row.conceptId, conceptName: row.conceptName, enrolment: row.enrolment, pausedReason, policyVersion };
  }
  private derive(r: RevisionRow, now: Date): RevisionStatusRow {
    return deriveStatus({ ...scheduleOf(r), subjectId: r.subjectId, conceptId: r.conceptId }, now);
  }

  // ------------------------------------------------------------------ sync from states (9.2)
  /**
   * Brings the schedule in line with B7's states. Idempotent: running it twice changes nothing the second time. Eligibility is READ from
   * B7's state; it is never recomputed from evidence. A concept whose state is unknown (a partial answer from B7) is left alone.
   */
  async syncFromStates(userId: string, subjectId: string): Promise<SyncResult> {
    const graphPort = this.port("confirmedGraph");
    const statePort = this.port("learnerState");
    if (!graphPort || !statePort) return NOT_SYNCED;
    if (!(await this.d.repo.subjectOwned(this.d.db, userId, subjectId))) return NOT_SYNCED;

    const [graph, states] = await Promise.all([graphPort.getConfirmedGraph({ userId, subjectId }), statePort.getSubjectStates({ userId, subjectId })]);
    const confirmed = new Map(graph.concepts.map((c) => [c.id, c]));
    const stateOf = new Map(states.map((s) => [s.conceptId, s]));
    const before = await this.d.repo.listRows(this.d.db, userId, subjectId);
    const orphanIds = before.filter((r) => !confirmed.has(r.conceptId)).map((r) => r.conceptId);
    const resolutions = new Map((orphanIds.length ? await graphPort.resolveConcepts({ userId, subjectId, conceptIds: orphanIds }) : []).map((r) => [r.requestedId, r]));
    const now = await this.d.clock();
    const { version } = await this.d.policyInfo();
    const out: SyncResult = { synced: true, enrolled: 0, resumed: 0, forced: 0, paused: 0, merged: 0 };
    const policy = this.d.policy;

    await this.d.db.transaction(async (tx) => {
      await this.d.repo.lockSubject(tx, subjectId);
      const rows = new Map((await this.d.repo.listRows(tx, userId, subjectId)).map((r) => [r.conceptId, r]));

      // Concepts that are no longer confirmed: merged into a survivor (follow it) or removed (pause).
      for (const [id, row] of [...rows]) {
        if (confirmed.has(id)) continue;
        const res = resolutions.get(id);
        const survivorId = res?.status === "merged" && res.resolvedId && confirmed.has(res.resolvedId) ? res.resolvedId : null;
        if (survivorId) {
          await this.mergeRows(tx, row, rows.get(survivorId) ?? null, survivorId, confirmed.get(survivorId)!.name, version, rows);
          out.merged++;
        } else if (row.status === "scheduled") {
          const d = eligibility({ state: null, lastEvidenceAt: null, row: facts(row), policy });
          if (d.action === "pause") {
            rows.set(id, await this.d.repo.writeRow(tx, this.writeFor({ ...row, enrolment: row.enrolment as RowWrite["enrolment"] }, pauseSchedule(scheduleOf(row)), d.pausedReason ?? "concept_removed", version)));
            out.paused++;
          }
        }
      }

      for (const c of graph.concepts) {
        const st = stateOf.get(c.id);
        if (!st) continue;
        let row = rows.get(c.id) ?? null;
        if (row && row.conceptName !== c.name) {
          await this.d.repo.renameRow(tx, userId, c.id, c.name);
          row = { ...row, conceptName: c.name };
        }
        const decision = eligibility({ state: st.state, lastEvidenceAt: st.lastEvidenceAt ? new Date(st.lastEvidenceAt) : null, row: row ? facts(row) : null, policy });
        const base = { userId, subjectId, conceptId: c.id, conceptName: c.name };
        switch (decision.action) {
          case "enrol":
            await this.d.repo.writeRow(tx, this.writeFor({ ...base, enrolment: "auto" }, startSchedule({ lapses: row?.lapses ?? 0, lastReviewedAt: row?.lastReviewedAt ?? null }, now, policy), null, version));
            out.enrolled++;
            break;
          case "resume":
            await this.d.repo.writeRow(tx, this.writeFor({ ...base, enrolment: (row?.enrolment ?? "auto") as RowWrite["enrolment"] }, startSchedule({ lapses: row?.lapses ?? 0, lastReviewedAt: row?.lastReviewedAt ?? null }, now, policy), null, version));
            out.resumed++;
            break;
          case "force_due":
            await this.d.repo.setForceDue(tx, userId, c.id);
            out.forced++;
            break;
          case "pause":
            if (row) await this.d.repo.writeRow(tx, this.writeFor({ ...base, enrolment: row.enrolment as RowWrite["enrolment"] }, pauseSchedule(scheduleOf(row)), decision.pausedReason ?? "suspected_gap", version));
            out.paused++;
            break;
          case "none":
            break;
        }
      }
    });
    return out;
  }

  /** Two schedules for one concept after a merge: the survivor's row stays; when both are scheduled the sooner due date and the shorter rung win. */
  private async mergeRows(tx: Tx, absorbed: RevisionRow, survivor: RevisionRow | null, survivorId: string, survivorName: string, policyVersion: number, rows: Map<string, RevisionRow>): Promise<void> {
    const repo = this.d.repo;
    if (!survivor) {
      const moved = await repo.writeRow(tx, { ...scheduleOf(absorbed), userId: absorbed.userId, subjectId: absorbed.subjectId, conceptId: survivorId, conceptName: survivorName, enrolment: absorbed.enrolment as RowWrite["enrolment"], pausedReason: absorbed.pausedReason as RowWrite["pausedReason"], policyVersion });
      rows.set(survivorId, moved);
    } else if (survivor.enrolment !== "opted_out" && survivor.status === "scheduled" && absorbed.status === "scheduled" && absorbed.enrolment !== "opted_out") {
      const rung = Math.min(survivor.rung, absorbed.rung);
      const dueAt = new Date(Math.min(survivor.dueAt!.getTime(), absorbed.dueAt!.getTime()));
      const merged: ScheduleState = { ...scheduleOf(survivor), rung, intervalDays: intervalForRung(this.d.policy, rung), dueAt, forceDue: survivor.forceDue || absorbed.forceDue, lapses: Math.max(survivor.lapses, absorbed.lapses) };
      rows.set(survivorId, await repo.writeRow(tx, { ...merged, userId: survivor.userId, subjectId: survivor.subjectId, conceptId: survivorId, conceptName: survivorName, enrolment: survivor.enrolment as RowWrite["enrolment"], pausedReason: null, policyVersion }));
    }
    await repo.deleteRow(tx, absorbed.userId, absorbed.conceptId);
    rows.delete(absorbed.conceptId);
  }

  // ------------------------------------------------------------------ reads: refresh, overview, schedule
  /** Every read first lets pending events through and repairs from the tables, so a dropped or late event only delays (9.8). */
  private async refresh(userId: string, subjectId: string): Promise<void> {
    try {
      await this.d.events.drain(userId, { consumer: "b9" });
    } catch (err) {
      this.d.logger.warn("retention: event drain failed", { code: (err as { code?: string }).code ?? "unknown" });
    }
    await this.reconcile(userId, subjectId);
  }

  async reconcile(userId: string, subjectId: string): Promise<void> {
    for (const s of await this.d.repo.listOpenSessions(this.d.db, userId, subjectId)) {
      try {
        await this.reconcileSession(s);
      } catch (err) {
        this.d.logger.warn("retention: reconcile of a session failed", { code: (err as { code?: string }).code ?? "unknown" });
      }
    }
    try {
      await this.syncFromStates(userId, subjectId);
    } catch (err) {
      this.d.logger.warn("retention: sync from states failed", { code: (err as { code?: string }).code ?? "unknown" });
    }
  }

  private async statesAndGraph(userId: string, subjectId: string) {
    const statePort = this.port("learnerState");
    const graphPort = this.port("confirmedGraph");
    if (!statePort || !graphPort) return null;
    try {
      const [states, graph] = await Promise.all([statePort.getSubjectStates({ userId, subjectId }), graphPort.getConfirmedGraph({ userId, subjectId })]);
      return { states: new Map(states.map((s) => [s.conceptId, s.state as KnowledgeState])), graph };
    } catch (err) {
      this.d.logger.warn("retention: states unavailable", { code: (err as { code?: string }).code ?? "unknown" });
      return null;
    }
  }

  async overview(userId: string, subjectId: string): Promise<ReviewOverviewResponse> {
    await this.requireSubject(userId, subjectId);
    await this.refresh(userId, subjectId);
    const { db, repo } = this.d;
    const now = await this.d.clock();
    const pol = await this.d.policyInfo();
    const rows = await repo.listRows(db, userId, subjectId);
    const ctx = await this.statesAndGraph(userId, subjectId);
    const last = await repo.latestOutcomes(db, userId, subjectId);

    const scheduled = rows.filter((r) => r.status === "scheduled");
    const dueRows = scheduled.filter((r) => isDue(scheduleOf(r), now)).sort(mostOverdueFirst(now));
    const due: DueConceptDto[] = dueRows.map((r) => {
      const st = ctx?.states.get(r.conceptId);
      return {
        conceptId: r.conceptId, name: r.conceptName, dueAt: r.dueAt!.toISOString(), overdueDays: overdueDaysOf(scheduleOf(r), now), rung: r.rung, intervalDays: r.intervalDays, lapses: r.lapses,
        state: st === "demonstrated" || st === "partial" ? st : r.enrolment === "manual" ? "partial" : "demonstrated",
        lastOutcome: (last.get(r.conceptId) as DueConceptDto["lastOutcome"]) ?? null,
      };
    });
    const upcoming: UpcomingDto[] = scheduled.filter((r) => !isDue(scheduleOf(r), now)).sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime()).slice(0, 50).map((r) => ({ conceptId: r.conceptId, name: r.conceptName, dueAt: r.dueAt!.toISOString(), rung: r.rung, intervalDays: r.intervalDays }));

    const rowOf = new Map(rows.map((r) => [r.conceptId, r]));
    const eligible: EligibleDto[] = [];
    if (ctx) {
      for (const c of ctx.graph.concepts) {
        const st = ctx.states.get(c.id) ?? null;
        if (isManualAddState(st) && rowOf.get(c.id)?.status !== "scheduled") eligible.push({ conceptId: c.id, name: c.name, state: st });
      }
      eligible.sort((a, b) => a.name.localeCompare(b.name));
    }

    const open = (await repo.listSessions(db, userId, subjectId, ["open"], 1))[0] ?? null;
    const recent = await repo.listSessions(db, userId, subjectId, ["completed"], 5);
    const sessionIds = [...(open ? [open.id] : []), ...recent.map((s) => s.id)];
    const outcomes = await repo.outcomesForSessions(db, userId, sessionIds);
    const names = new Map(rows.map((r) => [r.conceptId, r.conceptName]));
    return {
      policy: { version: pol.version, status: pol.status },
      due, upcoming, eligible,
      openSession: open ? toSessionDto(open, [], names, now) : null,
      counts: { due: due.length, scheduled: scheduled.length, eligible: eligible.length },
      recentSessions: recent.map((s) => toSessionDto(s, outcomes, names, now)),
      notice: ctx ? null : UNAVAILABLE_NOTICE,
    };
  }

  async schedule(userId: string, subjectId: string): Promise<ScheduleResponse> {
    await this.requireSubject(userId, subjectId);
    await this.refresh(userId, subjectId);
    const now = await this.d.clock();
    const rows = await this.d.repo.listRows(this.d.db, userId, subjectId);
    return { items: rows.filter((r) => r.status === "scheduled" || r.pausedReason !== null).map((r) => ({ ...this.derive(r, now), name: r.conceptName })) };
  }

  // ------------------------------------------------------------------ review sessions (9.4)
  async startSession(userId: string, subjectId: string, req: StartSessionRequest): Promise<ReviewSessionDto> {
    await this.requireSubject(userId, subjectId);
    await this.refresh(userId, subjectId);
    const { db, repo, policy } = this.d;
    const open = (await repo.listSessions(db, userId, subjectId, ["open"], 1))[0];
    if (open) throw new AppError("conflict", "A review is already open for this subject. Finish it, or close it to start a new one.", { details: { sessionId: open.id } });

    const now = await this.d.clock();
    const rows = await repo.listRows(db, userId, subjectId);
    let chosen: RevisionRow[];
    if (req.conceptIds) {
      const byId = new Map(rows.map((r) => [r.conceptId, r]));
      chosen = [];
      for (const id of req.conceptIds) {
        const r = byId.get(id);
        if (!r || r.status !== "scheduled") throw notEligible("That concept is not on your review schedule.", "validation_failed", { conceptId: id });
        chosen.push(r);
      }
    } else {
      chosen = rows.filter((r) => isDue(scheduleOf(r), now)).sort(mostOverdueFirst(now)).slice(0, policy.maxSessionConcepts);
      if (chosen.length === 0) throw notEligible("Nothing is due for review right now.", "validation_failed");
    }

    // A review IS a B6 assessment of kind retention_check: there is no second question or grading path.
    const composer = this.d.ports.require("assessmentComposer");
    const sessionId = randomUUID();
    const composed = await composer.compose({ userId, subjectId, conceptIds: chosen.map((c) => c.conceptId), kind: "retention_check", size: req.size ?? 8, origin: { type: "review_session", id: sessionId } });
    const skipped = new Set(composed.skipped.map((s) => s.conceptId));
    const covered = chosen.filter((c) => !skipped.has(c.conceptId));
    if (covered.length === 0 || composed.questionCount === 0) throw new AppError("validation_failed", "No questions are available yet for these concepts. Add or process more material and try again.", { details: { reason: "no_validated_questions" } });

    let session: SessionRow;
    try {
      session = await repo.insertSession(db, { id: sessionId, userId, subjectId, assessmentId: composed.assessmentId, attemptId: composed.attemptId, conceptIds: covered.map((c) => c.conceptId) });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const again = (await repo.listSessions(db, userId, subjectId, ["open"], 1))[0];
      throw new AppError("conflict", "A review is already open for this subject. Finish it, or close it to start a new one.", { details: { sessionId: again?.id ?? null } });
    }
    const names = new Map(rows.map((r) => [r.conceptId, r.conceptName]));
    return toSessionDto(session, [], names, now, chosen.filter((c) => skipped.has(c.conceptId)).map((c) => ({ id: c.conceptId, name: c.conceptName })));
  }

  async getSession(userId: string, sessionId: string): Promise<ReviewSessionDto> {
    const first = await this.d.repo.getSession(this.d.db, userId, sessionId);
    if (!first) throw notFound();
    await this.refresh(userId, first.subjectId);
    return this.sessionDto(userId, sessionId);
  }

  private async sessionDto(userId: string, sessionId: string): Promise<ReviewSessionDto> {
    const { db, repo } = this.d;
    const s = await repo.getSession(db, userId, sessionId);
    if (!s) throw notFound();
    const [outcomes, rows, now] = await Promise.all([repo.outcomesForSessions(db, userId, [s.id]), repo.rowsByConcepts(db, userId, conceptIdsOf(s)), this.d.clock()]);
    return toSessionDto(s, outcomes, new Map(rows.map((r) => [r.conceptId, r.conceptName])), now);
  }

  async closeSession(userId: string, sessionId: string): Promise<ReviewSessionDto> {
    const first = await this.d.repo.getSession(this.d.db, userId, sessionId);
    if (!first) throw notFound();
    if (first.status === "closed") return this.sessionDto(userId, sessionId);
    // A review that was in fact finished is completed (its outcomes are kept), not closed.
    await this.refresh(userId, first.subjectId);
    const current = await this.d.repo.getSession(this.d.db, userId, sessionId);
    if (!current) throw notFound();
    const finished = () => new AppError("conflict", "This review is already finished.", { details: { reason: "review_session_not_open" } });
    if (current.status === "completed") throw finished();
    await this.d.db.transaction(async (tx) => {
      await this.d.repo.lockSubject(tx, current.subjectId);
      await this.d.repo.markClosed(tx, userId, sessionId);
    });
    const after = await this.d.repo.getSession(this.d.db, userId, sessionId);
    if (after?.status === "completed") throw finished();
    return this.sessionDto(userId, sessionId);
  }

  // ------------------------------------------------------------------ completion (9.7, 9.8)
  /** The `evidence.recorded` path. Ignores an assessment that is not an open session of this learner (practice, another learner's, already completed). */
  async completeFromEvidence(userId: string, subjectId: string, ref: { assessmentId: string; attemptId: string }): Promise<boolean> {
    const session = await this.d.repo.findOpenByAssessment(this.d.db, userId, ref.assessmentId);
    if (!session || session.subjectId !== subjectId) return false;
    const evidence = await this.evidenceFor(session);
    return evidence ? this.completeSession(session, ref.attemptId, evidence) : false;
  }

  /** The pull path: no event says which attempt, so the first attempt that produced evidence completes the session. */
  private async reconcileSession(s: SessionRow): Promise<boolean> {
    const evidence = await this.evidenceFor(s);
    if (!evidence) return false;
    const attemptId = firstAttemptOf(evidence, s.assessmentId, conceptIdsOf(s));
    return attemptId ? this.completeSession(s, attemptId, evidence) : false;
  }

  private async evidenceFor(s: SessionRow): Promise<AssessmentEvidence[] | null> {
    const port = this.port("evidence");
    if (!port) return null;
    return port.listForConcepts({ userId: s.userId, subjectId: s.subjectId, conceptIds: conceptIdsOf(s), limit: 500 });
  }

  /** Outcomes, schedule updates, the session's completion and the review.completed event: ONE transaction. Idempotent. */
  private async completeSession(session: SessionRow, attemptId: string, evidence: AssessmentEvidence[]): Promise<boolean> {
    const { userId, subjectId } = session;
    const outcomes = outcomesForSession(evidence, { assessmentId: session.assessmentId, attemptId, conceptIds: conceptIdsOf(session) }, this.d.policy);
    if (outcomes.length === 0) return false; // every answer skipped: nothing to learn from, the concepts stay due
    const now = await this.d.clock();
    const { version } = await this.d.policyInfo();
    let completed = false;
    await this.d.db.transaction(async (tx) => {
      await this.d.repo.lockSubject(tx, subjectId);
      const fresh = await this.d.repo.getSession(tx, userId, session.id, { forUpdate: true });
      if (!fresh || fresh.status !== "open") return;
      const rows = new Map((await this.d.repo.rowsByConcepts(tx, userId, outcomes.map((o) => o.conceptId))).map((r) => [r.conceptId, r]));
      const payload: Array<{ conceptId: string; outcome: (typeof outcomes)[number]["outcome"]; nextDueAt: string | null }> = [];
      for (const o of outcomes) {
        const row = rows.get(o.conceptId);
        const before = row ? scheduleOf(row) : null;
        const after = before ? nextSchedule(before, o.outcome, now, this.d.policy) : null;
        const moved = before?.status === "scheduled" && after?.status === "scheduled";
        if (row && after && moved) await this.d.repo.writeRow(tx, this.writeFor({ userId, subjectId, conceptId: o.conceptId, conceptName: row.conceptName, enrolment: row.enrolment as RowWrite["enrolment"] }, after, null, version));
        await this.d.repo.insertOutcome(tx, {
          sessionId: session.id, userId, subjectId, conceptId: o.conceptId, outcome: o.outcome, meanScore: o.meanScore, evidenceCount: o.evidenceCount,
          rungBefore: before?.rung ?? 0, rungAfter: moved ? after!.rung : (before?.rung ?? 0),
          dueBefore: before?.status === "scheduled" ? before.dueAt : null, nextDueAt: moved ? after!.dueAt : null,
        });
        payload.push({ conceptId: o.conceptId, outcome: o.outcome, nextDueAt: moved ? after!.dueAt!.toISOString() : null });
      }
      await this.d.repo.markCompleted(tx, userId, session.id, now);
      await this.d.events.emit(tx, { type: "review.completed", userId, subjectId, payload: { sessionId: session.id, assessmentId: session.assessmentId, outcomes: payload }, dedupeKey: `review:${session.id}` });
      completed = true;
    });
    if (completed) await this.d.events.drainAfterCommit(userId);
    return completed;
  }

  // ------------------------------------------------------------------ opt in and out (8)
  async optIn(userId: string, subjectId: string, conceptId: string): Promise<RevisionStatusRow & { name: string }> {
    await this.requireSubject(userId, subjectId);
    const graph = this.d.ports.require("confirmedGraph");
    const states = this.d.ports.require("learnerState");
    const [res] = await graph.resolveConcepts({ userId, subjectId, conceptIds: [conceptId] });
    if (!res || res.status === "deleted") throw notFound();
    if (res.status !== "confirmed") throw notEligible("Only confirmed concepts can be reviewed.", "conflict");
    const st = await states.getConceptState({ userId, conceptId });
    if (!st || st.subjectId !== subjectId) throw notFound();
    if (!isManualAddState(st.state)) throw notEligible("A concept can be added to review once your answers show you know it at least partly.", "conflict");

    const now = await this.d.clock();
    const { version } = await this.d.policyInfo();
    const row = await this.d.db.transaction(async (tx) => {
      await this.d.repo.lockSubject(tx, subjectId);
      const existing = await this.d.repo.getRow(tx, userId, conceptId);
      if (existing && existing.status === "scheduled") return existing; // already reviewing it: idempotent
      // Restarting (after opting out or a pause) begins again at the first rung; lapses are kept.
      const s = startSchedule({ lapses: existing?.lapses ?? 0, lastReviewedAt: existing?.lastReviewedAt ?? null }, now, this.d.policy);
      return this.d.repo.writeRow(tx, this.writeFor({ userId, subjectId, conceptId, conceptName: st.conceptName, enrolment: "manual" }, s, null, version));
    });
    return { ...this.derive(row, now), name: row.conceptName };
  }

  async optOut(userId: string, subjectId: string, conceptId: string): Promise<void> {
    await this.requireSubject(userId, subjectId);
    const graph = this.d.ports.require("confirmedGraph");
    const existing = await this.d.repo.getRow(this.d.db, userId, conceptId);
    if (existing && existing.subjectId !== subjectId) throw notFound();
    let name = existing?.conceptName ?? null;
    if (!name) {
      const g = await graph.getConfirmedGraph({ userId, subjectId });
      name = g.concepts.find((c) => c.id === conceptId)?.name ?? null;
    }
    if (!name) throw notFound();
    const { version } = await this.d.policyInfo();
    await this.d.db.transaction(async (tx) => {
      await this.d.repo.lockSubject(tx, subjectId);
      const row = await this.d.repo.getRow(tx, userId, conceptId);
      const base: ScheduleState = row ? scheduleOf(row) : { status: "not_scheduled", rung: 0, intervalDays: 0, dueAt: null, forceDue: false, lastReviewedAt: null, lapses: 0 };
      await this.d.repo.writeRow(tx, this.writeFor({ userId, subjectId, conceptId, conceptName: name!, enrolment: "opted_out" }, pauseSchedule(base), "opted_out", version));
    });
  }

  // ------------------------------------------------------------------ event entry point
  /** Called by the consumer for a `learner_state.changed` event, and by tests. */
  async onEvent(event: LearningEvent): Promise<void> {
    if (event.type === "evidence.recorded") {
      const p = parseEventPayload("evidence.recorded", event.payload);
      if (p.assessmentKind !== "retention_check") return; // practice, check and follow-up evidence never move a schedule (9.9)
      await this.completeFromEvidence(event.userId, event.subjectId, { assessmentId: p.assessmentId, attemptId: p.attemptId });
    } else if (event.type === "learner_state.changed") {
      await this.syncFromStates(event.userId, event.subjectId);
    }
  }
}
