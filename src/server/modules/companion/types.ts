import type { EngineInfoDto, Intent, SegmentDto } from "../../../contracts/companion";

/** A confirmed concept as the companion sees it. Only reviewStatus "confirmed" concepts ever reach this type. */
export type ConceptCtx = { id: string; name: string; summary: string; topic: string | null; origin: "ai" | "learner" };

/** A passage of the learner's own material, already checked to exist verbatim in its stored text. */
export type Passage = {
  /** 1-based marker the reply cites. Assigned by the service. */
  label: number;
  chunkId: string | null;
  materialId: string;
  materialTitle: string;
  sectionHeading: string | null;
  page: number | null;
  quote: string;
  charStart: number;
  charEnd: number;
  /** Retrieval strength, higher is better. Only used to order. */
  score: number;
  /** Confirmed concepts this passage is evidence for (from the graph), when it came from there. */
  conceptIds: string[];
};

export type HistoryItem = { role: "learner" | "companion"; text: string; intent: Intent };

export type EngineInput = {
  intent: Intent;
  question: string;
  /** The learner said they are lost or confused. */
  struggling: boolean;
  subject: { title: string; context: string; levelLabel: string | null };
  preferences: { explanationStyle: string[]; explanationDepth: "simple" | "standard" | "advanced" | null; educationLevel: string | null } | null;
  /** Everything below comes from CONFIRMED graph data only. */
  focus: ConceptCtx[];
  prerequisites: ConceptCtx[];
  dependents: ConceptCtx[];
  related: ConceptCtx[];
  /** Other confirmed concepts, offered to the learner when nothing matches. */
  otherConcepts: ConceptCtx[];
  passages: Passage[];
  history: HistoryItem[];
  hasMaterials: boolean;
};

export type ReplyDraft = {
  /** Segments cite passages by their `label`. The service validates every citation before anything is stored. */
  segments: SegmentDto[];
  /** True when the reply presented confirmed concept-map content without any passage. */
  mapOnly: boolean;
  usedConceptIds: string[];
  engine: { kind: "simulated" | "ai"; name: string; model: string | null };
};

/**
 * Produces a reply from verified context. It never touches the database. The simulated engine is local and not an AI; the
 * gateway engine reaches a model only through AiGateway, whose data-mode guard refuses learner content unless a provider is approved.
 */
export interface CompanionEngine {
  readonly info: EngineInfoDto;
  reply(input: EngineInput, signal?: AbortSignal): Promise<ReplyDraft>;
}
