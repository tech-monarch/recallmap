import type { ReactNode } from "react";
import { FEATURES, type Feature } from "./content";
import { IconCheck, IconChat, IconCompass, IconEvidence, IconGraph, IconRepeat, IconSpark, IconUpload } from "./icons";
import { Container, SectionHeading, StatusChip } from "./primitives";

const ICONS: Record<Feature["icon"], ReactNode> = {
  upload: <IconUpload />, graph: <IconGraph />, chat: <IconChat />, spark: <IconSpark />,
  check: <IconCheck />, evidence: <IconEvidence />, compass: <IconCompass />, repeat: <IconRepeat />,
};

export default function Features() {
  return (
    <section id="features" aria-labelledby="features-title" className="scroll-mt-20 border-y border-line bg-card py-20 sm:py-28">
      <Container>
        <SectionHeading id="features-title" eyebrow="Features" title="The full picture, and where each part stands" lead="RecallMap is being built in stages. Every capability below carries its real status, so you always know what you can use today." />
        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <li key={f.title} className={`flex flex-col rounded-[20px] border p-5 ${f.status === "building" ? "border-dashed border-line-strong bg-canvas" : "border-line bg-canvas"}`}>
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-soft text-brand-text">{ICONS[f.icon]}</span>
              <h3 className="mt-4 font-ui text-[16px] font-bold leading-snug tracking-[-0.01em] text-ink">{f.title}</h3>
              <p className="mt-2 flex-1 text-[15px] leading-relaxed text-ink-2">{f.body}</p>
              <StatusChip status={f.status} className="mt-4 self-start" />
            </li>
          ))}
        </ul>
        <p className="mt-8 max-w-3xl text-sm leading-relaxed text-ink-3">
          Today, your materials are not sent to any AI model, and no AI model writes or grades your questions. Progress, Gaps and History describe your own answers once you have given some, and show sample data only when you are signed out.
        </p>
      </Container>
    </section>
  );
}
