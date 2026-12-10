"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { WindowEvidence } from "@/src/contracts/learner-intelligence";
import { FORMAT_TEXT, OBSERVATION_TEXT, shortDate } from "./adapter";

/** "Why this state?": the plain-language reasons and the answers behind them. A real button, so it is keyboard operable. */
export default function WhyThisState({ lines, evidence, children, defaultOpen = false }: { lines: string[]; evidence?: WindowEvidence[]; children?: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="rounded-2xl border border-line bg-canvas">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-3 text-left font-ui text-sm font-semibold text-ink">
        Why this state?
        <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div id={id} className="space-y-3 border-t border-line px-4 py-3">
          <ul className="space-y-1.5 text-ink-2">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
          {evidence && evidence.length > 0 && (
            <div>
              <h4 className="mb-1.5 font-ui text-sm font-bold text-ink">Answers behind this</h4>
              <ul className="space-y-1 text-[14px] text-ink-2">
                {evidence.map((e) => (
                  <li key={e.id}>
                    <span className="font-semibold text-ink">{OBSERVATION_TEXT[e.observation]}</span>, {FORMAT_TEXT[e.format].toLowerCase()}, {e.difficulty}{e.presentationNumber > 1 ? `, seen ${e.presentationNumber} times` : ""}. {shortDate(e.observedAt)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
