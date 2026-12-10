import type { Difficulty, QuestionFormat, QuestionOrigin } from "../../../contracts/learning/evidence";
import type { AnswerKey, McOption } from "./question-types";

/** The sentence of the learner's own material a question is built on, as verified by the graph (graph_evidence) and re-checked in the text. */
export type SourcePassage = { materialId: string; chunkId: string | null; materialTitle: string; sectionHeading: string | null; page: number | null; quote: string; charStart: number; charEnd: number };

/** How the stem relates to the quote, so the validator can re-derive the quote from the stem instead of trusting the generator. */
export type StemGrounding =
  | { kind: "cloze"; /** The terms (name and aliases) any of which a blank stands for. */ terms: string[] }
  | { kind: "statement"; truth: true }
  | { kind: "free"; /** AI-written question: the answer text(s) that must occur in the verified quote (normalised containment). */ answerTexts: string[] }
  | { kind: "statement"; truth: false; /** The distractor name put in place of the concept. */ replaced: string; /** The terms it replaced. */ terms: string[] };

export type QuestionCandidate = {
  conceptId: string;
  conceptName: string;
  aliases: string[];
  format: QuestionFormat;
  difficulty: Difficulty;
  prompt: string;
  options: McOption[] | null;
  answerKey: AnswerKey;
  explanation: string | null;
  /** The passage-derived sentence shown in the prompt (blanked or a statement). */
  stem: string;
  grounding: StemGrounding;
  sources: Array<{ role: "stem" | "answer_support" } & SourcePassage>;
  origin: QuestionOrigin;
  generatorVersion: string;
};

export type GeneratorConcept = { id: string; name: string; topic: string | null; aliases: string[] };
export type GeneratorInput = {
  /** The confirmed concepts to write questions for. */
  targets: GeneratorConcept[];
  /** All confirmed concepts of the subject (distractor pool). */
  universe: GeneratorConcept[];
  /** Any edge, in either direction (a distractor for true or false must not be connected to the concept). */
  edges: Array<{ from: string; to: string }>;
  /** Verified, re-checked passages per concept id, at most two each. */
  passages: ReadonlyMap<string, SourcePassage[]>;
  perConcept: number;
};

export type GeneratorInfo = { kind: "rule_based" | "ai"; label: string; description: string; isAi: boolean };

/** A generator proposes candidates. It never stores anything: every candidate goes through validateCandidate first. */
export interface QuestionGenerator {
  readonly info: GeneratorInfo;
  readonly version: string;
  generate(input: GeneratorInput): Promise<QuestionCandidate[]>;
}
