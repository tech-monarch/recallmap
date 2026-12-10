import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { GeneratorConcept, GeneratorInput, QuestionCandidate, SourcePassage } from "../../../src/server/modules/assessment/generator";
import { RuleBasedGenerator } from "../../../src/server/modules/assessment/rule-based-generator";
import { dedupeKeyOf, stemMatchesQuote, validateCandidate, type ValidationContext } from "../../../src/server/modules/assessment/validate";
import { containsWholeWord } from "../../../src/server/modules/assessment/text";

const M = "00000000-0000-4000-8000-000000000001";
const cid = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const concept = (n: number, name: string, topic: string | null = "Transactions", aliases: string[] = []): GeneratorConcept => ({ id: cid(n), name, topic, aliases });
const passage = (quote: string): SourcePassage => ({ materialId: M, chunkId: null, materialTitle: "Notes", sectionHeading: "S", page: null, quote, charStart: 0, charEnd: quote.length });

const UNIVERSE: GeneratorConcept[] = [
  concept(1, "Atomicity"), concept(2, "Consistency"), concept(3, "Isolation"), concept(4, "Durability"), concept(5, "Lock", "Locking"), concept(6, "Two-phase locking", "Locking"),
  concept(7, "Boyce-Codd normal form", "Normal forms", ["BCNF"]), concept(8, "First normal form", "Normal forms"), concept(9, "Log", "Recovery"),
];
const QUOTES: Record<string, string> = {
  [cid(1)]: "Atomicity is the guarantee that a transaction either completes entirely or has no effect.",
  [cid(7)]: "Boyce-Codd normal form is a stricter variant of third normal form (BCNF) that requires every determinant to be a candidate key.",
  [cid(5)]: "A lock is a marker that stops other transactions from using a data item while one transaction works on it.",
  [cid(9)]: "A log is a sequential record of every change made by transactions.",
};
const input = (targets: GeneratorConcept[], over: Partial<GeneratorInput> = {}): GeneratorInput => ({
  targets, universe: UNIVERSE, edges: [], perConcept: 3, passages: new Map(targets.map((t) => [t.id, QUOTES[t.id] ? [passage(QUOTES[t.id])] : []])), ...over,
});
const gen = new RuleBasedGenerator();
const ctxOk = (over: Partial<ValidationContext> = {}): ValidationContext => ({ conceptConfirmed: true, quoteExists: () => true, falseStatementInMaterial: false, existingDedupeKeys: new Set(), ...over });

describe("RuleBasedGenerator (spec 9.1)", () => {
  it("builds a cloze multiple choice, a cloze short answer and a true or false from one sentence, with the exact stems", async () => {
    const qs = await gen.generate(input([UNIVERSE[0]]));
    expect(qs.map((q) => q.format)).toEqual(["multiple_choice", "short_answer", "true_false"]);
    const [mc, sa, tf] = qs;
    expect(mc.prompt).toBe("Which term completes this statement from your materials? _____ is the guarantee that a transaction either completes entirely or has no effect.");
    expect(sa.prompt).toBe("Fill in the blank: _____ is the guarantee that a transaction either completes entirely or has no effect.");
    expect(sa.answerKey).toEqual({ accepted: ["Atomicity"] });
    expect(sa.difficulty).toBe("hard");
    expect(tf.difficulty).toBe("easy");
    expect(mc.options).toHaveLength(4);
    expect(mc.options!.filter((o) => o.conceptId === cid(1))).toHaveLength(1);
    const right = mc.options!.find((o) => o.conceptId === cid(1))!;
    expect(mc.answerKey).toEqual({ optionKey: right.key });
    // the sentence is the learner's own, with one term masked: nothing else is invented
    for (const q of qs) expect(q.sources[0].quote).toBe(QUOTES[cid(1)]);
    const truthful = (tf.answerKey as { value: boolean }).value;
    if (truthful) expect(tf.stem).toBe(QUOTES[cid(1)]);
    else expect(tf.stem).not.toContain("Atomicity");
  });
  it("is deterministic: the same input gives identical questions", async () => {
    const a = await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])));
    const b = await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it("masks every occurrence of the name or an alias; the accepted answers are the name and aliases (at most 4)", async () => {
    const bc = UNIVERSE[6];
    const [mc, sa] = await gen.generate(input([bc]));
    expect(mc.stem).toBe("_____ is a stricter variant of third normal form (_____) that requires every determinant to be a candidate key.");
    expect(sa.answerKey).toEqual({ accepted: ["Boyce-Codd normal form", "BCNF"] });
    for (const q of [mc, sa]) for (const t of ["Boyce-Codd normal form", "BCNF"]) expect(containsWholeWord(q.stem, t)).toBe(false);
  });
  it("distractors: other confirmed concepts only, never contained in or containing the name, never already in the sentence, same topic preferred", async () => {
    const lock = UNIVERSE[4];
    const [mc] = await gen.generate(input([lock]));
    const names = mc.options!.map((o) => o.text);
    expect(names).toContain("Lock");
    expect(names).not.toContain("Two-phase locking"); // contains "lock"
    for (const o of mc.options!.filter((o) => o.conceptId !== lock.id)) expect(UNIVERSE.some((u) => u.id === o.conceptId && u.name === o.text)).toBe(true);
    const log = UNIVERSE[8];
    const [mc2] = await gen.generate(input([log]));
    for (const o of mc2.options!.filter((o) => o.conceptId !== log.id)) expect(o.text.toLowerCase()).not.toContain("log");
    // The stem mentions "transactions": no confirmed concept named "Transactions" exists here, so nothing is excluded for that reason.
    const withTx = await gen.generate(input([log], { universe: [...UNIVERSE, concept(10, "Transactions")] }));
    expect(withTx[0].options!.map((o) => o.text)).not.toContain("Transactions");
  });
  it("difficulty of the multiple choice is medium when two or more distractors share the concept's topic, else easy", async () => {
    const [easy] = await gen.generate(input([UNIVERSE[8]])); // only itself in Recovery
    expect(easy.difficulty).toBe("easy");
    const crowded = [...UNIVERSE, concept(11, "Serializability", "Recovery"), concept(12, "Checkpoint", "Recovery"), concept(13, "Redo", "Recovery")];
    const [medium] = await gen.generate(input([UNIVERSE[8]], { universe: crowded }));
    expect(medium.difficulty).toBe("medium");
  });
  it("fewer than three eligible distractors means no multiple choice for that concept (not an error)", async () => {
    const tiny = [UNIVERSE[0], UNIVERSE[1], UNIVERSE[2]];
    const qs = await gen.generate(input([UNIVERSE[0]], { universe: tiny }));
    expect(qs.map((q) => q.format)).not.toContain("multiple_choice");
    expect(qs.map((q) => q.format)).toContain("short_answer");
  });
  it("true or false: truth is balanced across concepts by a hash; a false statement replaces the name with an unconnected concept not already in the sentence", async () => {
    const many = Array.from({ length: 40 }, (_, i) => concept(100 + i, `Concept ${String.fromCharCode(65 + (i % 26))}${i}`, "T"));
    const passages = new Map(many.map((c) => [c.id, [passage(`${c.name} is a structure that organises one kind of thing in the materials.`)]]));
    const qs = (await gen.generate({ targets: many, universe: many, edges: [], passages, perConcept: 3 })).filter((q) => q.format === "true_false");
    const trues = qs.filter((q) => (q.answerKey as { value: boolean }).value).length;
    expect(qs.length).toBeGreaterThan(30);
    expect(trues).toBeGreaterThan(qs.length * 0.25);
    expect(trues).toBeLessThan(qs.length * 0.75);
    const f = qs.find((q) => !(q.answerKey as { value: boolean }).value)!;
    expect(f.grounding).toMatchObject({ kind: "statement", truth: false });
    const c = many.find((x) => x.id === f.conceptId)!;
    expect(containsWholeWord(f.stem, c.name)).toBe(false);
  });
  it("a false statement never uses a concept connected to the concept by an edge", async () => {
    const concepts = [UNIVERSE[0], UNIVERSE[1], UNIVERSE[2], UNIVERSE[3]];
    // find a concept id whose truth is false
    const target = Array.from({ length: 60 }, (_, i) => concept(200 + i, `Thing${i}x`, "T")).find((c) => parseInt(createHash("sha256").update(c.id).digest("hex").slice(0, 8), 16) % 2 === 1)!;
    const others = concepts.map((c, i) => ({ ...c, id: cid(300 + i) }));
    const universe = [target, ...others];
    const edges = others.slice(0, 3).map((o) => ({ from: o.id, to: target.id }));
    const qs = await gen.generate({ targets: [target], universe, edges, perConcept: 3, passages: new Map([[target.id, [passage(`${target.name} is a particular way of organising one kind of thing in a table.`)]]]) });
    const tf = qs.find((q) => q.format === "true_false")!;
    expect(tf.grounding).toMatchObject({ truth: false, replaced: others[3].name }); // the only unconnected one
  });
  it("a passage that is too short, too long, or does not contain the name as a whole word is not used", async () => {
    const c = UNIVERSE[0];
    for (const quote of ["Atomicity is all.", `Atomicity ${"is a long thing ".repeat(30)}.`, "The guarantee that a transaction either completes entirely or has no effect is Atomic."]) {
      expect(await gen.generate(input([c], { passages: new Map([[c.id, [passage(quote)]]]) }))).toEqual([]);
    }
  });
  it("respects perConcept and uses a second passage once the first is exhausted; true or false only from the first", async () => {
    const c = UNIVERSE[0];
    const p2 = passage("Atomicity requires transactions, since the guarantee only has meaning for a unit of work.");
    const two = await gen.generate(input([c], { perConcept: 4, passages: new Map([[c.id, [passage(QUOTES[cid(1)]), p2]]]) }));
    expect(two.map((q) => q.format)).toEqual(["multiple_choice", "short_answer", "true_false", "multiple_choice"]);
    const one = await gen.generate(input([c], { perConcept: 1 }));
    expect(one).toHaveLength(1);
  });
});

describe("validateCandidate (spec 9.2): every rule rejects what it should", () => {
  const base = async (n = 0, format: string = "multiple_choice"): Promise<QuestionCandidate> => {
    const qs = await gen.generate(input([UNIVERSE[n]]));
    return qs.find((q) => q.format === format)!;
  };
  const codes = (c: QuestionCandidate, ctx = ctxOk()) => validateCandidate(c, ctx).rejectedBecause;

  it("accepts a generated question and lists the checks that passed", async () => {
    const r = validateCandidate(await base(), ctxOk());
    expect(r.ok).toBe(true);
    expect(r.checks).toHaveLength(8);
    expect(r.rejectedBecause).toEqual([]);
  });
  it("every generated question for the sample-like input passes validation when the facts are true", async () => {
    const qs = await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])));
    for (const q of qs) expect(codes(q), `${q.format} ${q.stem}`).toEqual([]);
  });
  it("prompt_length: under 20 or over 700 characters", async () => {
    const c = await base(0, "short_answer");
    expect(codes({ ...c, prompt: "Too short" })).toContain("prompt_length");
    expect(codes({ ...c, prompt: `${c.prompt} ${"x".repeat(700)}` })).toContain("prompt_length");
  });
  it("shape: delegated to the format handler", async () => {
    const c = await base();
    expect(codes({ ...c, options: c.options!.slice(0, 2) })).toContain("shape");
    expect(codes({ ...c, answerKey: { optionKey: "zz" } })).toContain("shape");
  });
  it("answer_leak: a stem that still contains the name or an alias, an accepted answer in the prompt, or the right option verbatim in the prompt", async () => {
    const sa = await base(6, "short_answer");
    expect(codes({ ...sa, stem: sa.stem.replace("_____", "BCNF") })).toContain("answer_leak");
    expect(codes({ ...sa, prompt: `${sa.prompt} (hint: Boyce-Codd normal form)` })).toContain("answer_leak");
    const mc = await base(0);
    expect(codes({ ...mc, prompt: `${mc.prompt} Hint: it starts like Atomicity.` })).toContain("answer_leak");
    expect(codes({ ...mc, stem: "Atomicity is the guarantee that a transaction either completes entirely or has no effect.", prompt: "Which term completes this statement from your materials? Atomicity is the guarantee that a transaction either completes entirely or has no effect." })).toContain("answer_leak");
  });
  it("distractor_conflict: a wrong option contained in, containing, or an alias of the right one", async () => {
    const mc = await base(0);
    const right = mc.options!.find((o) => o.conceptId === cid(1))!;
    const swap = (text: string): QuestionCandidate => ({ ...mc, options: mc.options!.map((o) => (o.key !== right.key && o === mc.options!.find((x) => x.key !== right.key) ? { ...o, text } : o)) });
    expect(codes(swap("Atomicity of work"))).toContain("distractor_conflict");
    expect(codes(swap("Atom"))).toContain("distractor_conflict");
    const bc = await base(6);
    expect(codes({ ...bc, options: bc.options!.map((o) => (o.conceptId !== cid(7) ? { ...o, text: "BCNF" } : o)).slice(0, 4) })).toContain("distractor_conflict");
  });
  it("not_grounded: the quote is gone from the material, or the stem cannot be rebuilt from the quote", async () => {
    const mc = await base(0);
    expect(codes(mc, ctxOk({ quoteExists: () => false }))).toContain("not_grounded");
    expect(codes({ ...mc, sources: [] })).toContain("not_grounded");
    expect(codes({ ...mc, stem: "_____ is the guarantee that nothing completes anything at all." })).toContain("not_grounded");
    const sa = await base(0, "short_answer");
    expect(codes({ ...sa, stem: "no blank here" })).toContain("not_grounded");
  });
  it("not_grounded for a false statement: putting the name back must give the quote", async () => {
    const f = (await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])))).filter((q) => q.format === "true_false" && !(q.answerKey as { value: boolean }).value)[0];
    expect(f).toBeDefined();
    expect(codes(f)).toEqual([]);
    expect(codes({ ...f, stem: `${f.stem} But also something the material never says.` })).toContain("not_grounded");
    const t = (await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])))).filter((q) => q.format === "true_false" && (q.answerKey as { value: boolean }).value)[0];
    expect(codes({ ...t, stem: "A statement that is not in the material, but is long enough." })).toContain("not_grounded");
  });
  it("false_statement_found: the false form occurs verbatim in the material, so it would be true", async () => {
    const f = (await gen.generate(input(UNIVERSE.filter((c) => QUOTES[c.id])))).filter((q) => q.format === "true_false" && !(q.answerKey as { value: boolean }).value)[0];
    expect(codes(f, ctxOk({ falseStatementInMaterial: true }))).toEqual(["false_statement_found"]);
  });
  it("concept_not_confirmed and duplicate", async () => {
    const c = await base(0);
    expect(codes(c, ctxOk({ conceptConfirmed: false }))).toEqual(["concept_not_confirmed"]);
    expect(codes(c, ctxOk({ existingDedupeKeys: new Set([dedupeKeyOf(c)]) }))).toEqual(["duplicate"]);
  });
  it("collects every reason, and the dedupe key depends on format, normalised stem and concept", async () => {
    const c = await base(0);
    const r = validateCandidate({ ...c, prompt: "short", options: null }, ctxOk({ conceptConfirmed: false, quoteExists: () => false }));
    expect(r.rejectedBecause).toEqual(expect.arrayContaining(["prompt_length", "shape", "not_grounded", "concept_not_confirmed"]));
    expect(r.checks.length + r.rejectedBecause.length).toBe(8);
    const sa = await base(0, "short_answer");
    expect(dedupeKeyOf(c)).not.toBe(dedupeKeyOf(sa));
    expect(dedupeKeyOf(c)).toBe(dedupeKeyOf({ ...c, stem: c.stem.toUpperCase().replace(/ /g, "  ") }));
    expect(dedupeKeyOf(c)).not.toBe(dedupeKeyOf({ ...c, conceptId: cid(2) }));
  });
  it("stemMatchesQuote: blanks may stand for the name or any alias", () => {
    const q = "Boyce-Codd normal form is stricter (BCNF) than third normal form.";
    const g = { kind: "cloze" as const, terms: ["Boyce-Codd normal form", "BCNF"] };
    expect(stemMatchesQuote("_____ is stricter (_____) than third normal form.", g, q)).toBe(true);
    expect(stemMatchesQuote("_____ is looser (_____) than third normal form.", g, q)).toBe(false);
  });
});
