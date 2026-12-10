"use client";

import type { LearningPathResponse } from "@/src/contracts/recommendations-api";
import { STATE_LABEL } from "@/src/contracts/learning/learner-state";
import { StateGlyph } from "@/components/recallmap/shared";
import { STATE_META } from "@/lib/recallmap/state";
import type { UnderstandingState } from "@/lib/recallmap/types";

/** Stored states use underscores; the shared UI types use hyphens. Mapped here, at the edge. */
const ui = (s: LearningPathResponse["steps"][number]["state"]): UnderstandingState => s.replace("_", "-") as UnderstandingState;

/** The order to study concepts in. State is shown by a shape, a colour and its word (never by colour alone); "Next" marks where to go now. */
export default function LearningPath({ steps }: { steps: LearningPathResponse["steps"] }) {
  if (!steps.length) return <p className="text-sm text-ink-2">There are no confirmed concepts to order yet.</p>;
  const names = new Map(steps.map((s) => [s.conceptId, s.name]));
  return (
    <ol className="flex flex-col gap-2" aria-label="Learning path">
      {steps.map((s, i) => (
        <li key={s.conceptId} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border px-3 py-2 ${s.isNext ? "border-brand bg-brand-soft" : "border-line bg-card"}`}>
          <span className="w-6 shrink-0 font-ui text-sm font-semibold text-ink-3">{i + 1}.</span>
          <span className="min-w-0 flex-1 font-ui text-sm font-semibold text-ink">{s.name}</span>
          {s.isNext && <span className="rounded-full bg-brand px-2.5 py-0.5 font-ui text-[12px] font-bold text-white">Next</span>}
          {s.inGoal && <span className="font-ui text-[12px] font-semibold text-ink-3">In your goal</span>}
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-ui text-[12px] font-semibold ${STATE_META[ui(s.state)].chip}`}>
            <StateGlyph state={ui(s.state)} size={10} />
            {STATE_LABEL[s.state]}
          </span>
          {s.prerequisites.length > 0 && <span className="w-full pl-9 text-[12.5px] text-ink-3">Builds on {s.prerequisites.map((p) => names.get(p) ?? "an earlier concept").join(", ")}</span>}
        </li>
      ))}
    </ol>
  );
}
