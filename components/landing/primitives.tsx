import type { ReactNode } from "react";
import { AVAILABILITY, type Availability } from "./content";

export function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-6xl px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function SectionHeading({ eyebrow, title, lead, center = false, id }: { eyebrow: string; title: string; lead?: string; center?: boolean; id: string }) {
  return (
    <div className={center ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <p className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-brand-text">{eyebrow}</p>
      <h2 id={id} className="mt-3 text-balance font-ui text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-4xl">{title}</h2>
      {lead && <p className="mt-4 text-pretty text-lg leading-relaxed text-ink-2">{lead}</p>}
    </div>
  );
}

/** Availability chip: text always carries the meaning, colour is secondary. */
export function StatusChip({ status, className = "" }: { status: Availability; className?: string }) {
  const s = AVAILABILITY[status];
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 font-ui text-[12px] font-semibold ${s.chip} ${className}`}>{s.label}</span>;
}

/** Marks conceptual artwork so it can never be mistaken for a screenshot or real learner data. */
export function Caption({ children }: { children: ReactNode }) {
  return <p className="font-ui text-[12.5px] font-medium text-ink-3">{children}</p>;
}

export type StateKey = "demonstrated" | "partial" | "suspected-gap" | "not-assessed";
export const STATE_STYLE: Record<StateKey, { label: string; color: string; soft: string; chip: string }> = {
  demonstrated: { label: "Demonstrated", color: "var(--ok)", soft: "var(--ok-soft)", chip: "border-ok-line bg-ok-soft text-ok-ink" },
  partial: { label: "Partial", color: "var(--amber)", soft: "var(--amber-soft)", chip: "border-amber-line bg-amber-soft text-amber-ink" },
  "suspected-gap": { label: "Suspected gap", color: "var(--bad)", soft: "var(--bad-soft)", chip: "border-bad-line bg-bad-soft text-bad-ink" },
  "not-assessed": { label: "Not yet assessed", color: "var(--idle)", soft: "var(--idle-soft)", chip: "border-idle-line bg-idle-soft text-ink-2" },
};

/** Same silhouettes as the app's StateGlyph, so state is readable without colour. */
export function Glyph({ state, size = 12 }: { state: StateKey; size?: number }) {
  const c = STATE_STYLE[state].color;
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      {state === "demonstrated" && <circle cx="6" cy="6" r="5" fill={c} />}
      {state === "partial" && <rect x="1" y="1" width="10" height="10" rx="3" fill={c} />}
      {state === "suspected-gap" && <rect x="2" y="2" width="8" height="8" rx="1.5" fill={c} transform="rotate(45 6 6)" />}
      {state === "not-assessed" && <circle cx="6" cy="6" r="4.2" fill="none" stroke={c} strokeWidth="1.6" strokeDasharray="2.2 1.8" />}
    </svg>
  );
}

export function StateChip({ state }: { state: StateKey }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-ui text-[12px] font-semibold ${STATE_STYLE[state].chip}`}>
      <Glyph state={state} size={10} />
      {STATE_STYLE[state].label}
    </span>
  );
}
