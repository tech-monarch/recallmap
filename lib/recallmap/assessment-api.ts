import type { AssessmentDto, AttemptDto, ComposeResponse, CoverageDto, GenerateQuestionsResponse, ServedItemDto } from "@/src/contracts/assessment";
import { apiFetch } from "./api";

/** Client for the assessment API. Same-origin, authenticated by the session cookie; ids in paths are checked by the server. */
export const getCoverage = (subjectId: string, signal?: AbortSignal) => apiFetch<CoverageDto>(`/api/v1/subjects/${subjectId}/assessment-coverage`, { signal });
export const generateQuestions = (subjectId: string, conceptIds?: string[]) => apiFetch<GenerateQuestionsResponse>(`/api/v1/subjects/${subjectId}/questions/generate`, { method: "POST", json: conceptIds ? { conceptIds } : {} });
export const composeAssessment = (subjectId: string, body: { kind: "practice" | "check" | "follow_up"; conceptIds: string[]; size: number }) => apiFetch<ComposeResponse>(`/api/v1/subjects/${subjectId}/assessments`, { method: "POST", json: body });
export const getHistory = (subjectId: string, signal?: AbortSignal) => apiFetch<{ items: AssessmentDto[]; nextCursor: string | null }>(`/api/v1/subjects/${subjectId}/assessments?limit=20`, { signal });
export const getAttempt = (id: string, signal?: AbortSignal) => apiFetch<AttemptDto>(`/api/v1/attempts/${id}`, { signal });
export const retake = (assessmentId: string) => apiFetch<AttemptDto>(`/api/v1/assessments/${assessmentId}/attempts`, { method: "POST" });
export const saveAnswer = (attemptId: string, position: number, response: unknown) => apiFetch<ServedItemDto>(`/api/v1/attempts/${attemptId}/answers/${position}`, { method: "PUT", json: { response } });
export const submitAttempt = (id: string) => apiFetch<AttemptDto>(`/api/v1/attempts/${id}/submit`, { method: "POST" });
export const abandonAttempt = (id: string) => apiFetch<AttemptDto>(`/api/v1/attempts/${id}/abandon`, { method: "POST" });
export const flagQuestion = (id: string, reason: "incorrect" | "unclear" | "not_in_materials" | "other") => apiFetch<{ questionId: string; status: "retired"; excludedEvidence: number }>(`/api/v1/questions/${id}/flag`, { method: "POST", json: { reason } });

/** "7 of 9 answered correctly, 2 skipped": skipped questions are never counted as wrong. */
export function summaryText(s: { answered: number; correct: number; partial: number; skipped: number; ungraded: number }): string {
  if (s.answered === 0) return s.skipped ? `No questions answered, ${s.skipped} skipped. Nothing was recorded.` : "Nothing was recorded.";
  const parts = [`${s.correct} of ${s.answered} answered correctly`];
  if (s.partial) parts.push(`${s.partial} partly correct`);
  if (s.skipped) parts.push(`${s.skipped} skipped`);
  if (s.ungraded) parts.push(`${s.ungraded} not counted`);
  return parts.join(", ");
}
