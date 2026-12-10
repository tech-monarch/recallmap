import Link from "next/link";
import { btnPrimary, btnSecondary } from "@/components/recallmap/styles";
import { ENTRY } from "./content";
import GraphIllustration from "./GraphIllustration";
import { IconArrow } from "./icons";
import { Caption, Container, Glyph, STATE_STYLE, type StateKey } from "./primitives";

const LEGEND: StateKey[] = ["demonstrated", "partial", "suspected-gap", "not-assessed"];

export default function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden">
      <span aria-hidden className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full bg-brand-soft" />
      <Container className="relative grid items-center gap-12 pb-16 pt-14 sm:pt-20 lg:grid-cols-[1.2fr_1fr] lg:gap-10 lg:pb-24 lg:pt-24">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 font-ui text-[12.5px] font-semibold text-ink-2">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand" />
            Adaptive learning and long-term retention
          </p>
          <h1 id="hero-title" className="mt-6 text-balance font-ui text-[2.6rem] font-extrabold leading-[1.04] tracking-[-0.045em] text-ink sm:text-6xl lg:text-[3.4rem] xl:text-[3.6rem]">
            Understand more.
            <span className="block text-brand-text lg:whitespace-nowrap">Remember what matters.</span>
          </h1>
          <p className="mt-6 max-w-xl text-pretty text-lg leading-relaxed text-ink-2 sm:text-xl">
            RecallMap helps you organise what you study, see how ideas connect, measure what you actually understand, and keep the knowledge that matters.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link href={ENTRY.start} className={`${btnPrimary} px-6 py-3 text-base`}>
              Get started <IconArrow className="h-4 w-4" />
            </Link>
            <a href="#how-it-works" className={`${btnSecondary} px-5 py-3 text-base`}>See how it works</a>
          </div>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-ink-3">
            An early build. Sign in with Google to try what exists today; features still being built are marked as such throughout this page.
          </p>
        </div>

        <figure className="relative">
          <div className="rounded-[28px] border border-line bg-card p-4 shadow-[0_1px_2px_rgba(16,24,40,.06),0_24px_48px_-24px_rgba(16,24,40,.18)] sm:p-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="font-ui text-sm font-bold tracking-[-0.01em] text-ink">Photosynthesis</p>
              <span className="rounded-full border border-dashed border-line-strong px-2.5 py-0.5 font-ui text-[12px] font-semibold text-ink-2">Sample concepts</span>
            </div>
            <GraphIllustration />
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-3" aria-label="Legend">
              {LEGEND.map((s) => (
                <li key={s} className="flex items-center gap-1.5 font-ui text-[12.5px] font-medium text-ink-2">
                  <Glyph state={s} size={11} />
                  {STATE_STYLE[s].label}
                </li>
              ))}
            </ul>
          </div>
          <figcaption className="mt-3 px-2"><Caption>Illustration with sample concepts. Not a screenshot, and not real learner data.</Caption></figcaption>
        </figure>
      </Container>
    </section>
  );
}
