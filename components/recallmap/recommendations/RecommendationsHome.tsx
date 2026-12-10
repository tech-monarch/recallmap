"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Compass } from "lucide-react";
import { useLibrary } from "@/lib/recallmap/library-store";
import { EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary, panel, select } from "@/components/recallmap/styles";
import RecommendationsPanel from "./RecommendationsPanel";

/**
 * The Next Steps page (placed by the integration owner; B8 delivered the panel but no page). It adds only subject selection and the
 * signed-out / empty states, in the same pattern as the Review page. All content comes from B8's endpoints through the panel.
 */
export default function RecommendationsHome() {
  const { subjects, loadState, isDemo } = useLibrary();
  const params = useSearchParams();
  const [subjectId, setSubjectId] = useState<string | null>(params.get("subject"));
  const active = subjects.find((s) => s.id === subjectId) ?? subjects[0] ?? null;

  if (isDemo) return <EmptyState icon={Compass} title="Sign in for next steps" body="Suggestions come from your own answers, so they need your account." />;
  if (loadState === "loading") return <p role="status" className="text-base text-ink-2">Loading…</p>;
  if (!active) {
    return <EmptyState icon={Compass} title="Add a subject to start" body="Suggestions belong to a subject. Create one in My Library, then answer some questions in Practice." action={<Link href="/dashboard/library" className={btnPrimary}>Go to My Library</Link>} />;
  }
  return (
    <div className="space-y-5">
      <PageHeader title="Next Steps" description="Suggestions based on what your answers show, each with the reason behind it. Anything you have not been asked about is simply not assessed yet." />
      <div className={`${panel} p-4`}>
        <label className="block font-ui text-sm font-semibold text-ink-2" htmlFor="next-steps-subject">Subject</label>
        <select id="next-steps-subject" value={active.id} onChange={(e) => setSubjectId(e.target.value)} className={`${select} mt-1.5 w-full`}>
          {subjects.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
        </select>
      </div>
      <RecommendationsPanel key={active.id} subjectId={active.id} />
    </div>
  );
}
