"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import type { AssessmentDto, CoverageDto } from "@/src/contracts/assessment";
import { composeAssessment, getCoverage, getHistory, retake, summaryText } from "@/lib/recallmap/assessment-api";
import { useLibrary } from "@/lib/recallmap/library-store";
import { DemoBadge, EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary, cardTitle, panel, select } from "@/components/recallmap/styles";

type Kind = "practice" | "check" | "follow_up";
const KIND_LABEL: Record<Kind, string> = { practice: "Practice", check: "Check", follow_up: "Follow-up" };

/**
 * Practice: choose confirmed concepts, answer questions built from your own materials, read what you answered. It never calls a concept
 * you have not practised a weakness: "not assessed" is simply not yet asked.
 */
export default function PracticeHome() {
  const { subjects, isDemo } = useLibrary();
  const params = useSearchParams();
  const router = useRouter();
  const [subjectId, setSubjectId] = useState<string | null>(params.get("subject"));
  const active = subjectId && subjects.some((s) => s.id === subjectId) ? subjectId : (subjects[0]?.id ?? null);

  if (isDemo) {
    return (
      <div>
        <PageHeader title="Practice" description="Answer questions built from your own materials." actions={<DemoBadge />} />
        <EmptyState icon={ClipboardCheck} title="Sign in to practise" body="Practice uses your own materials and confirmed concepts. Sign in, add a material and confirm its concepts to begin." action={<Link href="/dashboard/library" className={btnPrimary}>Go to My Library</Link>} />
      </div>
    );
  }
  if (!subjects.length || !active) {
    return (
      <div>
        <PageHeader title="Practice" description="Answer questions built from your own materials." />
        <EmptyState icon={ClipboardCheck} title="Nothing to practise yet" body="Add a subject and a material in My Library, then confirm its concepts." action={<Link href="/dashboard/library" className={btnPrimary}>Go to My Library</Link>} />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader title="Practice" description="Answer questions built from your own materials. Each answer is recorded as evidence of what you showed." />
      <div className="flex items-center gap-3">
        <label htmlFor="practice-subject" className="text-sm text-ink-2">Subject</label>
        <select id="practice-subject" className={select} value={active} onChange={(e) => { setSubjectId(e.target.value); router.replace(`/dashboard/practice?subject=${e.target.value}`); }}>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <Hub key={active} subjectId={active} preset={{ concepts: params.get("concepts")?.split(",").filter(Boolean) ?? [], kind: (params.get("kind") as Kind | null) ?? "check" }} />
    </div>
  );
}

function Hub({ subjectId, preset }: { subjectId: string; preset: { concepts: string[]; kind: Kind } }) {
  const router = useRouter();
  const [coverage, setCoverage] = useState<CoverageDto | null>(null);
  const [history, setHistory] = useState<AssessmentDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(preset.concepts));
  const [kind, setKind] = useState<Kind>(preset.kind);
  const [size, setSize] = useState(8);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = new AbortController();
    Promise.all([getCoverage(subjectId, c.signal), getHistory(subjectId, c.signal)])
      .then(([cov, hist]) => { setCoverage(cov); setHistory(hist.items); })
      .catch((e: Error) => { if (e.name !== "AbortError") setError(e.message); });
    return () => c.abort();
  }, [subjectId]);

  const open = useMemo(() => history.flatMap((a) => a.attempts.filter((t) => t.status === "in_progress").map((t) => ({ a, t })))[0], [history]);
  if (error && !coverage) return <p role="alert" className="text-base text-ink-2">{error}</p>;
  if (!coverage) return <p className="text-base text-ink-2">Loading…</p>;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await composeAssessment(subjectId, { kind, conceptIds: [...picked], size });
      router.push(`/dashboard/practice/attempt/${r.attempt.id}`);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const again = async (a: AssessmentDto) => {
    try { router.push(`/dashboard/practice/attempt/${(await retake(a.id)).id}`); } catch (e) { setError((e as Error).message); }
  };
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-6">
      {open && (
        <div className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
          <p className="text-base text-ink">You have an unfinished attempt: {open.a.title}</p>
          <Link className={btnPrimary} href={`/dashboard/practice/attempt/${open.t.id}`}>Continue</Link>
        </div>
      )}
      <section aria-label="Start practising" className={`${panel} space-y-4 p-5`}>
        <h3 className={cardTitle}>Choose what to practise</h3>
        <p className="text-sm text-ink-2">{coverage.generator.description}</p>
        {coverage.concepts.length === 0 ? (
          <p className="text-base text-ink-2">{coverage.proposedConcepts > 0 ? `${coverage.proposedConcepts} suggested concepts are waiting for your review. Practice only uses concepts you have confirmed.` : "No confirmed concepts yet. Confirm concepts in the knowledge map to practise them."}</p>
        ) : (
          <fieldset className="space-y-2">
            <legend className="sr-only">Concepts</legend>
            {coverage.concepts.map((c) => (
              <label key={c.conceptId} className="flex cursor-pointer items-center gap-3 text-base text-ink">
                <input type="checkbox" checked={picked.has(c.conceptId)} onChange={() => toggle(c.conceptId)} />
                <span className="flex-1">{c.name}</span>
                <span className="text-sm text-ink-3">{c.answers > 0 ? `${c.answers} answered` : "not asked yet"}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-ink-2" htmlFor="practice-kind">Kind</label>
          <select id="practice-kind" className={select} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
          <label className="text-sm text-ink-2" htmlFor="practice-size">Questions</label>
          <select id="practice-size" className={select} value={size} onChange={(e) => setSize(Number(e.target.value))}>{[4, 8, 12, 20].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          <button className={btnPrimary} disabled={busy || picked.size === 0} onClick={start}>Start</button>
        </div>
        {error && <p role="alert" className="text-sm text-ink-2">{error}</p>}
      </section>
      <section aria-label="History">
        <h3 className={`${cardTitle} mb-3`}>Your attempts</h3>
        {history.length === 0 ? <p className="text-base text-ink-2">Nothing yet. Your attempts will be listed here.</p> : (
          <ul className="space-y-3">
            {history.map((a) => (
              <li key={a.id} className={`${panel} space-y-2 p-4`}>
                <p className="font-ui text-[15px] font-semibold text-ink">{a.title}</p>
                <ul className="space-y-1">{a.attempts.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3 text-sm text-ink-2">
                    <span>Attempt {t.attemptNo}: {t.status === "graded" && t.summary ? summaryText(t.summary) : t.status === "in_progress" ? "in progress" : "set aside"}</span>
                    {t.status !== "abandoned" && <Link className="underline" href={`/dashboard/practice/attempt/${t.id}`}>{t.status === "graded" ? "Review" : "Continue"}</Link>}
                  </li>
                ))}</ul>
                {!a.attempts.some((t) => t.status === "in_progress") && <button className={btnSecondary} onClick={() => again(a)}>Try again</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
