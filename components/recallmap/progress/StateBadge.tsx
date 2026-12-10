import type { KnowledgeState } from "@/src/contracts/learning/common";
import { STATE_LABEL } from "@/src/contracts/learning/learner-state";

/**
 * The state of a concept as text AND shape (never colour alone). A suspected gap is calm, not alarming: it is a suspicion and the
 * word says so. "Needs review", "Mixed results" and "Early evidence" are separate badges, because they are hints, not states.
 */
const CHIP: Record<KnowledgeState, { cls: string; fill: string }> = {
  demonstrated: { cls: "border-ok-line bg-ok-soft text-ok-ink", fill: "var(--ok)" },
  partial: { cls: "border-amber-line bg-amber-soft text-amber-ink", fill: "var(--amber)" },
  suspected_gap: { cls: "border-brand-line bg-brand-soft text-brand-text", fill: "var(--brand)" },
  not_assessed: { cls: "border-idle-line bg-idle-soft text-ink-2", fill: "var(--idle)" },
};

function Glyph({ state, size = 10 }: { state: KnowledgeState; size?: number }) {
  const c = CHIP[state].fill;
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden className="shrink-0">
      {state === "demonstrated" && <circle cx="6" cy="6" r="5" fill={c} />}
      {state === "partial" && <rect x="1" y="1" width="10" height="10" rx="3" fill={c} />}
      {state === "suspected_gap" && <rect x="2" y="2" width="8" height="8" rx="1.5" fill={c} transform="rotate(45 6 6)" />}
      {state === "not_assessed" && <circle cx="6" cy="6" r="4.2" fill="none" stroke={c} strokeWidth="1.6" strokeDasharray="2.2 1.8" />}
    </svg>
  );
}

const hint = "inline-flex items-center rounded-full border border-dashed border-line-strong bg-canvas px-2.5 py-0.5 font-ui text-xs font-semibold text-ink-2";

export default function StateBadge({ state, needsReview, mixed, earlyAnswers }: { state: KnowledgeState; needsReview?: boolean; mixed?: boolean; earlyAnswers?: number }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-ui text-xs font-semibold ${CHIP[state].cls}`}>
        <Glyph state={state} />
        {STATE_LABEL[state]}
      </span>
      {needsReview && <span className={hint}>Needs review</span>}
      {mixed && <span className={hint}>Mixed results</span>}
      {state === "not_assessed" && earlyAnswers ? <span className={hint}>Early evidence</span> : null}
    </span>
  );
}
