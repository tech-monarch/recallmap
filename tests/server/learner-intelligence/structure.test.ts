import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEARNING_CONTRACT_VERSION } from "../../../src/contracts/learning/common";

const ROOT = join(__dirname, "..", "..", "..");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MODULE = "src/server/modules/learner-intelligence";
const moduleFiles = walk(join(ROOT, MODULE)).map((f) => f.slice(ROOT.length + 1));
const PURE = ["derive.ts", "explain.ts", "misconceptions.ts", "policy.ts", "progress.ts"].map((f) => `${MODULE}/${f}`);
const b7Files = [...moduleFiles, "src/server/http/learner-state-handlers.ts", "src/server/phases/b7.ts", "src/contracts/learner-intelligence.ts", "lib/recallmap/learner-state-api.ts", ...walk(join(ROOT, "components/recallmap/progress")).map((f) => f.slice(ROOT.length + 1))];
const imports = (src: string) => [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);

describe("B7 structure", () => {
  it("the pure core (derivation, explanation, patterns, policy, summary) does no I/O: no database, ports, events, providers, clock, randomness or network", () => {
    for (const f of PURE) {
      const src = read(f);
      for (const i of imports(src)) expect(i, `${f} imports ${i}`).toMatch(/^(\.\/|\.\.\/\.\.\/\.\.\/contracts\/|zod$|\.\.\/\.\.\/events\/policy-store$)/);
      expect(src, f).not.toMatch(/Date\.now|new Date\(|Math\.random|fetch\(|process\.env|crypto/);
    }
  });
  it("nothing in B7 touches an AI provider, a key, the network, the mocks, or another phase", () => {
    for (const f of b7Files) {
      const src = read(f);
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/GEMINI|apiKey|api_key|fetch\(|server\/providers|ai-gateway|AiGateway|generateText|generateJson/);
      for (const i of imports(src)) {
        expect(i, `${f} imports ${i}`).not.toMatch(/testing\/learning|modules\/(assessment|recommendations|retention)|phases\/b[689]|server\/providers/);
      }
    }
  });
  it("no handler reads a request body or a state from the client: there is no write path for a state", () => {
    const h = read("src/server/http/learner-state-handlers.ts");
    expect(h).not.toMatch(/parseBody|parseJsonBody|req\.json|request\.json|formData/);
    const client = read("lib/recallmap/learner-state-api.ts");
    expect(client).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
  });
  it("every repository function takes the learner id and every query filters by it", () => {
    const src = read(`${MODULE}/repository.ts`).split("\n");
    const sigs = src.filter((l) => /^\s{2}(async\s+)?[a-zA-Z]+\(/.test(l) && !/constructor/.test(l));
    for (const s of sigs) expect(s, s).toMatch(/userId|row: NewState|lock\(/);
    expect(read(`${MODULE}/repository.ts`)).not.toMatch(/\.from\(learner(ConceptStates|StateTransitions)\)\.where\((?!and\()/);
  });
  it("the UI text and the explanations never use forbidden wording (no percentage, level, grade, mastery, streak, XP, weak)", () => {
    const FORBIDDEN = /\b(weak|weakness|mastery|mastered|streak|xp|grade|level)\b|\d\s?%|percent/i;
    for (const f of b7Files.filter((x) => /components\/recallmap\/progress|explain\.ts|misconceptions\.ts/.test(x))) {
      const strings = [...read(f).matchAll(/(["'`])((?:\\.|(?!\1).){6,})\1/g)].map((m) => m[2]).filter((s) => /\s/.test(s) && !/^[./@]|className|=>|\$\{.*\}.*\$\{/.test(s));
      for (const s of strings) expect(s, `${f}: ${s}`).not.toMatch(FORBIDDEN);
    }
  });
  it("uses the frozen contract version and the reserved migration and tables only", () => {
    expect(LEARNING_CONTRACT_VERSION).toBe("1.0.0");
    const schema = read("src/server/db/schema/learner-intelligence.ts");
    expect([...schema.matchAll(/pgTable\(\s*"([a-z_]+)"/g)].map((m) => m[1]).sort()).toEqual(["learner_concept_states", "learner_state_transitions", "misconception_patterns"]);
    expect(schema).not.toMatch(/references\(|\.references/); // no cross-phase foreign keys; composite owner keys are table-level
    const sql = read("drizzle/0007_learner_intelligence.sql");
    expect(sql).not.toMatch(/ALTER TABLE "(?!learner_|misconception_)/);
    expect([...sql.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]).sort()).toEqual(["learner_concept_states", "learner_state_transitions", "misconception_patterns"]);
    expect([...sql.matchAll(/REFERENCES "public"\."([a-z_]+)"/g)].map((m) => m[1])).toEqual(["subjects", "subjects", "subjects"]); // only the owner subject, never another phase's table
  });
});
