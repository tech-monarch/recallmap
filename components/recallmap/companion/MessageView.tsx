"use client";

import Link from "next/link";
import { AlertCircle, BookOpen, Network, RotateCw } from "lucide-react";
import type { MessageDto, SegmentDto, SourceDto } from "@/src/contracts/companion";
import { failureText } from "@/lib/recallmap/companion-api";

const GROUNDING: Record<NonNullable<MessageDto["grounding"]>, { label: string; tone: string }> = {
  source: { label: "Based on your materials", tone: "bg-ok-soft text-ok-ink border-ok-line" },
  map_only: { label: "From your concept map only, no passage found", tone: "bg-brand-soft text-brand-text border-brand-line" },
  general: { label: "General knowledge, not from your materials", tone: "bg-canvas text-ink-2 border-line-strong" },
  none: { label: "Not found in your materials", tone: "bg-canvas text-ink-2 border-line-strong" },
};

export const readerHref = (s: SourceDto) => (s.materialId && s.quote ? `/dashboard/sessions?material=${s.materialId}&highlight=${encodeURIComponent(s.quote)}` : null);

function Cites({ msgId, cite }: { msgId: string; cite: number[] }) {
  if (!cite.length) return null;
  return (
    <span className="ml-1 whitespace-nowrap">
      {cite.map((n) => (
        <a key={n} href={`#src-${msgId}-${n}`} aria-label={`Source ${n}`} className="mr-0.5 rounded-md bg-brand-soft px-1.5 py-0.5 font-ui text-[12px] font-bold text-brand-text hover:bg-brand-line">{n}</a>
      ))}
    </span>
  );
}

function Quote({ msg, seg }: { msg: MessageDto; seg: SegmentDto }) {
  const n = seg.cite[0];
  const src = msg.sources.find((s) => s.label === n);
  if (!src) return null;
  const href = readerHref(src);
  return (
    <figure id={`src-${msg.id}-${n}`} className="scroll-mt-24 rounded-xl border border-line border-l-[3px] border-l-brand bg-canvas px-4 py-3">
      {src.state === "source_removed" ? (
        <p className="text-[15px] italic text-ink-2">The passage that was shown here came from “{src.materialTitle}”, which you have deleted.</p>
      ) : (
        <blockquote className="whitespace-pre-line font-reading text-[16px] leading-[1.7] text-ink">{src.quote}</blockquote>
      )}
      {src.state === "unverifiable" && <p className="mt-1 text-[13px] text-ink-2">This material was changed after the quote was taken, so the passage may no longer be there.</p>}
      <figcaption className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
        <span className="rounded-md bg-brand-soft px-1.5 py-0.5 font-ui text-[12px] font-bold text-brand-text">{n}</span>
        <span className="truncate">{src.materialTitle}{src.sectionHeading ? `, ${src.sectionHeading}` : ""}{src.page ? `, page ${src.page}` : ""}</span>
        {href && src.state === "verified" && <Link href={href} className="ml-auto inline-flex items-center gap-1 font-ui font-semibold text-brand-text hover:underline"><BookOpen className="h-3.5 w-3.5" />Open in your material</Link>}
      </figcaption>
    </figure>
  );
}

function Segment({ msg, seg, subjectId }: { msg: MessageDto; seg: SegmentDto; subjectId: string }) {
  if (seg.kind === "quote") return <Quote msg={msg} seg={seg} />;
  if (seg.kind === "concept") {
    return seg.concept ? (
      <div className="rounded-xl border border-brand-line bg-brand-soft px-4 py-3">
        <p className="font-ui text-[12px] font-bold uppercase tracking-[0.08em] text-brand-text">Your concept map</p>
        <p className="mt-0.5 font-ui text-[15px] font-bold text-ink">{seg.concept.name}</p>
        {seg.concept.summary && <p className="mt-0.5 font-reading text-[15.5px] leading-[1.6] text-ink">{seg.concept.summary}</p>}
        <Link href={`/dashboard/map?subject=${subjectId}&concept=${seg.conceptId}`} className="mt-1.5 inline-flex items-center gap-1 font-ui text-[13px] font-semibold text-brand-text hover:underline"><Network className="h-3.5 w-3.5" />View on map</Link>
      </div>
    ) : (
      <p className="text-[14px] italic text-ink-3">A concept shown here is no longer in your map.</p>
    );
  }
  if (seg.basis === "general") {
    return (
      <div className="rounded-xl border border-dashed border-line-strong bg-canvas px-4 py-2.5">
        <p className="font-ui text-[12px] font-bold uppercase tracking-[0.08em] text-ink-3">General knowledge, not from your materials</p>
        <p className="mt-0.5 whitespace-pre-line font-reading text-[16px] leading-[1.7] text-ink">{seg.text}</p>
      </div>
    );
  }
  return <p className="whitespace-pre-line font-reading text-[16px] leading-[1.7] text-ink">{seg.text}<Cites msgId={msg.id} cite={seg.cite} /></p>;
}

export function LearnerBubble({ text }: { text: string }) {
  return <div className="flex justify-end"><div className="rm-pop max-w-[88%] whitespace-pre-line rounded-[20px] rounded-br-md bg-brand px-4 py-2.5 text-base text-white">{text}</div></div>;
}

export function CompanionBubble({ msg, subjectId, onRetry, retrying }: { msg: MessageDto; subjectId: string; onRetry: (id: string) => void; retrying: boolean }) {
  if (msg.status === "failed") {
    return (
      <div role="alert" className="max-w-[94%] rounded-2xl rounded-bl-md border border-bad-line bg-bad-soft px-4 py-3.5">
        <p className="flex items-start gap-2 text-[15px] text-bad-ink"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{failureText(msg.errorCode)}</p>
        <button onClick={() => onRetry(msg.id)} disabled={retrying} className="mt-2 inline-flex items-center gap-1.5 font-ui text-sm font-semibold text-bad-ink underline-offset-4 hover:underline disabled:opacity-50"><RotateCw className="h-3.5 w-3.5" />Try again</button>
      </div>
    );
  }
  const g = msg.grounding ? GROUNDING[msg.grounding] : null;
  const shownInline = new Set((msg.segments ?? []).filter((x) => x.kind === "quote").flatMap((x) => x.cite));
  const listed = msg.sources.filter((x) => !shownInline.has(x.label));
  return (
    <div className="rm-enter max-w-[96%] space-y-3 rounded-2xl rounded-bl-md border border-line bg-card px-4 py-3.5">
      {g && <p className={`inline-block rounded-full border px-2.5 py-0.5 font-ui text-[12px] font-semibold ${g.tone}`}>{g.label}</p>}
      {(msg.segments ?? []).map((seg, i) => <Segment key={i} msg={msg} seg={seg} subjectId={subjectId} />)}
      {listed.length > 0 && (
        <div className="space-y-1.5 border-t border-line pt-2.5">
          <p className="font-ui text-[12px] font-bold uppercase tracking-[0.08em] text-ink-3">Sources</p>
          {listed.map((src) => (
            <details key={src.label} id={`src-${msg.id}-${src.label}`} className="scroll-mt-24 rounded-lg bg-canvas px-3 py-2 text-[14px] text-ink-2">
              <summary className="cursor-pointer font-ui font-semibold text-ink"><span className="mr-1.5 rounded-md bg-brand-soft px-1.5 py-0.5 text-[12px] font-bold text-brand-text">{src.label}</span>{src.materialTitle}{src.sectionHeading ? `, ${src.sectionHeading}` : ""}</summary>
              {src.state === "source_removed" ? <p className="mt-1.5 italic">This material has been deleted.</p> : <blockquote className="mt-1.5 whitespace-pre-line font-reading text-[15.5px] leading-[1.65] text-ink">{src.quote}</blockquote>}
              {src.state === "unverifiable" && <p className="mt-1 text-[13px]">This material changed after the quote was taken.</p>}
              {readerHref(src) && src.state === "verified" && <Link href={readerHref(src)!} className="mt-1.5 inline-flex items-center gap-1 font-ui text-[13px] font-semibold text-brand-text hover:underline"><BookOpen className="h-3.5 w-3.5" />Open in your material</Link>}
            </details>
          ))}
        </div>
      )}
      {msg.engine && <p className="text-[12.5px] text-ink-3">{msg.engine.kind === "simulated" ? "Simulated companion: arranges what is in your materials. Not an AI model." : `AI companion (${msg.engine.name})`}</p>}
      {msg.usedConcepts.length > 0 && <p className="flex items-center gap-1.5 text-[12.5px] text-ink-3"><Network className="h-3.5 w-3.5" />Used from your map: {msg.usedConcepts.map((c) => c.name).join(", ")}</p>}
    </div>
  );
}
