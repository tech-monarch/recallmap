"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { links } from "@/src/contracts/learning";
import { getReviewOverview } from "@/lib/recallmap/retention-api";
import { panel } from "@/components/recallmap/styles";
import { countWording } from "./wording";

/** Dashboard card for a signed-in learner: how many concepts are ready to refresh, and a link. Shows nothing when there is nothing to say or the call fails. */
export default function ReviewDueWidget({ subjectId }: { subjectId: string }) {
  const [state, setState] = useState<{ id: string; due: number; scheduled: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    getReviewOverview(subjectId).then((o) => { if (!cancelled) setState({ id: subjectId, due: o.counts.due, scheduled: o.counts.scheduled }); }).catch(() => {});
    return () => { cancelled = true; };
  }, [subjectId]);
  if (!state || state.id !== subjectId || state.scheduled === 0) return null;
  return (
    <Link href={links.review(subjectId)} className={`${panel} flex items-center gap-3 p-4 transition-colors hover:border-brand`} aria-label={state.due > 0 ? `${countWording(state.due)}. Open Review.` : "Nothing to refresh right now. Open Review."}>
      <RefreshCw aria-hidden className="h-5 w-5 shrink-0 text-brand-text" />
      <span className="min-w-0">
        <span className="block font-ui text-[15px] font-semibold text-ink">{state.due > 0 ? countWording(state.due) : "Nothing to refresh right now"}</span>
        <span className="text-sm text-ink-2">{state.due > 0 ? "A short review keeps it with you." : "Your next review is already scheduled."}</span>
      </span>
    </Link>
  );
}
