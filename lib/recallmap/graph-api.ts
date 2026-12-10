"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConceptDto, EdgeDto, EvidenceItemDto, GraphDto, RunDto } from "@/src/contracts/graph";
import { apiFetch, ApiError } from "./api";

export type Done<T = void> = { ok: true; value: T } | { ok: false; message: string };
const ACTIVE = new Set(["queued", "running"]);
const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Please try again.");

/**
 * One subject's knowledge graph, straight from the server. Every change is a request followed by a fresh read, so the screen
 * never shows something the server did not accept. While a run is queued or running it polls, then stops.
 */
export function useSubjectGraph(subjectId: string) {
  const [graph, setGraph] = useState<GraphDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const g = await apiFetch<GraphDto>(`/api/v1/subjects/${subjectId}/graph`);
      if (mine !== seq.current) return;
      setGraph(g);
      setError(null);
    } catch (e) {
      if (mine === seq.current) setError(message(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the subject changes, then load it
    setGraph(null);
    setLoading(true);
    void refresh();
  }, [refresh]);

  const running = !!graph && (ACTIVE.has(graph.runs[0]?.status ?? "") || graph.ai.activeRunId !== null);
  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
      if (Date.now() - started > 10 * 60_000) clearInterval(t);
    }, 2000);
    return () => clearInterval(t);
  }, [running, refresh]);

  const act = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<Done<T>> => {
      try {
        const value = await fn();
        await refresh();
        return { ok: true, value };
      } catch (e) {
        await refresh();
        return { ok: false, message: message(e) };
      }
    },
    [refresh],
  );

  const api = useMemo(() => {
    const post = <T,>(path: string, json: unknown) => apiFetch<T>(path, { method: "POST", json });
    return {
      extract: () => act(() => post<RunDto>(`/api/v1/subjects/${subjectId}/extractions`, {})),
      continueRun: (runId: string) => act(() => post<RunDto>(`/api/v1/extractions/${runId}/continue`, {})),
      createConcept: (name: string, summary: string) => act(() => post<ConceptDto>(`/api/v1/subjects/${subjectId}/concepts`, { name, summary })),
      updateConcept: (id: string, patch: { name?: string; summary?: string; topic?: string | null }) => act(() => apiFetch<ConceptDto>(`/api/v1/concepts/${id}`, { method: "PATCH", json: patch })),
      reviewConcept: (id: string, action: "confirm" | "reject" | "restore") => act(() => post<ConceptDto>(`/api/v1/concepts/${id}/review`, { action })),
      deleteConcept: (id: string) => act(() => apiFetch<void>(`/api/v1/concepts/${id}`, { method: "DELETE" })),
      merge: (id: string, intoId: string) => act(() => post<ConceptDto>(`/api/v1/concepts/${id}/merge`, { intoId })),
      createEdge: (fromId: string, toId: string, relation: "prerequisite" | "related") => act(() => post<EdgeDto>(`/api/v1/subjects/${subjectId}/edges`, { fromId, toId, relation })),
      reviewEdge: (id: string, action: "confirm" | "reject" | "restore") => act(() => post<EdgeDto>(`/api/v1/edges/${id}/review`, { action })),
      deleteEdge: (id: string) => act(() => apiFetch<void>(`/api/v1/edges/${id}`, { method: "DELETE" })),
      bulk: (action: "confirm" | "reject", conceptIds: string[], edgeIds: string[]) =>
        act(() => post<{ concepts: number; edges: number; skipped: Array<{ id: string; reason: string }> }>(`/api/v1/subjects/${subjectId}/review`, { action, conceptIds, edgeIds })),
      resolveSuggestion: (id: string, action: "accept" | "dismiss") => act(() => post<{ merged: boolean }>(`/api/v1/merge-suggestions/${id}`, { action })),
      clearRemoved: (conceptId: string) => act(() => apiFetch<{ removed: number }>(`/api/v1/evidence?conceptId=${conceptId}`, { method: "DELETE" })),
      /** Reading evidence does not change anything, so it does not refresh the graph. */
      loadEvidence: async (target: { conceptId?: string; edgeId?: string }): Promise<Done<EvidenceItemDto[]>> => {
        try {
          const q = target.conceptId ? `conceptId=${target.conceptId}` : `edgeId=${target.edgeId}`;
          return { ok: true, value: (await apiFetch<{ evidence: EvidenceItemDto[] }>(`/api/v1/evidence?${q}`)).evidence };
        } catch (e) {
          return { ok: false, message: message(e) };
        }
      },
      /** Forget the positions the learner dragged to, so the automatic layout applies again. */
      resetPositions: (ids: string[]) => act(async () => { for (const id of ids) await apiFetch(`/api/v1/concepts/${id}`, { method: "PATCH", json: { posX: null, posY: null } }); }),
      /** Saving where the learner dropped a concept: shown immediately, saved quietly, undone by a re-read if it fails. */
      move: async (id: string, x: number, y: number) => {
        setGraph((g) => (g ? { ...g, concepts: g.concepts.map((c) => (c.id === id ? { ...c, posX: x, posY: y } : c)) } : g));
        try {
          await apiFetch(`/api/v1/concepts/${id}`, { method: "PATCH", json: { posX: x, posY: y } });
        } catch {
          await refresh();
        }
      },
    };
  }, [act, subjectId, refresh]);

  return { graph, loading, error, refresh, ...api };
}
export type SubjectGraph = ReturnType<typeof useSubjectGraph>;
