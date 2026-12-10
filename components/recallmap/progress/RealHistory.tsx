"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { History } from "lucide-react";
import type { HistoryResponse } from "@/src/contracts/learner-intelligence";
import { EmptyState, PageHeader } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary } from "@/components/recallmap/styles";
import { ApiError } from "@/lib/recallmap/api";
import { useLibrary } from "@/lib/recallmap/library-store";
import { getStateHistory } from "@/lib/recallmap/learner-state-api";
import { ROUTES } from "@/src/contracts/learning/routes";
import { STATE_LABEL } from "@/src/contracts/learning/learner-state";
import { REASON_TEXT, shortDate } from "./adapter";
import SubjectPicker from "./SubjectPicker";
import { useLoaded } from "./useLearnerState";

const header = <PageHeader title="History" description="How what your answers show has changed, newest first." />;
type Item = HistoryResponse["items"][number];

/** Real History: every change of state, with the reason. Practice attempts and study sessions are listed on their own pages. */
export default function RealHistory() {
  const { subjects, loadState } = useLibrary();
  const params = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const [more, setMore] = useState<{ subjectId: string; items: Item[]; next: string | null } | null>(null);
  const [moreError, setMoreError] = useState("");
  const requested = params?.get("subject") ?? null;
  const subjectId = [picked, requested].find((x) => x && subjects.some((s) => s.id === x)) ?? subjects[0]?.id ?? null;
  const first = useLoaded(subjectId, (signal) => getStateHistory(subjectId!, { limit: 20 }, signal));

  if (loadState === "loading") return <div>{header}<p className="text-ink-2">Loading…</p></div>;
  if (!subjectId) return <div>{header}<EmptyState icon={History} title="No subjects yet" body="Changes appear here after you answer questions about your own material." action={<Link href={ROUTES.library} className={btnPrimary}>Open the library</Link>} /></div>;
  if (first.status === "loading") return <div>{header}<SubjectPicker subjects={subjects} value={subjectId} onChange={setPicked} /><p className="text-ink-2">Loading…</p></div>;
  if (first.status === "error") return <div>{header}<p role="alert" className="text-ink-2">{first.message} <button type="button" onClick={first.reload} className="font-semibold text-brand-text underline-offset-2 hover:underline">Try again</button></p></div>;

  const extra = more && more.subjectId === subjectId ? more : null;
  const items = [...first.data.items, ...(extra?.items ?? [])];
  const next = extra ? extra.next : first.data.nextCursor;
  const loadMore = async () => {
    try {
      const page = await getStateHistory(subjectId, { limit: 20, cursor: next });
      setMore({ subjectId, items: [...(extra?.items ?? []), ...page.items], next: page.nextCursor });
      setMoreError("");
    } catch (err) {
      setMoreError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    }
  };
  return (
    <div>
      {header}
      <SubjectPicker subjects={subjects} value={subjectId} onChange={setPicked} />
      {items.length === 0 ? (
        <EmptyState icon={History} title="No changes yet" body="Nothing has changed because no answers have been classified yet. Take a check in Practice and changes will appear here." action={<Link href={`${ROUTES.practice}?subject=${subjectId}`} className={btnPrimary}>Take a check in Practice</Link>} />
      ) : (
        <>
          <ol className="space-y-3" aria-label="State changes">
            {items.map((t) => (
              <li key={t.id} className="rounded-2xl border border-line bg-card p-4">
                <p className="font-ui text-[15px] font-semibold text-ink"><Link href={`${ROUTES.progress}?subject=${subjectId}`} className="underline-offset-2 hover:underline">{t.conceptName}</Link>: {t.from ? STATE_LABEL[t.from] : "First recorded"} to {STATE_LABEL[t.to]}</p>
                <p className="mt-1 text-[14px] text-ink-2">{shortDate(t.at)}. {REASON_TEXT[t.reason]}.</p>
              </li>
            ))}
          </ol>
          {moreError && <p role="alert" className="mt-3 text-ink-2">{moreError}</p>}
          {next && <div className="mt-4"><button type="button" className={btnSecondary} onClick={() => void loadMore()}>Show older changes</button></div>}
        </>
      )}
      <p className="mt-6 text-[14px] text-ink-3">Study sessions are listed under <Link href={ROUTES.sessions} className="font-semibold text-brand-text underline-offset-2 hover:underline">Sessions</Link>.</p>
    </div>
  );
}
