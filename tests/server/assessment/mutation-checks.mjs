#!/usr/bin/env node
// B6 MUTATION CHECKS. Each mutation breaks one product rule in the source, runs the suite that must notice, and restores the file.
// A mutation that the tests do NOT catch is a hole in the tests. Usage (needs TEST_DATABASE_URL for the db mutations):
//   node tests/server/assessment/mutation-checks.mjs [name-filter]
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const M = "src/server/modules/assessment/";
const UNIT = "npx vitest run tests/server/assessment/text-and-grading.test.ts tests/server/assessment/validate-and-generate.test.ts";
const DB = "npx vitest run --config vitest.db.config.mts tests/server/db/assessment.test.ts";
const mutations = [
  // evidence integrity and ordering
  { name: "submit does not take the evidence-stream lock", file: M + "assessment-service.ts", from: "await repo.lockEvidenceStream(tx, userId, att.subjectId);", to: "", run: DB },
  { name: "a second submit grades again instead of returning the stored result", file: M + "assessment-service.ts", from: 'if (att.status === "graded") return false;', to: "", run: DB },
  { name: "submit trusts the question even when its source quote has left the material", file: M + "assessment-service.ts", from: 'const grounded = await repo.groundedVersions(tx, userId, rows.filter((r) => r.version.contentState === "live").map((r) => r.version.id));', to: "const grounded = new Set(rows.map((r) => r.version.id));", run: DB },
  { name: "evidence reader does not filter by learner", file: M + "evidence-reader.ts", from: "eq(assessmentEvidence.userId, q.userId), eq(assessmentEvidence.subjectId, q.subjectId), inArray", to: "eq(assessmentEvidence.subjectId, q.subjectId), inArray", run: DB },
  { name: "evidence reader shows excluded evidence by default", file: M + "evidence-reader.ts", from: "q.includeExcluded ? undefined : isNull(assessmentEvidence.excludedReason)))\n      .orderBy(desc", to: "undefined))\n      .orderBy(desc", run: DB },
  { name: "flagging does not exclude evidence", file: M + "repository.ts", from: "sql`${assessmentEvidence.excludedReason} is null`))\n      .returning({ id: assessmentEvidence.id, conceptId", to: "sql`false`))\n      .returning({ id: assessmentEvidence.id, conceptId", run: DB },
  // learner isolation
  // The attempt endpoints re-check the learner at several layers (defence in depth), so a leak needs two layers broken at once.
  { name: "attempts and assessments are read without the learner filter (two layers)", file: M + "repository.ts", from: "const [r] = await q.select().from(assessmentAttempts).where(and(eq(assessmentAttempts.userId, userId), eq(assessmentAttempts.id, id))).limit(1);", to: "const [r] = await q.select().from(assessmentAttempts).where(and(eq(assessmentAttempts.id, id))).limit(1);", also: [{ from: "const [r] = await q.select().from(assessments).where(and(eq(assessments.userId, userId), eq(assessments.id, id))).limit(1);", to: "const [r] = await q.select().from(assessments).where(and(eq(assessments.id, id))).limit(1);" }], run: DB },
  { name: "question detail is read without the learner filter", file: M + "repository.ts", from: ".where(and(eq(assessmentQuestions.userId, userId), eq(assessmentQuestions.id, id)))\n      .limit(1);\n    return r ?? null;", to: ".where(and(eq(assessmentQuestions.id, id)))\n      .limit(1);\n    return r ?? null;", run: DB },
  // what the learner is shown
  { name: "the served question leaks which option is correct", file: M + "question-types.ts", from: ".map((o) => ({ key: o.key, text: o.text })) };", to: ".map((o) => ({ key: o.key, text: o.text, isCorrect: o.key === (v.answerKey as { optionKey: string }).optionKey })) };", run: DB },
  // deletion
  { name: "material deletion does not scrub question text", file: M + "repository.ts", from: ".set({ contentState: \"scrubbed\", prompt: \"\", options: null, answerKey: {}, explanation: null })", to: ".set({ explanation: null })", run: DB },
  // grounding and drift
  { name: "composition offers questions whose quote has left the material", file: M + "assessment-service.ts", from: "const live = (groups.get(id) ?? []).filter((s) => grounded.has(s.version.id));", to: "const live = (groups.get(id) ?? []);", run: DB },
  // grading rules
  { name: "a skipped answer is graded as incorrect", file: M + "graders.ts", from: 'if (handler.isBlank(response)) return { status: "skipped" };', to: 'if (handler.isBlank(response)) return { status: "graded", result: { outcome: "incorrect", score: 0 }, method: "deterministic", confidence: 1 };', run: UNIT },
  { name: "typing tolerance is widened to two edits from 5 characters", file: M + "question-types.ts", from: "len >= 9 ? 2 : len >= 5 ? 1 : 0", to: "len >= 5 ? 2 : 0", run: UNIT },
  { name: "partial credit is awarded for any keyword", file: M + "question-types.ts", from: "if (present > 0) return { outcome: \"partial\", score: present / required.length };", to: "if (present > 0) return { outcome: \"correct\", score: 1 };", run: UNIT },
  // validation and generation
  { name: "the validator no longer rejects an answer leak", file: M + "validate.ts", from: 'if (c.grounding.kind === "cloze" && names.some((n) => containsWholeWord(c.stem, n))) failed.add("answer_leak");', to: "", run: UNIT },
  { name: "the validator no longer checks the stem against the quote", file: M + "validate.ts", from: "!stemMatchesQuote(c.stem, c.grounding, stemSource.quote)", to: "false", run: UNIT },
  { name: "the validator no longer rejects a false statement found in the material", file: M + "validate.ts", from: 'if (c.grounding.kind === "statement" && !c.grounding.truth && ctx.falseStatementInMaterial) failed.add("false_statement_found");', to: "", run: UNIT },
  { name: "the validator no longer rejects duplicates", file: M + "validate.ts", from: 'if (ctx.existingDedupeKeys.has(dedupeKeyOf(c))) failed.add("duplicate");', to: "", run: UNIT },
  { name: "the generator masks only the name, not the aliases", file: M + "rule-based-generator.ts", from: "const stem = replaceWholeWords(p.quote, names, BLANK);", to: "const stem = replaceWholeWords(p.quote, [c.name], BLANK);", run: UNIT },
  { name: "distractors may contain the concept name", file: M + "rule-based-generator.ts", from: "if (mine.some((m) => m === n || m.includes(n) || n.includes(m))) return false;", to: "if (mine.some((m) => m === n)) return false;", run: UNIT },
];

const filter = process.argv[2];
let missed = 0;
// Safety: a mutation must never survive a crash or a timeout. Refuse to start on a dirty source tree, restore on any signal, verify at the end.
const dirty = () => execSync("git status --porcelain -- src", { encoding: "utf8" }).trim();
if (dirty()) { console.error("Refusing to run: src/ has uncommitted changes. Commit or stash them first.\n" + dirty()); process.exit(2); }
let current = null;
const restore = () => { if (current) { try { writeFileSync(current.file, current.original); } catch { /* best effort */ } current = null; } };
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { restore(); process.exit(130); });
process.on("exit", restore);
for (const m of mutations.filter((x) => !filter || x.name.includes(filter))) {
  const original = readFileSync(m.file, "utf8");
  if (!original.includes(m.from)) { console.log(`ERROR   ${m.name}: the code to mutate was not found (the mutation is stale)`); missed++; continue; }
  let mutated = original.replace(m.from, m.to);
  let stale = false;
  for (const extra of m.also ?? []) { if (!mutated.includes(extra.from)) stale = true; mutated = mutated.replace(extra.from, extra.to); }
  if (stale) { console.log(`ERROR   ${m.name}: an additional edit was not found (the mutation is stale)`); missed++; continue; }
  current = { file: m.file, original };
  writeFileSync(m.file, mutated);
  let caught = false;
  try { execSync(m.run, { stdio: "pipe", env: process.env, timeout: 240_000 }); } catch { caught = true; }
  finally { writeFileSync(m.file, original); current = null; }
  if (!caught) missed++;
  console.log(`${caught ? "CAUGHT " : "MISSED "} ${m.name}`);
}
if (dirty()) { console.error("BUG: src/ is dirty after the run:\n" + dirty()); process.exit(3); }
console.log(missed ? `\n${missed} mutation(s) were NOT caught` : "\nevery mutation was caught");
process.exit(missed ? 1 : 0);
