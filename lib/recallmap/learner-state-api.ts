import type { ConceptStateResponse, HistoryResponse, MisconceptionsResponse, SubjectStateResponse } from "@/src/contracts/learner-intelligence";
import { apiFetch } from "./api";

/** Client for the B7 learner-state API. Same-origin, authenticated by the session cookie; ids in the path are checked by the server. Read only: no call writes a state. */
export const getSubjectState = (subjectId: string, signal?: AbortSignal) => apiFetch<SubjectStateResponse>(`/api/v1/subjects/${subjectId}/learner-state`, { signal });
export const getConceptLearnerState = (conceptId: string, signal?: AbortSignal) => apiFetch<ConceptStateResponse>(`/api/v1/concepts/${conceptId}/learner-state`, { signal });
export const getStateHistory = (subjectId: string, o: { limit?: number; cursor?: string | null } = {}, signal?: AbortSignal) => {
  const q = new URLSearchParams();
  if (o.limit) q.set("limit", String(o.limit));
  if (o.cursor) q.set("cursor", o.cursor);
  const qs = q.toString();
  return apiFetch<HistoryResponse>(`/api/v1/subjects/${subjectId}/learner-state/history${qs ? `?${qs}` : ""}`, { signal });
};
export const getMisconceptions = (subjectId: string, signal?: AbortSignal) => apiFetch<MisconceptionsResponse>(`/api/v1/subjects/${subjectId}/learner-state/misconceptions`, { signal });
