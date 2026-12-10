import { z } from "zod";

/**
 * SHARED LEARNING CONTRACTS (B5.5, version 1.0.0). Central: these files are FROZEN for the parallel phase work.
 * A phase agent must not edit anything in src/contracts/learning/. A needed change is written up as a Contract Change Request in
 * its delivery notes and applied by the integration owner (see docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md section 11).
 *
 * Conventions (same as the rest of the application): ids are UUID strings; timestamps are ISO-8601 UTC strings; every
 * learner-owned record carries userId and subjectId; concept ids are the ids of src/server/db/schema/graph.ts `concepts`.
 */
export const LEARNING_CONTRACT_VERSION = "1.0.0" as const;

export const PHASES = ["b6", "b7", "b8", "b9"] as const;
export type Phase = (typeof PHASES)[number];

export const uuidSchema = z.string().uuid();
export const isoSchema = z.string().datetime();

/** A concept as another phase refers to it. conceptId is the id recorded at the time; resolve merges through ConfirmedGraphReader. */
export const conceptRefSchema = z.object({ conceptId: uuidSchema, subjectId: uuidSchema, name: z.string().min(1).max(200) });
export type ConceptRef = z.infer<typeof conceptRefSchema>;

/** Assessment kinds. retention_check is used by B9 review sessions; follow_up by B8 recommendations. All use B6 questions and B6 grading. */
export const ASSESSMENT_KINDS = ["practice", "check", "follow_up", "retention_check"] as const;
export type AssessmentKind = (typeof ASSESSMENT_KINDS)[number];
export const assessmentKindSchema = z.enum(ASSESSMENT_KINDS);

/** The only learner states. Stored with underscores; the demo UI types use hyphens (see lib/recallmap/types.ts): map at the UI edge. */
export const KNOWLEDGE_STATES = ["not_assessed", "partial", "demonstrated", "suspected_gap"] as const;
export type KnowledgeState = (typeof KNOWLEDGE_STATES)[number];
export const knowledgeStateSchema = z.enum(KNOWLEDGE_STATES);

/** Revision status is stored SEPARATELY from knowledge state (LEARNER_STATE_POLICY section 2). */
export const REVISION_STATUSES = ["not_scheduled", "scheduled", "due"] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];
export const revisionStatusSchema = z.enum(REVISION_STATUSES);
