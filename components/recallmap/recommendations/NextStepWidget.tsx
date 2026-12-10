"use client";

import Link from "next/link";
import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import type { RecommendationsResponse } from "@/src/contracts/recommendations-api";
import { btnPrimary, cardTitle, eyebrow, panel } from "@/components/recallmap/styles";
import { useRecommendations } from "./useRecommendations";

/** Presentational part: the top suggestion and one link. */
export function NextStepView({ data, onFollow, moreHref }: { data: RecommendationsResponse | null; onFollow: (r: RecommendationDto) => void | Promise<void>; moreHref?: string }) {
  const top = data?.items[0];
  return (
    <section className={`${panel} p-4`} aria-label="Your next step">
      <p className={eyebrow}>Your next step</p>
      {top ? (
        <>
          <h3 className={`${cardTitle} mt-1`}>{top.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">{top.explanation.text}</p>
          <a
            href={top.action.href}
            className={`${btnPrimary} mt-3`}
            onClick={(e) => {
              e.preventDefault();
              void onFollow(top);
            }}
          >
            {top.action.label}
          </a>
        </>
      ) : (
        <p className="mt-1 text-sm text-ink-2">{data?.message ?? "Nothing needs attention right now."}</p>
      )}
      {moreHref && (
        <p className="mt-3">
          <Link className="font-ui text-sm font-semibold text-brand-text underline-offset-4 hover:underline" href={moreHref}>
            See all suggestions
          </Link>
        </p>
      )}
    </section>
  );
}

/** For the dashboard (placed by the integration owner): the single best next step for one subject. */
export default function NextStepWidget({ subjectId, moreHref, navigate }: { subjectId: string; moreHref?: string; navigate?: (href: string) => void }) {
  const { state, follow } = useRecommendations(subjectId, navigate);
  if (state.status === "loading") return <section className={`${panel} p-4`} aria-label="Your next step"><p role="status" className="text-sm text-ink-3">Looking at where you are…</p></section>;
  if (state.status === "error") return <section className={`${panel} p-4`} aria-label="Your next step"><p role="alert" className="text-sm text-ink-2">{state.message}</p></section>;
  return <NextStepView data={state.data} onFollow={follow} moreHref={moreHref} />;
}
