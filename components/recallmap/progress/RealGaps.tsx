"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary } from "@/components/recallmap/styles";
import { useLibrary } from "@/lib/recallmap/library-store";
import { getSubjectState } from "@/lib/recallmap/learner-state-api";
import { ROUTES } from "@/src/contracts/learning/routes";
import { adaptConcepts, answersText, type ConceptRow } from "./adapter";
import ConceptStateDrawer from "./ConceptStateDrawer";
import DraftPolicyBanner from "./DraftPolicyBanner";
import StateBadge from "./StateBadge";
import SubjectPicker from "./SubjectPicker";
import { useLoaded } from "./useLearnerState";

const header = <PageHeader title="Knowledge Gaps" description="A suspected gap is a suspicion from your answers, not a verdict." />;

function Card({ c, onOpen }: { c: ConceptRow; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} aria-haspopup="dialog" className="rm-lift flex h-full w-full cursor-pointer flex-col gap-2 rounded-2xl border border-line bg-card p-4 text-left">
        <span className="font-ui text-[16px] font-bold text-ink">{c.name}</span>
        <StateBadge state={c.state} needsReview={c.needsReview} mixed={c.mixed} />
        <span className="text-[14px] text-ink-2">{c.explanation[0]}</span>
        <span className="text-[13px] text-ink-3">{answersText(c.answers)}</span>
      </button>
    </li>
  );
}

/** Real Gaps: suspected gaps and partial concepts, with their evidence. Concepts that are not assessed are never listed as gaps. */
export default function RealGaps() {
  const { subjects, loadState } = useLibrary();
  const params = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const requested = params?.get("subject") ?? null;
  const subjectId = [picked, requested].find((x) => x && subjects.some((s) => s.id === x)) ?? subjects[0]?.id ?? null;
  const r = useLoaded(subjectId, (signal) => getSubjectState(subjectId!, signal));

  if (loadState === "loading") return <div>{header}<p className="text-ink-2">Loading…</p></div>;
  if (!subjectId) return <div>{header}<EmptyState icon={TriangleAlert} title="No subjects yet" body="Gaps can only appear from answers to questions about your own material." action={<Link href={ROUTES.library} className={btnPrimary}>Open the library</Link>} /></div>;
  if (r.status === "loading") return <div>{header}<SubjectPicker subjects={subjects} value={subjectId} onChange={setPicked} /><p className="text-ink-2">Loading…</p></div>;
  if (r.status === "error") return <div>{header}<p role="alert" className="text-ink-2">{r.message} <button type="button" onClick={r.reload} className="font-semibold text-brand-text underline-offset-2 hover:underline">Try again</button></p></div>;

  const rows = adaptConcepts(r.data.concepts);
  const gaps = rows.filter((c) => c.state === "suspected_gap");
  const partial = rows.filter((c) => c.state === "partial");
  const notAssessed = rows.filter((c) => c.state === "not_assessed").length;
  return (
    <div>
      {header}
      <SubjectPicker subjects={subjects} value={subjectId} onChange={setPicked} />
      <DraftPolicyBanner draft={r.data.policy.status === "draft"} stale={r.data.stale} />
      {gaps.length === 0 && partial.length === 0 ? (
        <EmptyState icon={TriangleAlert} title="No suspected gaps" body="Gaps appear only from answers to questions. Concepts you have not been asked about are never counted as gaps." action={<Link href={`${ROUTES.practice}?subject=${subjectId}`} className={btnPrimary}>Take a check in Practice</Link>} />
      ) : (
        <div className="space-y-8">
          {gaps.length > 0 && <section aria-label="Suspected gaps"><h2 className="mb-3 font-ui text-lg font-bold text-ink">Suspected gaps</h2><ul className="grid gap-3 sm:grid-cols-2">{gaps.map((c) => <Card key={c.id} c={c} onOpen={() => setOpen({ id: c.id, name: c.name })} />)}</ul></section>}
          {partial.length > 0 && <section aria-label="Partial understanding"><h2 className="mb-3 font-ui text-lg font-bold text-ink">Partial understanding</h2><ul className="grid gap-3 sm:grid-cols-2">{partial.map((c) => <Card key={c.id} c={c} onOpen={() => setOpen({ id: c.id, name: c.name })} />)}</ul></section>}
        </div>
      )}
      <p className="mt-6 text-[14px] text-ink-3">{notAssessed} concept{notAssessed === 1 ? " is" : "s are"} not yet assessed and not counted as gaps.</p>
      {open && <ConceptStateDrawer conceptId={open.id} subjectId={subjectId} name={open.name} onClose={() => setOpen(null)} />}
    </div>
  );
}
