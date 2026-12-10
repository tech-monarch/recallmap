import Link from "next/link";
import { ENTRY } from "./content";
import { IconArrow } from "./icons";
import { Container } from "./primitives";

export default function FinalCta() {
  return (
    <section aria-labelledby="cta-title" className="pb-20 sm:pb-28">
      <Container>
        <div className="relative overflow-hidden rounded-[32px] bg-brand px-6 py-14 text-center sm:px-12 sm:py-20">
          <span aria-hidden className="absolute -left-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
          <span aria-hidden className="absolute -bottom-20 -right-10 h-60 w-60 rotate-12 rounded-[56px] bg-white/10" />
          <div className="relative mx-auto max-w-2xl">
            <h2 id="cta-title" className="text-balance font-ui text-3xl font-extrabold leading-[1.1] tracking-[-0.035em] text-white sm:text-5xl">Start with what you’re studying</h2>
            <p className="mt-5 text-pretty text-lg leading-relaxed text-white">Add a subject, bring in your materials and see them become a map you can question. The rest of the loop arrives as it is built.</p>
            <div className="mt-9 flex flex-wrap justify-center gap-3">
              <Link href={ENTRY.start} className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 font-ui text-base font-semibold text-brand-deep transition-all duration-150 hover:-translate-y-px hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                Get started <IconArrow className="h-4 w-4" />
              </Link>
              <a href="#how-it-works" className="inline-flex items-center justify-center rounded-full border border-white/60 px-6 py-3.5 font-ui text-base font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Review the loop</a>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
