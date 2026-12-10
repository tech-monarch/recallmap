// Documentation vs code consistency check for the handoff package. No dependencies.
//   node scripts/check-docs.mjs                       checks the handoff documents against the repository
//   (The handoff-time "--assert-b3-not-started" option was retired on 2026-11-29 when B3 was started.)
// It proves that names mentioned in the documents EXIST. It cannot prove that prose is true: read the code.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const tracked = new Set(git("ls-files").split("\n").filter(Boolean));
const read = (p) => readFileSync(path.join(root, p), "utf8");
const failures = [];
const note = (ok, label, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(label);
};

const REQUIRED = ["PROJECT_OVERVIEW", "CURRENT_PROJECT_STATE", "ARCHITECTURE_AND_TECHNICAL_DECISIONS", "PRODUCT_RULES_AND_NON_NEGOTIABLES", "INFRASTRUCTURE_AND_EXTERNAL_SERVICES", "TESTING_AND_VERIFICATION", "NEXT_PHASE_B3_IMPLEMENTATION_PLAN", "NEXT_AI_START_HERE", "README"].map((n) => `docs/handoff/${n}.md`);
const docs = [...REQUIRED, "START_HERE.md"];
const EXTRA_REQUIRED = ["docs/engineering/DEFERRED_ENGINEERING.md", "docs/security/SECURITY_STATUS.md"];

// 1. required files exist and are substantial
for (const f of docs) {
  const ok = existsSync(path.join(root, f)) && statSync(path.join(root, f)).size > 800;
  note(ok, `exists and is readable: ${f}`);
}
for (const f of EXTRA_REQUIRED) note(existsSync(path.join(root, f)) && statSync(path.join(root, f)).size > 800, `exists and is readable: ${f}`);
if (failures.length) process.exit(1);
const text = Object.fromEntries(docs.map((f) => [f, read(f)]));
const all = Object.values(text).join("\n");
const inline = (s) => [...s.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
const stripFences = (s) => s.replace(/```[\s\S]*?```/g, "");
const tokens = (f) => inline(stripFences(text[f]));

// 2. paths in inline code exist
const SKIP_PATH = (t) => /[<>*{}$:|=]|^RecallMap_|^\.github\/?$|^https?:|\.\.\.|^\/|^~|^[A-Z]:|^\.env\.local|^node_modules|^\.github\/workflows\/|\s|^u\//.test(t);
const looksLikePath = (t) => (t.includes("/") && (/\.[a-z0-9]{1,8}$/i.test(t) || t.endsWith("/"))) || /^[A-Za-z0-9_.-]+\.(ts|tsx|mjs|mts|json|md|sh|yml|yaml|sql|example|css|txt)$/.test(t) || /^\.[a-z]+rc$/.test(t);
const missingPaths = new Set();
let pathCount = 0;
for (const f of docs) {
  for (const t of tokens(f)) {
    if (SKIP_PATH(t) || !looksLikePath(t)) continue;
    pathCount++;
    const clean = t.replace(/\/$/, "");
    // Artifacts that exist only in delivery archives, not in the repository.
    if (clean === "MANIFEST.txt") continue;
    // A bare folder name (for example `recallmap/` inside a table about components/) matches any folder of that name.
    const exists = existsSync(path.join(root, clean)) || [...tracked].some((p) => p === clean || p.endsWith(`/${clean}`) || p.startsWith(`${clean}/`) || p.includes(`/${clean}/`));
    if (!exists) missingPaths.add(`${f} -> ${t}`);
  }
}
note(missingPaths.size === 0, `paths named in the documents exist (${pathCount} checked)`, [...missingPaths].slice(0, 8).join("; "));

// 3. npm scripts
const scripts = JSON.parse(read("package.json")).scripts;
const usedScripts = new Set([...all.matchAll(/npm run ([a-z0-9:-]+)/g)].map((m) => m[1]));
const badScripts = [...usedScripts].filter((s) => !(s in scripts));
note(badScripts.length === 0, `npm scripts named in the documents exist (${usedScripts.size} distinct)`, badScripts.join(", "));

// 4. environment variables
const config = read("src/server/platform/config.ts");
const envBody = config.slice(config.indexOf("const envSchema"), config.indexOf("export type AppConfig"));
const envVars = [...envBody.matchAll(/^\s{4}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]);
const infra = text["docs/handoff/INFRASTRUCTURE_AND_EXTERNAL_SERVICES.md"];
const missingFromInfra = envVars.filter((v) => !infra.includes(`\`${v}\``));
note(missingFromInfra.length === 0, `every setting in config.ts is documented (${envVars.length})`, missingFromInfra.join(", "));
const envish = new Set();
for (const f of docs) for (const t of tokens(f)) if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(t) && !t.endsWith("_")) envish.add(t);
const nonSource = (p) => !p.startsWith("docs/") && p !== "START_HERE.md" && p !== "package-lock.json";
const sourceFiles = [...tracked].filter(nonSource);
const sourceText = sourceFiles.filter((p) => /\.(ts|tsx|mjs|mts|sh|json|yml|example|md)$/.test(p) || p === ".env.example").map((p) => { try { return readFileSync(path.join(root, p), "utf8"); } catch { return ""; } }).join("\n");
const unknownEnv = [...envish].filter((t) => !new RegExp(`\\b${t}\\b`).test(sourceText) && !["NODE_VERSION"].includes(t));
note(unknownEnv.length === 0, `upper-case names in the documents appear in the source (${envish.size} checked)`, unknownEnv.join(", "));

// 5. routes
const routeFiles = git("ls-files", "app/api").split("\n").filter((p) => p.endsWith("/route.ts"));
const routes = routeFiles.map((p) => p.replace(/^app/, "").replace(/\/route\.ts$/, ""));
const state = text["docs/handoff/CURRENT_PROJECT_STATE.md"];
const missingRoutes = routes.filter((r) => !state.includes(`\`${r}\``));
note(missingRoutes.length === 0, `every route file is listed in CURRENT_PROJECT_STATE (${routes.length})`, missingRoutes.join(", "));
const mentioned = new Set();
for (const f of ["docs/handoff/CURRENT_PROJECT_STATE.md", "docs/handoff/NEXT_AI_START_HERE.md", "docs/handoff/README.md"]) for (const t of tokens(f)) if (t.startsWith("/api/")) mentioned.add(t.split("?")[0].replace(/:id\b/, "[id]"));
const badRoutes = [...mentioned].filter((m) => !routes.includes(m) && !routes.some((r) => r.startsWith(`${m}/`)));
note(badRoutes.length === 0, `API paths named in the documents exist (${mentioned.size} checked)`, badRoutes.join(", "));

// 6. tables
const schemaDir = "src/server/db/schema";
const schema = [...tracked].filter((f) => f.startsWith(`${schemaDir}/`) && f.endsWith(".ts") && !f.endsWith("/index.ts")).map(read).join("\n");
const tables = [...schema.matchAll(/pgTable\(\s*"([a-z_]+)"/g)].map((m) => m[1]);
const missingTables = tables.filter((t) => !state.includes(`\`${t}\``));
note(missingTables.length === 0, `every database table is described in CURRENT_PROJECT_STATE (${tables.length})`, missingTables.join(", "));
const migrations = readdirSync(path.join(root, "drizzle")).filter((f) => f.endsWith(".sql"));
const missingMig = migrations.filter((m) => !state.includes(m.replace(/\.sql$/, "")));
note(missingMig.length === 0, `every migration is mentioned (${migrations.length})`, missingMig.join(", "));

// 7. decision and issue ids
const register = read("docs/milestones/DECISION_REGISTER.md");
const issues = read("docs/KNOWN_ISSUES.md");
const drs = new Set([...all.matchAll(/\bDR-\d+\b/g)].map((m) => m[0]));
const badDr = [...drs].filter((d) => !new RegExp(`^### ${d}\\b`, "m").test(register));
note(badDr.length === 0, `decision ids exist in the register (${drs.size} referenced)`, badDr.join(", "));
const kis = new Set([...all.matchAll(/\bKI-\d+\b/g)].map((m) => m[0]));
const badKi = [...kis].filter((k) => !new RegExp(`^\\| ${k} \\|`, "m").test(issues));
note(badKi.length === 0, `issue ids exist in KNOWN_ISSUES (${kis.size} referenced)`, badKi.join(", "));

// 8. no credentials in the handoff documents
const secretRe = /github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AIza[0-9A-Za-z_-]{30,}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|postgres:\/\/[^\s:@/]+:[^\s@/]{6,}@/;
const leaks = docs.filter((f) => secretRe.test(text[f]));
note(leaks.length === 0, "no credential-shaped strings in the handoff documents", leaks.join(", "));

console.log(`\n${failures.length === 0 ? "ALL CHECKS PASSED" : `${failures.length} CHECK(S) FAILED`}`);
process.exit(failures.length === 0 ? 0 : 1);
