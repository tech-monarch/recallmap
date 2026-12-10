"use client";

import Link from "next/link";
import { getSubjectState } from "@/lib/recallmap/learner-state-api";
import { ROUTES } from "@/src/contracts/learning/routes";
import { useLoaded } from "./useLearnerState";

/**
 * Dashboard widget (delivered by B7, placed by the integration owner): the four state counts for one subject and a link to Progress.
 * For a signed-in learner only; it shows nothing at all while loading or on error, so it can never get in the way of the dashboard.
 */
export default function ProgressWidget({ subjectId, subjectName }: { subjectId: string; subjectName?: string }) {
  const r = useLoaded(subjectId, (signal) => getSubjectState(subjectId, signal));
  if (r.status !== "ready" || r.data.summary.totalConcepts === 0) return null;
  const s = r.data.summary;
  return (
    <section aria-label="Progress" className="rounded-[24px] border border-line bg-card p-5">
      <h3 className="font-ui text-[16px] font-bold text-ink">Progress{subjectName ? `: ${subjectName}` : ""}</h3>
      <ul className="mt-3 grid grid-cols-2 gap-2 text-[14px] text-ink-2">
        <li><span className="font-ui text-xl font-bold text-ink">{s.demonstrated}</span> Demonstrated</li>
        <li><span className="font-ui text-xl font-bold text-ink">{s.partial}</span> Partial</li>
        <li><span className="font-ui text-xl font-bold text-ink">{s.suspectedGap}</span> Suspected gap</li>
        <li><span className="font-ui text-xl font-bold text-ink">{s.notAssessed}</span> Not assessed</li>
      </ul>
      {s.needsReview > 0 && <p className="mt-3 text-[14px] text-ink-2">{s.needsReview} due for review.</p>}
      <Link href={`${ROUTES.progress}?subject=${subjectId}`} className="mt-3 inline-block font-ui text-sm font-semibold text-brand-text underline-offset-4 hover:underline">See your progress</Link>
    </section>
  );
}
