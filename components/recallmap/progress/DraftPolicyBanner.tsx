import { Info } from "lucide-react";

/** Shown while the learner-state rules are an unapproved draft (PD-1), and when the numbers may be out of date. */
export default function DraftPolicyBanner({ draft, stale }: { draft: boolean; stale?: boolean }) {
  if (!draft && !stale) return null;
  return (
    <div className="mb-5 space-y-2" role="note" aria-label="About these results">
      {draft && (
        <p className="flex items-start gap-2.5 rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-3 text-sm text-ink-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span><span className="font-semibold text-ink">Draft rules.</span> The way answers are turned into these states has not been approved yet, so treat them as a guide.</span>
        </p>
      )}
      {stale && (
        <p className="flex items-start gap-2.5 rounded-xl border border-dashed border-amber-line bg-amber-soft px-4 py-3 text-sm text-amber-ink">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>These results may be out of date. We could not read your latest answers just now.</span>
        </p>
      )}
    </div>
  );
}
