"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import RecallMark from "@/components/recallmap/RecallMark";
import { btnPrimary, field } from "@/components/recallmap/styles";
import { ApiRequestError, apiRequest } from "@/lib/auth/client";
import { paths } from "@/utils/paths";

const MAX_GOALS = 300;

/** First-run onboarding: two optional questions, then the workspace. Skipping is always allowed. */
export default function OnboardingForm({ firstName }: { firstName: string | null }) {
  const router = useRouter();
  const [level, setLevel] = useState("");
  const [goals, setGoals] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function finish(skip: boolean) {
    setBusy(true);
    setError("");
    try {
      if (!skip && (goals.trim() || level.trim())) {
        await apiRequest("/api/v1/me/learning-preferences", "PUT", { goals: goals.trim(), educationLevel: level.trim() || null });
      }
      await apiRequest("/api/v1/me/onboarding/complete", "POST");
      router.replace(paths.dashboard);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) {
        router.replace(paths.login);
        return;
      }
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 py-10">
      <RecallMark className="h-14 w-14" />
      <h1 className="mt-5 text-center font-ui text-3xl font-bold tracking-[-0.02em] text-ink">{firstName ? `Welcome, ${firstName}` : "Welcome to RecallMap"}</h1>
      <p className="mt-2 max-w-sm text-center text-base text-ink-2">Two quick questions help us tailor explanations. Both are optional, and you can change them later.</p>
      <form
        className="mt-8 w-full max-w-md space-y-5 rounded-[28px] border border-line bg-card p-7"
        onSubmit={(e) => {
          e.preventDefault();
          void finish(false);
        }}
      >
        <label className="block font-ui text-sm font-semibold text-ink">
          What are you studying, or at what level?
          <input className={`${field} mt-1.5`} value={level} onChange={(e) => setLevel(e.target.value)} maxLength={80} placeholder="For example: Year 11, or self-study" disabled={busy} />
        </label>
        <label className="block font-ui text-sm font-semibold text-ink">
          What would you like to achieve?
          <textarea className={`${field} mt-1.5 min-h-24`} value={goals} onChange={(e) => setGoals(e.target.value.slice(0, MAX_GOALS))} maxLength={MAX_GOALS} placeholder="Optional" disabled={busy} />
          <span className="mt-1 block text-right text-[12.5px] font-normal text-ink-3">{goals.length}/{MAX_GOALS}</span>
        </label>
        {error && <p role="alert" className="rounded-xl bg-amber-soft px-4 py-2.5 text-sm text-amber-ink">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => void finish(true)} disabled={busy} className="font-ui text-sm font-semibold text-brand-text underline underline-offset-4 hover:no-underline disabled:opacity-60">Skip for now</button>
          <button type="submit" disabled={busy} className={btnPrimary}>{busy ? "Saving..." : "Continue"}</button>
        </div>
      </form>
    </main>
  );
}
