"use client";

import { useCallback, useEffect, useState } from "react";
import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import type { RecommendationsResponse } from "@/src/contracts/recommendations-api";
import { acceptRecommendation, dismissRecommendation, getRecommendations } from "@/lib/recallmap/recommendations-api";
import type { DismissReason } from "./RecommendationCard";

export type RecState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: RecommendationsResponse };

/** Loads a subject's suggestions and offers follow and dismiss. A failed accept never blocks the learner from going where the link leads. */
export function useRecommendations(subjectId: string | null, navigate: (href: string) => void = (h) => window.location.assign(h)) {
  const [state, setState] = useState<RecState>({ status: "loading" });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!subjectId) return;
    const ac = new AbortController();
    getRecommendations(subjectId, ac.signal)
      .then((data) => setState({ status: "ready", data }))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState({ status: "error", message: err instanceof Error ? err.message : "Something went wrong. Please try again." });
      });
    return () => ac.abort();
  }, [subjectId, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const follow = useCallback(
    async (rec: RecommendationDto) => {
      setBusyId(rec.id);
      try {
        if (rec.status === "offered") await acceptRecommendation(rec.id);
      } catch {
        /* the link still works; the suggestion will be refreshed on the next visit */
      } finally {
        navigate(rec.action.href);
      }
    },
    [navigate],
  );
  const dismiss = useCallback(
    async (rec: RecommendationDto, reason: DismissReason) => {
      setBusyId(rec.id);
      try {
        await dismissRecommendation(rec.id, reason);
      } catch {
        /* a stale suggestion (409) simply disappears on reload */
      } finally {
        setBusyId(null);
        reload();
      }
    },
    [reload],
  );
  return { state, busyId, follow, dismiss, reload };
}
