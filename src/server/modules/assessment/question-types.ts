import type { Difficulty, QuestionFormat } from "../../../contracts/learning/evidence";
import { containsWholeWord, damerauLevenshtein, normalise } from "./text";

/**
 * The question TYPE registry: one handler per format knows how to check a question's shape, how to serve it (without its answer), how to
 * check a response against what was served, and how to grade it. Adding a format is one handler here plus one enum value in the frozen
 * evidence contract (a contract change request). Everything here is pure: no I/O, no AI.
 */
export type McOption = { key: string; text: string; /** Internal: the confirmed concept this option names. Never sent to the learner. */ conceptId?: string };
export type AnswerKey = { optionKey: string } | { value: boolean } | { accepted: string[]; keywords?: { required: string[] }; /** Only for a question that needs the (unwired) rubric grader. */ rubric?: string } | Record<string, never>;
export type VersionContent = { format: QuestionFormat; difficulty: Difficulty; prompt: string; options: McOption[] | null; answerKey: AnswerKey; explanation: string | null };

/** What a learner may send. The server adds optionText and chosenConceptId when it records evidence. */
export type ClientResponse = { kind: "option"; optionKey: string } | { kind: "boolean"; value: boolean } | { kind: "text"; text: string };
export type ServedQuestion = { prompt: string; options: Array<{ key: string; text: string }> | null };
export type GradeOutcome = "correct" | "partial" | "incorrect" | "skipped";
export type GradeResult = { outcome: GradeOutcome; /** null only for skipped */ score: number | null; fuzzyMatch?: boolean };

export const MAX_TEXT_RESPONSE = 300;

export interface QuestionTypeHandler {
  readonly format: QuestionFormat;
  /** Reasons the stored shape is wrong (empty when fine). */
  validateShape(v: VersionContent): string[];
  serve(v: VersionContent, optionOrder: string[] | null): ServedQuestion;
  /** null when the response is acceptable for what was served, otherwise a short plain reason. null response (clearing) is always fine. */
  checkResponse(v: VersionContent, optionOrder: string[] | null, response: ClientResponse): string | null;
  /** True when the response says nothing (blank text): stored as cleared, never graded. */
  isBlank(response: ClientResponse | null): boolean;
  grade(v: VersionContent, response: ClientResponse | null): GradeResult;
  /** The correct answer as text for feedback after grading. */
  correctAnswerText(v: VersionContent): string;
}

const skipped: GradeResult = { outcome: "skipped", score: null };
const verdict = (ok: boolean): GradeResult => (ok ? { outcome: "correct", score: 1 } : { outcome: "incorrect", score: 0 });

const multipleChoice: QuestionTypeHandler = {
  format: "multiple_choice",
  validateShape(v) {
    const errs: string[] = [];
    const opts = v.options ?? [];
    if (opts.length < 3 || opts.length > 5) errs.push("multiple choice needs 3 to 5 options");
    if (opts.some((o) => !o.key || !normalise(o.text))) errs.push("every option needs a key and text");
    if (new Set(opts.map((o) => o.key)).size !== opts.length) errs.push("option keys must be distinct");
    if (new Set(opts.map((o) => normalise(o.text))).size !== opts.length) errs.push("options must be distinct");
    const key = (v.answerKey as { optionKey?: unknown }).optionKey;
    if (typeof key !== "string" || !opts.some((o) => o.key === key)) errs.push("the correct key must be one of the options");
    return errs;
  },
  serve(v, order) {
    const opts = v.options ?? [];
    const keys = order && order.length === opts.length ? order : opts.map((o) => o.key);
    return { prompt: v.prompt, options: keys.map((k) => opts.find((o) => o.key === k)).filter((o): o is McOption => Boolean(o)).map((o) => ({ key: o.key, text: o.text })) };
  },
  checkResponse(v, order, r) {
    if (r.kind !== "option") return "Choose one of the options.";
    const offered = order ?? (v.options ?? []).map((o) => o.key);
    return offered.includes(r.optionKey) ? null : "That option was not offered.";
  },
  isBlank: () => false,
  grade(v, r) {
    if (!r) return skipped;
    return r.kind === "option" ? verdict(r.optionKey === (v.answerKey as { optionKey: string }).optionKey) : verdict(false);
  },
  correctAnswerText: (v) => (v.options ?? []).find((o) => o.key === (v.answerKey as { optionKey: string }).optionKey)?.text ?? "",
};

const trueFalse: QuestionTypeHandler = {
  format: "true_false",
  validateShape(v) {
    const errs: string[] = [];
    if (typeof (v.answerKey as { value?: unknown }).value !== "boolean") errs.push("true or false needs a boolean key");
    if (v.options) errs.push("true or false has no options");
    return errs;
  },
  serve: (v) => ({ prompt: v.prompt, options: null }),
  checkResponse: (_v, _o, r) => (r.kind === "boolean" ? null : "Answer true or false."),
  isBlank: () => false,
  grade(v, r) {
    if (!r) return skipped;
    return r.kind === "boolean" ? verdict(r.value === (v.answerKey as { value: boolean }).value) : verdict(false);
  },
  correctAnswerText: (v) => ((v.answerKey as { value: boolean }).value ? "True" : "False"),
};

/** Typing tolerance (spec 9.6): from 5 characters one edit, from 9 characters two. */
const toleranceFor = (len: number): number => (len >= 9 ? 2 : len >= 5 ? 1 : 0);

const shortAnswer: QuestionTypeHandler = {
  format: "short_answer",
  validateShape(v) {
    const errs: string[] = [];
    const acc = (v.answerKey as { accepted?: unknown }).accepted;
    if (!Array.isArray(acc) || acc.length < 1 || acc.length > 5) errs.push("short answer needs 1 to 5 accepted answers");
    else if (acc.some((a) => typeof a !== "string" || a.trim().length < 1 || a.trim().length > 80 || !normalise(a))) errs.push("each accepted answer must be 1 to 80 characters");
    if (v.options) errs.push("short answer has no options");
    return errs;
  },
  serve: (v) => ({ prompt: v.prompt, options: null }),
  checkResponse(_v, _o, r) {
    if (r.kind !== "text") return "Type your answer.";
    return r.text.trim().length > MAX_TEXT_RESPONSE ? `Answers can be at most ${MAX_TEXT_RESPONSE} characters.` : null;
  },
  isBlank: (r) => !r || (r.kind === "text" && !r.text.trim()),
  grade(v, r) {
    if (!r || r.kind !== "text" || !normalise(r.text)) return skipped;
    const key = v.answerKey as { accepted: string[]; keywords?: { required: string[] } };
    const typed = normalise(r.text);
    const accepted = key.accepted.map(normalise).filter(Boolean);
    if (accepted.includes(typed)) return { outcome: "correct", score: 1 };
    for (const a of accepted) if (a.length >= 5 && damerauLevenshtein(typed, a) <= toleranceFor(a.length)) return { outcome: "correct", score: 1, fuzzyMatch: true };
    const required = (key.keywords?.required ?? []).map(normalise).filter(Boolean);
    if (required.length) {
      const present = required.filter((k) => containsWholeWord(typed, k)).length;
      if (present === required.length) return { outcome: "correct", score: 1 };
      if (present > 0) return { outcome: "partial", score: present / required.length };
    }
    return { outcome: "incorrect", score: 0 };
  },
  correctAnswerText: (v) => (v.answerKey as { accepted: string[] }).accepted.slice(0, 2).join(" or "),
};

export const QUESTION_TYPES: Readonly<Record<QuestionFormat, QuestionTypeHandler>> = Object.freeze({ multiple_choice: multipleChoice, true_false: trueFalse, short_answer: shortAnswer });
export const handlerFor = (format: QuestionFormat): QuestionTypeHandler => QUESTION_TYPES[format];
