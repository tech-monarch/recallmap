import type { ReactNode } from "react";
import type { Availability } from "./content";
import { IconBook, IconGraph } from "./icons";
import { Caption, Container, Glyph, SectionHeading, StatusChip } from "./primitives";

function Row({ eyebrow, title, body, points, status, flip, children, caption }: { eyebrow: string; title: string; body: string; points: string[]; status: Availability; flip?: boolean; children: ReactNode; caption: string }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div className={flip ? "lg:order-2" : ""}>
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">{eyebrow}</p>
          <StatusChip status={status} />
        </div>
        <h3 className="mt-3 text-balance font-ui text-2xl font-bold leading-tight tracking-[-0.025em] text-ink sm:text-[1.9rem]">{title}</h3>
        <p className="mt-4 text-lg leading-relaxed text-ink-2">{body}</p>
        <ul className="mt-5 space-y-2.5">
          {points.map((p) => (
            <li key={p} className="flex gap-3 text-base leading-relaxed text-ink-2">
              <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
              {p}
            </li>
          ))}
        </ul>
      </div>
      <figure className={flip ? "lg:order-1" : ""}>
        {children}
        <figcaption className="mt-3 px-1"><Caption>{caption}</Caption></figcaption>
      </figure>
    </div>
  );
}

const card = "rounded-[24px] border border-line bg-card p-5 shadow-[0_1px_2px_rgba(16,24,40,.06)] sm:p-6";

function LibraryCard() {
  const rows = [
    { name: "Lecture 4 slides", kind: "Upload" },
    { name: "Week 2 notes", kind: "Pasted note" },
    { name: "Textbook chapter 7", kind: "Upload" },
  ];
  return (
    <div className={card}>
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-soft text-brand-text"><IconBook /></span>
        <div>
          <p className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">Biology</p>
          <p className="text-sm text-ink-3">Subject · 3 materials</p>
        </div>
      </div>
      <ul className="mt-5 divide-y divide-line rounded-xl border border-line">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate font-ui text-sm font-semibold text-ink">{r.name}</p>
              <p className="text-[13px] text-ink-3">{r.kind}</p>
            </div>
            <span className="shrink-0 rounded-full border border-ok-line bg-ok-soft px-2.5 py-0.5 font-ui text-[12px] font-semibold text-ok-ink">Ready</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConceptCard() {
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-soft text-brand-text"><IconGraph /></span>
          <p className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">Calvin cycle</p>
        </div>
        <span className="rounded-full border border-brand-line bg-brand-soft px-2.5 py-0.5 font-ui text-[12px] font-semibold text-brand-text">Confirmed</span>
      </div>
      <blockquote className="mt-5 rounded-xl border-l-4 border-brand-line bg-canvas px-4 py-3">
        <p className="text-base leading-relaxed text-ink">“The Calvin cycle uses ATP and NADPH from the light reactions to build sugars from carbon dioxide.”</p>
        <footer className="mt-1.5 font-ui text-[12.5px] font-semibold text-ink-3">Source: Lecture 4 slides, section 2</footer>
      </blockquote>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl border border-line px-3.5 py-3">
          <dt className="font-ui text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Needs first</dt>
          <dd className="mt-1 font-semibold text-ink">Light reactions</dd>
        </div>
        <div className="rounded-xl border border-line px-3.5 py-3">
          <dt className="font-ui text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">Leads to</dt>
          <dd className="mt-1 font-semibold text-ink">Carbon fixation</dd>
        </div>
      </dl>
      <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-dashed border-line-strong px-3.5 py-3">
        <p className="min-w-0 text-sm text-ink-2"><span className="font-semibold text-ink">Rubisco</span> · Suggested, waiting for your review</p>
        <Glyph state="not-assessed" size={14} />
      </div>
    </div>
  );
}

function CompanionCard() {
  return (
    <div className={`${card} space-y-4`}>
      <div className="ml-auto max-w-[85%] rounded-[18px] rounded-br-md bg-brand px-4 py-3 text-base text-white">What does the Calvin cycle need from the light reactions?</div>
      <div className="max-w-[92%] rounded-[18px] rounded-bl-md border border-line bg-canvas px-4 py-3">
        <p className="text-base leading-relaxed text-ink">Your notes say the light reactions supply ATP and NADPH, which the Calvin cycle uses to build sugars.</p>
        <p className="mt-2 inline-flex rounded-full border border-line-strong bg-card px-2.5 py-0.5 font-ui text-[12px] font-semibold text-ink-2">Source: Lecture 4 slides, section 2</p>
      </div>
      <div className="ml-auto max-w-[85%] rounded-[18px] rounded-br-md bg-brand px-4 py-3 text-base text-white">How is Rubisco regulated?</div>
      <div className="max-w-[92%] rounded-[18px] rounded-bl-md border border-line bg-canvas px-4 py-3">
        <p className="text-base leading-relaxed text-ink">Your materials don’t cover how Rubisco is regulated, so I can’t answer that from them.</p>
      </div>
    </div>
  );
}

export default function Showcase() {
  return (
    <section id="product" aria-labelledby="product-title" className="scroll-mt-20 py-20 sm:py-28">
      <Container>
        <SectionHeading id="product-title" eyebrow="The product" title="What using RecallMap feels like" lead="Calm, specific and honest about what it knows. These illustrations use sample content to show the experience; each is labelled with how far along that part of the product is." />
        <div className="mt-16 space-y-24 sm:space-y-28">
          <Row eyebrow="Library" status="live" title="Everything for a subject, in one place" body="Create a subject, add documents or paste notes, and RecallMap processes them into sections. Nothing is generic: it all starts from what you are actually studying." points={["Upload TXT, Markdown, PDF (with selectable text), Word or PowerPoint files, or paste notes", "Each material is split into sections you can open and cite", "Remove a material and its quoted text goes with it"]} caption="Illustration with sample materials. Not a screenshot.">
            <LibraryCard />
          </Row>
          <Row flip eyebrow="Knowledge graph" status="live" title="Concepts that point back to your material" body="A concept is more than a label. It records where it came from and how it depends on other ideas, and you decide what is confirmed." points={["Prerequisite and related links show what leads to what", "Suggestions are never counted until you accept them", "Your own concepts and links are always yours"]} caption="Illustration with sample concepts. Not a screenshot.">
            <ConceptCard />
          </Row>
          <Row eyebrow="Learning companion" status="early" title="Answers that show their source" body="Ask a question and get an answer built from your own materials, with the passage it came from. When your materials don’t say, it tells you so instead of guessing." points={["Grounded in your materials and confirmed concepts", "Honest about gaps in what you have added", "The current companion is simple and extractive; no AI model is connected yet"]} caption="Illustration with sample content. Not a screenshot.">
            <CompanionCard />
          </Row>
        </div>
      </Container>
    </section>
  );
}
