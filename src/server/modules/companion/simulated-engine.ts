import type { EngineInfoDto, SegmentDto } from "../../../contracts/companion";
import { looksLikeExample } from "./text";
import type { CompanionEngine, ConceptCtx, EngineInput, Passage, ReplyDraft } from "./types";

/**
 * THE SIMULATED COMPANION. It is NOT an AI model and says so everywhere it appears.
 *
 * It is local and deterministic: it arranges what the learner's own materials and confirmed concept map already contain (verbatim
 * passages, concept summaries, prerequisite links) and tells the truth about what it cannot do (write new explanations, examples
 * or analogies). It makes no network call, imports nothing from the AI gateway and never reaches a provider; a test enforces that.
 * It exists so the whole conversation, retrieval, citation and persistence pipeline is real and testable before a provider is approved.
 */
export const SIMULATED_INFO: EngineInfoDto = {
  kind: "simulated",
  label: "Simulated companion",
  description: "Finds passages in your materials and shows them with their sources. It is not an AI model: it does not write new explanations, examples or analogies.",
  generatesText: false,
  intents: ["ask", "simpler", "deeper", "example", "prerequisites", "related"],
};

const ENGINE = { kind: "simulated" as const, name: "simulated-companion", model: null };

const note = (text: string): SegmentDto => ({ kind: "text", basis: "note", text, cite: [] });
const quote = (p: Passage): SegmentDto => ({ kind: "quote", basis: "source", cite: [p.label] });
/** A confirmed concept, shown from the live concept map. Only its id is stored, so no copy of its summary lives in the conversation. */
const concept = (c: ConceptCtx): SegmentDto => ({ kind: "concept", basis: "note", conceptId: c.id, cite: [] });

const list = (names: string[]): string => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export class SimulatedCompanionEngine implements CompanionEngine {
  readonly info = SIMULATED_INFO;

  async reply(input: EngineInput): Promise<ReplyDraft> {
    switch (input.intent) {
      case "ask":
        return this.ask(input);
      case "simpler":
        return this.simpler(input);
      case "deeper":
        return this.deeper(input);
      case "example":
        return this.example(input);
      case "prerequisites":
        return this.prerequisites(input);
      case "related":
        return this.related(input);
      default:
        throw new Error(`The simulated companion cannot do "${input.intent}".`);
    }
  }

  private draft(segments: SegmentDto[], used: ConceptCtx[], mapOnly = false): ReplyDraft {
    return { segments, mapOnly, usedConceptIds: [...new Set(used.map((c) => c.id))], engine: ENGINE };
  }

  private nothing(input: EngineInput, lead?: string): ReplyDraft {
    const segs: SegmentDto[] = [];
    if (lead) segs.push(note(lead));
    segs.push(
      note(
        !input.hasMaterials
          ? `There is no processed material in ${input.subject.title} yet, so I have nothing to look through. Add a file or paste your notes in My Library and I can search them.`
          : `I couldn't find that in the materials in ${input.subject.title}. Try different words, or add material that covers it. I would rather say so than guess.`,
      ),
    );
    if (input.otherConcepts.length) segs.push(note(`Concepts in your map you could ask about: ${list(input.otherConcepts.slice(0, 6).map((c) => c.name))}.`));
    return this.draft(segs, []);
  }

  private maxPassages(input: EngineInput): number {
    const d = input.preferences?.explanationDepth;
    return d === "simple" ? 1 : d === "advanced" ? 3 : 2;
  }

  private ask(input: EngineInput): ReplyDraft {
    const { focus, passages } = input;
    if (!focus.length && !passages.length) return this.nothing(input);
    const segs: SegmentDto[] = [];
    if (focus.length) {
      segs.push(note("From your concept map:"), concept(focus[0]));
      if (focus.length > 1) segs.push(note(`Also in your map: ${list(focus.slice(1).map((c) => c.name))}.`));
    }
    const shown = passages.slice(0, this.maxPassages(input));
    if (shown.length) {
      segs.push(note(focus.length ? "Here is what your materials say about it:" : "Here is what your materials say about this:"));
      for (const p of shown) segs.push(quote(p));
    } else {
      segs.push(note("I couldn't find a passage in your materials that goes into more detail, so that is all I have on this."));
    }
    if (input.prerequisites.length) segs.push(note(`${focus[0].name} builds on ${list(input.prerequisites.map((c) => c.name))}. If any of that is unfamiliar, choose "What do I need to know first?".`));
    return this.draft(segs, [...focus, ...input.prerequisites], shown.length === 0);
  }

  private simpler(input: EngineInput): ReplyDraft {
    const { focus, passages, prerequisites } = input;
    if (!focus.length && !passages.length) return this.nothing(input);
    const segs: SegmentDto[] = [
      note(
        (input.struggling ? "That's all right, some ideas take a few tries. " : "") +
          "I can't put this into simpler words myself, because I'm a simulated companion and not an AI model. What I can do is show the shortest passage in your materials and the ideas it builds on.",
      ),
    ];
    const shortest = [...passages.slice(0, 4)].sort((a, b) => a.quote.length - b.quote.length)[0];
    if (shortest) segs.push(quote(shortest));
    else if (focus.length) segs.push(note("From your concept map:"), concept(focus[0]));
    const used: ConceptCtx[] = [...focus];
    if (prerequisites.length) {
      segs.push(note(`Start from ${list(prerequisites.slice(0, 2).map((c) => c.name))}:`));
      for (const p of prerequisites.slice(0, 2)) {
        used.push(p);
        segs.push(concept(p));
        const ev = passages.find((x) => x.conceptIds.includes(p.id) && x !== shortest);
        if (ev) segs.push(quote(ev));
      }
    }
    return this.draft(segs, used, !shortest);
  }

  private deeper(input: EngineInput): ReplyDraft {
    const { focus, passages } = input;
    if (!focus.length && !passages.length) return this.nothing(input);
    const segs: SegmentDto[] = [];
    const rest = passages.slice(this.maxPassages(input), this.maxPassages(input) + 3);
    if (rest.length) {
      segs.push(note("More from your materials:"));
      for (const p of rest) segs.push(quote(p));
    } else {
      segs.push(note("That is all I could find on this in your materials."));
    }
    if (input.dependents.length) segs.push(note(`Ideas that build on it: ${list(input.dependents.map((c) => c.name))}.`));
    if (input.related.length) segs.push(note(`Connected ideas: ${list(input.related.map((c) => c.name))}.`));
    return this.draft(segs, [...focus, ...input.dependents, ...input.related], rest.length === 0 && focus.length > 0);
  }

  private example(input: EngineInput): ReplyDraft {
    const { focus, passages } = input;
    if (!focus.length && !passages.length) return this.nothing(input);
    const examples = passages.filter((p) => looksLikeExample(p.quote)).slice(0, 2);
    if (examples.length) return this.draft([note("Here are examples from your materials:"), ...examples.map(quote)], focus);
    const segs: SegmentDto[] = [note("I couldn't find a worked example of this in your materials, and I can't write a new one because I'm a simulated companion, not an AI model.")];
    if (passages[0]) segs.push(note("This passage explains it, though:"), quote(passages[0]));
    return this.draft(segs, focus);
  }

  private prerequisites(input: EngineInput): ReplyDraft {
    const { focus, prerequisites, passages } = input;
    if (!focus.length) {
      return this.draft(
        [
          note("Tell me which concept you mean and I will show what it builds on."),
          ...(input.otherConcepts.length ? [note(`Concepts in your map: ${list(input.otherConcepts.slice(0, 8).map((c) => c.name))}.`)] : [note("There are no confirmed concepts in this subject yet. Review the suggestions in the Knowledge Map, or add concepts yourself.")]),
        ],
        [],
      );
    }
    if (!prerequisites.length) return this.draft([note(`Your concept map has no confirmed prerequisite for ${focus[0].name}. You can add one in the Knowledge Map.`)], focus);
    const segs: SegmentDto[] = [note(`${focus[0].name} builds on:`)];
    for (const p of prerequisites.slice(0, 4)) {
      segs.push(concept(p));
      const ev = passages.find((x) => x.conceptIds.includes(p.id));
      if (ev) segs.push(quote(ev));
    }
    return this.draft(segs, [...focus, ...prerequisites.slice(0, 4)], !passages.some((p) => p.conceptIds.some((id) => prerequisites.some((c) => c.id === id))));
  }

  private related(input: EngineInput): ReplyDraft {
    const { focus, related, dependents, prerequisites } = input;
    if (!focus.length) return this.draft([note("Tell me which concept you mean and I will show what it is connected to."), ...(input.otherConcepts.length ? [note(`Concepts in your map: ${list(input.otherConcepts.slice(0, 8).map((c) => c.name))}.`)] : [])], []);
    const segs: SegmentDto[] = [];
    if (prerequisites.length) segs.push(note(`${focus[0].name} builds on ${list(prerequisites.map((c) => c.name))}.`));
    if (dependents.length) segs.push(note(`Ideas that build on ${focus[0].name}: ${list(dependents.map((c) => c.name))}.`));
    if (related.length) {
      segs.push(note("Related ideas:"));
      for (const c of related.slice(0, 4)) segs.push(concept(c));
    }
    if (!segs.length) segs.push(note(`Your concept map has no confirmed connections for ${focus[0].name} yet. You can draw them in the Knowledge Map.`));
    return this.draft(segs, [...focus, ...prerequisites, ...dependents, ...related], true);
  }
}
