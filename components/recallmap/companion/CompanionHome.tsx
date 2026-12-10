"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MessageSquarePlus, MessagesSquare, Trash2 } from "lucide-react";
import type { CompanionOverviewDto, ConversationDto } from "@/src/contracts/companion";
import { ApiError } from "@/lib/recallmap/api";
import { deleteConversation, getOverview } from "@/lib/recallmap/companion-api";
import { useLibrary } from "@/lib/recallmap/library-store";
import CompanionChat, { EngineBadge } from "@/components/recallmap/companion/CompanionChat";
import { EmptyState } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary, panel, select } from "@/components/recallmap/styles";

function useOverview(subjectId: string | null) {
  const [data, setData] = useState<{ id: string; overview: CompanionOverviewDto } | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    getOverview(subjectId)
      .then((overview) => {
        if (cancelled) return;
        setData({ id: subjectId, overview });
        setError(null);
      })
      .catch((e) => !cancelled && setError({ id: subjectId, message: e instanceof ApiError ? e.message : "The companion could not be loaded." }));
    return () => { cancelled = true; };
  }, [subjectId, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { overview: data && data.id === subjectId ? data.overview : null, error: error && error.id === subjectId ? error.message : null, reload };
}

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** The Study Sessions screen for a signed-in learner: pick a subject, continue or start a conversation. */
export default function CompanionHome() {
  const { subjects, loadState } = useLibrary();
  const params = useSearchParams();
  const [subjectId, setSubjectId] = useState<string | null>(params.get("subject"));
  const active = subjects.find((s) => s.id === subjectId) ?? subjects[0] ?? null;
  const { overview, error, reload } = useOverview(active?.id ?? null);
  /** undefined: continue the latest conversation. null: a new one. A string: that conversation. */
  // A link with ?focus=<conceptId> (from a recommendation) opens a NEW conversation about that concept.
  const focusParam = params.get("focus");
  const [chosen, setChosen] = useState<string | null | undefined>(focusParam ? null : undefined);
  const [focus, setFocus] = useState(focusParam ?? "");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  /** Changes only when the learner switches subject or conversation, never when a conversation is created by sending, so a reply in flight is not lost. */
  const [epoch, setEpoch] = useState(0);

  const conversations = useMemo(() => overview?.conversations ?? [], [overview]);
  // Opening a subject continues its most recent conversation.
  const conversationId = chosen === undefined ? (conversations[0]?.id ?? null) : chosen;
  const current = useMemo(() => conversations.find((c) => c.id === conversationId) ?? null, [conversations, conversationId]);

  function pickSubject(id: string) {
    setSubjectId(id);
    setEpoch((e) => e + 1);
    setChosen(undefined);
    setFocus("");
    setConfirmId(null);
  }
  async function remove(id: string) {
    setConfirmId(null);
    try {
      await deleteConversation(id);
      if (conversationId === id) { setChosen(null); setEpoch((e) => e + 1); }
      setNotice("Conversation deleted.");
      reload();
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "The conversation could not be deleted.");
    }
  }
  const created = useCallback((c: ConversationDto) => setChosen(c.id), []);

  if (loadState === "loading") return <p role="status" className="text-base text-ink-2">Loading…</p>;
  if (!active) {
    return <EmptyState icon={MessagesSquare} title="Add a subject to start" body="Conversations belong to a subject. Create one in My Library and add some material." action={<Link href="/dashboard/library" className={btnPrimary}>Go to My Library</Link>} />;
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside aria-label="Conversations" className={`${panel} p-4 lg:self-start`}>
        <label className="block">
          <span className="font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3">Subject</span>
          <select value={active.id} onChange={(e) => pickSubject(e.target.value)} className={`${select} mt-1.5 w-full`}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <button onClick={() => { setChosen(null); setEpoch((e) => e + 1); setNotice(""); }} className={`${btnPrimary} mt-3 w-full`}><MessageSquarePlus className="h-4 w-4" />New conversation</button>
        {overview && overview.concepts.length > 0 && conversationId === null && (
          <label className="mt-3 block">
            <span className="text-[13px] text-ink-2">Focus on a concept (optional)</span>
            <select value={focus} onChange={(e) => setFocus(e.target.value)} className={`${select} mt-1 w-full`}>
              <option value="">No particular concept</option>
              {overview.concepts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {notice && <p role="status" className="mt-3 text-[13px] text-ink-2">{notice}</p>}
        <ul className="mt-4 space-y-1" aria-label="Previous conversations">
          {conversations.length === 0 && overview && <li className="text-[14px] text-ink-3">No conversations about this subject yet.</li>}
          {conversations.map((c) => (
            <li key={c.id} className={`group rounded-lg ${c.id === conversationId ? "bg-brand-soft" : "hover:bg-canvas"}`}>
              {confirmId === c.id ? (
                <div className="p-2.5 text-[13.5px]">
                  <p className="text-ink">Delete this conversation and its messages?</p>
                  <div className="mt-2 flex gap-2"><button onClick={() => remove(c.id)} className="font-ui font-semibold text-bad-ink hover:underline">Delete</button><button onClick={() => setConfirmId(null)} className="font-ui font-semibold text-ink-2 hover:underline">Cancel</button></div>
                </div>
              ) : (
                <div className="flex items-center gap-1 pr-1">
                  <button onClick={() => { setChosen(c.id); setEpoch((e) => e + 1); setNotice(""); }} aria-current={c.id === conversationId || undefined} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                    <span className="block truncate font-ui text-[14px] font-semibold text-ink">{c.title}</span>
                    <span className="text-[12.5px] text-ink-3">{c.messageCount} message{c.messageCount === 1 ? "" : "s"}, {when(c.lastMessageAt)}{c.focusConcept ? `, on ${c.focusConcept.name}` : ""}</span>
                  </button>
                  <button onClick={() => setConfirmId(c.id)} aria-label={`Delete conversation ${c.title}`} className="rounded-md p-1.5 text-ink-3 hover:bg-card hover:text-bad-ink focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"><Trash2 className="h-4 w-4" /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </aside>

      <section aria-label="Conversation" className="flex min-h-[28rem] flex-col rounded-[24px] border border-line bg-card lg:max-h-[78vh]">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate font-ui text-[17px] font-bold text-ink">{current?.title ?? "New conversation"}</h2>
            <p className="text-[13px] text-ink-2">{active.name}{current?.focusConcept ? `, on ${current.focusConcept.name}` : ""}</p>
          </div>
          {overview && <EngineBadge engine={overview.engine} />}
        </header>
        {error ? (
          <div className="p-5"><p role="alert" className="text-base font-semibold text-bad-ink">{error}</p><button onClick={reload} className={`${btnSecondary} mt-3`}>Try again</button></div>
        ) : !overview ? (
          <p role="status" className="p-5 text-base text-ink-2">Loading…</p>
        ) : (
          <CompanionChat
            key={`${active.id}:${epoch}`}
            subjectId={active.id}
            subjectName={active.name}
            conversationId={conversationId}
            engine={overview.engine}
            readiness={overview.readiness}
            concepts={overview.concepts}
            focusConceptId={focus || undefined}
            onConversationCreated={created}
            onChanged={reload}
          />
        )}
      </section>
    </div>
  );
}

/** The companion inside the study reader: the learner's most recent conversation about the subject, preferring this material. */
export function StudyCompanion({ subjectId, subjectName, materialId }: { subjectId: string; subjectName: string; materialId: string }) {
  const { overview, error, reload } = useOverview(subjectId);
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [epoch, setEpoch] = useState(0);
  if (error) return <div className="p-5"><p role="alert" className="text-base font-semibold text-bad-ink">{error}</p><button onClick={reload} className={`${btnSecondary} mt-3`}>Try again</button></div>;
  if (!overview) return <p role="status" className="p-5 text-base text-ink-2">Loading…</p>;
  const conversationId = chosen === undefined ? (overview.conversations[0]?.id ?? null) : chosen;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <EngineBadge engine={overview.engine} />
        <div className="flex items-center gap-3">
          <button onClick={() => { setChosen(null); setEpoch((e) => e + 1); }} className="font-ui text-sm font-semibold text-brand-text hover:underline">New conversation</button>
          <Link href={`/dashboard/sessions?subject=${subjectId}`} className="font-ui text-sm font-semibold text-brand-text hover:underline">All conversations</Link>
        </div>
      </div>
      <CompanionChat
        key={epoch}
        subjectId={subjectId}
        subjectName={subjectName}
        conversationId={conversationId}
        engine={overview.engine}
        readiness={overview.readiness}
        concepts={overview.concepts}
        materialId={materialId}
        onConversationCreated={(c) => setChosen(c.id)}
        onChanged={reload}
      />
    </div>
  );
}
