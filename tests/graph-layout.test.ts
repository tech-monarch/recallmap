import { describe, expect, it } from "vitest";
import { NODE_H, NODE_W, layoutByMode, layoutForceDirected, layoutGraph } from "@/components/recallmap/graph/layout";

const n = (id: string, posX: number | null = null, posY: number | null = null) => ({ id, posX, posY });
const e = (fromId: string, toId: string, relation = "prerequisite") => ({ fromId, toId, relation });

describe("graph layout", () => {
  it("puts prerequisites above the concepts that need them, in layers", () => {
    const p = layoutGraph([n("c"), n("a"), n("b")], [e("a", "b"), e("b", "c")]);
    expect(p.get("a")!.y).toBeLessThan(p.get("b")!.y);
    expect(p.get("b")!.y).toBeLessThan(p.get("c")!.y);
  });
  it("lays out left to right when asked", () => {
    const p = layoutGraph([n("a"), n("b")], [e("a", "b")], "LR");
    expect(p.get("a")!.x).toBeLessThan(p.get("b")!.x);
  });
  it("never overlaps two concepts and gives every concept a position, even with no connections", () => {
    const nodes = Array.from({ length: 12 }, (_, i) => n(`n${i}`));
    const p = layoutGraph(nodes, [e("n0", "n1"), e("n0", "n2"), e("n1", "n3"), e("n2", "n3")]);
    expect(p.size).toBe(12);
    const pts = [...p.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const overlap = Math.abs(pts[i].x - pts[j].x) < NODE_W && Math.abs(pts[i].y - pts[j].y) < NODE_H;
      expect(overlap, `${i}/${j}`).toBe(false);
    }
  });
  it("keeps a position the learner set", () => {
    const p = layoutGraph([n("a", 500, -40), n("b")], [e("a", "b")]);
    expect(p.get("a")).toEqual({ x: 500, y: -40 });
    expect(p.get("b")).toBeTruthy();
  });
  it("related connections do not create layers", () => {
    const p = layoutGraph([n("b"), n("c")], [e("b", "c", "related")]);
    expect(p.get("b")!.y).toBe(p.get("c")!.y);
  });
  it("ignores connections to concepts that are not shown, and copes with an empty graph", () => {
    expect(layoutGraph([], []).size).toBe(0);
    expect(layoutGraph([n("a")], [e("a", "ghost")]).get("a")).toBeTruthy();
  });
});

describe("free-form (force-directed) layout", () => {
  const nodes = Array.from({ length: 14 }, (_, i) => n(`n${i}`));
  const edges = [e("n0", "n1"), e("n1", "n2"), e("n2", "n3"), e("n0", "n4"), e("n4", "n5"), e("n6", "n7", "related")];
  it("is deterministic: the same graph always gives the same picture", () => {
    const a = layoutForceDirected(nodes, edges);
    const b = layoutForceDirected(nodes, edges);
    expect([...a]).toEqual([...b]);
  });
  it("gives every concept a position and never overlaps two concepts", () => {
    const p = layoutForceDirected(nodes, edges);
    expect(p.size).toBe(14);
    const pts = [...p.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      expect(Math.abs(pts[i].x - pts[j].x) < NODE_W * 0.7 && Math.abs(pts[i].y - pts[j].y) < NODE_H * 0.7, `${i}/${j}`).toBe(false);
    }
  });
  it("pulls connected concepts closer than unconnected ones", () => {
    const p = layoutForceDirected(nodes, edges);
    const d = (a: string, b: string) => Math.hypot(p.get(a)!.x - p.get(b)!.x, p.get(a)!.y - p.get(b)!.y);
    const linked = [d("n0", "n1"), d("n1", "n2"), d("n2", "n3")].reduce((x, y) => x + y) / 3;
    const unlinked = [d("n8", "n3"), d("n9", "n5"), d("n10", "n2")].reduce((x, y) => x + y) / 3;
    expect(linked).toBeLessThan(unlinked);
  });
  it("keeps a position the learner set, and copes with empty and single-concept graphs", () => {
    expect(layoutForceDirected([n("a", 77, -5), n("b")], [e("a", "b")]).get("a")).toEqual({ x: 77, y: -5 });
    expect(layoutForceDirected([], []).size).toBe(0);
    expect(layoutForceDirected([n("solo")], []).get("solo")).toBeTruthy();
  });
  it("layoutByMode switches between the two without touching the data", () => {
    const layered = layoutByMode(nodes, edges, "hierarchical");
    const free = layoutByMode(nodes, edges, "dynamic");
    expect(layered.size).toBe(free.size);
    expect([...layered]).not.toEqual([...free]);
    expect([...layered]).toEqual([...layoutGraph(nodes, edges, "TB")]);
  });
});

