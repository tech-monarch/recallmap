import { graphlib, layout } from "@dagrejs/dagre";
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";

export const NODE_W = 208;
export const NODE_H = 78;

type Pos = { x: number; y: number };

/**
 * Automatic layered layout (dagre): prerequisites sit above the concepts that need them, so the picture reads top to
 * bottom as "learn this first". A concept the learner has dragged keeps the position they gave it. Only prerequisite
 * connections shape the layers; "related" ones are drawn but do not move anything.
 */
export function layoutGraph(
  nodes: Array<{ id: string; posX: number | null; posY: number | null }>,
  edges: Array<{ fromId: string; toId: string; relation: string }>,
  direction: "TB" | "LR" = "TB",
): Map<string, Pos> {
  const g = new graphlib.Graph();
  g.setGraph({ rankdir: direction, nodesep: 28, ranksep: 64, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H });
  for (const e of edges) if (e.relation === "prerequisite" && ids.has(e.fromId) && ids.has(e.toId) && e.fromId !== e.toId) g.setEdge(e.fromId, e.toId);
  if (nodes.length) layout(g);
  const out = new Map<string, Pos>();
  for (const n of nodes) {
    if (n.posX !== null && n.posY !== null) {
      out.set(n.id, { x: n.posX, y: n.posY });
      continue;
    }
    const p = g.node(n.id);
    out.set(n.id, p ? { x: Math.round(p.x - NODE_W / 2), y: Math.round(p.y - NODE_H / 2) } : { x: 0, y: 0 });
  }
  return out;
}

export type LayoutMode = "hierarchical" | "dynamic";
type SimNode = SimulationNodeDatum & { id: string };

/**
 * Free-form layout (force-directed): connected concepts pull together, all concepts push apart, nothing overlaps. It is
 * deterministic: the same graph always gives the same picture (a fixed start, a fixed number of steps, no randomness), so the
 * map does not reshuffle on every visit. As with the layered layout, a concept the learner has dragged keeps its position.
 */
export function layoutForceDirected(
  nodes: Array<{ id: string; posX: number | null; posY: number | null }>,
  edges: Array<{ fromId: string; toId: string; relation: string }>,
): Map<string, Pos> {
  const ids = new Set(nodes.map((n) => n.id));
  const sim: SimNode[] = nodes.map((n, i) => {
    const angle = (i / Math.max(nodes.length, 1)) * Math.PI * 2;
    const r = 120 + 26 * Math.sqrt(i + 1) * 4;
    return { id: n.id, x: Math.cos(angle) * r, y: Math.sin(angle) * r };
  });
  const links: Array<SimulationLinkDatum<SimNode> & { distance: number }> = edges
    .filter((e) => ids.has(e.fromId) && ids.has(e.toId) && e.fromId !== e.toId)
    .map((e) => ({ source: e.fromId, target: e.toId, distance: e.relation === "prerequisite" ? 250 : 320 }));
  const simulation = forceSimulation(sim)
    .force("link", forceLink<SimNode, (typeof links)[number]>(links).id((d) => d.id).distance((l) => l.distance).strength(0.5))
    .force("charge", forceManyBody().strength(-700))
    .force("x", forceX(0).strength(0.04))
    .force("y", forceY(0).strength(0.05))
    .force("collide", forceCollide(Math.hypot(NODE_W, NODE_H) / 2 + 12))
    .stop();
  for (let i = 0; i < 320; i++) simulation.tick();
  const out = new Map<string, Pos>();
  for (const [i, n] of nodes.entries()) {
    out.set(n.id, n.posX !== null && n.posY !== null ? { x: n.posX, y: n.posY } : { x: Math.round((sim[i].x ?? 0) - NODE_W / 2), y: Math.round((sim[i].y ?? 0) - NODE_H / 2) });
  }
  return out;
}

/** The learner's chosen layout: layered (prerequisites above what needs them) or free-form. Same data either way. */
export function layoutByMode(nodes: Array<{ id: string; posX: number | null; posY: number | null }>, edges: Array<{ fromId: string; toId: string; relation: string }>, mode: LayoutMode): Map<string, Pos> {
  return mode === "dynamic" ? layoutForceDirected(nodes, edges) : layoutGraph(nodes, edges, "TB");
}

