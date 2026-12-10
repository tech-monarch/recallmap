import { STATE_STYLE, type StateKey } from "./primitives";

type N = { id: string; label: string; x: number; y: number; state: StateKey };
const W = 140;
const H = 44;
const NODES: readonly N[] = [
  { id: "chl", label: "Chloroplasts", x: 8, y: 12, state: "demonstrated" },
  { id: "res", label: "Respiration", x: 192, y: 12, state: "not-assessed" },
  { id: "lr", label: "Light reactions", x: 8, y: 100, state: "demonstrated" },
  { id: "cc", label: "Calvin cycle", x: 192, y: 100, state: "partial" },
  { id: "cf", label: "Carbon fixation", x: 192, y: 188, state: "suspected-gap" },
  { id: "rub", label: "Rubisco", x: 8, y: 188, state: "not-assessed" },
];
const c = (n: N) => ({ x: n.x + W / 2, y: n.y + H / 2 });
const byId = (id: string) => NODES.find((n) => n.id === id)!;
// Prerequisite edges point from the concept that must come first to the one that needs it.
const PREREQ: readonly [string, string][] = [["chl", "lr"], ["lr", "cc"], ["cc", "cf"], ["cf", "rub"]];
// "Related" links have no direction and are dashed.

/** Conceptual artwork with sample concepts. Not a screenshot and not learner data: callers add a caption saying so. */
export default function GraphIllustration() {
  return (
    <svg viewBox="0 0 340 244" role="img" aria-label="Illustration of a small knowledge graph. Chloroplasts and Light reactions are demonstrated, Calvin cycle is partial, Carbon fixation is a suspected gap, Rubisco and Respiration are not yet assessed." className="mx-auto h-auto w-full max-w-[460px]">
      <defs>
        <marker id="lm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10z" fill="var(--ink-3)" />
        </marker>
      </defs>
      {PREREQ.map(([a, b]) => {
        const A = byId(a);
        const B = byId(b);
        const horizontal = Math.abs(A.y - B.y) < 10;
        const leftward = horizontal && B.x < A.x;
        const p1 = horizontal ? { x: leftward ? A.x : A.x + W, y: A.y + H / 2 } : { x: c(A).x, y: A.y + H };
        const p2 = horizontal ? { x: leftward ? B.x + W + 3 : B.x - 3, y: B.y + H / 2 } : { x: c(B).x, y: B.y - 3 };
        return <line key={a + b} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="var(--ink-3)" strokeWidth="1.5" markerEnd="url(#lm-arrow)" />;
      })}
      <line x1={c(byId("cc")).x} y1={byId("cc").y} x2={c(byId("res")).x} y2={byId("res").y + H} stroke="var(--edge)" strokeWidth="1.5" strokeDasharray="4 4" />
      {NODES.map((n) => {
        const s = STATE_STYLE[n.state];
        const dashed = n.state === "not-assessed";
        return (
          <g key={n.id}>
            <rect x={n.x} y={n.y} width={W} height={H} rx="12" fill="var(--card)" stroke={s.color} strokeWidth="1.75" strokeDasharray={dashed ? "5 4" : undefined} />
            <g transform={`translate(${n.x + 12} ${n.y + H / 2 - 6})`}>
              {n.state === "demonstrated" && <circle cx="6" cy="6" r="5" fill={s.color} />}
              {n.state === "partial" && <rect x="1" y="1" width="10" height="10" rx="3" fill={s.color} />}
              {n.state === "suspected-gap" && <rect x="2" y="2" width="8" height="8" rx="1.5" fill={s.color} transform="rotate(45 6 6)" />}
              {n.state === "not-assessed" && <circle cx="6" cy="6" r="4.2" fill="none" stroke={s.color} strokeWidth="1.6" strokeDasharray="2.2 1.8" />}
            </g>
            <text x={n.x + 31} y={n.y + H / 2 + 5} fontSize="13" fontWeight="600" fill="var(--ink)" fontFamily="var(--font-ui)">{n.label}</text>
          </g>
        );
      })}
    </svg>
  );
}
