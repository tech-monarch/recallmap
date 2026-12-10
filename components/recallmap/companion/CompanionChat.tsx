"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, MessagesSquare, Send } from "lucide-react";
import { COMPANION_LIMITS, INTENT_LABEL, type ConversationDto, type EngineInfoDto, type Intent, type MessageDto, type ReadinessDto } from "@/src/contracts/companion";
import { ApiError } from "@/lib/recallmap/api";
import { createConversation, getConversation, retryMessage, sendMessage } from "@/lib/recallmap/companion-api";
import { CompanionBubble, LearnerBubble } from "@/components/recallmap/companion/MessageView";
import { field } from "@/components/recallmap/styles";

export type CompanionChatProps = {
  subjectId: string;
  subjectName: string;
  /** null starts a new conversation on the first message. */
  conversationId: string | null;
  engine: EngineInfoDto;
  readiness: ReadinessDto | null;
  /** Names of confirmed concepts, offered as things to ask about. */
  concepts: Array<{ id: string; name: string }>;
  /** Prefer passages from this material (the study screen). */
  materialId?: string;
  focusConceptId?: string;
  onConversationCreated: (c: ConversationDto) => void;
  /** Called after any change so lists can refresh. */
  onChanged?: () => void;
};

const QUICK: Array<Exclude<Intent, "ask">> = ["simpler", "deeper", "example", "analogy", "steps", "prerequisites", "related"];
const QUICK_SHORT: Record<Exclude<Intent, "ask">, string> = { simpler: "Explain more simply", deeper: "Go deeper", example: "Show an example", analogy: "Use an analogy", steps: "Step by step", prerequisites: "What comes first?", related: "What is it connected to?" };

export function EngineBadge({ engine }: { engine: EngineInfoDto }) {
  const sim = engine.kind === "simulated";
  return (
    <span title={engine.description} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-ui text-[12.5px] font-semibold ${sim ? "border-line-strong bg-canvas text-ink-2" : "border-brand-line bg-brand-soft text-brand-text"}`}>
      <Bot className="h-3.5 w-3.5" />
      {sim ? "Simulated companion, not an AI model" : engine.label}
    </span>
  );
}

export default function CompanionChat(p: CompanionChatProps) {
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState("");
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  /** A conversation this component just created already has its messages in state: do not load it again. */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const { conversationId, onChanged } = p;

  const mustLoad = conversationId !== null && conversationId !== createdId;
  const loading = mustLoad && loaded !== conversationId && loadError?.id !== conversationId;
  const error = actionError || (loadError && loadError.id === conversationId ? loadError.message : "");

  useEffect(() => {
    if (!conversationId || conversationId === createdId) return;
    const ctl = new AbortController();
    getConversation(conversationId, ctl.signal)
      .then((d) => {
        setMessages(d.messages);
        setLoaded(conversationId);
      })
      .catch((e) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setLoadError({ id: conversationId, message: e instanceof ApiError ? e.message : "The conversation could not be loaded." });
      });
    return () => ctl.abort();
  }, [conversationId, createdId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [messages.length, pending]);

  const submit = useCallback(
    async (intent: Intent, text?: string) => {
      if (pending) return;
      setActionError("");
      setPending(true);
      const shown = text ?? (intent === "ask" ? "" : INTENT_LABEL[intent]);
      setDraft(shown);
      try {
        let id = conversationId;
        if (!id) {
          const c = await createConversation(p.subjectId, p.focusConceptId);
          setCreatedId(c.id);
          id = c.id;
          p.onConversationCreated(c);
        }
        const r = await sendMessage(id, { intent, text, materialId: p.materialId });
        setMessages((m) => [...m, ...r.messages]);
        setInput("");
        onChanged?.();
      } catch (e) {
        // Nothing was stored for this attempt, so the learner's words go back in the box.
        setActionError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
        if (intent === "ask" && text) setInput(text);
      } finally {
        setDraft(null);
        setPending(false);
      }
    },
    [pending, conversationId, p, onChanged],
  );

  async function retry(messageId: string) {
    if (!conversationId || retrying) return;
    setRetrying(true);
    setActionError("");
    try {
      const r = await retryMessage(conversationId, messageId);
      const fresh = r.messages.find((m) => m.id === messageId);
      if (fresh) setMessages((m) => m.map((x) => (x.id === messageId ? fresh : x)));
    } catch (e) {
      setActionError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
    } finally {
      setRetrying(false);
    }
  }

  const hasReply = messages.some((m) => m.role === "companion" && m.status === "ok");
  const canAsk = !pending && input.trim().length > 0;
  const tooLong = input.length > COMPANION_LIMITS.maxQuestionChars;
  const empty = messages.length === 0 && !loading && !draft;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-64 flex-1 space-y-3 overflow-auto p-4 sm:p-5" aria-live="polite" aria-busy={pending || loading}>
        {loading && <p role="status" className="text-base text-ink-2">Loading the conversation…</p>}
        {empty && <EmptyChat {...p} onAsk={(t) => submit("ask", t)} disabled={pending} />}
        {messages.map((m) => (m.role === "learner" ? <LearnerBubble key={m.id} text={m.text} /> : <CompanionBubble key={m.id} msg={m} subjectId={p.subjectId} onRetry={retry} retrying={retrying} />))}
        {draft && <LearnerBubble text={draft} />}
        {pending && (
          <p role="status" className="rm-dots flex items-center gap-2 text-[14px] text-ink-3">
            <span className="flex gap-1"><span className="h-1.5 w-1.5 rounded-full bg-ink-3" /><span className="h-1.5 w-1.5 rounded-full bg-ink-3" /><span className="h-1.5 w-1.5 rounded-full bg-ink-3" /></span>
            Looking through your material…
          </p>
        )}
        {error && <p role="alert" className="text-sm font-semibold text-bad-ink">{error}</p>}
        <div ref={endRef} />
      </div>

      <div className="space-y-3 border-t border-line p-4 sm:p-5">
        {hasReply && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Follow-up actions">
            {QUICK.filter((i) => p.engine.intents.includes(i)).map((i) => (
              <button key={i} disabled={pending} onClick={() => submit(i)} className="rounded-full border border-line-strong bg-card px-3.5 py-1.5 font-ui text-[13px] font-semibold text-ink transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand-text disabled:opacity-50">{QUICK_SHORT[i]}</button>
            ))}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); if (canAsk && !tooLong) void submit("ask", input.trim()); }} className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (canAsk && !tooLong) void submit("ask", input.trim()); } }}
            rows={1}
            placeholder={`Ask about ${p.subjectName}`}
            aria-label="Ask the companion"
            className={`${field} max-h-40 min-h-[46px] min-w-0 flex-1 resize-y`}
          />
          <button type="submit" disabled={!canAsk || tooLong} aria-label="Send" className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-brand text-white transition-colors hover:bg-brand-deep disabled:opacity-40"><Send className="h-4 w-4" /></button>
        </form>
        {tooLong && <p role="alert" className="text-[13px] font-semibold text-bad-ink">Questions can be up to {COMPANION_LIMITS.maxQuestionChars} characters.</p>}
      </div>
    </div>
  );
}

function EmptyChat({ subjectName, readiness, concepts, engine, onAsk, disabled }: CompanionChatProps & { onAsk: (t: string) => void; disabled: boolean }) {
  if (readiness && readiness.readyMaterials === 0) {
    return (
      <div className="rounded-2xl border border-line bg-canvas p-5">
        <p className="flex items-center gap-2 font-ui text-[15px] font-bold text-ink"><MessagesSquare className="h-4 w-4" />Nothing to look through yet</p>
        <p className="mt-1.5 text-base text-ink-2">{subjectName} has no processed material. Add a file or paste your notes in My Library, wait for it to finish processing, then ask your questions here.</p>
        <Link href="/dashboard/library" className="mt-3 inline-block font-ui text-sm font-semibold text-brand-text hover:underline">Go to My Library</Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <p className="font-ui text-[17px] font-bold text-ink">Ask about {subjectName}</p>
        <p className="mt-1 text-base text-ink-2">{engine.description}</p>
      </div>
      {readiness && readiness.confirmedConcepts === 0 && readiness.proposedConcepts > 0 && (
        <p className="rounded-xl bg-brand-soft px-3.5 py-2.5 text-[14.5px] text-brand-text">
          {readiness.proposedConcepts} suggested concept{readiness.proposedConcepts === 1 ? " is" : "s are"} waiting for your review. The companion only uses concepts you have confirmed, so for now it answers from your materials alone. <Link href="/dashboard/library" className="font-semibold underline">Review them in the Knowledge Map</Link>.
        </p>
      )}
      {concepts.length > 0 && (
        <div>
          <p className="mb-1.5 text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">From your concept map</p>
          <div className="flex flex-wrap gap-1.5">
            {concepts.slice(0, 6).map((c) => (
              <button key={c.id} disabled={disabled} onClick={() => onAsk(`What is ${c.name}?`)} className="rounded-full border border-line-strong bg-card px-3.5 py-1.5 font-ui text-[13px] font-semibold text-ink hover:border-brand hover:bg-brand-soft hover:text-brand-text disabled:opacity-50">What is {c.name}?</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
