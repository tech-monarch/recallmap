"use client";

import type { DueConceptDto } from "@/src/contracts/retention-api";
import { btnSecondary, panel } from "@/components/recallmap/styles";
import { dueWording, lastResultWording } from "./wording";

export default function DueList({ items, busy, onStop }: { items: DueConceptDto[]; busy: boolean; onStop: (conceptId: string) => void }) {
  return (
    <ul aria-label="Concepts to refresh" className="grid gap-2.5">
      {items.map((c) => (
        <li key={c.conceptId} className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
          <div className="min-w-0">
            <p className="truncate font-ui text-[15px] font-semibold text-ink">{c.name}</p>
            <p className="text-sm text-ink-2">
              {dueWording(c.dueAt)}
              {lastResultWording(c.lastOutcome) ? ` · ${lastResultWording(c.lastOutcome)}` : ""}
            </p>
          </div>
          <button type="button" disabled={busy} onClick={() => onStop(c.conceptId)} className={btnSecondary} aria-label={`Stop reviewing ${c.name}`}>Stop reviewing</button>
        </li>
      ))}
    </ul>
  );
}
