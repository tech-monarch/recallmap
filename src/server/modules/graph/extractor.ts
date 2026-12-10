import { FakeAiProvider } from "../../providers/ai/fake";
import type { GenerateRequest } from "../../providers/ai/types";
import { normalizeName } from "./normalize";
import { LIMITS, PROMPT_VERSION, type ProposalSet } from "./types";

export type PromptChunk = { ref: string; text: string };
export type PromptExisting = { id: string; name: string };

export const EXTRACTION_SYSTEM = `You build a knowledge graph from learning material for a student.
Return JSON only, matching the schema. Rules:
1. A concept is a distinct idea, term, method or principle a student must understand, not a topic heading or a summary of the text. Prefer fewer, better concepts. At most ${LIMITS.maxNewConceptsPerRun} per reply.
2. "name" is the term as the text uses it. "summary" is one or two sentences in your own words that are true according to the text. Never add facts that are not in the text.
3. Every concept needs 1 to 3 "evidence" quotes. Each quote is copied EXACTLY, character for character, from one chunk (8 to 400 characters), with "chunk" set to that chunk's ref. Do not paraphrase inside a quote. A concept without a verifiable quote is discarded.
4. "edges" connect concepts by name (concepts you list, or names from <existing>). relation "prerequisite": "from" must be understood BEFORE "to". Use it only when understanding "to" really depends on "from". relation "related": a genuine non-prerequisite connection, used sparingly. Never create a cycle of prerequisites.
5. An edge stated in the text should carry an evidence quote. An edge you infer across passages has NO evidence and a "rationale" of one sentence explaining the dependency.
6. If a concept in <existing> is the same idea, set "matchesExistingId" to its id instead of inventing a new name.
7. "confidence" is 0 to 1 for edges: how sure you are the relationship holds according to the text.
Schema: {"concepts":[{"name","summary","topic","aliases":[],"evidence":[{"chunk","quote"}],"matchesExistingId"}],"edges":[{"from","to","relation","rationale","confidence","evidence":[{"chunk","quote"}]}]}`;

/** Builds the (versioned) prompt. The same prompt is sent to a real provider later; the test extractor reads the same blocks. */
export function buildExtractionPrompt(chunks: PromptChunk[], existing: PromptExisting[]): { system: string; prompt: string } {
  return {
    system: EXTRACTION_SYSTEM,
    prompt: `prompt_version: ${PROMPT_VERSION}\n<existing>${JSON.stringify(existing)}</existing>\n<chunks>${JSON.stringify(chunks)}</chunks>`,
  };
}

const NON_TERMS = new Set(["it", "this", "that", "these", "those", "they", "we", "there", "which", "what", "when", "however", "also", "each", "every", "such", "one", "another", "some", "many", "most", "together"]);
const FORWARD = ["builds on", "build on", "builds upon", "build upon", "is built on", "are built on", "is built upon", "depends on", "depend on", "relies on", "rely on", "requires", "require", "needs", "need", "is based on", "are based on", "extends", "extend"]; // subject depends on object
const REVERSE = ["is a prerequisite for", "is needed for", "is required for", "must be understood before", "comes before", "is the foundation of", "underlies", "underlie"]; // subject is needed by object
const RELATED = ["is related to", "are related to", "is similar to", "contrasts with", "differs from", "is often confused with", "complements", "works alongside"];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A rule-based stand-in for the AI model (NOT an AI): finds definitional sentences ("X is a ..."), dependency sentences
 * ("X builds on Y") and definitions that mention another concept. It exists so the whole pipeline, validation, grounding,
 * reconciliation and review can be built and tested without sending anything to a provider. Its quality says nothing about a
 * real model's. Every quote it returns is a verbatim sentence, exactly what the pipeline demands of a real provider.
 */
export function deterministicExtract(chunks: PromptChunk[], existing: PromptExisting[]): ProposalSet {
  type Def = { name: string; summary: string; topic: string | null; aliases: string[]; evidence: Array<{ chunk: string; quote: string }> };
  const defs = new Map<string, Def>();
  const sentences: Array<{ chunk: string; text: string }> = [];

  for (const ch of chunks) {
    let topic: string | null = null;
    for (const line of ch.text.split("\n")) {
      const h = /^#{1,6}\s+(.+?)\s*$/.exec(line);
      if (h) {
        topic = h[1].slice(0, 60);
        continue;
      }
      for (const raw of line.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)) {
        const s = raw.trim();
        if (s.length < 12) continue;
        const quote = s.length > 400 ? s.slice(0, 400).replace(/\s+\S*$/, "") : s;
        sentences.push({ chunk: ch.ref, text: quote });
        const m = /^(?:(?:A|An|The)\s+)?([A-Za-z][A-Za-z0-9'’-]*(?:\s+[A-Za-z][A-Za-z0-9'’-]*){0,5}?)\s+(?:is|are|refers to|means)\s+(?:a|an|the|one|any|when|that)\s+(?!prerequisite|foundation)(.+)$/i.exec(quote);
        if (!m) continue;
        const term = m[1].trim();
        const first = term.split(/\s+/)[0].toLowerCase();
        if (NON_TERMS.has(first) || term.split(/\s+/).length > 5) continue;
        const name = term.charAt(0).toUpperCase() + term.slice(1);
        const key = normalizeName(name);
        const aliases = [...quote.matchAll(/\(([A-Z][A-Za-z0-9]{1,10})\)/g)].map((a) => a[1]);
        const prev = defs.get(key);
        if (prev) prev.evidence.push({ chunk: ch.ref, quote });
        else defs.set(key, { name, summary: quote, topic, aliases, evidence: [{ chunk: ch.ref, quote }] });
      }
    }
  }

  const known = [...new Set([...defs.values()].map((d) => d.name).concat(existing.map((e) => e.name)))].sort((a, b) => b.length - a.length);
  // Plural tolerance: "key" matches "keys", "dependency" matches "dependencies".
  const plural = (name: string) => (/[^aeiou]y$/i.test(name) ? `(?:${esc(name)}|${esc(name.slice(0, -1))}ies)` : `${esc(name)}(?:s|es)?`);
  const finders = known.map((name) => ({ name, re: new RegExp(`\\b${plural(name)}\\b`, "i") }));
  /** Concept names in a sentence, left to right, longest match first, without overlaps. */
  const mentions = (text: string) => {
    const hits: Array<{ name: string; start: number; end: number }> = [];
    for (const f of finders) {
      const m = f.re.exec(text);
      if (m && !hits.some((h) => m.index < h.end && m.index + m[0].length > h.start)) hits.push({ name: f.name, start: m.index, end: m.index + m[0].length });
    }
    return hits.sort((a, b) => a.start - b.start);
  };

  const edges: ProposalSet["edges"] = [];
  const seen = new Set<string>();
  const addEdge = (from: string, to: string, relation: "prerequisite" | "related", s: { chunk: string; text: string }, rationale: string) => {
    const k = `${relation}:${normalizeName(from)}>${normalizeName(to)}`;
    if (from === to || seen.has(k)) return;
    seen.add(k);
    edges.push({ from, to, relation, rationale, confidence: relation === "prerequisite" ? 0.85 : 0.7, evidence: [{ chunk: s.chunk, quote: s.text }] });
  };
  for (const s of sentences) {
    const hits = mentions(s.text);
    for (let i = 0; i + 1 < hits.length; i++) {
      const between = s.text.slice(hits[i].end, hits[i + 1].start).trim().toLowerCase().replace(/\s+(?:the|a|an)$/, "");
      const a = hits[i].name;
      const b = hits[i + 1].name;
      if (FORWARD.some((c) => between === c || between.endsWith(` ${c}`))) addEdge(b, a, "prerequisite", s, "");
      else if (REVERSE.some((c) => between === c || between.endsWith(` ${c}`))) addEdge(a, b, "prerequisite", s, "");
      else if (RELATED.some((c) => between === c || between.endsWith(` ${c}`))) addEdge(a, b, "related", s, "");
      else if (/stricter (?:variant|form|version) of$/.test(between)) addEdge(b, a, "prerequisite", s, "");
    }
  }
  // A concept with no stated prerequisite whose definition mentions an earlier concept: infer ONE dependency on the nearest
  // earlier one (no quote, so it is shown as "inferred" and must carry a rationale).
  const order = [...defs.values()];
  const hasStatedIncoming = new Set(edges.filter((e) => e.relation === "prerequisite").map((e) => normalizeName(e.to)));
  order.forEach((d, idx) => {
    if (hasStatedIncoming.has(normalizeName(d.name))) return;
    const candidates = mentions(d.summary)
      .map((m) => order.findIndex((o) => normalizeName(o.name) === normalizeName(m.name)))
      .filter((i) => i >= 0 && i < idx);
    if (!candidates.length) return;
    const other = order[Math.max(...candidates)].name;
    const k = `prerequisite:${normalizeName(other)}>${normalizeName(d.name)}`;
    if (seen.has(k)) return;
    seen.add(k);
    edges.push({ from: other, to: d.name, relation: "prerequisite", rationale: `${d.name} is defined in terms of ${other}.`, confidence: 0.55, evidence: [] });
  });

  return {
    concepts: [...defs.values()].map((d) => ({ name: d.name, summary: d.summary, topic: d.topic, aliases: d.aliases, evidence: d.evidence.slice(0, 3), matchesExistingId: null })),
    edges,
  };
}

const between = (s: string, a: string, b: string) => {
  const i = s.indexOf(a);
  const j = s.lastIndexOf(b);
  return i >= 0 && j > i ? s.slice(i + a.length, j) : "[]";
};

/** The deterministic extractor as an AiProvider, so it goes through the same gateway, schema validation and guards as a real one. */
export function createTestExtractorProvider(): FakeAiProvider {
  return new FakeAiProvider({
    name: "test-extractor",
    model: "rule-based-v1",
    responder: (req: GenerateRequest) => {
      const chunks = JSON.parse(between(req.prompt, "<chunks>", "</chunks>")) as PromptChunk[];
      const existing = JSON.parse(between(req.prompt, "<existing>", "</existing>")) as PromptExisting[];
      return JSON.stringify(deterministicExtract(chunks, existing));
    },
  });
}
