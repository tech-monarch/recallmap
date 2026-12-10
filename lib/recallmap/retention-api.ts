import type { ReviewOverviewResponse, ReviewSessionDto } from "@/src/contracts/retention-api";
import { apiFetch } from "./api";

/** Client for the retention API. Same-origin, authenticated by the session cookie; ids are checked by the server. */
export const getReviewOverview = (subjectId: string, signal?: AbortSignal) => apiFetch<ReviewOverviewResponse>(`/api/v1/subjects/${subjectId}/review/overview`, { signal });
export const startReview = (subjectId: string, body: { conceptIds?: string[]; size?: number } = {}) => apiFetch<ReviewSessionDto>(`/api/v1/subjects/${subjectId}/review/sessions`, { method: "POST", json: body });
export const closeReview = (sessionId: string) => apiFetch<ReviewSessionDto>(`/api/v1/review-sessions/${sessionId}/close`, { method: "POST" });
export const addToReview = (subjectId: string, conceptId: string) => apiFetch<unknown>(`/api/v1/subjects/${subjectId}/review/concepts/${conceptId}`, { method: "PUT" });
export const stopReviewing = (subjectId: string, conceptId: string) => apiFetch<void>(`/api/v1/subjects/${subjectId}/review/concepts/${conceptId}`, { method: "DELETE" });

/** The page a started review opens: a B6 attempt (deep link by route, no import of B6 code). */
export const attemptPath = (attemptId: string) => `/dashboard/practice/attempt/${attemptId}`;
