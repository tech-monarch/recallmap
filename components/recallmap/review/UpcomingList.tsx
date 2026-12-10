"use client";

import type { EligibleDto, UpcomingDto } from "@/src/contracts/retention-api";
import { btnSoft, panel } from "@/components/recallmap/styles";
import { whenWording } from "./wording";

export function UpcomingList({ items }: { items: UpcomingDto[] }) {
  return (
    <ul aria-label="Upcoming reviews" className="grid gap-2">
      {items.map((c) => (
        <li key={c.conceptId} className={`${panel} flex items-center justify-between gap-3 px-4 py-3`}>
          <span className="truncate font-ui text-[15px] font-semibold text-ink">{c.name}</span>
          <span className="shrink-0 text-sm text-ink-2">Next review {whenWording(c.dueAt)}</span>
        </li>
      ))}
    </ul>
  );
}

export function EligibleList({ items, busy, onAdd }: { items: EligibleDto[]; busy: boolean; onAdd: (conceptId: string) => void }) {
  return (
    <ul aria-label="Concepts you can add to review" className="grid gap-2">
      {items.map((c) => (
        <li key={c.conceptId} className={`${panel} flex items-center justify-between gap-3 px-4 py-3`}>
          <span className="min-w-0">
            <span className="block truncate font-ui text-[15px] font-semibold text-ink">{c.name}</span>
            <span className="text-sm text-ink-2">{c.state === "partial" ? "Partly understood" : "Demonstrated"}</span>
          </span>
          <button type="button" disabled={busy} onClick={() => onAdd(c.conceptId)} className={btnSoft} aria-label={`Add ${c.name} to review`}>Add to review</button>
        </li>
      ))}
    </ul>
  );
}
