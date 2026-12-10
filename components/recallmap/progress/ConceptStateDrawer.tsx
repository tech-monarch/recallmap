"use client";

import Link from "next/link";
import { Drawer } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary } from "@/components/recallmap/styles";
import { getConceptLearnerState } from "@/lib/recallmap/learner-state-api";
import { links } from "@/src/contracts/learning/routes";
import { displayLabel, STATE_LABEL } from "@/src/contracts/learning/learner-state";
import { REASON_TEXT, answersText, shortDate } from "./adapter";
import DraftPolicyBanner from "./DraftPolicyBanner";
import StateBadge from "./StateBadge";
import { useLoaded } from "./useLearnerState";
import WhyThisState from "./WhyThisState";

/** One concept in detail: its state, why, the answers in the window, observed patterns, and the history of its state. */
export default function ConceptStateDrawer({ conceptId, subjectId, name, onClose }: { conceptId: string; subjectId: string; name: string; onClose: () => void }) {
  const r = useLoaded(conceptId, (signal) => getConceptLearnerState(conceptId, signal));
  return (
    <Drawer title={name} subtitle="What your answers show" onClose={onClose}>
      {r.status === "loading" && <p className="text-ink-2">Loading…</p>}
      {r.status === "error" && <p role="alert" className="text-ink-2">{r.message} <button type="button" onClick={r.reload} className="font-semibold text-brand-text underline-offset-2 hover:underline">Try again</button></p>}
      {r.status === "ready" && (() => {
        const { state, evidence, patterns, transitions, policy } = r.data;
        const l = displayLabel(state.state, state.revision?.status ?? null, state.flags.conflictingEvidence);
        return (
          <>
            <DraftPolicyBanner draft={policy.status === "draft"} />
            <div className="flex flex-wrap items-center gap-2"><StateBadge state={state.state} needsReview={l.needsReview} mixed={l.mixedResults} earlyAnswers={state.observedAnswers} /></div>
            <p className="text-ink-2">{answersText(state.observedAnswers)} on record.</p>
            <WhyThisState lines={state.explanation} evidence={evidence} defaultOpen />
            {patterns.length > 0 && (
              <div>
                <h4 className="mb-2 font-bold">Patterns observed</h4>
                <ul className="space-y-2 text-ink-2">{patterns.map((p) => <li key={p.id}>{p.text}{p.status === "resolved" ? " You have since answered it correctly." : ""}</li>)}</ul>
                <p className="mt-1.5 text-[13px] text-ink-3">A pattern is something noticed in your answers. It does not change your state.</p>
              </div>
            )}
            <div>
              <h4 className="mb-2 font-bold">How this changed</h4>
              {transitions.length === 0 ? <p className="text-ink-2">No change yet.</p> : (
                <ul className="space-y-1.5 text-ink-2">{transitions.slice(0, 8).map((t) => <li key={t.id}>{shortDate(t.at)}: {t.from ? STATE_LABEL[t.from] : "First recorded"} to {STATE_LABEL[t.to]}. {REASON_TEXT[t.reason]}.</li>)}</ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link href={links.takeAssessment(subjectId, [conceptId], "check")} className={btnPrimary}>Take a check</Link>
              <Link href={links.askCompanion(subjectId, conceptId)} className={btnSecondary}>Ask the companion</Link>
              <Link href={links.concept(conceptId)} className={btnSecondary}>Open in map</Link>
            </div>
          </>
        );
      })()}
    </Drawer>
  );
}
