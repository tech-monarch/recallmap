import type { CompanionOverviewDto, ConversationDetailDto, ConversationDto, Intent, SendResultDto } from "@/src/contracts/companion";
import { apiFetch } from "./api";

/** Client for the companion API. Every call is same-origin and authenticated by the session cookie; ids in the path are checked by the server. */
export const getOverview = (subjectId: string, signal?: AbortSignal) => apiFetch<CompanionOverviewDto>(`/api/v1/subjects/${subjectId}/companion`, { signal });
export const createConversation = (subjectId: string, focusConceptId?: string) => apiFetch<ConversationDto>(`/api/v1/subjects/${subjectId}/companion`, { method: "POST", json: focusConceptId ? { focusConceptId } : {} });
export const getConversation = (id: string, signal?: AbortSignal) => apiFetch<ConversationDetailDto>(`/api/v1/conversations/${id}`, { signal });
export const deleteConversation = (id: string) => apiFetch<void>(`/api/v1/conversations/${id}`, { method: "DELETE" });
export const sendMessage = (id: string, m: { text?: string; intent?: Intent; materialId?: string }) => apiFetch<SendResultDto>(`/api/v1/conversations/${id}/messages`, { method: "POST", json: m });
export const retryMessage = (id: string, messageId: string) => apiFetch<SendResultDto>(`/api/v1/conversations/${id}/messages/${messageId}/retry`, { method: "POST" });

/** What to tell the learner when the companion could not answer. Never shows a server message or a stack. */
export function failureText(code: string | null): string {
  switch (code) {
    case "ai_unavailable":
      return "The companion's AI service is not available right now. Your question is saved, and your materials and progress are unaffected.";
    case "forbidden":
      return "An AI service has not been approved for your materials, so the companion cannot use one. Your question is saved.";
    case "processing_failed":
      return "The companion could not put a reply together this time. Your question is saved.";
    default:
      return "Something went wrong while the companion was answering. Your question is saved.";
  }
}
