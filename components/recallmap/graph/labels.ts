import type { ConceptDto, EdgeDto, RunDto } from "@/src/contracts/graph";

/** Plain-language wording shared by the graph screens. */
export const DROP_REASON: Record<string, string> = {
  unverified_evidence: "its supporting quote could not be found in the material",
  source_changed: "the material changed or was removed while it was being prepared",
  unknown_endpoint: "it referred to a concept that does not exist",
  self_reference: "it connected a concept to itself",
  would_create_cycle: "it would have created a prerequisite loop",
  low_confidence: "the extractor was not confident enough",
  inferred_without_rationale: "it had no quote and no reason",
};
export const CAP_REASON: Record<string, string> = {
  run_proposal_cap: "a run adds at most 60 new concepts at a time",
  subject_concept_cap: "this subject is at its 300-concept limit",
  related_edge_cap: "a concept can have at most 4 related connections added at once",
  input_batch_limit: "a run reads a limited amount of material at a time",
  stage_limit: "a run prepares a limited amount at a time",
};

export const statusLabel = (c: Pick<ConceptDto, "reviewStatus" | "origin">) =>
  c.reviewStatus === "rejected" ? "Rejected" : c.reviewStatus === "confirmed" ? (c.origin === "learner" ? "Yours" : "Accepted") : "AI suggestion";
export const edgeLabel = (e: Pick<EdgeDto, "reviewStatus" | "origin" | "basis">) =>
  e.reviewStatus === "rejected" ? "Rejected" : e.reviewStatus === "confirmed" ? (e.origin === "learner" ? "Yours" : "Accepted") : e.basis === "inferred" ? "AI suggestion (inferred)" : "AI suggestion";

export function describeRun(r: RunDto): { text: string; tone: "ok" | "wait" | "bad" | "plain" } {
  const rep = r.report;
  if (r.status === "queued") return { text: "Waiting to start…", tone: "wait" };
  if (r.status === "running") return { text: "Finding concepts…", tone: "wait" };
  if (r.status === "failed") return { text: r.errorMessage ?? "The run failed. Your graph was not changed.", tone: "bad" };
  if (!rep) return { text: "Finished.", tone: "plain" };
  const bits = [`${rep.createdConcepts} new concept${rep.createdConcepts === 1 ? "" : "s"}`, `${rep.createdEdges} connection${rep.createdEdges === 1 ? "" : "s"}`];
  if (rep.matchedExisting) bits.push(`${rep.matchedExisting} already in your graph`);
  if (r.status === "partial" && rep.capped) {
    const waiting = rep.capped.pendingConcepts + rep.capped.pendingEdges;
    const more = rep.capped.remainingChunks ? `${rep.capped.remainingChunks} sections of material not read yet` : "";
    return { text: `Added ${bits.join(", ")}. ${[waiting ? `${waiting} more waiting` : "", more].filter(Boolean).join("; ")}.`, tone: "wait" };
  }
  return { text: `Added ${bits.join(", ")}.`, tone: "ok" };
}
