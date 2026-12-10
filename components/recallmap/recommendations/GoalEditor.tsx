"use client";

import { useState } from "react";
import { ApiError } from "@/lib/recallmap/api";
import { createGoal } from "@/lib/recallmap/recommendations-api";
import { btnPrimary, field } from "@/components/recallmap/styles";
import type { GoalDto } from "@/src/contracts/recommendations-api";

/** Set a goal: a title, the confirmed concepts it covers, and an optional date. Progress later counts concepts demonstrated, never a percentage of knowledge. */
export default function GoalEditor({ subjectId, concepts, onCreated }: { subjectId: string; concepts: Array<{ id: string; name: string }>; onCreated: (g: GoalDto) => void }) {
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = title.trim().length > 0 && picked.size > 0 && picked.size <= 30;

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const g = await createGoal(subjectId, { title: title.trim(), conceptIds: [...picked], ...(date ? { targetDate: date } : {}) });
      setTitle("");
      setPicked(new Set());
      setDate("");
      onCreated(g);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the goal. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!concepts.length) return <p className="text-sm text-ink-2">Confirm some concepts in your Knowledge Map to set a goal.</p>;
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 font-ui text-sm font-semibold text-ink">
        Goal
        <input className={field} value={title} maxLength={120} placeholder="For example: understand joins" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-ui text-sm font-semibold text-ink">Concepts it covers</legend>
        <div className="flex max-h-56 flex-col gap-1 overflow-y-auto pr-1">
          {concepts.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={picked.has(c.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(c.id);
                  else next.delete(c.id);
                  setPicked(next);
                }}
              />
              {c.name}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 font-ui text-sm font-semibold text-ink">
        Target date (optional)
        <input className={field} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-ink-2">{error}</p>}
      <div>
        <button type="button" className={btnPrimary} disabled={!ready || busy} onClick={() => void submit()}>
          Save goal
        </button>
      </div>
    </div>
  );
}
