"use client";

import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { AlertTriangle, Sparkles, User } from "lucide-react";
import type { ConceptDto } from "@/src/contracts/graph";
import { statusLabel } from "./labels";

export type ConceptNodeData = { concept: ConceptDto; dim: boolean };
export type ConceptFlowNode = Node<ConceptNodeData, "concept">;

/**
 * How a concept looks says where it stands, in shape and words (never colour alone):
 *  AI suggestion: dashed outline and a "AI suggestion" badge. Accepted: solid brand outline. Yours: solid with a person badge.
 *  Rejected: faded with a strike-through. A suggestion that lost all its evidence carries a "Source lost" warning.
 */
function ConceptNodeView({ data, selected }: NodeProps<ConceptFlowNode>) {
  const c = data.concept;
  const proposed = c.reviewStatus === "proposed";
  const rejected = c.reviewStatus === "rejected";
  const box = rejected ? "border-line border-dashed opacity-55" : proposed ? "border-ink-3 border-dashed" : "border-brand";
  return (
    <div
      className={`flex h-[78px] w-[208px] flex-col justify-between rounded-[14px] border-2 bg-card px-3 py-2 text-left shadow-[0_1px_2px_rgba(16,24,40,.06)] transition-shadow ${box} ${selected ? "ring-4 ring-brand/25" : ""} ${data.dim ? "opacity-40" : ""}`}
    >
      <Handle type="target" position={Position.Top} />
      <p className={`line-clamp-2 font-ui text-[14px] font-bold leading-tight text-ink ${rejected ? "line-through" : ""}`}>{c.name}</p>
      <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-ink-2">
        <span className="inline-flex items-center gap-1">
          {c.origin === "learner" ? <User className="h-3 w-3" aria-hidden /> : proposed ? <Sparkles className="h-3 w-3" aria-hidden /> : null}
          {statusLabel(c)}
        </span>
        {c.stale ? (
          <span className="inline-flex items-center gap-1 text-amber-ink"><AlertTriangle className="h-3 w-3" aria-hidden />Source lost</span>
        ) : c.evidenceCount > 0 ? (
          <span>{c.evidenceCount} source{c.evidenceCount === 1 ? "" : "s"}</span>
        ) : null}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
export const ConceptNode = memo(ConceptNodeView);
