import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AiGateway } from "../../../src/server/providers/ai/gateway";
import { FakeAiProvider } from "../../../src/server/providers/ai/fake";
import { createLogger } from "../../../src/server/platform/logger";
import { GatewayQuestionGenerator } from "../../../src/server/modules/assessment/ai-generator";
import type { GeneratorInput } from "../../../src/server/modules/assessment/generator";
import { validateCandidate } from "../../../src/server/modules/assessment/validate";

const root = path.resolve(import.meta.dirname, "../../..");
const dir = path.join(root, "src/server/modules/assessment");
const src = (f: string) => readFileSync(path.join(dir, f), "utf8");
const importsOf = (s: string) => [...s.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);

describe("the AI gate (structural, as in B5)", () => {
  const pure = ["rule-based-generator.ts", "generator.ts", "graders.ts", "question-types.ts", "validate.ts", "text.ts"];
  it("the wired generator, grader, handlers, validator and text helpers import nothing from the AI providers and contain no fetch or key", () => {
    for (const f of pure) {
      const s = src(f);
      expect(importsOf(s).filter((i) => /providers/.test(i)), `${f} imports a provider`).toEqual([]);
      expect(s, `${f} uses fetch`).not.toMatch(/\bfetch\s*\(/);
      expect(s, `${f} touches a key`).not.toMatch(/apiKey|API_KEY|GEMINI|process\.env/);
    }
  });
  it("no file of the assessment module (except the two AI ones) uses the AI providers at all", () => {
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !["ai-generator.ts", "rubric-grader.ts"].includes(n))) expect(importsOf(src(f)).filter((i) => /providers\/ai/.test(i)), f).toEqual([]);
  });
  it("the phase runtime does not import (or name) the AI generator or the rubric grader", () => {
    const s = readFileSync(path.join(root, "src/server/phases/b6.ts"), "utf8");
    expect(importsOf(s).filter((i) => /ai-generator|rubric-grader|providers/.test(i))).toEqual([]);
    expect(s).not.toMatch(/GatewayQuestionGenerator|RubricGrader|AiGateway/);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !["ai-generator.ts", "rubric-grader.ts"].includes(n))) expect(importsOf(src(f)).filter((i) => /ai-generator|rubric-grader/.test(i)), f).toEqual([]);
  });
});

describe("GatewayQuestionGenerator (built, tested with a fake provider, NOT wired)", () => {
  const M = "00000000-0000-4000-8000-000000000001";
  const quote = "Atomicity is the guarantee that a transaction either completes entirely or has no effect.";
  const input = (): GeneratorInput => ({ targets: [{ id: "00000000-0000-4000-8000-000000000101", name: "Atomicity", topic: null, aliases: [] }], universe: [], edges: [], perConcept: 3, passages: new Map([["00000000-0000-4000-8000-000000000101", [{ materialId: M, chunkId: null, materialTitle: "N", sectionHeading: null, page: null, quote, charStart: 0, charEnd: quote.length }]]]) });
  const gw = (mode: "synthetic" | "real", reply: unknown, p = new FakeAiProvider({ responder: () => JSON.stringify(reply) })) => ({ p, gateway: new AiGateway({ primary: p, dataMode: mode, secondaryEnabled: false, logger: createLogger({ level: "silent" }), maxRetries: 0 }) });
  const good = { questions: [{ format: "short_answer", prompt: "Fill in the blank: the guarantee that a transaction completes entirely is called what?", accepted: ["Atomicity"], quote }] };
  const ctx = { conceptConfirmed: true, quoteExists: () => true, falseStatementInMaterial: false, existingDedupeKeys: new Set<string>() };

  it("in synthetic mode the gateway refuses learner material: no call reaches the provider and nothing is generated", async () => {
    const { p, gateway } = gw("synthetic", good);
    expect(await new GatewayQuestionGenerator(gateway, "learner").generate(input())).toEqual([]);
    expect(p.calls).toHaveLength(0);
  });
  it("with synthetic material it generates, and the candidate passes the same validator when its answer occurs in the verified quote", async () => {
    const { gateway } = gw("synthetic", good);
    const [c] = await new GatewayQuestionGenerator(gateway, "synthetic").generate(input());
    expect(c).toMatchObject({ origin: "ai", format: "short_answer" });
    expect(validateCandidate(c, ctx).ok).toBe(true);
  });
  it("PD-3: a quote that is not one of the verified passages is rejected; an answer that is not in the quote is rejected by the validator", async () => {
    const bad = (over: object) => ({ questions: [{ ...good.questions[0], ...over }] });
    expect(await new GatewayQuestionGenerator(gw("synthetic", bad({ quote: "Something the material never says at all, honestly." })).gateway, "synthetic").generate(input())).toEqual([]);
    const [c] = await new GatewayQuestionGenerator(gw("synthetic", bad({ accepted: ["Durability"] })).gateway, "synthetic").generate(input());
    expect(validateCandidate(c, ctx).rejectedBecause).toContain("not_grounded");
  });
  it("an invalid reply or a failing provider yields nothing, without throwing", async () => {
    expect(await new GatewayQuestionGenerator(gw("synthetic", { nonsense: true }).gateway, "synthetic").generate(input())).toEqual([]);
    const p = new FakeAiProvider({ responder: () => "{}" }).failNext("auth", 1);
    expect(await new GatewayQuestionGenerator(gw("synthetic", good, p).gateway, "synthetic").generate(input())).toEqual([]);
  });
});
