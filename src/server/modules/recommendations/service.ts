import type { LearnerConceptStateDto } from "../../../contracts/learning/learner-state";
import { recommendationSchema, type RecommendationDto } from "../../../contracts/learning/recommendations";
import { MAX_ACTIVE_GOALS, createGoalRequestSchema, dismissRequestSchema, type GoalDto, type LearningPathResponse, type RecommendationsResponse } from "../../../contracts/recommendations-api";
import type { LearningEvents } from "../../events/learning-events";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import type { PortRegistry } from "../../ports/ports";
import type { GraphRepository } from "../graph/repository";
import type { RecommendationEngine } from "./engine";
import { learningPath } from "./path";
import type { RecommendationRepository } from "./repository";
import type { GoalRow, RecommendationRow } from "../../db/schema";

export type ServiceDeps = { repo: RecommendationRepository; engine: RecommendationEngine; ports: PortRegistry; events: LearningEvents; graphRepo: GraphRepository; logger: Logger };

const STALE_MESSAGE = "Recommendations may be out of date.";
const NOTHING_NEEDED = "Nothing needs attention right now.";
const NO_CONCEPTS = "Confirm some concepts in your Knowledge Map and suggestions will appear here.";

export function toDto(row: RecommendationRow): RecommendationDto | null {
  const parsed = recommendationSchema.safeParse({
    id: row.id, subjectId: row.subjectId, conceptId: row.conceptId, conceptName: row.conceptName, ruleCode: row.ruleCode, rank: row.rank, title: row.title,
    explanation: row.explanation, action: row.action, status: row.status, createdAt: row.createdAt.toISOString(),
  });
  return parsed.success ? parsed.data : null;
}

/** Business layer of B8. Identity comes only from the UserContext; a foreign subject, recommendation or goal id is a 404, exactly like an unknown one. */
export class RecommendationService {
  constructor(private readonly d: ServiceDeps) {}

  private notFound(what: string): never {
    throw new AppError("not_found", `${what} not found.`);
  }

  /** Drains this learner's pending b8 events, then refreshes, then reads. A failed refresh never becomes an error: stored rows are served with a notice. */
  async list(ctx: UserContext, subjectId: string): Promise<RecommendationsResponse> {
    const userId = await this.d.graphRepo.assertSubject(ctx, subjectId);
    try {
      await this.d.events.drain(userId, { consumer: "b8" });
    } catch (err) {
      this.d.logger.warn("b8 event drain failed", { code: (err as { code?: string }).code ?? "unknown" });
    }
    const r = await this.d.engine.refresh(userId, subjectId);
    const pol = await this.safePolicy();
    const rows = (await this.d.repo.listLive(userId, subjectId)).slice(0, pol.config.maxActive);
    const items = rows.map(toDto).filter((x): x is RecommendationDto => x !== null);
    let basis: RecommendationsResponse["basis"];
    let message: string | null = null;
    if (!r.ok) {
      basis = items.length ? (items.every((i) => i.ruleCode === "R0_get_started") ? "no_evidence" : "states") : "nothing_needed";
      message = STALE_MESSAGE;
    } else if (r.graphEmpty) {
      basis = "no_evidence";
      message = NO_CONCEPTS;
    } else {
      basis = r.basis;
      if (basis === "nothing_needed" && !items.length) message = NOTHING_NEEDED;
    }
    return { items, basis, message, policy: { version: pol.version, status: pol.status }, generatedAt: (await this.d.repo.now()).toISOString() };
  }

  private async safePolicy() {
    return this.d.engine.policyInfo();
  }

  async accept(ctx: UserContext, id: string): Promise<RecommendationDto> {
    const row = await this.d.repo.accept(ctx.userId, id);
    return this.finish(ctx.userId, id, row);
  }

  async dismiss(ctx: UserContext, id: string, input: unknown): Promise<RecommendationDto> {
    const { reason } = dismissRequestSchema.parse(input);
    const pol = await this.safePolicy();
    const row = await this.d.repo.dismiss(ctx.userId, id, reason, pol.config.cooldownDays[reason]);
    const dto = await this.finish(ctx.userId, id, row);
    // The list the learner sees next should already reflect the dismissal (best effort; a failure only delays).
    await this.d.engine.refresh(ctx.userId, dto.subjectId);
    return dto;
  }

  /** 404 when the id is not this learner's; 409 `recommendation_not_actionable` when it exists but is no longer offered. */
  private async finish(userId: string, id: string, updated: RecommendationRow | null): Promise<RecommendationDto> {
    if (!updated) {
      const existing = await this.d.repo.getRecommendation(userId, id);
      if (!existing) this.notFound("Recommendation");
      throw new AppError("conflict", "This suggestion is no longer available to act on.", { details: { reason: "recommendation_not_actionable", status: existing!.status } });
    }
    const dto = toDto(updated);
    if (!dto) throw new AppError("internal", "Something went wrong.");
    return dto;
  }

  // ----- goals -----
  private async goalDtos(userId: string, subjectId: string, rows: GoalRow[]): Promise<GoalDto[]> {
    if (!rows.length) return [];
    const graph = await this.d.ports.require("confirmedGraph").getConfirmedGraph({ userId, subjectId });
    const names = new Map(graph.concepts.map((c) => [c.id, c.name]));
    const all: string[] = [...new Set(rows.flatMap((r: GoalRow) => r.conceptIds as string[]))];
    const resolved = await this.d.ports.require("confirmedGraph").resolveConcepts({ userId, subjectId, conceptIds: all });
    const map = new Map<string, string>(resolved.filter((x) => x.resolvedId && names.has(x.resolvedId) && (x.status === "confirmed" || x.status === "merged")).map((x) => [x.requestedId, x.resolvedId as string]));
    let states = new Map<string, LearnerConceptStateDto>();
    try {
      states = new Map((await this.d.ports.require("learnerState").getSubjectStates({ userId, subjectId })).map((s) => [s.conceptId, s]));
    } catch (err) {
      // Progress degrades to "none demonstrated yet" rather than failing the whole list.
      this.d.logger.warn("goal progress unavailable", { code: (err as { code?: string }).code ?? "unknown" });
    }
    return rows.map((g: GoalRow): GoalDto => {
      const ids: string[] = [...new Set((g.conceptIds as string[]).map((c: string) => map.get(c)).filter((x): x is string => Boolean(x)))];
      return {
        id: g.id, title: g.title, concepts: ids.map((id) => ({ id, name: names.get(id)! })), targetDate: g.targetDate, status: g.status as GoalDto["status"],
        progress: { demonstrated: ids.filter((id) => states.get(id)?.state === "demonstrated").length, total: ids.length }, achievedAt: g.achievedAt ? g.achievedAt.toISOString() : null,
      };
    });
  }

  async listGoals(ctx: UserContext, subjectId: string): Promise<{ items: GoalDto[] }> {
    const userId = await this.d.graphRepo.assertSubject(ctx, subjectId);
    const rows = await this.d.repo.listGoals(userId, subjectId, ["active", "achieved"]);
    return { items: await this.goalDtos(userId, subjectId, rows) };
  }

  async createGoal(ctx: UserContext, subjectId: string, input: unknown): Promise<GoalDto> {
    const userId = await this.d.graphRepo.assertSubject(ctx, subjectId);
    const body = createGoalRequestSchema.parse(input);
    const conceptIds = [...new Set(body.conceptIds)];
    const graph = await this.d.ports.require("confirmedGraph").getConfirmedGraph({ userId, subjectId });
    const confirmed = new Set(graph.concepts.map((c) => c.id));
    // Only the learner's own CONFIRMED concepts in this subject. Proposed, rejected, foreign and unknown ids are all refused the same way.
    if (!conceptIds.every((id) => confirmed.has(id))) throw new AppError("validation_failed", "A goal can only include concepts you have confirmed in this subject.", { details: { reason: "goal_concept_not_confirmed" } });
    const row = await this.d.repo.createGoalWithinLimit(userId, subjectId, { title: body.title, conceptIds, targetDate: body.targetDate ?? null }, MAX_ACTIVE_GOALS);
    await this.d.engine.refresh(userId, subjectId); // best effort (never throws): the goal boosts what is suggested
    return (await this.goalDtos(userId, subjectId, [row]))[0];
  }

  async archiveGoal(ctx: UserContext, id: string): Promise<void> {
    const g = await this.d.repo.getGoal(ctx.userId, id);
    if (!g) this.notFound("Goal");
    await this.d.repo.archiveGoal(ctx.userId, id);
    await this.d.engine.refresh(ctx.userId, g!.subjectId);
  }

  // ----- learning path -----
  async learningPath(ctx: UserContext, subjectId: string, goalId: string | null): Promise<LearningPathResponse> {
    const userId = await this.d.graphRepo.assertSubject(ctx, subjectId);
    let goalConcepts: string[] | null = null;
    if (goalId) {
      const g = await this.d.repo.getGoal(userId, goalId);
      if (!g || g.subjectId !== subjectId) this.notFound("Goal");
      goalConcepts = g!.conceptIds;
    }
    const graph = await this.d.ports.require("confirmedGraph").getConfirmedGraph({ userId, subjectId });
    if (goalConcepts) {
      const resolved = await this.d.ports.require("confirmedGraph").resolveConcepts({ userId, subjectId, conceptIds: goalConcepts });
      const live = new Set(graph.concepts.map((c) => c.id));
      goalConcepts = [...new Set(resolved.filter((r) => r.resolvedId && live.has(r.resolvedId) && (r.status === "confirmed" || r.status === "merged")).map((r) => r.resolvedId as string))];
    }
    const states = new Map((await this.d.ports.require("learnerState").getSubjectStates({ userId, subjectId })).map((s) => [s.conceptId, s.state]));
    return { steps: learningPath(graph, states, goalConcepts), goalId };
  }
}
