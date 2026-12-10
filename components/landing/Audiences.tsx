import type { ReactNode } from "react";
import { AUDIENCES, type Audience } from "./content";
import { IconBriefcase, IconCap, IconCompass, IconSchool } from "./icons";
import { Container, SectionHeading } from "./primitives";

const ICONS: Record<Audience["icon"], ReactNode> = { school: <IconSchool />, cap: <IconCap />, compass: <IconCompass />, briefcase: <IconBriefcase /> };

export default function Audiences() {
  return (
    <section id="who-its-for" aria-labelledby="who-title" className="scroll-mt-20 py-20 sm:py-28">
      <Container>
        <SectionHeading center id="who-title" eyebrow="Who it’s for" title="For anyone who needs to really know something" lead="Whatever you study, wherever you study it, and whether or not there is an exam at the end." />
        <ul className="mt-14 grid gap-5 sm:grid-cols-2">
          {AUDIENCES.map((a) => (
            <li key={a.title} className="flex gap-4 rounded-[24px] border border-line bg-card p-6 shadow-[0_1px_2px_rgba(16,24,40,.06)]">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-brand-soft text-brand-text">{ICONS[a.icon]}</span>
              <div>
                <h3 className="font-ui text-lg font-bold tracking-[-0.015em] text-ink">{a.title}</h3>
                <p className="mt-1.5 text-base leading-relaxed text-ink-2">{a.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
