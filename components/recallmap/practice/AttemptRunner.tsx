"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Check, Flag, Loader2 } from "lucide-react";
import type { AttemptDto, ResultItemDto, ServedItemDto } from "@/src/contracts/assessment";
import { abandonAttempt, flagQuestion, getAttempt, saveAnswer, submitAttempt, summaryText } from "@/lib/recallmap/assessment-api";
import { btnPrimary, btnSecondary, btnSoft, cardTitle, field, panel } from "@/components/recallmap/styles";

type Response = ServedItemDto["response"];
const OUTCOME_LABEL: Record<ResultItemDto["outcome"], string> = { correct: "Correct", partial: "Partly correct", incorrect: "Not quite", skipped: "Skipped", ungradable: "Not counted", removed: "Removed" };

/** Answer an attempt, then read the result. Answers are saved as you go, so leaving and coming back loses nothing. */
export default function AttemptRunner({ attemptId, backHref }: { attemptId: string; backHref?: string }) {
  const [attempt, setAttempt] = useState<AttemptDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"submit" | "abandon" | null>(null);
  const [saved, setSaved] = useState<Record<number, "saving" | "saved" | "error">>({});

  const load = useCallback(() => {
    const c = new AbortController();
    getAttempt(attemptId, c.signal).then(setAttempt).catch((e: Error) => { if (e.name !== "AbortError") setError(e.message); });
    return () => c.abort();
  }, [attemptId]);
  useEffect(() => load(), [load]);

  if (error && !attempt) return <p role="alert" className="text-base text-ink-2">{error}</p>;
  if (!attempt) return <p className="text-base text-ink-2">Loading…</p>;
  const back = backHref ?? `/dashboard/practice?subject=${attempt.subjectId}`;

  const save = async (position: number, response: Response) => {
    setSaved((s) => ({ ...s, [position]: "saving" }));
    try {
      const item = await saveAnswer(attempt.id, position, response);
      setAttempt((a) => (a && a.items ? { ...a, items: a.items.map((i) => (i.position === position ? item : i)) } : a));
      setSaved((s) => ({ ...s, [position]: "saved" }));
    } catch (e) {
      setSaved((s) => ({ ...s, [position]: "error" }));
      setError((e as Error).message);
    }
  };

  if (attempt.status === "abandoned") {
    return (
      <div className={`${panel} space-y-3 p-5`}>
        <h3 className={cardTitle}>This attempt was set aside</h3>
        <p className="text-base text-ink-2">Nothing was recorded from it.</p>
        <Link href={back} className={btnSecondary}>Back to Practice</Link>
      </div>
    );
  }

  if (attempt.status === "graded" && attempt.results) return <Results attempt={attempt} backHref={back} onFlagged={load} />;

  const items = attempt.items ?? [];
  const unanswered = items.filter((i) => !i.removed && !i.response).length;
  const submit = async () => {
    setBusy("submit");
    setError(null);
    try { setAttempt(await submitAttempt(attempt.id)); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const abandon = async () => {
    setBusy("abandon");
    try { setAttempt(await abandonAttempt(attempt.id)); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className={cardTitle}>{attempt.title}</h3>
        <p className="text-sm text-ink-2">Answer what you can. A question you leave blank is not counted either way. Your answers are saved as you go.</p>
      </div>
      <ol className="space-y-4">
        {items.map((it) => (
          <li key={it.position} className={`${panel} space-y-3 p-5`}>
            <p className="font-ui text-[12.5px] font-semibold text-ink-3">Question {it.position} of {items.length} · {it.concept.name}</p>
            <QuestionInput item={it} onChange={(r) => save(it.position, r)} />
            {saved[it.position] === "saving" && <p className="text-xs text-ink-3">Saving…</p>}
            {saved[it.position] === "saved" && <p className="inline-flex items-center gap-1 text-xs text-ink-3"><Check className="h-3 w-3" /> Saved</p>}
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="text-sm text-ink-2">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnPrimary} disabled={busy !== null} onClick={submit}>{busy === "submit" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Submit answers</button>
        <Link href={back} className={btnSecondary}>Continue later</Link>
        <button className={btnSoft} disabled={busy !== null} onClick={abandon}>Set this attempt aside</button>
      </div>
      {unanswered > 0 && <p className="text-sm text-ink-2">{unanswered} {unanswered === 1 ? "question is" : "questions are"} blank. Blank questions are not counted as wrong.</p>}
    </div>
  );
}

function QuestionInput({ item, onChange }: { item: ServedItemDto; onChange: (r: Response) => void }) {
  const name = `q-${item.position}`;
  const [text, setText] = useState(item.response?.kind === "text" ? item.response.text : "");
  if (item.removed) return <p className="text-base text-ink-2">{item.prompt} It will not be counted.</p>;
  return (
    <fieldset className="space-y-3">
      <legend className="text-base font-medium text-ink">{item.prompt}</legend>
      {item.format === "multiple_choice" && item.options?.map((o) => (
        <label key={o.key} className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-line px-3.5 py-2.5 text-base text-ink hover:border-brand">
          <input type="radio" name={name} checked={item.response?.kind === "option" && item.response.optionKey === o.key} onChange={() => onChange({ kind: "option", optionKey: o.key })} />
          {o.text}
        </label>
      ))}
      {item.format === "true_false" && ([true, false] as const).map((v) => (
        <label key={String(v)} className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-line px-3.5 py-2.5 text-base text-ink hover:border-brand">
          <input type="radio" name={name} checked={item.response?.kind === "boolean" && item.response.value === v} onChange={() => onChange({ kind: "boolean", value: v })} />
          {v ? "True" : "False"}
        </label>
      ))}
      {item.format === "short_answer" && (
        <input className={field} aria-label={`Answer to question ${item.position}`} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(text.trim() ? { kind: "text", text } : null)} />
      )}
      {item.response && <button type="button" className="text-sm text-ink-3 underline" onClick={() => { setText(""); onChange(null); }}>Clear my answer</button>}
    </fieldset>
  );
}

function Results({ attempt, backHref, onFlagged }: { attempt: AttemptDto; backHref: string; onFlagged: () => void }) {
  const s = attempt.summary!;
  return (
    <div className="space-y-5">
      <div className={`${panel} space-y-1 p-5`}>
        <h3 className={cardTitle}>{attempt.title}</h3>
        <p className="text-lg font-semibold text-ink" role="status">{summaryText(s)}</p>
        <p className="text-sm text-ink-2">This shows what you answered in this sitting. It is evidence, not a verdict on what you know. Questions you skipped are not counted.</p>
      </div>
      <ol className="space-y-4">{attempt.results!.map((r) => <ResultCard key={r.position} r={r} onFlagged={onFlagged} />)}</ol>
      <Link href={backHref} className={btnPrimary}>Back to Practice</Link>
    </div>
  );
}

function ResultCard({ r, onFlagged }: { r: ResultItemDto; onFlagged: () => void }) {
  const [flagging, setFlagging] = useState(false);
  const [reason, setReason] = useState<"incorrect" | "unclear" | "not_in_materials" | "other">("incorrect");
  const [err, setErr] = useState<string | null>(null);
  const yours = r.yourResponse ? (r.yourResponse.kind === "text" ? r.yourResponse.text : r.yourResponse.kind === "boolean" ? (r.yourResponse.value ? "True" : "False") : (r.yourResponse.optionText ?? "")) : null;
  return (
    <li className={`${panel} space-y-2 p-5`}>
      <p className="font-ui text-[12.5px] font-semibold text-ink-3">Question {r.position} · {r.concept.name}</p>
      <p className="text-base font-medium text-ink">{r.prompt}</p>
      <p className="font-ui text-sm font-semibold text-ink"><span className="sr-only">Result: </span>{OUTCOME_LABEL[r.outcome]}</p>
      {r.options && (
        <ul className="space-y-1">
          {r.options.map((o) => <li key={o.key} className="text-base text-ink-2">{o.text}{o.isCorrect ? " (correct answer)" : ""}{o.wasChosen ? " (your answer)" : ""}</li>)}
        </ul>
      )}
      {!r.options && yours && <p className="text-base text-ink-2">Your answer: {yours}</p>}
      {!r.options && r.correctAnswer && r.outcome !== "removed" && <p className="text-base text-ink-2">Correct answer: {r.correctAnswer}</p>}
      {r.feedback.note && <p className="text-sm text-ink-2">{r.feedback.note}</p>}
      {r.feedback.source?.quote && (
        <p className="text-sm text-ink-2">From your notes, {r.feedback.source.materialTitle}: {r.feedback.source.href ? <Link className="underline" href={r.feedback.source.href}>read the passage</Link> : null}</p>
      )}
      {r.feedback.source && !r.feedback.source.quote && <p className="text-sm text-ink-3">The passage this question came from is no longer available.</p>}
      {r.canFlag && !flagging && <button className="inline-flex items-center gap-1 text-sm text-ink-3 underline" onClick={() => setFlagging(true)}><Flag className="h-3 w-3" /> This question is wrong or unclear</button>}
      {flagging && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-ink-2" htmlFor={`why-${r.position}`}>What is wrong with it?</label>
          <select id={`why-${r.position}`} className="rounded-[10px] border border-line-strong bg-card px-3 py-2 text-sm" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
            <option value="incorrect">The answer is incorrect</option>
            <option value="unclear">It is unclear</option>
            <option value="not_in_materials">It is not in my materials</option>
            <option value="other">Something else</option>
          </select>
          <button className={btnSoft} onClick={() => flagQuestion(r.questionId, reason).then(onFlagged).catch((e: Error) => setErr(e.message))}>Remove this question</button>
          {err && <span role="alert" className="text-sm text-ink-2">{err}</span>}
        </div>
      )}
    </li>
  );
}
