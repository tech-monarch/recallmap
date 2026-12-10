"use client";

import "@xyflow/react/dist/style.css";
import "./graph.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { applyNodeChanges, Background, Controls, MarkerType, MiniMap, ReactFlow, type Connection, type Edge, type NodeChange } from "@xyflow/react";
import { AlertTriangle, ListTree, Loader2, Network, Plus, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import type { ConceptDto, EdgeDto } from "@/src/contracts/graph";
import { EmptyState } from "@/components/recallmap/shared";
import { btnPrimary, btnSecondary, field } from "@/components/recallmap/styles";
import { apiFetch } from "@/lib/recallmap/api";
import { useSubjectGraph } from "@/lib/recallmap/graph-api";
import { useMe } from "@/lib/recallmap/me-store";
import type { Subject } from "@/lib/recallmap/types";
import { ConceptNode, type ConceptFlowNode } from "./ConceptNode";
import { describeRun, edgeLabel, statusLabel } from "./labels";
import { layoutByMode, type LayoutMode } from "./layout";
import { ConceptPanel, EdgePanel, ReviewPanel, type Selection } from "./panels";

const nodeTypes = { concept: ConceptNode };

function useIsDark() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = document.documentElement;
    const read = () => setDark(el.classList.contains("dark"));
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

function styleEdge(e: EdgeDto): Edge {
  const rejected = e.reviewStatus === "rejected";
  const proposed = e.reviewStatus === "proposed";
  const prereq = e.relation === "prerequisite";
  const color = rejected ? "var(--line-strong)" : proposed ? "var(--ink-3)" : "var(--brand)";
  return {
    id: e.id,
    source: e.fromId,
    target: e.toId,
    type: "default",
    label: e.basis === "inferred" && !rejected ? "inferred" : undefined,
    labelStyle: { fontSize: 11, fontWeight: 600, fill: "var(--ink-2)" },
    labelBgStyle: { fill: "var(--card)" },
    ariaLabel: `${prereq ? "Prerequisite" : "Related"} connection, ${edgeLabel(e)}`,
    style: { stroke: color, strokeWidth: prereq ? 2.2 : 1.5, strokeDasharray: rejected ? "2 6" : proposed ? (e.basis === "inferred" ? "2 5" : "7 5") : undefined, opacity: rejected ? 0.6 : 1 },
    markerEnd: prereq ? { type: MarkerType.ArrowClosed, color, width: 18, height: 18 } : undefined,
    interactionWidth: 22,
  };
}

export function GraphWorkspace({ subject }: { subject: Subject }) {
  const g = useSubjectGraph(subject.id);
  const dark = useIsDark();
  const [selection, setSelection] = useState<Selection>(null);
  const me = useMe();
  const [tab, setTab] = useState<"graph" | "list">("graph");
  // The layout is the learner's saved app preference (hierarchical or dynamic). Switching it changes only the picture, never the data.
  const [chosenLayout, setLayoutMode] = useState<LayoutMode | null>(null);
  const layoutMode: LayoutMode = chosenLayout ?? me.me?.appPreferences.mapLayout ?? "hierarchical";
  const [filters, setFilters] = useState({ suggestions: true, related: true, rejected: false });
  const [notice, setNotice] = useState<{ text: string; error: boolean }>({ text: "", error: false });
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", summary: "" });
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState(false);
  const notify = useCallback((text: string) => setNotice({ text, error: false }), []);
  const graph = g.graph;

  const visibleConcepts = useMemo(() => (graph?.concepts ?? []).filter((c) => (c.reviewStatus !== "proposed" || filters.suggestions) && (c.reviewStatus !== "rejected" || filters.rejected)), [graph, filters]);
  const visibleEdges = useMemo(() => {
    const ids = new Set(visibleConcepts.map((c) => c.id));
    return (graph?.edges ?? []).filter((e) => ids.has(e.fromId) && ids.has(e.toId) && (e.reviewStatus !== "proposed" || filters.suggestions) && (e.reviewStatus !== "rejected" || filters.rejected) && (e.relation !== "related" || filters.related));
  }, [graph, visibleConcepts, filters]);

  const derived = useMemo(() => {
    const pos = layoutByMode(visibleConcepts, visibleEdges, layoutMode);
    const nodes: ConceptFlowNode[] = visibleConcepts.map((c) => ({
      id: c.id, type: "concept", position: pos.get(c.id) ?? { x: 0, y: 0 }, data: { concept: c, dim: false },
      selected: selection?.kind === "concept" && selection.id === c.id, ariaLabel: `${c.name}. ${statusLabel(c)}. ${c.evidenceCount} sources.`,
    }));
    const edges = visibleEdges.map((e) => ({ ...styleEdge(e), selected: selection?.kind === "edge" && selection.id === e.id }));
    return { nodes, edges };
  }, [visibleConcepts, visibleEdges, selection, layoutMode]);

  const [nodes, setNodes] = useState<ConceptFlowNode[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the canvas state follows the server data, except for a node being dragged
    setNodes((prev) => derived.nodes.map((d) => (prev.find((p) => p.id === d.id)?.dragging ? prev.find((p) => p.id === d.id)! : d)));
  }, [derived.nodes]);
  const onNodesChange = useCallback((c: NodeChange<ConceptFlowNode>[]) => setNodes((ns) => applyNodeChanges(c, ns)), []);

  const selectedConcept = selection?.kind === "concept" ? graph?.concepts.find((c) => c.id === selection.id) ?? null : null;
  const selectedEdge = selection?.kind === "edge" ? graph?.edges.find((e) => e.id === selection.id) ?? null : null;

  const onConnect = useCallback(async (c: Connection) => {
    if (!c.source || !c.target) return;
    const r = await g.createEdge(c.source, c.target, "prerequisite");
    setNotice(r.ok ? { text: "Prerequisite added.", error: false } : { text: r.message, error: true });
  }, [g]);

  if (g.loading && !graph) return <p role="status" className="flex items-center gap-2 text-base text-ink-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading the knowledge map…</p>;
  if (!graph) return <EmptyState icon={AlertTriangle} title="The knowledge map could not be loaded" body={`${g.error ?? "Something went wrong."} Your concepts are safe.`} action={<button className={btnPrimary} onClick={() => void g.refresh()}>Try again</button>} />;

  const lastRun = graph.runs[0];
  const running = graph.ai.activeRunId !== null || lastRun?.status === "queued" || lastRun?.status === "running";
  const proposedCount = graph.concepts.filter((c) => c.reviewStatus === "proposed").length + graph.edges.filter((e) => e.reviewStatus === "proposed").length;
  const confirmedConcepts = graph.concepts.filter((c) => c.reviewStatus === "confirmed").length;
  const runInfo = lastRun ? describeRun(lastRun) : null;

  async function addConcept() {
    setBusy(true);
    setFormErr("");
    const r = await g.createConcept(form.name.trim(), form.summary.trim());
    setBusy(false);
    if (!r.ok) return setFormErr(r.message);
    setForm({ name: "", summary: "" });
    setAdding(false);
    setSelection({ kind: "concept", id: r.value.id });
    notify(`${r.value.name} added.`);
  }

  const topics = new Map<string, ConceptDto[]>();
  for (const c of visibleConcepts) topics.set(c.topic ?? "No topic", [...(topics.get(c.topic ?? "No topic") ?? []), c]);

  return (
    <div className="space-y-4">
      <p className="sr-only" role="status" aria-live="polite">{notice.error ? "" : notice.text}</p>

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-[24px] border border-line bg-card p-4">
        <div className="space-y-1">
          <p className="font-ui text-[15px] font-bold text-ink">{graph.concepts.filter((c) => c.reviewStatus !== "rejected").length} concepts · {graph.edges.filter((e) => e.reviewStatus !== "rejected").length} connections{proposedCount ? ` · ${proposedCount} suggestions to review` : ""}</p>
          <p className="text-[13px] text-ink-3">Arrows run from what you learn first to what needs it. Dashed means an AI suggestion you have not accepted. Solid means yours.</p>
          {runInfo && <p className={`flex items-center gap-1.5 text-[13px] font-semibold ${runInfo.tone === "bad" ? "text-bad-ink" : runInfo.tone === "wait" ? "text-amber-ink" : "text-ink-2"}`}>{running && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}{runInfo.text}</p>}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap justify-end gap-2">
            <button className={btnPrimary} disabled={!graph.ai.canExtract || running} onClick={async () => { const r = await g.extract(); setNotice(r.ok ? { text: "Looking for concepts…", error: false } : { text: r.message, error: true }); }}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Wand2 className="h-4 w-4" aria-hidden />}{running ? "Finding concepts…" : "Find concepts"}
            </button>
            <button className={btnSecondary} onClick={() => { setAdding((v) => !v); setFormErr(""); }} aria-expanded={adding}><Plus className="h-4 w-4" />Add concept</button>
          </div>
          <p className="max-w-[340px] text-right text-[12.5px] text-ink-3">{graph.ai.reason ?? `Uses: ${graph.ai.extractor}. ${graph.ai.eligibleMaterials} sample material${graph.ai.eligibleMaterials === 1 ? "" : "s"} ready.`}</p>
        </div>
      </div>

      {adding && (
        <div className="rm-enter rounded-[24px] border border-line bg-card p-4">
          <p className="mb-2 font-ui text-[15px] font-bold text-ink">Add a concept</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input className={field} placeholder="Name, e.g. Referential integrity" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Concept name" maxLength={80} />
            <input className={field} placeholder="What it means, in your words (optional)" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} aria-label="Concept summary" maxLength={600} />
          </div>
          {formErr && <p role="alert" className="mt-2 text-sm font-semibold text-bad-ink">{formErr}</p>}
          <div className="mt-3 flex gap-2"><button className={btnPrimary} disabled={busy || form.name.trim().length < 2} onClick={addConcept}>Add</button><button className={btnSecondary} onClick={() => setAdding(false)}>Cancel</button></div>
        </div>
      )}

      {notice.text && notice.error && <p role="alert" className="rounded-xl border border-bad-line bg-bad-soft px-4 py-2.5 text-[14px] font-semibold text-bad-ink">{notice.text}</p>}
      {notice.text && !notice.error && <p className="rounded-xl border border-ok-line bg-ok-soft px-4 py-2.5 text-[14px] font-semibold text-ok-ink" aria-hidden>{notice.text}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-line bg-card p-1" role="tablist" aria-label="View">
          <button role="tab" aria-selected={tab === "graph"} onClick={() => setTab("graph")} className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-ui text-sm font-semibold ${tab === "graph" ? "bg-brand text-white" : "text-ink-2 hover:text-ink"}`}><Network className="h-4 w-4" />Map</button>
          <button role="tab" aria-selected={tab === "list"} onClick={() => setTab("list")} className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-ui text-sm font-semibold ${tab === "list" ? "bg-brand text-white" : "text-ink-2 hover:text-ink"}`}><ListTree className="h-4 w-4" />List</button>
        </div>
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-ink-2">
          <legend className="sr-only">What to show</legend>
          {([["suggestions", "AI suggestions"], ["related", "Related connections"], ["rejected", "Rejected"]] as const).map(([k, label]) => (
            <label key={k} className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={filters[k]} onChange={(e) => setFilters({ ...filters, [k]: e.target.checked })} />{label}</label>
          ))}
          {tab === "graph" && (
            <span className="inline-flex items-center gap-2" role="radiogroup" aria-label="Map layout">
              <span className="font-semibold text-ink-2">Layout:</span>
              {([["hierarchical", "Layered"], ["dynamic", "Free-form"]] as const).map(([m, label]) => (
                <label key={m} className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name="map-layout" className="h-4 w-4 accent-[var(--brand)]" checked={layoutMode === m} onChange={() => { setLayoutMode(m); if (me.status === "signed-in") void apiFetch("/api/v1/me/app-preferences", { method: "PUT", json: { mapLayout: m } }).catch(() => notify("The layout could not be saved, but it is applied for now.")); }} />{label}</label>
              ))}
            </span>
          )}
          {tab === "graph" && graph.concepts.some((c) => c.posX !== null) && (
            <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand-text underline-offset-4 hover:underline" onClick={async () => { const r = await g.resetPositions(graph.concepts.filter((c) => c.posX !== null).map((c) => c.id)); notify(r.ok ? "Layout reset." : r.message); }}><RotateCcw className="h-3.5 w-3.5" aria-hidden />Reset layout</button>
          )}
        </fieldset>
      </div>

      {graph.concepts.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={`Nothing in ${subject.name} yet`}
          body={graph.ai.canExtract ? "Find concepts to get suggestions from your material, or add a concept yourself. You decide what stays." : graph.ai.reason ?? "Add a concept yourself to begin."}
          action={<div className="flex flex-wrap justify-center gap-2">{graph.ai.canExtract && <button className={btnPrimary} onClick={() => g.extract()}><Wand2 className="h-4 w-4" />Find concepts</button>}<button className={btnSecondary} onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add a concept</button><Link href="/dashboard/library" className={btnSecondary}>Go to My Library</Link></div>}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0">
            {tab === "graph" ? (
              <div className="rm-flow h-[520px] overflow-hidden rounded-[24px] border border-line bg-canvas lg:h-[640px]" role="application" aria-label="Knowledge map. Use Tab to move between concepts and Enter to open one.">
                <ReactFlow
                  key={subject.id}
                  nodes={nodes}
                  edges={derived.edges}
                  nodeTypes={nodeTypes}
                  onNodesChange={onNodesChange}
                  onNodeClick={(_, n) => setSelection({ kind: "concept", id: n.id })}
                  onEdgeClick={(_, e) => setSelection({ kind: "edge", id: e.id })}
                  onPaneClick={() => setSelection(null)}
                  onNodeDragStop={(_, n) => void g.move(n.id, Math.round(n.position.x), Math.round(n.position.y))}
                  onConnect={onConnect}
                  isValidConnection={(c) => c.source !== c.target}
                  fitView
                  fitViewOptions={{ padding: 0.15 }}
                  minZoom={0.2}
                  maxZoom={1.8}
                  colorMode={dark ? "dark" : "light"}
                  deleteKeyCode={null}
                  proOptions={{ hideAttribution: false }}
                >
                  <Background gap={22} size={1.2} />
                  <Controls showInteractive={false} />
                  <MiniMap pannable zoomable nodeColor={() => "var(--brand)"} maskColor="rgba(0,0,0,0.08)" ariaLabel="Overview of the map" />
                </ReactFlow>
              </div>
            ) : (
              <div className="space-y-5 rounded-[24px] border border-line bg-card p-5">
                {[...topics].sort(([a], [b]) => a.localeCompare(b)).map(([topic, items]) => (
                  <section key={topic} aria-label={topic}>
                    <h3 className="mb-2 font-ui text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">{topic}</h3>
                    <ul className="space-y-1.5">
                      {items.sort((a, b) => a.name.localeCompare(b.name)).map((c) => {
                        const needs = visibleEdges.filter((e) => e.relation === "prerequisite" && e.toId === c.id && e.reviewStatus !== "rejected").map((e) => graph.concepts.find((x) => x.id === e.fromId)?.name).filter(Boolean);
                        return (
                          <li key={c.id}>
                            <button onClick={() => setSelection({ kind: "concept", id: c.id })} className={`w-full rounded-xl border px-3.5 py-2.5 text-left ${selection?.id === c.id ? "border-brand bg-brand-soft" : "border-line hover:border-ink-3"} ${c.reviewStatus === "proposed" ? "border-dashed" : ""}`}>
                              <span className="flex flex-wrap items-center justify-between gap-2"><span className={`font-ui text-[14.5px] font-bold text-ink ${c.reviewStatus === "rejected" ? "line-through" : ""}`}>{c.name}</span><span className="text-[12px] font-semibold text-ink-2">{statusLabel(c)}</span></span>
                              {needs.length > 0 && <span className="mt-0.5 block text-[13px] text-ink-3">Needs first: {needs.join(", ")}</span>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
                {visibleConcepts.length === 0 && <p className="text-sm text-ink-3">Everything is hidden by the filters above.</p>}
              </div>
            )}
            <p className="mt-2 text-[12.5px] text-ink-3">{tab === "graph" ? "Drag from one concept's dot to another to say the first is a prerequisite. Drag a concept to arrange the map; your arrangement is kept." : `${confirmedConcepts} accepted. Understanding levels appear after you are assessed (a later stage).`}</p>
          </div>

          <aside aria-label="Details" className="min-w-0 space-y-4">
            {selectedConcept ? <ConceptPanel key={selectedConcept.id} concept={selectedConcept} graph={graph} api={g} select={setSelection} notify={notify} onClose={() => setSelection(null)} />
              : selectedEdge ? <EdgePanel key={selectedEdge.id} edge={selectedEdge} graph={graph} api={g} select={setSelection} notify={notify} onClose={() => setSelection(null)} />
              : <ReviewPanel graph={graph} api={g} select={setSelection} notify={notify} />}
          </aside>
        </div>
      )}
    </div>
  );
}
