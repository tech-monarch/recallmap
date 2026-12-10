import { LOOP_STEPS, type LoopStep } from "./content";
import { Container, SectionHeading, StatusChip } from "./primitives";

const PHASES: { title: string; blurb: string; steps: readonly LoopStep[] }[] = [
  { title: "Organise and learn", blurb: "Turn what you study into a map you can question.", steps: LOOP_STEPS.slice(0, 3) },
  { title: "Measure", blurb: "Separate what you showed from what you only read.", steps: LOOP_STEPS.slice(3, 6) },
  { title: "Act and retain", blurb: "Know what to do next, and keep it.", steps: LOOP_STEPS.slice(6) },
];

export default function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-20 border-y border-line bg-card py-20 sm:py-28">
      <Container>
        <SectionHeading id="how-title" eyebrow="How it works" title="One loop, from your materials to lasting knowledge" lead="Most tools stop at notes, answers or cards. RecallMap connects what you study to what you can show, and to when you should look at it again." />

        <div className="mt-14 grid gap-12 lg:grid-cols-3 lg:gap-8">
          {PHASES.map((p, pi) => (
            <div key={p.title}>
              <p className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">Stage {pi + 1}</p>
              <h3 className="mt-1 font-ui text-xl font-bold tracking-[-0.02em] text-ink">{p.title}</h3>
              <p className="mt-1 text-base text-ink-2 lg:min-h-[3.3rem]">{p.blurb}</p>
              <ol className="mt-6 space-y-0">
                {p.steps.map((s, i) => (
                  <li key={s.n} className="relative flex gap-4 pb-7 last:pb-0">
                    {i < p.steps.length - 1 && <span aria-hidden className="absolute left-[17px] top-10 h-[calc(100%-2.25rem)] w-px bg-line-strong" />}
                    <span aria-hidden className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-line bg-brand-soft font-ui text-sm font-bold text-brand-text">{s.n}</span>
                    <div className="min-w-0 pt-0.5">
                      <h4 className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink"><span className="sr-only">Step {s.n}: </span>{s.title}</h4>
                      <p className="mt-1 text-base leading-relaxed text-ink-2">{s.body}</p>
                      <StatusChip status={s.status} className="mt-2" />
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>

        <p className="mt-14 flex items-start gap-3 rounded-[16px] border border-line bg-canvas px-5 py-4 text-base text-ink-2">
          <span aria-hidden className="mt-0.5 font-ui text-lg font-bold text-brand-text">↻</span>
          <span>It is a loop: what you review produces new evidence, and new evidence changes what RecallMap suggests next.</span>
        </p>
      </Container>
    </section>
  );
}
