import { z } from "zod";

export const COMPANION_LIMITS = {
  maxQuestionChars: 2000,
  maxMessagesPerConversation: 120,
  maxConversationsPerSubject: 100,
  /** How many earlier messages the companion sees when it answers (context across messages). */
  contextMessages: 8,
} as const;

/** What a learner can ask for. "ask" is a plain question; the rest are follow-ups on the topic of the conversation. */
export const INTENTS = ["ask", "simpler", "deeper", "example", "analogy", "steps", "prerequisites", "related"] as const;
export type Intent = (typeof INTENTS)[number];
export const intentSchema = z.enum(INTENTS);

/** What the learner is shown as their own message when they use a quick action instead of typing. */
export const INTENT_LABEL: Record<Exclude<Intent, "ask">, string> = {
  simpler: "Explain that more simply",
  deeper: "Go deeper",
  example: "Show me an example",
  analogy: "Give me an analogy",
  steps: "Walk me through it step by step",
  prerequisites: "What do I need to know first?",
  related: "What is this connected to?",
};

export const sendMessageSchema = z
  .object({
    text: z.string().trim().max(COMPANION_LIMITS.maxQuestionChars).optional(),
    intent: intentSchema.default("ask"),
    /** Prefer this material when looking for passages (the study screen sets it). Must be one of the learner's own. */
    materialId: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => v.intent !== "ask" || (v.text !== undefined && v.text.length > 0), { message: "Write a question first.", path: ["text"] });
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const createConversationSchema = z.object({ focusConceptId: z.string().uuid().optional() }).strict();
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

export const engineInfoSchema = z.object({
  kind: z.enum(["simulated", "ai"]),
  /** Plain-language name shown on screen. */
  label: z.string(),
  description: z.string(),
  /** False for the simulated companion: it finds and shows passages, it does not write new explanations. */
  generatesText: z.boolean(),
  intents: z.array(intentSchema),
});
export type EngineInfoDto = z.infer<typeof engineInfoSchema>;

export const segmentSchema = z.object({
  /** text: the companion's own words. quote: a passage from a source. concept: a confirmed concept shown from the live concept map. */
  kind: z.enum(["text", "quote", "concept"]),
  /** source: backed by the learner's materials. general: the model's own knowledge, not from the materials. note: the companion talking about the app or the map. */
  basis: z.enum(["source", "general", "note"]),
  /** Absent for a quote: the verbatim passage is read from its source so it can be erased with the material. */
  text: z.string().optional(),
  cite: z.array(z.number().int()),
  /** For a concept piece: what is stored is only the id. */
  conceptId: z.string().uuid().optional(),
  /** For a concept piece, filled in when read: the concept as it is NOW (null if it has since been deleted or is no longer confirmed). */
  concept: z.object({ name: z.string(), summary: z.string() }).nullable().optional(),
});
export type SegmentDto = z.infer<typeof segmentSchema>;

export const sourceSchema = z.object({
  label: z.number().int(),
  state: z.enum(["verified", "unverifiable", "source_removed"]),
  quote: z.string().nullable(),
  materialId: z.string().uuid().nullable(),
  materialTitle: z.string(),
  sectionHeading: z.string().nullable(),
  page: z.number().int().nullable(),
  charStart: z.number().int().nullable(),
  charEnd: z.number().int().nullable(),
});
export type SourceDto = z.infer<typeof sourceSchema>;

export const messageSchema = z.object({
  id: z.string().uuid(),
  ordinal: z.number().int(),
  role: z.enum(["learner", "companion"]),
  intent: intentSchema,
  status: z.enum(["ok", "failed"]),
  errorCode: z.string().nullable(),
  text: z.string(),
  segments: z.array(segmentSchema).nullable(),
  grounding: z.enum(["source", "map_only", "general", "none"]).nullable(),
  engine: z.object({ kind: z.enum(["simulated", "ai"]), name: z.string(), model: z.string().nullable() }).nullable(),
  usedConcepts: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  sources: z.array(sourceSchema),
  createdAt: z.string(),
});
export type MessageDto = z.infer<typeof messageSchema>;

export const conversationSchema = z.object({
  id: z.string().uuid(),
  subjectId: z.string().uuid(),
  title: z.string(),
  focusConcept: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  messageCount: z.number().int(),
  createdAt: z.string(),
  lastMessageAt: z.string(),
});
export type ConversationDto = z.infer<typeof conversationSchema>;

export const readinessSchema = z.object({
  readyMaterials: z.number().int(),
  confirmedConcepts: z.number().int(),
  /** Suggestions still waiting for review. They are NOT used as knowledge. */
  proposedConcepts: z.number().int(),
});
export type ReadinessDto = z.infer<typeof readinessSchema>;

export const overviewSchema = z.object({
  engine: engineInfoSchema,
  readiness: readinessSchema,
  conversations: z.array(conversationSchema),
  /** Confirmed concepts the learner can focus a conversation on. */
  concepts: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
});
export type CompanionOverviewDto = z.infer<typeof overviewSchema>;

export const conversationDetailSchema = z.object({ conversation: conversationSchema, messages: z.array(messageSchema), engine: engineInfoSchema });
export type ConversationDetailDto = z.infer<typeof conversationDetailSchema>;

export const sendResultSchema = z.object({ conversation: conversationSchema, messages: z.array(messageSchema) });
export type SendResultDto = z.infer<typeof sendResultSchema>;
