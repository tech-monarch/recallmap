"use client";

import type { ReviewSessionDto } from "@/src/contracts/retention-api";
import { panel } from "@/components/recallmap/styles";

/** Finished reviews with what each one showed. The wording of each result comes from the server so every screen says the same thing. */
export default function ReviewHistory({ sessions }: { sessions: ReviewSessionDto[] }) {
  return (
    <ol aria-label="Recent reviews" className="grid gap-3">
      {sessions.map((s) => (
        <li key={s.id} className={`${panel} p-4`}>
          <p className="font-ui text-[13px] font-semibold text-ink-3">{s.completedAt ? new Date(s.completedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : ""}</p>
          <ul className="mt-1.5 grid gap-1">
            {s.outcomes.map((o) => (
              <li key={o.conceptId} className="text-[15px] text-ink">{o.text}</li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
