"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ChevronDown, ChevronRight, FileText, GitMerge, Plus, RotateCcw, Sparkles, Trash2, User, X } from "lucide-react";
import type { ConceptDto, EdgeDto, EvidenceItemDto, GraphDto } from "@/src/contracts/graph";
import { btnPrimary, btnSecondary, btnSoft, cardTitle, field, select as selectCls } from "@/components/recallmap/styles";
import type { Done, SubjectGraph } from "@/lib/recallmap/graph-api";
import { CAP_REASON, DROP_REASON, describeRun, edgeLabel, statusLabel } from "./labels";

export type Selection = { kind: "concept" | "edge"; id: string } | null;
type PanelProps = { graph: GraphDto; api: SubjectGraph; select: (s: Selection) => void; notify: (m: string) => void };

const badge = (tone: "brand" | "ok" | "amber" | "plain") =>
  `inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${tone === "brand" ? "bg-brand-soft text-brand-text" : tone === "ok" ? "bg-ok-soft text-ok-ink" : tone === "amber" ? "bg-amber-soft text-amber-ink" : "bg-idle-soft text-ink-2"}`;
const nameOf = (g: GraphDto, id: string) => g.concepts.find((c) => c.id === id)?.name ?? "?";

/** Shows the failure of an action where the learner is looking, and reports success to the page's live region. */
function useAction(notify: (m: string) => void) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(p: Promise<Done<T>>, ok?: string): Promise<Done<T>> => {
      setBusy(true);
      setErr("");
      const r = await p;
      setBusy(false);
      if (!r.ok) setErr(r.message);
      else if (ok) notify(ok);
      return r;
    },
    [notify],
  );
  return { err, busy, run, setErr };
}
const ErrorLine = ({ msg }: { msg: string }) => (msg ? <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{msg}</p> : null);

/* --------------------------------------------------------------- evidence */

/**
 * Where something came from, always checked against the current text. Three honest states: a passage that is really there
 * (with a link that opens the material at it), a passage that can no longer be located, and a source that was deleted.
 */
export function EvidenceList({ target, api, compact = false }: { target: { conceptId?: string; edgeId?: string }; api: SubjectGraph; compact?: boolean }) {
  const [items, setItems] = useState<EvidenceItemDto[] | null>(null);
  const [err, setErr] = useState("");
  const [cleared, setCleared] = useState(0);
  const key = target.conceptId ?? target.edgeId;
  useEffect(() => {
    let alive = true;
    void api.loadEvidence(target).then((r) => {
      if (!alive) return;
      if (r.ok) setItems(r.value);
      else setErr(r.message);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the thing or its evidence counts change
  }, [key, cleared]);
  if (err) return <p role="alert" className="text-sm font-semibold text-bad-ink">{err}</p>;
  if (!items) return <p role="status" className="text-sm text-ink-3">Loading evidence…</p>;
  if (items.length === 0) return <p className="text-sm text-ink-3">No source passages are linked to this.</p>;
  const removed = items.filter((i) => i.state === "source_removed");
  return (
    <div className="space-y-3">
      {(compact ? items.slice(0, 2) : items).map((e) => (
        <figure key={e.id} className="rounded-xl border border-line bg-canvas px-3.5 py-3">
          {e.state === "verified" && (
            <>
              <figcaption className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-2">
                <span className="inline-flex items-center gap-1.5 font-semibold"><FileText className="h-3.5 w-3.5" aria-hidden />{e.materialTitle}{e.sectionHeading ? ` · ${e.sectionHeading}` : ""}{e.page ? ` · page ${e.page}` : ""}</span>
                {e.materialId && e.quote && <Link className="font-semibold text-brand-text underline-offset-4 hover:underline" href={`/dashboard/sessions?material=${e.materialId}&highlight=${encodeURIComponent(e.quote.slice(0, 300))}`}>Open in material</Link>}
              </figcaption>
              <blockquote className="border-l-2 border-brand pl-3 text-[14px] leading-relaxed text-ink">{e.quote}</blockquote>
            </>
          )}
          {e.state === "unverifiable" && (
            <>
              <figcaption className="mb-1.5 flex items-start gap-1.5 text-[13px] font-semibold text-amber-ink"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />“{e.materialTitle}” changed after this was found, so this passage can no longer be located. It is kept as history, not as proof.</figcaption>
              <blockquote className="border-l-2 border-line-strong pl-3 text-[14px] leading-relaxed text-ink-2"><span className="mb-0.5 block text-[12px] font-semibold uppercase tracking-wide text-ink-3">As it was when found</span>{e.quote}</blockquote>
            </>
          )}
          {e.state === "source_removed" && (
            <p className="text-[13.5px] text-ink-2"><span className="font-semibold">Evidence from “{e.materialTitle}”</span> was erased when you deleted that material{e.removedAt ? ` (${new Date(e.removedAt).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })})` : ""}. Only the title is kept.</p>
          )}
        </figure>
      ))}
      {compact && items.length > 2 && <p className="text-[13px] text-ink-3">{items.length - 2} more in the details panel.</p>}
      {!compact && removed.length > 0 && target.conceptId && (
        <button className="text-[13px] font-semibold text-brand-text underline-offset-4 hover:underline" onClick={async () => { const r = await api.clearRemoved(target.conceptId!); if (r.ok) setCleared((n) => n + 1); else setErr(r.message); }}>
          Clear {removed.length} removed-source record{removed.length === 1 ? "" : "s"}
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- concept */

export function ConceptPanel({ concept: c, graph, api, select, notify, onClose }: PanelProps & { concept: ConceptDto; onClose: () => void }) {
  const { err, busy, run, setErr } = useAction(notify);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: c.name, summary: c.summary, topic: c.topic ?? "" });
  const [mergeInto, setMergeInto] = useState("");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [link, setLink] = useState({ other: "", kind: "needs" as "needs" | "needed" | "related" });
  const live = graph.edges.filter((e) => e.reviewStatus !== "rejected" && (e.fromId === c.id || e.toId === c.id));
  const needs = live.filter((e) => e.relation === "prerequisite" && e.toId === c.id);
  const neededBy = live.filter((e) => e.relation === "prerequisite" && e.fromId === c.id);
  const related = live.filter((e) => e.relation === "related");
  const others = graph.concepts.filter((x) => x.id !== c.id && x.reviewStatus !== "rejected");
  const suggestions = graph.suggestions.filter((s) => s.conceptId === c.id || s.candidateId === c.id);
  const proposed = c.reviewStatus === "proposed";
  const own = c.origin === "learner";

  const edgeRow = (e: EdgeDto) => {
    const other = e.fromId === c.id ? e.toId : e.fromId;
    const ok = (id: string) => graph.concepts.find((x) => x.id === id)?.reviewStatus === "confirmed";
    return (
      <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
        <div className="min-w-0">
          <button className="truncate text-left font-ui text-[14px] font-semibold text-ink underline-offset-4 hover:underline" onClick={() => select({ kind: "concept", id: other })}>{nameOf(graph, other)}</button>
          <p className="text-[12.5px] text-ink-3">{edgeLabel(e)}{e.basis === "inferred" ? ": no quote, reasoned" : ""}</p>
        </div>
        <div className="flex gap-1.5">
          <button className="text-[13px] font-semibold text-brand-text underline-offset-4 hover:underline" aria-label={`Details of connection to ${nameOf(graph, other)}`} onClick={() => select({ kind: "edge", id: e.id })}>Details</button>
          {e.reviewStatus === "proposed" && <button className={btnSoft} aria-label={`Accept connection to ${nameOf(graph, other)}`} disabled={busy || !ok(e.fromId) || !ok(e.toId)} title={!ok(e.fromId) || !ok(e.toId) ? "Accept both concepts first" : undefined} onClick={() => run(api.reviewEdge(e.id, "confirm"), "Connection accepted.")}><Check className="h-4 w-4" />Accept</button>}
          {e.origin === "ai" && e.reviewStatus !== "rejected" && <button className={btnSecondary} aria-label={`Reject connection to ${nameOf(graph, other)}`} disabled={busy} onClick={() => run(api.reviewEdge(e.id, "reject"), "Connection rejected.")}>Reject</button>}
          {e.origin === "learner" && <button className={btnSecondary} disabled={busy} aria-label={`Remove connection to ${nameOf(graph, other)}`} onClick={() => run(api.deleteEdge(e.id), "Connection removed.")}><Trash2 className="h-4 w-4" /></button>}
        </div>
      </li>
    );
  };
  const group = (title: string, edges: EdgeDto[]) => (edges.length ? <div><p className="mb-1.5 text-[12.5px] font-semibold uppercase tracking-wide text-ink-3">{title}</p><ul className="space-y-1.5">{edges.map((e) => edgeRow(e))}</ul></div> : null);

  return (
    <section aria-label={`Concept: ${c.name}`} className="space-y-5 rounded-[24px] border border-line bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-ui text-[19px] font-bold tracking-[-0.02em] text-ink">{c.name}</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className={badge(c.reviewStatus === "confirmed" ? "ok" : c.reviewStatus === "proposed" ? "brand" : "plain")}>{own ? <User className="h-3 w-3" aria-hidden /> : proposed ? <Sparkles className="h-3 w-3" aria-hidden /> : null}{statusLabel(c)}</span>
            {c.topic && <span className={badge("plain")}>{c.topic}</span>}
            {c.stale && <span className={badge("amber")}><AlertTriangle className="h-3 w-3" aria-hidden />Source lost</span>}
          </div>
        </div>
        <button className="rounded-full p-1.5 text-ink-3 hover:bg-idle-soft hover:text-ink" aria-label="Close details" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>

      {editing ? (
        <div className="space-y-2.5">
          <input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Concept name" maxLength={80} />
          <textarea className={`${field} min-h-24`} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} aria-label="Concept summary" maxLength={600} />
          <input className={field} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} aria-label="Topic" placeholder="Topic (optional)" maxLength={60} />
          <p className="text-[13px] text-ink-3">Anything you change here is locked: a later extraction will never overwrite it.</p>
          <div className="flex gap-2">
            <button className={btnPrimary} disabled={busy} onClick={async () => { const r = await run(api.updateConcept(c.id, { ...(form.name !== c.name ? { name: form.name } : {}), ...(form.summary !== c.summary ? { summary: form.summary } : {}), ...(form.topic !== (c.topic ?? "") ? { topic: form.topic.trim() || null } : {}) }), "Saved."); if (r.ok) setEditing(false); }}>Save</button>
            <button className={btnSecondary} onClick={() => { setEditing(false); setErr(""); setForm({ name: c.name, summary: c.summary, topic: c.topic ?? "" }); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-[15px] leading-relaxed text-ink-2">{c.summary || <span className="text-ink-3">No summary yet.</span>}</p>
          {c.aliases.length > 0 && <p className="text-[13px] text-ink-3">Also known as: {c.aliases.join(", ")}</p>}
          {c.lockedFields.length > 0 && <p className="text-[13px] text-ink-3">You edited: {c.lockedFields.join(", ")}. These are protected from extraction.</p>}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        {proposed && <button className={btnPrimary} disabled={busy} onClick={() => run(api.reviewConcept(c.id, "confirm"), `${c.name} accepted.`)}><Check className="h-4 w-4" />Accept</button>}
        {!own && c.reviewStatus !== "rejected" && <button className={btnSecondary} disabled={busy} onClick={() => run(api.reviewConcept(c.id, "reject"), `${c.name} rejected. It will not be suggested again.`)}><X className="h-4 w-4" />Reject</button>}
        {c.reviewStatus === "rejected" && <button className={btnPrimary} disabled={busy} onClick={() => run(api.reviewConcept(c.id, "restore"), `${c.name} restored.`)}><RotateCcw className="h-4 w-4" />Restore</button>}
        {own && <button className={btnSecondary} disabled={busy} onClick={async () => { const r = await run(api.deleteConcept(c.id), `${c.name} deleted.`); if (r.ok) onClose(); }}><Trash2 className="h-4 w-4" />Delete</button>}
        {c.reviewStatus !== "rejected" && !editing && <button className={btnSecondary} onClick={() => setEditing(true)}>Edit</button>}
      </div>
      <ErrorLine msg={err} />

      {suggestions.map((s) => {
        const other = s.conceptId === c.id ? s.candidateId : s.conceptId;
        return (
          <div key={s.id} className="rounded-xl border border-amber-line bg-amber-soft px-3.5 py-3 text-[14px] text-amber-ink">
            <p className="font-semibold">May be the same as “{nameOf(graph, other)}” ({s.reason}).</p>
            <p className="mt-0.5 text-[13px]">Nothing was merged. You decide.</p>
            <div className="mt-2 flex gap-2">
              <button className={btnSecondary} disabled={busy} onClick={() => run(api.resolveSuggestion(s.id, "accept"), "Merged.")}><GitMerge className="h-4 w-4" />Merge “{nameOf(graph, s.conceptId)}” into “{nameOf(graph, s.candidateId)}”</button>
              <button className={btnSecondary} disabled={busy} onClick={() => run(api.resolveSuggestion(s.id, "dismiss"), "Kept separate.")}>Keep both</button>
            </div>
          </div>
        );
      })}

      <div>
        <h4 className={`${cardTitle} mb-2`}>Where this comes from</h4>
        <EvidenceList key={`${c.id}-${c.evidenceCount}-${c.historicalEvidenceCount}`} target={{ conceptId: c.id }} api={api} />
      </div>

      <div className="space-y-3">
        <h4 className={cardTitle}>Connections</h4>
        {group("Needs first", needs)}
        {group("Needed for", neededBy)}
        {group("Related", related)}
        {live.length === 0 && <p className="text-sm text-ink-3">No connections yet.</p>}
        {c.reviewStatus === "confirmed" ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line-strong p-3">
            <select className={selectCls} value={link.kind} onChange={(e) => setLink({ ...link, kind: e.target.value as typeof link.kind })} aria-label="Kind of connection">
              <option value="needs">This needs…</option>
              <option value="needed">This is needed for…</option>
              <option value="related">Related to…</option>
            </select>
            <select className={`${selectCls} min-w-40 flex-1`} value={link.other} onChange={(e) => setLink({ ...link, other: e.target.value })} aria-label="Other concept">
              <option value="">Choose a concept…</option>
              {others.filter((o) => o.reviewStatus === "confirmed").map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <button className={btnSoft} disabled={busy || !link.other} onClick={async () => { const [from, to, rel] = link.kind === "needs" ? [link.other, c.id, "prerequisite" as const] : link.kind === "needed" ? [c.id, link.other, "prerequisite" as const] : [c.id, link.other, "related" as const]; const r = await run(api.createEdge(from, to, rel), "Connection added."); if (r.ok) setLink({ ...link, other: "" }); }}><Plus className="h-4 w-4" />Connect</button>
          </div>
        ) : c.reviewStatus === "proposed" ? <p className="text-[13px] text-ink-3">Accept this concept to connect it to others.</p> : null}
      </div>

      {c.reviewStatus !== "rejected" && others.length > 0 && (
        <div className="space-y-2 border-t border-line pt-4">
          <h4 className={cardTitle}>Merge with another concept</h4>
          <p className="text-[13px] text-ink-3">Use this if two concepts are the same idea. This one disappears into the other; its connections and sources move across.</p>
          <div className="flex flex-wrap gap-2">
            <select className={`${selectCls} min-w-40 flex-1`} value={mergeInto} onChange={(e) => { setMergeInto(e.target.value); setConfirmMerge(false); }} aria-label="Merge into">
              <option value="">Merge into…</option>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
            <button className={btnSecondary} disabled={busy || !mergeInto} onClick={() => setConfirmMerge(true)}><GitMerge className="h-4 w-4" />Merge</button>
          </div>
          {confirmMerge && (
            <div role="alertdialog" aria-label="Confirm merge" className="rounded-xl border border-line-strong p-3 text-[14px] text-ink-2">
              Merge “{c.name}” into “{nameOf(graph, mergeInto)}”? “{c.name}” will no longer appear on its own.
              <div className="mt-2 flex gap-2">
                <button className={btnPrimary} disabled={busy} onClick={async () => { const r = await run(api.merge(c.id, mergeInto), "Merged."); if (r.ok) select({ kind: "concept", id: mergeInto }); }}>Yes, merge</button>
                <button className={btnSecondary} onClick={() => setConfirmMerge(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------- edge */

export function EdgePanel({ edge: e, graph, api, select, notify, onClose }: PanelProps & { edge: EdgeDto; onClose: () => void }) {
  const { err, busy, run } = useAction(notify);
  const from = nameOf(graph, e.fromId);
  const to = nameOf(graph, e.toId);
  const ends = [e.fromId, e.toId].map((id) => graph.concepts.find((c) => c.id === id)?.reviewStatus);
  const bothAccepted = ends.every((s) => s === "confirmed");
  return (
    <section aria-label={`Connection: ${from} and ${to}`} className="space-y-4 rounded-[24px] border border-line bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-ui text-[18px] font-bold leading-snug tracking-[-0.02em] text-ink">
          {e.relation === "prerequisite" ? <>“{to}” needs “{from}” first</> : <>“{from}” is related to “{to}”</>}
        </h3>
        <button className="rounded-full p-1.5 text-ink-3 hover:bg-idle-soft hover:text-ink" aria-label="Close details" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>
      <div className="flex flex-wrap gap-2">
        <span className={badge(e.reviewStatus === "confirmed" ? "ok" : e.reviewStatus === "proposed" ? "brand" : "plain")}>{edgeLabel(e)}</span>
        <span className={badge("plain")}>{e.basis === "stated" ? "Stated in the material" : e.basis === "inferred" ? "Inferred, no direct quote" : "Drawn by you"}</span>
        {e.confidence !== null && <span className={badge("plain")}>{Math.round(e.confidence * 100)}% confident</span>}
      </div>
      {e.rationale && <p className="text-[14.5px] leading-relaxed text-ink-2"><span className="font-semibold text-ink">Why: </span>{e.rationale}</p>}
      {e.basis === "inferred" && <p className="text-[13px] text-ink-3">There is no passage that says this outright, so it is the extractor&apos;s reasoning. Accept it only if it makes sense to you.</p>}
      <div className="flex flex-wrap gap-2">
        {e.reviewStatus === "proposed" && <button className={btnPrimary} disabled={busy || !bothAccepted} onClick={() => run(api.reviewEdge(e.id, "confirm"), "Connection accepted.")}><Check className="h-4 w-4" />Accept</button>}
        {e.reviewStatus === "proposed" && !bothAccepted && <p className="w-full text-[13px] text-ink-3">Accept both concepts first: “{from}” and “{to}”.</p>}
        {e.origin === "ai" && e.reviewStatus !== "rejected" && <button className={btnSecondary} disabled={busy} onClick={() => run(api.reviewEdge(e.id, "reject"), "Connection rejected. It will not be suggested again.")}><X className="h-4 w-4" />Reject</button>}
        {e.reviewStatus === "rejected" && <button className={btnPrimary} disabled={busy} onClick={() => run(api.reviewEdge(e.id, "restore"), "Connection restored.")}><RotateCcw className="h-4 w-4" />Restore</button>}
        {e.origin === "learner" && <button className={btnSecondary} disabled={busy} onClick={async () => { const r = await run(api.deleteEdge(e.id), "Connection removed."); if (r.ok) onClose(); }}><Trash2 className="h-4 w-4" />Remove</button>}
      </div>
      <ErrorLine msg={err} />
      <div className="flex gap-3 text-[13.5px]">
        <button className="font-semibold text-brand-text underline-offset-4 hover:underline" onClick={() => select({ kind: "concept", id: e.fromId })}>Open “{from}”</button>
        <button className="font-semibold text-brand-text underline-offset-4 hover:underline" onClick={() => select({ kind: "concept", id: e.toId })}>Open “{to}”</button>
      </div>
      <div>
        <h4 className={`${cardTitle} mb-2`}>Where this comes from</h4>
        <EvidenceList key={e.id} target={{ edgeId: e.id }} api={api} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ review queue */

function Details({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-text underline-offset-4 hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{title}</button>
      {open && <div className="mt-1.5 text-[13px] text-ink-2">{children}</div>}
    </div>
  );
}

export function ReviewPanel({ graph, api, select, notify }: PanelProps) {
  const { err, busy, run } = useAction(notify);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const [showEvidence, setShowEvidence] = useState<string | null>(null);
  const live = new Set(graph.concepts.map((c) => c.id));
  const proposedConcepts = graph.concepts.filter((c) => c.reviewStatus === "proposed");
  const proposedEdges = graph.edges.filter((e) => e.reviewStatus === "proposed" && live.has(e.fromId) && live.has(e.toId));
  const run0 = graph.runs[0];
  const report = run0?.report;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickedConcepts = proposedConcepts.filter((c) => picked.has(c.id)).map((c) => c.id);
  const pickedEdges = proposedEdges.filter((e) => picked.has(e.id)).map((e) => e.id);
  const bulk = async (action: "confirm" | "reject", cIds: string[], eIds: string[]) => {
    const r = await run(api.bulk(action, cIds, eIds));
    if (r.ok) {
      const v = r.value;
      notify(`${action === "confirm" ? "Accepted" : "Rejected"} ${v.concepts} concept${v.concepts === 1 ? "" : "s"} and ${v.edges} connection${v.edges === 1 ? "" : "s"}.${v.skipped.length ? ` ${v.skipped.length} could not be changed.` : ""}`);
      setPicked(new Set());
      setConfirmAll(false);
    }
  };
  const ok = (id: string) => graph.concepts.find((c) => c.id === id)?.reviewStatus === "confirmed";

  return (
    <section aria-label="Review suggestions" className="space-y-5 rounded-[24px] border border-line bg-card p-5">
      <div>
        <h3 className={cardTitle}>Review suggestions</h3>
        <p className="mt-1 text-[13.5px] text-ink-3">Suggestions are not part of your knowledge until you accept them. Nothing here is a fact until you say so.</p>
      </div>

      {run0 && (() => {
        const d = describeRun(run0);
        return (
          <div className={`rounded-xl border px-3.5 py-3 text-[14px] ${d.tone === "bad" ? "border-bad-line bg-bad-soft text-bad-ink" : d.tone === "wait" ? "border-amber-line bg-amber-soft text-amber-ink" : "border-line bg-canvas text-ink-2"}`}>
            <p className="font-semibold">Last run: {d.text}</p>
            {run0.canContinue && <button className={`${btnSecondary} mt-2`} disabled={busy || graph.ai.activeRunId !== null} onClick={() => run(api.continueRun(run0.id), "Continuing…")}>{run0.status === "failed" ? "Try again" : "Continue with the rest"}</button>}
            {report?.capped && <p className="mt-1.5 text-[13px]">Why it stopped: {report.capped.reasons.map((r) => CAP_REASON[r] ?? r).join("; ")}. Nothing was discarded.</p>}
            {report && report.skippedBlockedMaterials > 0 && <p className="mt-1.5 text-[13px]">{report.skippedBlockedMaterials} of your own material{report.skippedBlockedMaterials === 1 ? " was" : "s were"} not sent for extraction: AI extraction is not enabled for your own uploads yet.</p>}
            {report && (report.dropped.length > 0 || report.skippedRejected.length > 0) && (
              <div className="mt-2 space-y-1.5">
                {report.dropped.length > 0 && <Details title={`${report.dropped.length} suggestion${report.dropped.length === 1 ? "" : "s"} set aside`}><ul className="list-disc space-y-0.5 pl-5">{report.dropped.map((x, i) => <li key={i}><span className="font-semibold">{x.name}</span>: {DROP_REASON[x.reason] ?? x.reason}{x.detail ? ` (${x.detail})` : ""}</li>)}</ul></Details>}
                {report.skippedRejected.length > 0 && <Details title={`${report.skippedRejected.length} skipped because you rejected them earlier`}><ul className="list-disc space-y-0.5 pl-5">{report.skippedRejected.map((x, i) => <li key={i}>{x.name}</li>)}</ul></Details>}
              </div>
            )}
          </div>
        );
      })()}

      {graph.suggestions.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-ui text-[14px] font-bold text-ink">Possible duplicates ({graph.suggestions.length})</h4>
          {graph.suggestions.map((s) => (
            <div key={s.id} className="rounded-xl border border-amber-line bg-amber-soft px-3.5 py-3 text-[14px] text-amber-ink">
              <p><span className="font-semibold">{nameOf(graph, s.conceptId)}</span> and <span className="font-semibold">{nameOf(graph, s.candidateId)}</span> ({s.reason}). Nothing was merged.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className={btnSecondary} disabled={busy} onClick={() => run(api.resolveSuggestion(s.id, "accept"), "Merged.")}><GitMerge className="h-4 w-4" />Merge</button>
                <button className={btnSecondary} disabled={busy} onClick={() => run(api.resolveSuggestion(s.id, "dismiss"), "Kept separate.")}>Keep both</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {proposedConcepts.length + proposedEdges.length === 0 ? (
        <p className="text-sm text-ink-3">Nothing waiting for review.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {!confirmAll ? (
              <button className={btnPrimary} disabled={busy} onClick={() => setConfirmAll(true)}><Check className="h-4 w-4" />Accept all ({proposedConcepts.length} + {proposedEdges.length})</button>
            ) : (
              <div role="alertdialog" aria-label="Confirm accepting everything" className="flex flex-wrap items-center gap-2 rounded-xl border border-line-strong px-3 py-2 text-[14px] text-ink-2">
                Accept {proposedConcepts.length} concepts and {proposedEdges.length} connections?
                <button className={btnPrimary} disabled={busy} onClick={() => bulk("confirm", proposedConcepts.map((c) => c.id), proposedEdges.map((e) => e.id))}>Yes, accept all</button>
                <button className={btnSecondary} onClick={() => setConfirmAll(false)}>Cancel</button>
              </div>
            )}
            {picked.size > 0 && <>
              <button className={btnSoft} disabled={busy} onClick={() => bulk("confirm", pickedConcepts, pickedEdges)}>Accept selected ({picked.size})</button>
              <button className={btnSecondary} disabled={busy} onClick={() => bulk("reject", pickedConcepts, pickedEdges)}>Reject selected ({picked.size})</button>
              <button className="text-[13px] font-semibold text-brand-text underline-offset-4 hover:underline" onClick={() => setPicked(new Set())}>Clear</button>
            </>}
          </div>
          <ErrorLine msg={err} />

          {proposedConcepts.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-ui text-[14px] font-bold text-ink">Suggested concepts ({proposedConcepts.length})</h4>
              <ul className="space-y-2">
                {proposedConcepts.map((c) => (
                  <li key={c.id} className="rounded-xl border border-dashed border-ink-3 px-3 py-2.5">
                    <div className="flex items-start gap-2.5">
                      <input type="checkbox" className="mt-1.5 h-4 w-4 accent-[var(--brand)]" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.name}`} />
                      <div className="min-w-0 flex-1">
                        <button className="text-left font-ui text-[14.5px] font-bold text-ink underline-offset-4 hover:underline" onClick={() => select({ kind: "concept", id: c.id })}>{c.name}</button>
                        {c.stale && <span className={`${badge("amber")} ml-2`}><AlertTriangle className="h-3 w-3" aria-hidden />Source lost</span>}
                        <p className="line-clamp-2 text-[13.5px] text-ink-2">{c.summary}</p>
                        <button className="mt-1 text-[12.5px] font-semibold text-brand-text underline-offset-4 hover:underline" onClick={() => setShowEvidence(showEvidence === c.id ? null : c.id)}>{showEvidence === c.id ? "Hide source" : `Show source (${c.evidenceCount})`}</button>
                        {showEvidence === c.id && <div className="mt-2"><EvidenceList target={{ conceptId: c.id }} api={api} compact /></div>}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button className={btnSoft} disabled={busy} aria-label={`Accept ${c.name}`} onClick={() => run(api.reviewConcept(c.id, "confirm"), `${c.name} accepted.`)}><Check className="h-4 w-4" /></button>
                        <button className={btnSecondary} disabled={busy} aria-label={`Reject ${c.name}`} onClick={() => run(api.reviewConcept(c.id, "reject"), `${c.name} rejected.`)}><X className="h-4 w-4" /></button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {proposedEdges.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-ui text-[14px] font-bold text-ink">Suggested connections ({proposedEdges.length})</h4>
              <ul className="space-y-2">
                {proposedEdges.map((e) => {
                  const ready = ok(e.fromId) && ok(e.toId);
                  return (
                    <li key={e.id} className="flex items-start gap-2.5 rounded-xl border border-dashed border-ink-3 px-3 py-2.5">
                      <input type="checkbox" className="mt-1.5 h-4 w-4 accent-[var(--brand)]" checked={picked.has(e.id)} onChange={() => toggle(e.id)} aria-label={`Select connection ${nameOf(graph, e.fromId)} and ${nameOf(graph, e.toId)}`} />
                      <div className="min-w-0 flex-1">
                        <button className="text-left text-[14px] font-semibold text-ink underline-offset-4 hover:underline" onClick={() => select({ kind: "edge", id: e.id })}>
                          {e.relation === "prerequisite" ? `${nameOf(graph, e.fromId)} → ${nameOf(graph, e.toId)}` : `${nameOf(graph, e.fromId)} ~ ${nameOf(graph, e.toId)}`}
                        </button>
                        <p className="text-[12.5px] text-ink-3">{e.relation === "prerequisite" ? "First, then" : "Related"} · {e.basis === "inferred" ? "inferred, no quote" : "quoted from the material"}{!ready ? " · accept the concepts first" : ""}</p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button className={btnSoft} disabled={busy || !ready} aria-label="Accept connection" title={!ready ? "Accept both concepts first" : undefined} onClick={() => run(api.reviewEdge(e.id, "confirm"), "Connection accepted.")}><Check className="h-4 w-4" /></button>
                        <button className={btnSecondary} disabled={busy} aria-label="Reject connection" onClick={() => run(api.reviewEdge(e.id, "reject"), "Connection rejected.")}><X className="h-4 w-4" /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
