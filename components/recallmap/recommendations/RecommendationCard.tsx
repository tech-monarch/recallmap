"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import { DISMISS_OPTIONS } from "@/lib/recallmap/recommendations-api";
import { btnPrimary, btnSoft, panel } from "@/components/recallmap/styles";

export type DismissReason = (typeof DISMISS_OPTIONS)[number]["reason"];

type Props = {
  rec: RecommendationDto;
  /** Called when the learner follows the action: accept it on the server, then go to `action.href` (both done by the parent). */
  onFollow: (rec: RecommendationDto) => void | Promise<void>;
  onDismiss: (rec: RecommendationDto, reason: DismissReason) => void | Promise<void>;
  busy?: boolean;
};

/**
 * One suggestion: what to do, one calm sentence of why, a "Why this?" list of the facts it rests on, the action (a real link into the page that
 * does it), and a way to say it is not wanted. No urgency, no scores, no percentages. Everything shown comes from the server; the client builds no action.
 */
export default function RecommendationCard({ rec, onFollow, onDismiss, busy = false }: Props) {
  const [why, setWhy] = useState(false);
  const [menu, setMenu] = useState(false);
  const accepted = rec.status === "accepted";
  const whyId = `why-${rec.id}`;
  return (
    <li className={`${panel} p-4`} data-rule={rec.ruleCode}>
      <h3 className="font-ui text-[16px] font-bold tracking-[-0.01em] text-ink">{rec.title}</h3>
      <p className="mt-1 text-base leading-relaxed text-ink-2">{rec.explanation.text}</p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <a
          href={rec.action.href}
          className={btnPrimary}
          onClick={(e) => {
            if (busy) return e.preventDefault();
            e.preventDefault();
            void onFollow(rec);
          }}
        >
          {accepted ? `Continue: ${rec.action.label}` : rec.action.label}
        </a>
        <button type="button" className={btnSoft} aria-expanded={why} aria-controls={whyId} onClick={() => setWhy((v) => !v)}>
          Why this?
          <ChevronDown aria-hidden size={14} className={why ? "rotate-180" : ""} />
        </button>
        <div className="relative">
          <button type="button" className={btnSoft} aria-haspopup="true" aria-expanded={menu} disabled={busy} onClick={() => setMenu((v) => !v)}>
            Not for me
          </button>
          {menu && (
            <div role="group" aria-label="Why not?" className={`${panel} absolute left-0 top-full z-10 mt-1 flex min-w-44 flex-col p-1`}>
              {DISMISS_OPTIONS.map((o) => (
                <button
                  key={o.reason}
                  type="button"
                  className="rounded-[8px] px-3 py-2 text-left font-ui text-sm font-semibold text-ink hover:bg-brand-soft focus:bg-brand-soft focus:outline-none"
                  onClick={() => {
                    setMenu(false);
                    void onDismiss(rec, o.reason);
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {why && (
        <div id={whyId} className="mt-3 rounded-[10px] bg-brand-soft/50 p-3">
          <p className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">What this is based on</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink-2">
            {rec.explanation.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-3">Chosen by fixed rules from your own answers. No AI picked this.</p>
        </div>
      )}
    </li>
  );
}
