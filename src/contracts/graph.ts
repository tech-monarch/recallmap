import { z } from "zod";

export const reviewStatusSchema = z.enum(["proposed", "confirmed", "rejected"]);
export const originSchema = z.enum(["ai", "learner"]);

export const conceptSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  summary: z.string(),
  topic: z.string().nullable(),
  origin: originSchema,
  reviewStatus: reviewStatusSchema,
  lockedFields: z.array(z.string()),
  aliases: z.array(z.string()),
  posX: z.number().nullable(),
  posY: z.number().nullable(),
  /** Evidence whose quote is currently found in the material. */
  evidenceCount: z.number().int(),
  /** Evidence that is only history now (the text changed, or the source was removed). */
  historicalEvidenceCount: z.number().int(),
  /** An unreviewed AI proposal that has lost all of its current evidence. */
  stale: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConceptDto = z.infer<typeof conceptSchema>;

export const edgeSchema = z.object({
  id: z.string().uuid(),
  fromId: z.string().uuid(),
  toId: z.string().uuid(),
  relation: z.enum(["prerequisite", "related"]),
  origin: originSchema,
  reviewStatus: reviewStatusSchema,
  basis: z.enum(["stated", "inferred", "learner"]),
  rationale: z.string(),
  confidence: z.number().nullable(),
  evidenceCount: z.number().int(),
  historicalEvidenceCount: z.number().int(),
});
export type EdgeDto = z.infer<typeof edgeSchema>;

export const suggestionSchema = z.object({ id: z.string().uuid(), conceptId: z.string().uuid(), candidateId: z.string().uuid(), score: z.number(), reason: z.string() });
export type SuggestionDto = z.infer<typeof suggestionSchema>;

export const runReportSchema = z.object({
  proposedConcepts: z.number().int(),
  createdConcepts: z.number().int(),
  matchedExisting: z.number().int(),
  refreshedProposals: z.number().int(),
  addedEvidence: z.number().int(),
  createdEdges: z.number().int(),
  mergeSuggestions: z.number().int(),
  skippedRejected: z.array(z.object({ kind: z.enum(["concept", "edge"]), name: z.string() })),
  dropped: z.array(z.object({ kind: z.enum(["concept", "edge"]), name: z.string(), reason: z.string(), detail: z.string().optional() })),
  capped: z.object({ pendingConcepts: z.number().int(), pendingEdges: z.number().int(), remainingChunks: z.number().int(), reasons: z.array(z.string()) }).nullable(),
  skippedBlockedMaterials: z.number().int(),
});

export const runSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["queued", "running", "succeeded", "partial", "failed"]),
  provider: z.string().nullable(),
  dataSource: z.enum(["synthetic", "learner"]),
  /** Pending proposals or unread input remain: "Continue" will process them. */
  canContinue: z.boolean(),
  report: runReportSchema.nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type RunDto = z.infer<typeof runSchema>;

export const graphSchema = z.object({
  concepts: z.array(conceptSchema),
  edges: z.array(edgeSchema),
  suggestions: z.array(suggestionSchema),
  runs: z.array(runSchema),
  ai: z.object({
    canExtract: z.boolean(),
    extractor: z.string(),
    /** Plain-language reason when extraction is not available, otherwise null. */
    reason: z.string().nullable(),
    eligibleMaterials: z.number().int(),
    blockedMaterials: z.number().int(),
    activeRunId: z.string().uuid().nullable(),
  }),
  limits: z.object({ maxConcepts: z.number().int(), activeConcepts: z.number().int() }),
});
export type GraphDto = z.infer<typeof graphSchema>;

export const evidenceItemSchema = z.object({
  id: z.string().uuid(),
  /** verified: found in the current text. unverifiable: the source changed and the quote can no longer be located. source_removed: the material was deleted and the quote is gone. */
  state: z.enum(["verified", "unverifiable", "source_removed"]),
  quote: z.string().nullable(),
  materialId: z.string().uuid().nullable(),
  materialTitle: z.string(),
  sectionHeading: z.string().nullable(),
  page: z.number().int().nullable(),
  charStart: z.number().int().nullable(),
  charEnd: z.number().int().nullable(),
  removedAt: z.string().nullable(),
});
export type EvidenceItemDto = z.infer<typeof evidenceItemSchema>;

const conceptName = z.string().trim().min(2, "Give the concept a name of at least 2 characters.").max(80);
export const createConceptSchema = z.object({ name: conceptName, summary: z.string().trim().max(600).default(""), topic: z.string().trim().min(1).max(60).nullish().transform((v) => v ?? null) }).strict();
export const updateConceptSchema = z
  .object({ name: conceptName, summary: z.string().trim().max(600), topic: z.string().trim().min(1).max(60).nullable(), posX: z.number().finite().nullable(), posY: z.number().finite().nullable() })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });
export const reviewActionSchema = z.object({ action: z.enum(["confirm", "reject", "restore"]) }).strict();
export const mergeSchema = z.object({ intoId: z.string().uuid() }).strict();
export const createEdgeSchema = z.object({ fromId: z.string().uuid(), toId: z.string().uuid(), relation: z.enum(["prerequisite", "related"]) }).strict();
export const bulkReviewSchema = z.object({ action: z.enum(["confirm", "reject"]), conceptIds: z.array(z.string().uuid()).max(300).default([]), edgeIds: z.array(z.string().uuid()).max(600).default([]) }).strict();
export const suggestionActionSchema = z.object({ action: z.enum(["accept", "dismiss"]) }).strict();
export const startExtractionSchema = z.object({ materialIds: z.array(z.string().uuid()).max(100).optional() }).strict();
export type CreateConceptInput = z.infer<typeof createConceptSchema>;
