import { describe, expect, it } from "vitest";
import { DeterministicGrader } from "../../../src/server/modules/assessment/graders";
import { RubricGrader, RUBRIC_CONFIDENCE_FLOOR } from "../../../src/server/modules/assessment/rubric-grader";
import { handlerFor, QUESTION_TYPES, type VersionContent } from "../../../src/server/modules/assessment/question-types";
import { containsWholeWord, damerauLevenshtein, matchCase, normalise, replaceWholeWords, seededOrder } from "../../../src/server/modules/assessment/text";

const sa = (accepted: string[], extra: object = {}): VersionContent => ({ format: "short_answer", difficulty: "hard", prompt: "Fill in the blank: _____ is a thing.", options: null, answerKey: { accepted, ...extra }, explanation: null });
const mc: VersionContent = { format: "multiple_choice", difficulty: "easy", prompt: "Which term completes this statement? _____ is a thing.", options: [{ key: "a", text: "Lock" }, { key: "b", text: "Log" }, { key: "c", text: "Atomicity" }, { key: "d", text: "Deadlock" }], answerKey: { optionKey: "c" }, explanation: null };
const tf: VersionContent = { format: "true_false", difficulty: "easy", prompt: "True or false, according to your materials: X.", options: null, answerKey: { value: false }, explanation: null };
const g = new DeterministicGrader();
const text = (t: string) => ({ kind: "text" as const, text: t });

describe("normalise (spec 9.6)", () => {
  it("NFKC, lower case, no diacritics, punctuation to spaces, hyphens kept, whitespace collapsed, leading articles removed", () => {
    expect(normalise("  The  Primary   KEY! ")).toBe("primary key");
    expect(normalise("Boyce-Codd normal form (BCNF)")).toBe("boyce-codd normal form bcnf");
    expect(normalise("Café")).toBe("cafe");
    expect(normalise("ﬁrst normal form")).toBe("first normal form"); // NFKC ligature
    expect(normalise("an  atomic value")).toBe("atomic value");
    expect(normalise("the the lock")).toBe("lock");
    expect(normalise("???")).toBe("");
  });
  it("whole-word matching is case-insensitive and respects word edges", () => {
    expect(containsWholeWord("A lock is a marker", "Lock")).toBe(true);
    expect(containsWholeWord("Two-phase locking", "lock")).toBe(false);
    expect(containsWholeWord("blockchain", "lock")).toBe(false);
    expect(containsWholeWord("Boyce-Codd normal form is stricter", "Boyce-Codd normal form")).toBe(true);
    expect(replaceWholeWords("A lock is a lock. Locking too.", ["Lock"], "_____")).toBe("A _____ is a _____. Locking too.");
    expect(replaceWholeWords("Second normal form builds on first normal form", ["normal form", "Second normal form"], "_")).toBe("_ builds on first _");
    expect(matchCase("lock", "Deadlock")).toBe("deadlock");
    expect(matchCase("Lock", "deadlock")).toBe("Deadlock");
    expect(matchCase("lock", "BCNF")).toBe("BCNF");
  });
  it("Damerau-Levenshtein counts insertion, deletion, substitution and adjacent transposition as one", () => {
    expect(damerauLevenshtein("lock", "lock")).toBe(0);
    expect(damerauLevenshtein("lock", "lcok")).toBe(1);
    expect(damerauLevenshtein("lock", "locks")).toBe(1);
    expect(damerauLevenshtein("atomicity", "atomicty")).toBe(1);
    expect(damerauLevenshtein("abc", "")).toBe(3);
  });
  it("seeded ordering is stable and seed-dependent", () => {
    const xs = ["a", "b", "c", "d", "e", "f"];
    expect(seededOrder(xs, "s1", (x) => x)).toEqual(seededOrder(xs, "s1", (x) => x));
    expect(seededOrder(xs, "s1", (x) => x)).not.toEqual(seededOrder(xs, "s2", (x) => x));
    expect([...seededOrder(xs, "s1", (x) => x)].sort()).toEqual(xs);
  });
});

describe("type handlers", () => {
  it("multiple choice: serves options in the stored order or a fixed attempt order, never any key; accepts only an offered option", () => {
    const h = QUESTION_TYPES.multiple_choice;
    expect(h.serve(mc, null).options!.map((o) => o.key)).toEqual(["a", "b", "c", "d"]);
    expect(h.serve(mc, ["d", "c", "b", "a"]).options!.map((o) => o.text)).toEqual(["Deadlock", "Atomicity", "Log", "Lock"]);
    expect(JSON.stringify(h.serve(mc, null))).not.toContain("optionKey");
    expect(h.checkResponse(mc, ["a", "b", "c", "d"], { kind: "option", optionKey: "z" })).toMatch(/not offered/);
    expect(h.checkResponse(mc, ["a", "b", "c", "d"], { kind: "boolean", value: true })).toBeTruthy();
    expect(h.checkResponse(mc, ["a", "b", "c", "d"], { kind: "option", optionKey: "c" })).toBeNull();
  });
  it("shape: every format rejects what it should", () => {
    const h = QUESTION_TYPES;
    expect(h.multiple_choice.validateShape({ ...mc, options: mc.options!.slice(0, 2) })).toHaveLength(2); // too few options, and the key is no longer among them
    expect(h.multiple_choice.validateShape({ ...mc, options: [...mc.options!.slice(0, 3), { key: "d", text: "lock" }] }).join()).toMatch(/distinct/);
    expect(h.multiple_choice.validateShape({ ...mc, answerKey: { optionKey: "zz" } }).join()).toMatch(/correct key/);
    expect(h.multiple_choice.validateShape(mc)).toEqual([]);
    expect(h.true_false.validateShape({ ...tf, answerKey: { optionKey: "a" } })).not.toEqual([]);
    expect(h.true_false.validateShape(tf)).toEqual([]);
    expect(h.short_answer.validateShape(sa([]))).not.toEqual([]);
    expect(h.short_answer.validateShape(sa(["a", "b", "c", "d", "e", "f"]))).not.toEqual([]);
    expect(h.short_answer.validateShape(sa(["x".repeat(81)]))).not.toEqual([]);
    expect(h.short_answer.validateShape(sa(["???"]))).not.toEqual([]);
    expect(h.short_answer.validateShape(sa(["Lock"]))).toEqual([]);
  });
  it("text answers over 300 characters are refused; blank text counts as blank", () => {
    const h = handlerFor("short_answer");
    expect(h.checkResponse(sa(["x"]), null, text("x".repeat(301)))).toMatch(/300/);
    expect(h.checkResponse(sa(["x"]), null, text("x".repeat(300)))).toBeNull();
    expect(h.isBlank(text("   \n "))).toBe(true);
    expect(h.isBlank(null)).toBe(true);
    expect(h.isBlank(text("lock"))).toBe(false);
  });
});

describe("DeterministicGrader (spec 9.6)", () => {
  const gr = async (v: VersionContent, r: Parameters<typeof g.grade>[1]) => g.grade(v, r);
  it("multiple choice and true or false are correct (1) or incorrect (0), with confidence 1", async () => {
    expect(await gr(mc, { kind: "option", optionKey: "c" })).toMatchObject({ status: "graded", result: { outcome: "correct", score: 1 }, method: "deterministic", confidence: 1 });
    expect(await gr(mc, { kind: "option", optionKey: "a" })).toMatchObject({ status: "graded", result: { outcome: "incorrect", score: 0 } });
    expect(await gr(tf, { kind: "boolean", value: false })).toMatchObject({ result: { outcome: "correct", score: 1 } });
    expect(await gr(tf, { kind: "boolean", value: true })).toMatchObject({ result: { outcome: "incorrect", score: 0 } });
  });
  it("skipped and blank answers are never graded", async () => {
    expect(await gr(mc, null)).toEqual({ status: "skipped" });
    expect(await gr(tf, null)).toEqual({ status: "skipped" });
    expect(await gr(sa(["Lock"]), null)).toEqual({ status: "skipped" });
    expect(await gr(sa(["Lock"]), text("   "))).toEqual({ status: "skipped" });
    expect(await gr(sa(["Lock"]), text("?!"))).toEqual({ status: "skipped" });
  });
  it("short answer: exact normalised equality to any accepted answer is correct", async () => {
    const v = sa(["Primary key", "PK"]);
    expect(await gr(v, text("The Primary Key."))).toMatchObject({ result: { outcome: "correct", score: 1 } });
    expect(await gr(v, text("pk"))).toMatchObject({ result: { outcome: "correct" } });
    expect((await gr(v, text("pk"))) as { result: { fuzzyMatch?: boolean } }).not.toHaveProperty("result.fuzzyMatch");
    expect(await gr(v, text("foreign key"))).toMatchObject({ result: { outcome: "incorrect", score: 0 } });
  });
  it("typing tolerance: one edit from 5 characters, two from 9, never below 5; accepted with fuzzyMatch", async () => {
    const lock = sa(["Locks"]); // 5 characters
    expect(await gr(lock, text("Lcoks"))).toMatchObject({ result: { outcome: "correct", fuzzyMatch: true } });
    expect(await gr(lock, text("Lcokz"))).toMatchObject({ result: { outcome: "incorrect" } }); // 2 edits on a 5-letter answer
    const short = sa(["Log"]); // 3 characters: no tolerance
    expect(await gr(short, text("Lag"))).toMatchObject({ result: { outcome: "incorrect" } });
    const four = sa(["Lock"]);
    expect(await gr(four, text("Lcok"))).toMatchObject({ result: { outcome: "incorrect" } }); // 4 characters: no tolerance
    const long = sa(["Atomicity"]); // 9 characters: two edits allowed
    expect(await gr(long, text("Atomicty"))).toMatchObject({ result: { outcome: "correct", fuzzyMatch: true } });
    expect(await gr(long, text("Atomcity!"))).toMatchObject({ result: { outcome: "correct", fuzzyMatch: true } });
    expect(await gr(long, text("Atmoicty"))).toMatchObject({ result: { outcome: "correct", fuzzyMatch: true } });
    expect(await gr(long, text("Atxmcxty"))).toMatchObject({ result: { outcome: "incorrect" } });
    expect(await gr(sa(["Two-phase locking"]), text("two phase locking"))).toMatchObject({ result: { outcome: "correct", fuzzyMatch: true } });
  });
  it("keyword partial credit: all present is 1, some is partial (strictly between), none is 0; exact still scores 1", async () => {
    const v = sa(["acid guarantees"], { keywords: { required: ["atomicity", "isolation", "durability", "consistency"] } });
    expect(await gr(v, text("Atomicity, isolation, durability and consistency"))).toMatchObject({ result: { outcome: "correct", score: 1 } });
    expect(await gr(v, text("It is about atomicity and durability"))).toMatchObject({ result: { outcome: "partial", score: 0.5 } });
    expect(await gr(v, text("atomicity"))).toMatchObject({ result: { outcome: "partial", score: 0.25 } });
    expect(await gr(v, text("something else"))).toMatchObject({ result: { outcome: "incorrect", score: 0 } });
    expect(await gr(v, text("ACID guarantees"))).toMatchObject({ result: { outcome: "correct", score: 1 } });
    expect(await gr(v, text("atomicities"))).toMatchObject({ result: { outcome: "incorrect" } }); // whole words only
  });
  it("a question that needs the rubric is ungradable here, never incorrect", async () => {
    const v = sa(["x"], { rubric: "Mentions that locks block other transactions." });
    expect(g.canGrade(v)).toBe(false);
    expect(await gr(v, text("anything"))).toEqual({ status: "ungradable", reason: "needs_rubric_grader" });
  });
  it("a wrong response type for the format is incorrect, not a crash", async () => {
    expect(await gr(mc, { kind: "boolean", value: true })).toMatchObject({ result: { outcome: "incorrect" } });
    expect(await gr(tf, text("true"))).toMatchObject({ result: { outcome: "incorrect" } });
  });
});

describe("RubricGrader (built, tested with a fake gateway, NOT wired)", () => {
  const needs = sa(["x"], { rubric: "Mentions locks." });
  const gw = (reply: unknown | Error) => ({ generateStructured: async (req: { task: string; dataSource: string }) => { if (reply instanceof Error) throw reply; (gw as unknown as { last: unknown }).last = req; return reply as never; } });
  it("grades only a short answer with a rubric, as learner content, and records the AI method and its confidence", async () => {
    const r = new RubricGrader(gw({ score: 0.5, confidence: 0.9 }));
    expect(r.canGrade(needs)).toBe(true);
    expect(r.canGrade(sa(["x"]))).toBe(false);
    expect(r.canGrade(mc)).toBe(false);
    expect(await r.grade(needs, text("it blocks"))).toMatchObject({ status: "graded", method: "ai_rubric", confidence: 0.9, result: { outcome: "partial", score: 0.5 } });
    expect((gw as unknown as { last: { task: string; dataSource: string } }).last).toMatchObject({ task: "short_answer_grading", dataSource: "learner" });
  });
  it("AI never grades an objective format, low confidence is ungradable, and a refusing gateway is ungradable (never incorrect)", async () => {
    expect(await new RubricGrader(gw({ score: 1, confidence: 1 })).grade(mc, { kind: "option", optionKey: "c" })).toEqual({ status: "ungradable", reason: "needs_rubric_grader" });
    expect(await new RubricGrader(gw({ score: 1, confidence: RUBRIC_CONFIDENCE_FLOOR - 0.01 })).grade(needs, text("x"))).toEqual({ status: "ungradable", reason: "low_confidence" });
    expect(await new RubricGrader(gw(new Error("Learner data cannot be sent to an AI provider in synthetic mode."))).grade(needs, text("x"))).toEqual({ status: "ungradable", reason: "grader_unavailable" });
    expect(await new RubricGrader(gw({ score: 1, confidence: 1 })).grade(needs, text("  "))).toEqual({ status: "skipped" });
  });
});
