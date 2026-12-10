import {
  COMPANION_LIMITS,
  INTENT_LABEL,
  type CompanionOverviewDto,
  type ConversationDetailDto,
  type ConversationDto,
  type EngineInfoDto,
  type Intent,
  type MessageDto,
  type SegmentDto,
  type SendResultDto,
  createConversationSchema,
  sendMessageSchema,
} from "../../../contracts/companion";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import type { GraphRepository } from "../graph/repository";
import type { PreferencesService } from "../preferences/service";
import { requireUser } from "../shared";
import { loadGraphContext, matchConcepts, type GraphContext } from "./context";
import { groundDraft, plainText } from "./grounding";
import type { ConversationRow, MessageRow, CompanionRepository, SourceRow, TurnContext } from "./repository";
import type { CompanionRetrieval } from "./retrieval";
import { detectIntent, searchTerms } from "./text";
import type { CompanionEngine, ConceptCtx, EngineInput, Passage } from "./types";

export type CompanionDeps = {
  repo: CompanionRepository;
  retrieval: CompanionRetrieval;
  graph: GraphRepository;
  engine: CompanionEngine;
  prefs?: Pick<PreferencesService, "getLearning">;
  logger: Logger;
  /** Upper bound for one engine call. */
  engineTimeoutMs?: number;
};

const MAX_PASSAGES = 8;
const UNSUPPORTED_NOTE: Partial<Record<Intent, string>> = {
  analogy: "I can't make up analogies, because I'm a simulated companion and not an AI model. Here is what your materials say instead:",
  steps: "I can't write a step-by-step walkthrough myself, because I'm a simulated companion and not an AI model. Here is what your materials say instead:",
};

const iso = (d: Date) => d.toISOString();

/**
 * The AI learning companion. It owns the turn: store the learner's message, build context from CONFIRMED graph data and the learner's
 * own passages, ask the engine, validate every citation, store the reply. It never calls a provider itself: the engine does, and
 * only the gateway engine can, and only through AiGateway's data-mode guard.
 */
export class CompanionService {
  constructor(private readonly d: CompanionDeps) {}

  get info(): EngineInfoDto {
    return this.d.engine.info;
  }

  async overview(ctx: UserContext, subjectId: string): Promise<CompanionOverviewDto> {
    const userId = requireUser(ctx);
    await this.subjectOrThrow(userId, subjectId);
    const [graph, readyMaterials, convs] = await Promise.all([loadGraphContext(this.d.graph, userId, subjectId), this.d.retrieval.readyMaterialCount(userId, subjectId), this.d.repo.listConversations(userId, subjectId)]);
    const list = [...graph.concepts.values()].sort((a, b) => a.name.localeCompare(b.name));
    return {
      engine: this.info,
      readiness: { readyMaterials, confirmedConcepts: graph.concepts.size, proposedConcepts: graph.proposedCount },
      conversations: convs.map((c) => this.conversationDto(c, graph)),
      concepts: list.slice(0, 300).map((c) => ({ id: c.id, name: c.name })),
    };
  }

  async createConversation(ctx: UserContext, subjectId: string, input: unknown): Promise<ConversationDto> {
    const userId = requireUser(ctx);
    const v = createConversationSchema.parse(input ?? {});
    await this.subjectOrThrow(userId, subjectId);
    const graph = await loadGraphContext(this.d.graph, userId, subjectId);
    if (v.focusConceptId && !graph.concepts.has(v.focusConceptId)) throw new AppError("not_found", "Concept not found.");
    const row = await this.d.repo.createConversation(userId, subjectId, v.focusConceptId ?? null);
    return this.conversationDto(row, graph);
  }

  async getConversation(ctx: UserContext, id: string): Promise<ConversationDetailDto> {
    const userId = requireUser(ctx);
    const conv = await this.convOrThrow(userId, id);
    const graph = await loadGraphContext(this.d.graph, userId, conv.subjectId);
    const { messages, sources } = await this.d.repo.messages(userId, id);
    return { conversation: this.conversationDto(conv, graph), messages: await this.messageDtos(userId, messages, sources, graph), engine: this.info };
  }

  async deleteConversation(ctx: UserContext, id: string): Promise<void> {
    const userId = requireUser(ctx);
    if (!(await this.d.repo.deleteConversation(userId, id))) throw new AppError("not_found", "Conversation not found.");
  }

  /** Stores the learner's message, answers it, stores the answer. If the companion cannot answer, the failure is stored and returned; nothing the learner wrote is lost. */
  async send(ctx: UserContext, conversationId: string, input: unknown): Promise<SendResultDto> {
    const userId = requireUser(ctx);
    const v = sendMessageSchema.parse(input);
    const conv = await this.convOrThrow(userId, conversationId);
    if (v.intent !== "ask" && !this.info.intents.includes(v.intent)) throw new AppError("validation_failed", `The ${this.info.label.toLowerCase()} cannot do that. It is not an AI model that can write new explanations.`);
    if (v.materialId && !(await this.d.retrieval.ownsMaterial(userId, conv.subjectId, v.materialId))) throw new AppError("not_found", "Material not found.");

    let intent: Intent = v.intent;
    let struggling = false;
    const text = v.intent === "ask" ? v.text! : v.text?.length ? v.text : INTENT_LABEL[v.intent as Exclude<Intent, "ask">];
    if (v.intent === "ask") ({ intent, struggling } = detectIntent(text));
    let unsupported: Intent | null = null;
    if (!this.info.intents.includes(intent)) {
      unsupported = intent;
      intent = "ask";
    }

    const learnerRow = await this.d.repo.appendLearnerMessage(userId, conversationId, { text, intent: v.intent === "ask" && !unsupported ? intent : v.intent });
    const reply = await this.answer(ctx, userId, conv, learnerRow, { intent, text, struggling, materialId: v.materialId, unsupported }, null);
    return this.result(userId, conversationId, [learnerRow.id, reply.id]);
  }

  /** Tries again for a reply that failed. The learner's question is read from the conversation, never from the request. */
  async retry(ctx: UserContext, conversationId: string, messageId: string): Promise<SendResultDto> {
    const userId = requireUser(ctx);
    const conv = await this.convOrThrow(userId, conversationId);
    const failed = await this.d.repo.failedMessage(userId, conversationId, messageId);
    if (!failed) throw new AppError("conflict", "That reply is not waiting for a retry.");
    const before = await this.d.repo.recentMessages(userId, conversationId, failed.ordinal, 1);
    const question = before[0];
    if (!question || question.role !== "learner") throw new AppError("conflict", "That reply is not waiting for a retry.");
    const detected = question.intent === "ask" ? detectIntent(question.text) : { intent: question.intent as Intent, struggling: false };
    const unsupported = this.info.intents.includes(detected.intent) ? null : detected.intent;
    const reply = await this.answer(ctx, userId, conv, question, { intent: unsupported ? "ask" : detected.intent, text: question.text, struggling: detected.struggling, unsupported }, failed.id);
    return this.result(userId, conversationId, [question.id, reply.id]);
  }

  /* ------------------------------------------------------------------ the turn */

  private async answer(
    ctx: UserContext,
    userId: string,
    conv: ConversationRow,
    question: MessageRow,
    t: { intent: Intent; text: string; struggling: boolean; materialId?: string; unsupported: Intent | null },
    replaceFailedId: string | null,
  ): Promise<MessageRow> {
    const save = (record: Parameters<CompanionRepository["saveReply"]>[2]) => (replaceFailedId ? this.d.repo.completeFailed(userId, conv.id, replaceFailedId, record) : this.d.repo.saveReply(userId, conv.id, record));
    const fail = async (code: string) => (replaceFailedId ? (await this.d.repo.failedMessage(userId, conv.id, replaceFailedId))! : this.d.repo.saveFailure(userId, conv.id, t.intent, code));
    try {
      const built = await this.buildInput(ctx, userId, conv, question, t);
      const signal = AbortSignal.timeout(this.d.engineTimeoutMs ?? 45_000);
      const draft = await this.d.engine.reply(built.input, signal);
      if (t.unsupported && UNSUPPORTED_NOTE[t.unsupported]) draft.segments.unshift({ kind: "text", basis: "note", text: UNSUPPORTED_NOTE[t.unsupported]!, cite: [] });
      const grounded = groundDraft(draft, built.input.passages, new Set(built.allowedConceptIds));
      if (grounded.repairs.droppedCitations || grounded.repairs.demotedToGeneral || grounded.repairs.droppedSegments) this.d.logger.warn("companion reply repaired", { ...grounded.repairs, engine: draft.engine.name });
      if (!grounded.segments.length) throw new AppError("processing_failed", "The companion produced an empty reply.");
      const used = draft.usedConceptIds.filter((id) => built.allowedConceptIds.includes(id)).map((id) => ({ id, name: built.graph.concepts.get(id)!.name }));
      return await save({
        segments: grounded.segments, text: plainText(grounded.segments), grounding: grounded.grounding, engine: draft.engine, usedConcepts: used, intent: t.intent,
        turn: { terms: built.terms, focusIds: built.input.focus.map((c) => c.id) }, passages: grounded.passages,
      });
    } catch (err) {
      const code = err instanceof AppError ? err.code : "internal";
      this.d.logger.warn("companion could not answer", { code, engine: this.d.engine.info.kind });
      return fail(code);
    }
  }

  private async buildInput(ctx: UserContext, userId: string, conv: ConversationRow, question: MessageRow, t: { intent: Intent; text: string; struggling: boolean; materialId?: string }) {
    const subject = await this.subjectOrThrow(userId, conv.subjectId);
    const graph = await loadGraphContext(this.d.graph, userId, conv.subjectId);
    const recent = await this.d.repo.recentMessages(userId, conv.id, question.ordinal, COMPANION_LIMITS.contextMessages);
    const previous = [...recent].reverse().find((m) => m.role === "companion" && m.status === "ok");
    const prevTurn = (previous?.searchTerms ?? null) as TurnContext | null;

    // Which confirmed concepts is this about? Named in the question; else (a follow-up) the last turn's; else the conversation's focus.
    const named = matchConcepts(t.text, graph);
    const ownTerms = searchTerms(t.text);
    const followUp = t.intent !== "ask" || ownTerms.length === 0;
    const fromPrev = followUp ? (prevTurn?.focusIds ?? []).map((id) => graph.concepts.get(id)).filter((c): c is ConceptCtx => Boolean(c)) : [];
    const fromConv = followUp && conv.focusConceptId ? [graph.concepts.get(conv.focusConceptId)].filter((c): c is ConceptCtx => Boolean(c)) : [];
    const focus = (named.length ? named : fromPrev.length ? fromPrev : fromConv).slice(0, 3);

    const terms = ownTerms.length ? ownTerms : followUp ? (prevTurn?.terms ?? []) : [];
    const searchWords = [...new Set([...terms, ...focus.flatMap((c) => searchTerms(c.name))])].slice(0, 12);

    const main = focus[0];
    const prerequisites = main ? graph.prerequisitesOf(main.id) : [];
    const dependents = main ? graph.dependentsOf(main.id) : [];
    const related = main ? graph.relatedOf(main.id) : [];

    // Passages: the graph's verified evidence for the focus (and what it builds on, when that is the point), then text search.
    const evidenceFor = [...focus.map((c) => c.id), ...(["prerequisites", "simpler"].includes(t.intent) ? prerequisites.slice(0, 3).map((c) => c.id) : [])];
    let evidence = await this.d.retrieval.conceptEvidence(userId, conv.subjectId, evidenceFor, 2);
    const hits = await this.d.retrieval.search(userId, conv.subjectId, searchWords, { materialId: t.materialId, limit: 12 });
    let found = this.d.retrieval.toPassages(hits, searchWords, MAX_PASSAGES, { preferExamples: t.intent === "example" });
    if (t.materialId) evidence = evidence.filter((p) => p.materialId === t.materialId);
    const okFound = await this.d.retrieval.quotesExist(userId, found.map((p) => ({ materialId: p.materialId, quote: p.quote })));
    found = found.filter((_, i) => okFound[i]);
    const merged: Passage[] = [...evidence];
    for (const p of found) if (!merged.some((m) => m.materialId === p.materialId && p.charStart < m.charEnd && p.charEnd > m.charStart)) merged.push(p);
    const passages = merged.sort((a, b) => b.score - a.score).slice(0, MAX_PASSAGES).map((p, i) => ({ ...p, label: i + 1 }));

    const learning = await this.d.prefs?.getLearning(ctx).catch(() => null);
    const shown = new Set([...focus, ...prerequisites, ...dependents, ...related].map((c) => c.id));
    const input: EngineInput = {
      intent: t.intent, question: t.text, struggling: t.struggling,
      subject: { title: subject.title, context: subject.context, levelLabel: subject.levelLabel },
      preferences: learning ? { explanationStyle: learning.explanationStyle, explanationDepth: learning.explanationDepth, educationLevel: learning.educationLevel } : null,
      focus, prerequisites, dependents, related,
      otherConcepts: [...graph.concepts.values()].filter((c) => !shown.has(c.id)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 8),
      passages,
      history: recent.filter((m) => m.status === "ok").map((m) => ({ role: m.role as "learner" | "companion", text: m.text, intent: m.intent as Intent })),
      hasMaterials: (await this.d.retrieval.readyMaterialCount(userId, conv.subjectId)) > 0,
    };
    return { input, graph, terms: searchWords, allowedConceptIds: [...shown] };
  }

  /* ------------------------------------------------------------------ reading */

  private async result(userId: string, conversationId: string, ids: string[]): Promise<SendResultDto> {
    const conv = (await this.d.repo.getConversation(userId, conversationId))!;
    const graph = await loadGraphContext(this.d.graph, userId, conv.subjectId);
    const { messages, sources } = await this.d.repo.messages(userId, conversationId);
    const wanted = messages.filter((m) => ids.includes(m.id));
    return { conversation: this.conversationDto(conv, graph), messages: await this.messageDtos(userId, wanted, sources, graph) };
  }

  private conversationDto(c: ConversationRow, graph: GraphContext): ConversationDto {
    const focus = c.focusConceptId ? graph.concepts.get(c.focusConceptId) : undefined;
    return { id: c.id, subjectId: c.subjectId, title: c.title, focusConcept: focus ? { id: focus.id, name: focus.name } : null, messageCount: c.messageCount, createdAt: iso(c.createdAt), lastMessageAt: iso(c.lastMessageAt) };
  }

  /** Sources are re-checked against the CURRENT text every time they are read, so a reply can never claim more than is true. */
  private async messageDtos(userId: string, rows: MessageRow[], allSources: SourceRow[], graph: GraphContext): Promise<MessageDto[]> {
    const mine = new Set(rows.map((r) => r.id));
    const sources = allSources.filter((s) => mine.has(s.messageId));
    const { exists, titles } = await this.d.repo.checkSources(userId, sources);
    return rows.map((m) => {
      const own = sources
        .filter((s) => s.messageId === m.id)
        .map((s) => {
          let state = s.state as "verified" | "unverifiable" | "source_removed";
          if (state === "verified" && exists.get(s.id) !== true) state = "unverifiable";
          const removed = state === "source_removed";
          return {
            label: s.label, state, quote: removed ? null : s.quote, materialId: removed ? null : s.materialId,
            materialTitle: (s.materialId && titles.get(s.materialId)) || s.materialTitle, sectionHeading: removed ? null : s.sectionHeading, page: removed ? null : s.page,
            charStart: state === "verified" ? s.charStart : null, charEnd: state === "verified" ? s.charEnd : null,
          };
        });
      const segments = (m.segments as SegmentDto[] | null)?.map((seg) => {
        if (seg.kind !== "concept") return seg;
        const c = seg.conceptId ? graph.concepts.get(seg.conceptId) : undefined;
        return { ...seg, concept: c ? { name: c.name, summary: c.summary } : null };
      }) ?? null;
      return {
        id: m.id, ordinal: m.ordinal, role: m.role as "learner" | "companion", intent: m.intent as Intent, status: m.status as "ok" | "failed", errorCode: m.errorCode,
        text: m.text, segments, grounding: (m.grounding as MessageDto["grounding"]) ?? null,
        engine: m.engineKind ? { kind: m.engineKind as "simulated" | "ai", name: m.engineName ?? "", model: m.model } : null,
        usedConcepts: ((m.usedConcepts as Array<{ id: string; name: string }> | null) ?? []).filter((u) => graph.concepts.has(u.id)).map((u) => ({ id: u.id, name: graph.concepts.get(u.id)!.name })),
        sources: own, createdAt: iso(m.createdAt),
      };
    });
  }

  private async subjectOrThrow(userId: string, subjectId: string) {
    const s = await this.d.repo.subject(userId, subjectId);
    if (!s) throw new AppError("not_found", "Subject not found.");
    return s;
  }

  private async convOrThrow(userId: string, id: string): Promise<ConversationRow> {
    const c = await this.d.repo.getConversation(userId, id);
    if (!c) throw new AppError("not_found", "Conversation not found.");
    return c;
  }
}

