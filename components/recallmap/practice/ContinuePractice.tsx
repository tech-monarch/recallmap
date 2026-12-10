"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { AssessmentDto } from "@/src/contracts/assessment";
import { getHistory } from "@/lib/recallmap/assessment-api";
import { btnPrimary, cardTitle, panel } from "@/components/recallmap/styles";

/**
 * A dashboard widget (placed by the integration owner): the learner's unfinished attempt in a subject, or nothing. It renders nothing
 * when there is nothing to continue or the request fails, so it can never get in the way of the dashboard.
 */
export default function ContinuePractice({ subjectId }: { subjectId: string }) {
  const [open, setOpen] = useState<{ title: string; attemptId: string } | null>(null);
  useEffect(() => {
    const c = new AbortController();
    getHistory(subjectId, c.signal)
      .then((h) => {
        const hit = h.items.flatMap((a: AssessmentDto) => a.attempts.filter((t) => t.status === "in_progress").map((t) => ({ title: a.title, attemptId: t.id })))[0];
        setOpen(hit ?? null);
      })
      .catch(() => setOpen(null));
    return () => c.abort();
  }, [subjectId]);
  if (!open) return null;
  return (
    <section aria-label="Continue practice" className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
      <div><h3 className={cardTitle}>Continue where you left off</h3><p className="text-sm text-ink-2">{open.title}</p></div>
      <Link href={`/dashboard/practice/attempt/${open.attemptId}`} className={btnPrimary}>Continue</Link>
    </section>
  );
}
