"use client";

import { useCallback, useEffect, useState } from "react";
import type { GoalDto, LearningPathResponse } from "@/src/contracts/recommendations-api";
import { deleteGoal, getGoals, getLearningPath } from "@/lib/recallmap/recommendations-api";
import { btnSecondary, cardTitle, featurePanel } from "@/components/recallmap/styles";
import GoalEditor from "./GoalEditor";
import LearningPath from "./LearningPath";
import RecommendationList from "./RecommendationList";

/**
 * The whole B8 screen for one subject: suggestions, goals and the learning path. The integration owner mounts it on a page (see
 * docs/phases/B8_DELIVERY.md); it needs only the subject id. Goal progress is a count of concepts demonstrated, never a percentage.
 */
export default function RecommendationsPanel({ subjectId, navigate }: { subjectId: string; navigate?: (href: string) => void }) {
  const [goals, setGoals] = useState<GoalDto[]>([]);
  const [goalId, setGoalId] = useState<string | null>(null);
  const [path, setPath] = useState<LearningPathResponse | null>(null);
  const [all, setAll] = useState<Array<{ id: string; name: string }>>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ac = new AbortController();
    getGoals(subjectId, ac.signal).then((r) => setGoals(r.items.filter((g) => g.status !== "archived"))).catch(() => undefined);
    getLearningPath(subjectId, null, ac.signal).then((r) => setAll(r.steps.map((s) => ({ id: s.conceptId, name: s.name })))).catch(() => undefined);
    return () => ac.abort();
  }, [subjectId, tick]);
  useEffect(() => {
    const ac = new AbortController();
    getLearningPath(subjectId, goalId, ac.signal).then(setPath).catch(() => undefined);
    return () => ac.abort();
  }, [subjectId, goalId, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return (
    <div className="flex flex-col gap-6">
      <section className={`${featurePanel} p-5`}>
        <h2 className={cardTitle}>Suggested next steps</h2>
        <div className="mt-3">
          <RecommendationList subjectId={subjectId} navigate={navigate} />
        </div>
      </section>

      <section className={`${featurePanel} p-5`} aria-label="Goals">
        <h2 className={cardTitle}>Your goals</h2>
        {goals.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {goals.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line px-3 py-2">
                <span className="min-w-0 flex-1 font-ui text-sm font-semibold text-ink">{g.title}</span>
                <span className="text-sm text-ink-2">{g.status === "achieved" ? "Achieved" : `${g.progress.demonstrated} of ${g.progress.total} concepts demonstrated`}</span>
                <button type="button" className={btnSecondary} aria-pressed={goalId === g.id} onClick={() => setGoalId(goalId === g.id ? null : g.id)}>
                  {goalId === g.id ? "Show everything" : "Show path"}
                </button>
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => {
                    if (goalId === g.id) setGoalId(null);
                    void deleteGoal(g.id).finally(reload);
                  }}
                >
                  Archive
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4">
          <GoalEditor subjectId={subjectId} concepts={all} onCreated={reload} />
        </div>
      </section>

      <section className={`${featurePanel} p-5`} aria-label="Learning path">
        <h2 className={cardTitle}>{goalId ? "Path to your goal" : "Order to study in"}</h2>
        <div className="mt-3">{path ? <LearningPath steps={path.steps} /> : <p role="status" className="text-sm text-ink-3">Working out an order…</p>}</div>
      </section>
    </div>
  );
}
