import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import type { CreateGoalRequest, DismissRequest, GoalDto, LearningPathResponse, RecommendationsResponse } from "@/src/contracts/recommendations-api";
import { apiFetch } from "./api";

/** Client for the B8 API. Same-origin, session-authenticated; the server decides every action and link, the client only follows them. */
export const getRecommendations = (subjectId: string, signal?: AbortSignal) => apiFetch<RecommendationsResponse>(`/api/v1/subjects/${subjectId}/recommendations`, { signal });
export const acceptRecommendation = (id: string) => apiFetch<RecommendationDto>(`/api/v1/recommendations/${id}/accept`, { method: "POST" });
export const dismissRecommendation = (id: string, reason: DismissRequest["reason"]) => apiFetch<RecommendationDto>(`/api/v1/recommendations/${id}/dismiss`, { method: "POST", json: { reason } });
export const getGoals = (subjectId: string, signal?: AbortSignal) => apiFetch<{ items: GoalDto[] }>(`/api/v1/subjects/${subjectId}/goals`, { signal });
export const createGoal = (subjectId: string, g: CreateGoalRequest) => apiFetch<GoalDto>(`/api/v1/subjects/${subjectId}/goals`, { method: "POST", json: g });
export const deleteGoal = (id: string) => apiFetch<void>(`/api/v1/goals/${id}`, { method: "DELETE" });
export const getLearningPath = (subjectId: string, goalId?: string | null, signal?: AbortSignal) =>
  apiFetch<LearningPathResponse>(`/api/v1/subjects/${subjectId}/learning-path${goalId ? `?goalId=${encodeURIComponent(goalId)}` : ""}`, { signal });

export const DISMISS_OPTIONS = [
  { reason: "not_now", label: "Not now" },
  { reason: "already_know_this", label: "Already know this" },
  { reason: "not_relevant", label: "Not relevant" },
  { reason: "too_easy", label: "Too easy" },
] as const satisfies ReadonlyArray<{ reason: DismissRequest["reason"]; label: string }>;
