"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TrendingUp } from "lucide-react";
import { EmptyState, PageHeader, SegBar } from "@/components/recallmap/shared";
import { btnPrimary } from "@/components/recallmap/styles";
import { useLibrary } from "@/lib/recallmap/library-store";
import { getSubjectState } from "@/lib/recallmap/learner-state-api";
import { ROUTES } from "@/src/contracts/learning/routes";
import { STATE_LABEL } from "@/src/contracts/learning/learner-state";
import type { KnowledgeState } from "@/src/contracts/learning/common";
import { adaptConcepts, answersText, countsOf } from "./adapter";
import ConceptStateDrawer from "./ConceptStateDrawer";
import DraftPolicyBanner from "./DraftPolicyBanner";
import StateBadge from "./StateBadge";
import SubjectPicker from "./SubjectPicker";
import { useLoaded } from "./useLearnerState";

const ORDER: KnowledgeState[] = ["demonstrated", "partial", "suspected_gap", "not_assessed"];
const header = <PageHeader title="My Progress" description="What your answers show. Study time is not counted." />;

/** Real Progress for a signed-in learner: one entry per confirmed concept, straight from the server's states. */
export default function RealProgress() {
  const { subjects, loadState } = useLibrary();
  const params = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<KnowledgeState | null>(null);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const requested = params?.get("subject") ?? null;
  const subjectId = [picked, requested].find((x) => x && subjects.some((s) => s.id === x)) ?? subjects[0]?.id ?? null;
  const r = useLoaded(subjectId, (signal) => getSubjectState(subjectId!, signal));

  if (loadState === "loading") return <div>{header}<p className="text-ink-2">Loading…</p></div>;
  if (!subjectId) return <div>{header}<EmptyState icon={TrendingUp} title="No subjects yet" body="Add a subject and some material, confirm its concepts, and your progress will appear here." action={<Link href={ROUTES.library} className={btnPrimary}>Open the library</Link>} /></div>;
  if (r.status === "loading") return <div>{header}<SubjectPicker subjects={subjects} value={subjectId} onChange={setPicked} /><p className="text-ink-2">Loading…</p></div>;
  if (r.status === "error") return <div>{header}<p role="alert" className="text-ink-2">{r.message} <button type="button" onClick={r.reload} className="font-semibold text-brand-text underline-offset-2 hover:underline">Try again</button></p></div>;

  const { summary, concepts, policy, stale } = r.data;
  const rows = adaptConcepts(concepts);
  const answered = rows.some((c) => c.answers > 0);
  const shown = rows.filter((c) => !filter || c.state === filter);
  const counts = countsOf(summary);
  return (
    <div>
      {header}
      <SubjectPicker subjects={subjects} value={subjectId} onChange={(id) => { setPicked(id); setFilter(null); }} />
      <DraftPolicyBanner draft={policy.status === "draft"} stale={stale} />
      {summary.totalConcepts === 0 ? (
        <EmptyState icon={TrendingUp} title="No confirmed concepts yet" body="Progress is shown for concepts you have confirmed on your map." action={<Link href={ROUTES.map} className={btnPrimary}>Open the map</Link>} />
      ) : (
        <>
          <section aria-label="Summary" className="mb-6 rounded-[24px] border border-line bg-card p-5">
            <SegBar counts={counts} total={summary.totalConcepts} name="Concepts" />
            <ul className="mt-4 flex flex-wrap gap-2" aria-label="Filter by state">
              {ORDER.map((s) => {
                const n = s === "demonstrated" ? summary.demonstrated : s === "partial" ? summary.partial : s === "suspected_gap" ? summary.suspectedGap : summary.notAssessed;
                return (
                  <li key={s}>
                    <button type="button" aria-pressed={filter === s} onClick={() => setFilter((f) => (f === s ? null : s))} className={`cursor-pointer rounded-full border px-3.5 py-1.5 font-ui text-sm font-semibold ${filter === s ? "border-brand bg-brand-soft text-brand-text" : "border-line-strong bg-card text-ink-2 hover:border-brand"}`}>
                      {STATE_LABEL[s]}: {n}
                    </button>
                  </li>
                );
              })}
            </ul>
            {summary.earlyEvidence > 0 && <p className="mt-3 text-[14px] text-ink-2">{summary.earlyEvidence} not-assessed concept{summary.earlyEvidence === 1 ? " has" : "s have"} early evidence: answers are recorded, but not enough to classify yet.</p>}
            {summary.needsReview > 0 && <p className="mt-1 text-[14px] text-ink-2">{summary.needsReview} concept{summary.needsReview === 1 ? " is" : "s are"} due for review.</p>}
          </section>
          {!answered && (
            <p className="mb-5 rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-3 text-ink-2">No answers recorded yet: take a check in <Link href={`${ROUTES.practice}?subject=${subjectId}`} className="font-semibold text-brand-text underline-offset-2 hover:underline">Practice</Link>. Not assessed means nothing has been checked yet.</p>
          )}
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Concepts">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setOpen({ id: c.id, name: c.name })} aria-haspopup="dialog" className="rm-lift flex h-full w-full cursor-pointer flex-col gap-2 rounded-2xl border border-line bg-card p-4 text-left">
                  <span className="font-ui text-[16px] font-bold text-ink">{c.name}</span>
                  <StateBadge state={c.state} needsReview={c.needsReview} mixed={c.mixed} earlyAnswers={c.answers} />
                  <span className="text-[13px] text-ink-3">{answersText(c.answers)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open && <ConceptStateDrawer conceptId={open.id} subjectId={subjectId} name={open.name} onClose={() => setOpen(null)} />}
    </div>
  );
}
