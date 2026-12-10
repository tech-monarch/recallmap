import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PHASE_REGISTRY } from "../../../src/contracts/learning/registry";

const root = path.resolve(__dirname, "../../..");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) walk(f, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(f);
  }
  return out;
};
const rel = (f: string) => path.relative(root, f).split(path.sep).join("/");
const src = (f: string) => readFileSync(f, "utf8");
const importsOf = (s: string) => [...s.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);

const B8_SERVER = [...walk(path.join(root, "src/server/modules/recommendations")), path.join(root, "src/server/http/recommendation-handlers.ts"), path.join(root, "src/server/phases/b8.ts")];
const B8_UI = [...walk(path.join(root, "components/recallmap/recommendations")), path.join(root, "lib/recallmap/recommendations-api.ts")];

describe("B8 structure: no AI, no other phase, no stored client state", () => {
  it("nothing in B8 imports the AI providers, a model client, or makes a network call from the server", () => {
    for (const f of B8_SERVER) {
      const s = src(f);
      for (const i of importsOf(s)) expect(i, `${rel(f)} imports ${i}`).not.toMatch(/providers\/|companion\/ai-engine|@google|openai|anthropic/i);
      expect(s, rel(f)).not.toMatch(/\bfetch\(|GEMINI|apiKey|api_key|process\.env/);
    }
  });
  it("B8 reaches other phases only through ports and events: no import of another phase's modules, no mock, no test fixture", () => {
    for (const f of [...B8_SERVER, ...B8_UI]) for (const i of importsOf(src(f))) {
      expect(i, `${rel(f)} imports ${i}`).not.toMatch(/modules\/(assessment|learner-intelligence|retention)|testing\/learning|http\/(assessment|learner-state|retention)-handlers/);
    }
  });
  it("the only module that builds an href is actions.ts, and only from links.*", () => {
    for (const f of B8_SERVER) {
      const s = src(f);
      if (rel(f).endsWith("actions.ts")) { expect(s).toContain("links."); expect(s).not.toMatch(/["'`]\/dashboard\//); }
      else expect(s, rel(f)).not.toMatch(/href\s*:|["'`]\/dashboard\//);
    }
  });
  it("every repository function is scoped by the learner: each exported method takes userId, or is the database clock", () => {
    const s = src(path.join(root, "src/server/modules/recommendations/repository.ts"));
    const methods = [...s.matchAll(/^  async (\w+)\(([^)]*)\)/gm)].map((m) => ({ name: m[1], args: m[2] }));
    expect(methods.length).toBeGreaterThan(10);
    for (const m of methods) if (m.name !== "now") expect(m.args, m.name).toMatch(/userId/);
  });
  it("the UI uses no browser storage and no external request; links come from the server", () => {
    for (const f of B8_UI) {
      const s = src(f);
      expect(s, rel(f)).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
      expect(s, rel(f)).not.toMatch(/https?:\/\//);
    }
  });
  it("B8 owns exactly the paths the registry gives it: every B8 file lives under an owned path or a registered route", () => {
    const e = PHASE_REGISTRY.b8;
    const owned = [...e.owns, e.runtimeFile, e.schemaFile, ...e.routes].map((p) => p.replace(/\[id\]/g, "[id]"));
    const mine = [...B8_SERVER, ...B8_UI, ...walk(path.join(root, "tests/server/recommendations")), ...walk(path.join(root, "app/api/v1/recommendations")), ...walk(path.join(root, "app/api/v1/goals")), ...["recommendations", "goals", "learning-path"].flatMap((d) => walk(path.join(root, `app/api/v1/subjects/[id]/${d}`)))].map(rel);
    for (const f of mine) expect(owned.some((o) => (o.endsWith("/") ? f.startsWith(o) : f === o)), f).toBe(true);
  });
  it("the migration touches only B8's two tables and alters nothing that exists", () => {
    const sql = src(path.join(root, "drizzle/0008_recommendations.sql"));
    expect([...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]).sort()).toEqual([...PHASE_REGISTRY.b8.tables].sort());
    expect(sql).not.toMatch(/ALTER TABLE "(?!learning_goals|recommendations)/);
    expect(sql).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE "/);
    expect([...sql.matchAll(/REFERENCES "public"\."(\w+)"/g)].map((m) => m[1])).toEqual(["subjects", "subjects"]); // no cross-phase foreign key
  });
});
