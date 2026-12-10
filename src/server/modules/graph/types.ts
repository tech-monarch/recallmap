import { z } from "zod";

/** Caps. Reaching one never discards output: the remainder is kept as pending work and reported (see reconcile.ts). */
export const LIMITS = {
  maxConceptsPerSubject: 300,
  maxNewConceptsPerRun: 60,
  relatedPerConcept: 4,
  maxBatchesPerRun: 8,
  batchChars: 14_000,
  /** The executor stops calling the model once this much is staged, leaving the rest of the input in the cursor. */
  stageSoftLimit: 300,
  /** A run that would exceed this fails loudly instead of truncating. Unreachable while the soft limit holds. */
  maxPending: 2_000,
  suggestionThreshold: 0.6,
  minConfidence: { prerequisite: 0.4, related: 0.55 },
} as const;

export const PROMPT_VERSION = 1;

export const quoteSchema = z.object({ chunk: z.string().min(1).max(24), quote: z.string().trim().min(8).max(400) });
const name = z.string().trim().min(2).max(80);

export const proposedConceptSchema = z.object({
  name,
  summary: z.string().trim().min(10).max(400),
  topic: z.string().trim().min(1).max(60).nullish(),
  aliases: z.array(z.string().trim().min(2).max(60)).max(5).default([]),
  evidence: z.array(quoteSchema).min(1).max(3),
  /** The model's claim that this is an existing concept. Only ever used as a hint for a merge suggestion. */
  matchesExistingId: z.string().uuid().nullish(),
});
export const proposedEdgeSchema = z.object({
  from: name,
  to: name,
  relation: z.enum(["prerequisite", "related"]),
  rationale: z.string().trim().max(240).default(""),
  confidence: z.number().min(0).max(1),
  evidence: z.array(quoteSchema).max(2).default([]),
});
/** What the model must return. Validated by the AI gateway (one repair attempt, never trusts unvalidated JSON). */
export const proposalSetSchema = z.object({
  concepts: z.array(proposedConceptSchema).max(120),
  edges: z.array(proposedEdgeSchema).max(200),
});
export type ProposalSet = z.infer<typeof proposalSetSchema>;

/** A quote that has been found in the stored text. Offsets are absolute positions in material_texts.text. */
export type StagedEvidence = { materialId: string; materialTitle: string; chunkId: string; sectionHeading: string | null; page: number | null; quote: string; charStart: number; charEnd: number };
export type StagedConcept = { name: string; summary: string; topic: string | null; aliases: string[]; evidence: StagedEvidence[]; claimedExistingId: string | null };
export type StagedEdge = { from: string; to: string; relation: "prerequisite" | "related"; rationale: string; confidence: number; evidence: StagedEvidence[] };
export type Staged = { concepts: StagedConcept[]; edges: StagedEdge[] };

export type DropReason =
  | "unverified_evidence"
  | "source_changed"
  | "unknown_endpoint"
  | "self_reference"
  | "would_create_cycle"
  | "low_confidence"
  | "inferred_without_rationale"
  | "duplicate_in_run";

export type RunReport = {
  proposedConcepts: number;
  createdConcepts: number;
  matchedExisting: number;
  refreshedProposals: number;
  addedEvidence: number;
  createdEdges: number;
  mergeSuggestions: number;
  /** Proposals the learner rejected earlier. Skipped, listed so they can be restored. */
  skippedRejected: Array<{ kind: "concept" | "edge"; name: string }>;
  /** Invalid or unsupported output. Never resumable, always listed with the reason. */
  dropped: Array<{ kind: "concept" | "edge"; name: string; reason: DropReason; detail?: string }>;
  /** Valid output that did not fit under a cap. Kept as pending work; a continuation adds it. */
  capped: { pendingConcepts: number; pendingEdges: number; remainingChunks: number; reasons: Array<"run_proposal_cap" | "subject_concept_cap" | "related_edge_cap" | "input_batch_limit" | "stage_limit"> } | null;
  /** Ready materials that were not sent for extraction because they are the learner's own content. */
  skippedBlockedMaterials: number;
};
export const emptyReport = (): RunReport => ({
  proposedConcepts: 0, createdConcepts: 0, matchedExisting: 0, refreshedProposals: 0, addedEvidence: 0, createdEdges: 0, mergeSuggestions: 0,
  skippedRejected: [], dropped: [], capped: null, skippedBlockedMaterials: 0,
});
