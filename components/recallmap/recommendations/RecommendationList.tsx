"use client";

import Link from "next/link";
import type { RecommendationsResponse } from "@/src/contracts/recommendations-api";
import { ROUTES } from "@/src/contracts/learning/routes";
import { panel } from "@/components/recallmap/styles";
import RecommendationCard, { type DismissReason } from "./RecommendationCard";
import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import { useRecommendations } from "./useRecommendations";

/** Presentational: what to show for each situation. Tested without a network. */
export function RecommendationListView({ data, busyId, onFollow, onDismiss }: { data: RecommendationsResponse; busyId: string | null; onFollow: (r: RecommendationDto) => void | Promise<void>; onDismiss: (r: RecommendationDto, reason: DismissReason) => void | Promise<void> }) {
  const noConcepts = data.basis === "no_evidence" && data.items.length === 0;
  return (
    <section aria-label="Suggested next steps">
      {data.message && (
        <p role="status" className="mb-3 text-sm text-ink-2">
          {data.message}
        </p>
      )}
      {data.items.length > 0 && (
        <>
          {data.basis === "no_evidence" && <p className="mb-3 text-base text-ink-2">You haven&apos;t answered anything in this subject yet. These are good places to start.</p>}
          <ul className="flex flex-col gap-3">
            {data.items.map((r) => (
              <RecommendationCard key={r.id} rec={r} busy={busyId === r.id} onFollow={onFollow} onDismiss={onDismiss} />
            ))}
          </ul>
        </>
      )}
      {data.items.length === 0 && noConcepts && (
        <div className={`${panel} p-4`}>
          <p className="text-base text-ink-2">
            Once you confirm some concepts in your <Link className="font-semibold text-brand-text underline-offset-4 hover:underline" href={ROUTES.map}>Knowledge Map</Link>, suggestions will appear here.
          </p>
        </div>
      )}
      {data.items.length === 0 && data.basis === "nothing_needed" && !data.message && <p className="text-base text-ink-2">Nothing needs attention right now.</p>}
    </section>
  );
}

export default function RecommendationList({ subjectId, navigate }: { subjectId: string; navigate?: (href: string) => void }) {
  const { state, busyId, follow, dismiss } = useRecommendations(subjectId, navigate);
  if (state.status === "loading") return <p role="status" className="text-sm text-ink-3">Looking at where you are…</p>;
  if (state.status === "error") return <p role="alert" className="text-sm text-ink-2">{state.message}</p>;
  return <RecommendationListView data={state.data} busyId={busyId} onFollow={follow} onDismiss={dismiss} />;
}
