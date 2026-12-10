import type { SegmentDto } from "../../../contracts/companion";
import type { Passage, ReplyDraft } from "./types";

export type GroundedReply = {
  segments: SegmentDto[];
  /** Only the passages the final reply really cites, renumbered 1..n in order of first use. */
  passages: Passage[];
  grounding: "source" | "map_only" | "general" | "none";
  /** What was removed or relabelled, for logs and tests. Never shown as if it were a reply. */
  repairs: { droppedCitations: number; demotedToGeneral: number; droppedSegments: number };
};

/**
 * The honesty gate between any engine and storage. Whatever an engine returns:
 *  - a citation to a passage that was not provided is removed (an invented source never reaches the learner);
 *  - a "source" claim left with no valid citation is relabelled "general", so it is shown as NOT from the materials;
 *  - "general" and "note" pieces never carry citations (that would suggest a support they do not have);
 *  - a quote with no valid citation is dropped, and quotes carry no text of their own (the verbatim words are read from the source);
 *  - a concept piece is kept only for a confirmed concept that was in the context, and carries only its id.
 * Grounding is computed here from what survived, never taken from the engine.
 */
export function groundDraft(draft: ReplyDraft, provided: Passage[], allowedConceptIds: ReadonlySet<string>): GroundedReply {
  const valid = new Set(provided.map((p) => p.label));
  const repairs = { droppedCitations: 0, demotedToGeneral: 0, droppedSegments: 0 };
  const kept: SegmentDto[] = [];
  for (const s of draft.segments) {
    if (s.kind === "concept") {
      // Only a confirmed concept that was in the context may be shown as one.
      if (s.conceptId && allowedConceptIds.has(s.conceptId)) kept.push({ kind: "concept", basis: "note", conceptId: s.conceptId, cite: [] });
      else repairs.droppedSegments++;
      continue;
    }
    const asked = [...new Set(s.cite)];
    const cite = asked.filter((c) => valid.has(c));
    repairs.droppedCitations += asked.length - cite.length;
    if (s.kind === "quote") {
      if (!cite.length) {
        repairs.droppedSegments++;
        continue;
      }
      kept.push({ kind: "quote", basis: "source", cite });
      continue;
    }
    const text = (s.text ?? "").trim();
    if (!text) {
      repairs.droppedSegments++;
      continue;
    }
    if (s.basis === "source") {
      if (cite.length) kept.push({ kind: "text", basis: "source", text, cite });
      else {
        repairs.demotedToGeneral++;
        kept.push({ kind: "text", basis: "general", text, cite: [] });
      }
    } else kept.push({ kind: "text", basis: s.basis, text, cite: [] });
  }
  const order: number[] = [];
  for (const s of kept) for (const c of s.cite) if (!order.includes(c)) order.push(c);
  const renumber = new Map(order.map((old, i) => [old, i + 1]));
  const segments = kept.map((s) => ({ ...s, cite: s.cite.map((c) => renumber.get(c)!) }));
  const passages = order.map((old, i) => ({ ...provided.find((p) => p.label === old)!, label: i + 1 }));
  const grounding: GroundedReply["grounding"] = passages.length ? "source" : draft.mapOnly && draft.usedConceptIds.length ? "map_only" : segments.some((s) => s.basis === "general") ? "general" : "none";
  return { segments, passages, grounding, repairs };
}

/** The reply's own words, with no quoted material: what is stored as the message text. */
export function plainText(segments: SegmentDto[]): string {
  return segments
    .filter((s) => s.kind === "text")
    .map((s) => s.text)
    .join("\n\n");
}
