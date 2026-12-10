"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import type { ReviewOverviewResponse } from "@/src/contracts/retention-api";
import { links } from "@/src/contracts/learning";
import { ApiError } from "@/lib/recallmap/api";
import { addToReview, attemptPath, closeReview, getReviewOverview, startReview, stopReviewing } from "@/lib/recallmap/retention-api";
import { useLibrary } from "@/lib/recallmap/library-store";
import { EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary, cardTitle, panel, select } from "@/components/recallmap/styles";
import DueList from "./DueList";
import ReviewHistory from "./ReviewHistory";
import { EligibleList, UpcomingList } from "./UpcomingList";
import { countWording, whenWording } from "./wording";

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The Review page for a signed-in learner: what to refresh, start a short retrieval session, see how it went, tune the list. */
export default function ReviewHome() {
  const { subjects, loadState, isDemo } = useLibrary();
  const params = useSearchParams();
  const router = useRouter();
  const [subjectId, setSubjectId] = useState<string | null>(params.get("subject"));
  const active = subjects.find((s) => s.id === subjectId) ?? subjects[0] ?? null;
  const [data, setData] = useState<{ id: string; overview: ReviewOverviewResponse } | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [skipped, setSkipped] = useState<{ names: string[]; attemptId: string } | null>(null);
  const activeId = active?.id ?? null;

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    getReviewOverview(activeId)
      .then((overview) => { if (!cancelled) { setData({ id: activeId, overview }); setError(null); } })
      .catch((e) => { if (!cancelled) setError({ id: activeId, text: message(e, "Review could not be loaded.") }); });
    return () => { cancelled = true; };
  }, [activeId, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const overview = data && data.id === activeId ? data.overview : null;
  const loadError = error && error.id === activeId ? error.text : null;

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setNotice("");
    try { await fn(); setNotice(done); reload(); } catch (e) { setNotice(message(e, "That did not work. Please try again.")); } finally { setBusy(false); }
  }
  async function start() {
    if (!activeId) return;
    setBusy(true);
    setNotice("");
    try {
      const s = await startReview(activeId);
      if (s.skipped && s.skipped.length > 0) { setSkipped({ names: s.skipped.map((c) => c.name), attemptId: s.attemptId }); reload(); }
      else router.push(attemptPath(s.attemptId));
    } catch (e) {
      setNotice(message(e, "The review could not be started. Please try again."));
    } finally { setBusy(false); }
  }

  if (isDemo) return <EmptyState icon={RefreshCw} title="Sign in to review" body="Reviews are built from your own answers, so they need your account." />;
  if (loadState === "loading") return <p role="status" className="text-base text-ink-2">Loading…</p>;
  if (!active) return <EmptyState icon={RefreshCw} title="Add a subject to start" body="Reviews belong to a subject. Create one in My Library and take a check in Practice." action={<Link href="/dashboard/library" className={btnPrimary}>Go to My Library</Link>} />;

  const next = overview?.upcoming[0];
  return (
    <div className="space-y-6">
      <PageHeader title="Review" description="A short refresh of what you have shown you know, spaced so it stays with you. Each time you remember a concept, the gap before the next refresh grows." />
      <label className="block max-w-sm">
        <span className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">Subject</span>
        <select value={active.id} onChange={(e) => { setSubjectId(e.target.value); setSkipped(null); setNotice(""); }} className={`${select} mt-1.5 w-full`}>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>

      <div aria-live="polite">{notice && <p role="status" className="text-sm text-ink-2">{notice}</p>}</div>
      {loadError && <p role="alert" className="text-sm text-ink-2">{loadError}</p>}
      {!overview && !loadError && <p role="status" className="text-base text-ink-2">Loading…</p>}

      {overview && (
        <>
          {overview.notice && <p role="status" className={`${panel} p-3 text-sm text-ink-2`}>{overview.notice}</p>}

          {skipped && (
            <div role="status" className={`${panel} space-y-2 p-4`}>
              <p className="text-[15px] text-ink">No questions are available yet for: {skipped.names.join(", ")}. They will stay on your list.</p>
              <Link href={attemptPath(skipped.attemptId)} className={btnPrimary}>Continue with the rest</Link>
            </div>
          )}

          {overview.openSession && (
            <section aria-label="Review in progress" className={`${panel} space-y-3 p-4`}>
              <h2 className={cardTitle}>{overview.openSession.stale ? "An unfinished review" : "A review is in progress"}</h2>
              <p className="text-sm text-ink-2">{overview.openSession.stale ? "This one was left open. Pick it up, or close it to start a fresh one." : "Pick up where you left off, or close it to start a fresh one."}</p>
              <div className="flex flex-wrap gap-2">
                <Link href={attemptPath(overview.openSession.attemptId)} className={btnPrimary}>Continue review</Link>
                <button type="button" disabled={busy} onClick={() => act(() => closeReview(overview.openSession!.id), "Review closed.")} className={btnSecondary}>Close this review</button>
              </div>
            </section>
          )}

          <section aria-label="To refresh" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitle}>{overview.due.length > 0 ? countWording(overview.due.length) : "To refresh"}</h2>
              {overview.due.length > 0 && <button type="button" disabled={busy || Boolean(overview.openSession)} onClick={start} className={btnPrimary}>Start review</button>}
            </div>
            {overview.due.length > 0 ? (
              <DueList items={overview.due} busy={busy} onStop={(id) => act(() => stopReviewing(active.id, id), "Stopped reviewing that concept.")} />
            ) : overview.counts.scheduled > 0 ? (
              <p className="text-base text-ink-2">Nothing is due. {next ? `Next review ${whenWording(next.dueAt)}.` : ""}</p>
            ) : (
              <p className="text-base text-ink-2">Reviews begin once you have demonstrated a concept. <Link href={links.takeAssessment(active.id, [], "check")} className="font-ui text-sm font-semibold text-brand-text underline-offset-4 hover:underline">Take a check in Practice</Link>.</p>
            )}
          </section>

          {overview.upcoming.length > 0 && (
            <section aria-label="Coming up" className="space-y-3">
              <h2 className={cardTitle}>Coming up</h2>
              <UpcomingList items={overview.upcoming} />
            </section>
          )}

          {overview.eligible.length > 0 && (
            <section aria-label="Add to review" className="space-y-3">
              <h2 className={cardTitle}>Add to review</h2>
              <EligibleList items={overview.eligible} busy={busy} onAdd={(id) => act(() => addToReview(active.id, id), "Added to your reviews.")} />
            </section>
          )}

          {overview.recentSessions.length > 0 && (
            <section aria-label="How your reviews went" className="space-y-3">
              <h2 className={cardTitle}>How your reviews went</h2>
              <ReviewHistory sessions={overview.recentSessions} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
