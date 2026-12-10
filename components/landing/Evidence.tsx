import { Container, SectionHeading, StateChip, StatusChip, STATE_STYLE, type StateKey } from "./primitives";

const SAMPLE: { state: StateKey; count: number }[] = [
  { state: "demonstrated", count: 5 },
  { state: "partial", count: 3 },
  { state: "suspected-gap", count: 1 },
  { state: "not-assessed", count: 5 },
];
const TOTAL = SAMPLE.reduce((n, s) => n + s.count, 0);

const STATES: { state: StateKey | "review"; text: string }[] = [
  { state: "demonstrated", text: "Understanding shown through assessment." },
  { state: "partial", text: "Some understanding shown. More practice needed." },
  { state: "suspected-gap", text: "Evidence suggests a gap. This is an inference, not a verdict." },
  { state: "not-assessed", text: "No evidence yet. This is not a failure." },
  { state: "review", text: "Shown before, and worth checking again after some time." },
];

export default function Evidence() {
  return (
    <section id="evidence" aria-labelledby="evidence-title" className="scroll-mt-20 py-20 sm:py-28">
      <Container>
        <SectionHeading id="evidence-title" eyebrow="Evidence and progress" title="Activity is not understanding" lead="Hours logged, streaks and points tell you how busy you were. RecallMap measures progress from what your answers actually show, and says so plainly when it doesn’t know yet." />

        <div className="mt-14 grid gap-6 lg:grid-cols-2">
          <div className="grid content-start gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <div className="rounded-[24px] border border-dashed border-line-strong bg-card p-6">
              <h3 className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">Not used as proof of progress</h3>
              <ul className="mt-3 space-y-2 text-base text-ink-2">
                {["Time spent studying", "Streaks and daily activity", "Points and badges", "How many notes you have saved"].map((t) => (
                  <li key={t} className="flex gap-3"><span aria-hidden className="mt-0.5 text-ink-3">×</span>{t}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-[24px] border border-brand-line bg-brand-soft p-6">
              <h3 className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">What counts</h3>
              <ul className="mt-3 space-y-2 text-base text-ink">
                {["Answers to questions grounded in your own materials", "Graded evidence kept separate from the knowledge map", "Skipped questions are not treated as evidence"].map((t) => (
                  <li key={t} className="flex gap-3"><span aria-hidden className="mt-0.5 font-bold text-brand-text">✓</span>{t}</li>
                ))}
              </ul>
              <div className="mt-4"><StatusChip status="testing" /></div>
            </div>
          </div>

          <figure>
            <div className="rounded-[24px] border border-line bg-card p-5 shadow-[0_1px_2px_rgba(16,24,40,.06)] sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <p className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">Understanding by concept</p>
                <span className="rounded-full border border-dashed border-line-strong px-2.5 py-0.5 font-ui text-[12px] font-semibold text-ink-2">Sample data</span>
              </div>

              <div role="img" aria-label={`Sample bar: ${SAMPLE.map((s) => `${s.count} ${STATE_STYLE[s.state].label.toLowerCase()}`).join(", ")}.`} className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full border border-line bg-canvas">
                {SAMPLE.map((s) => (
                  <span
                    key={s.state}
                    style={{
                      width: `${(s.count / TOTAL) * 100}%`,
                      background: s.state === "not-assessed" ? "repeating-linear-gradient(135deg, var(--idle-line) 0 4px, var(--card) 4px 8px)" : STATE_STYLE[s.state].color,
                    }}
                  />
                ))}
              </div>
              <p className="mt-2 text-[13px] text-ink-3">Hatched means not yet assessed. It is part of the picture, not a mark against you.</p>

              <ul className="mt-5 divide-y divide-line">
                {STATES.map((s) => (
                  <li key={s.state} className="flex flex-col gap-1.5 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <div className="sm:w-44 sm:shrink-0">
                      {s.state === "review" ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-line-strong bg-card px-2.5 py-0.5 font-ui text-[12px] font-semibold text-ink-2">
                          <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5a4.5 4.5 0 1 0 4.2 6.1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M10.5 1.5v3h-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          Needs review
                        </span>
                      ) : (
                        <StateChip state={s.state} />
                      )}
                    </div>
                    <p className="text-[15px] leading-snug text-ink-2">{s.text}</p>
                  </li>
                ))}
              </ul>
            </div>
            <figcaption className="mt-3 px-1 font-ui text-[12.5px] font-medium text-ink-3">
              Illustration with sample data, based on the Progress screen. “Needs review” comes from the review schedule, which is built but still in testing. The rules behind these states are a draft and are still being calibrated.
            </figcaption>
          </figure>
        </div>
      </Container>
    </section>
  );
}
