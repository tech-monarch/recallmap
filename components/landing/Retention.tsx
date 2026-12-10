import type { ReactNode } from "react";
import { IconCheck, IconEvidence, IconClock, IconRepeat } from "./icons";
import { Container, SectionHeading, StatusChip } from "./primitives";

const FLOW: { title: string; body: string; icon: ReactNode }[] = [
  { title: "You show it", body: "A concept becomes demonstrated through graded answers.", icon: <IconCheck /> },
  { title: "Time passes", body: "Knowledge fades unless it is used.", icon: <IconClock /> },
  { title: "It returns", body: "The concept comes back for a short review.", icon: <IconRepeat /> },
  { title: "Evidence updates", body: "The result is recorded, and the next review is planned from it.", icon: <IconEvidence /> },
];

export default function Retention() {
  return (
    <section id="retention" aria-labelledby="retention-title" className="scroll-mt-20 border-y border-line bg-card py-20 sm:py-28">
      <Container>
        <div>
          <SectionHeading id="retention-title" eyebrow="Retention" title="Don’t just collect notes. Keep what you learned." lead="Understanding fades quietly. RecallMap is designed to bring important knowledge back at suitable times, based on what you have actually demonstrated rather than a generic schedule." />
          <StatusChip status="testing" className="mt-5" />
        </div>

        <ol className="mt-14 grid gap-4 md:grid-cols-4">
          {FLOW.map((f, i) => (
            <li key={f.title} className="relative rounded-[20px] border border border-line bg-canvas p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-soft text-brand-text">{f.icon}</span>
              <p className="mt-4 font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">Step {i + 1}</p>
              <h3 className="mt-1 font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">{f.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{f.body}</p>
            </li>
          ))}
        </ol>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <p className="rounded-[16px] border border-line bg-canvas px-5 py-4 text-base text-ink-2"><span className="font-semibold text-ink">Grounded in evidence.</span> Whether a concept is ready for review is read from your learner evidence, never guessed from activity.</p>
          <p className="rounded-[16px] border border-line bg-canvas px-5 py-4 text-base text-ink-2"><span className="font-semibold text-ink">Same honest pipeline.</span> Review questions are graded the same way as assessments, so there is one standard of proof.</p>
        </div>
        <p className="mt-6 text-sm text-ink-3">Retention is built but still in testing. How long a concept waits between reviews follows draft settings that have not been approved, so nothing on this page promises a particular schedule.</p>
      </Container>
    </section>
  );
}
