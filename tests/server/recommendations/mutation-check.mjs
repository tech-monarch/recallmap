#!/usr/bin/env node
/**
 * B8 mutation check. For each mutation: apply it to the source, run the B8 tests, require that they FAIL, restore the file.
 * A mutation the tests do not catch is a "survivor": it is reported and the script exits non-zero.
 *
 *   node tests/server/recommendations/mutation-check.mjs                       (runs: npx vitest run tests/server/recommendations)
 *   B8_TEST_CMD="<command>" node tests/server/recommendations/mutation-check.mjs   (any command that exits non-zero when a test fails)
 *
 * The source files are always restored (also on Ctrl-C). Run it on a clean working tree.
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Crash safety: the original of a file is written here BEFORE it is mutated. If a previous run was killed (timeout, SIGKILL), the next run
// restores from here first, so a mutation can never be left in the source.
const BACKUP = path.join(tmpdir(), "b8-mutation-backup");
const key = (f) => encodeURIComponent(f);
if (existsSync(BACKUP)) {
  for (const n of readdirSync(BACKUP)) { writeFileSync(decodeURIComponent(n), readFileSync(path.join(BACKUP, n), "utf8")); console.log(`restored ${decodeURIComponent(n)} from an interrupted run`); }
  rmSync(BACKUP, { recursive: true });
}

const M = "src/server/modules/recommendations";
const CMD = process.env.B8_TEST_CMD || "npx vitest run tests/server/recommendations";
const mutations = [
  ["cooldown ignored (a dismissed suggestion comes straight back)", `${M}/rank.ts`, "const live = items.filter((c) => !o.suppressed.has(candidateKey(c)));", "const live = [...items];"],
  ["a goal hides everything outside it (it must only boost)", `${M}/rank.ts`, "const live = items.filter((c) => !o.suppressed.has(candidateKey(c)));", "const live = items.filter((c) => !o.suppressed.has(candidateKey(c)) && (o.goalClosure.size === 0 || o.goalClosure.has(c.conceptId)));"],
  ["no cap on the number of suggestions", `${M}/rank.ts`, "if (out.length >= policy.maxActive) break;", ""],
  ["more than one suggestion per concept", `${M}/rank.ts`, "if ((perConcept.get(c.conceptId) ?? 0) >= policy.perConceptLimit) continue;", ""],
  ["no per-topic limit", `${M}/rank.ts`, "if (c.topic !== null && (perTopic.get(c.topic) ?? 0) >= policy.perTopicLimit) continue;", ""],
  ["the eligible-set guard accepts anything", `${M}/rank.ts`, "if (outside.length) throw new IneligibleSelectionError(outside);", ""],
  ["R1 raised from a not-assessed concept", `${M}/eligibility.ts`, 'if (st === "partial" || st === "suspected_gap") {\n      const f = frontierPrerequisite', "if (true) {\n      const f = frontierPrerequisite"],
  ["R3 raised for a partial concept", `${M}/eligibility.ts`, 'if (st === "suspected_gap") out.push(base("R3_repeated_difficulty"', 'if (st !== "demonstrated" && st !== "not_assessed") out.push(base("R3_repeated_difficulty"'],
  ["R4 raised for a not-assessed concept", `${M}/eligibility.ts`, 'rev?.status === "due" && (st === "demonstrated" || st === "partial")', 'rev?.status === "due"'],
  ["R5 ignores unmet prerequisites", `${M}/eligibility.ts`, 'if (ps.every((p) => stateOf(input, p) === "demonstrated"))', "if (true)"],
  ["R0 is offered even when evidence exists", `${M}/eligibility.ts`, 'return input.graph.concepts.length > 0 && input.graph.concepts.every((c) => stateOf(input, c.id) === "not_assessed" && observedOf(input, c.id) === 0);', "return input.graph.concepts.length > 0;"],
  ["a cyclic edge is not ignored", `${M}/graph.ts`, "if (!ok || reaches(e.toConceptId, e.fromConceptId)) {", "if (!ok) {"],
  ["a changed fact no longer updates the row", `${M}/lifecycle.ts`, "if (row.factsHash !== item.factsHash || row.rank !== item.rank || row.policyVersion !== o.policyVersion)", "if (row.rank !== item.rank || row.policyVersion !== o.policyVersion)"],
  ["a replaced recommendation is expired instead of superseded", `${M}/lifecycle.ts`, 'status: replaced ? "superseded" : "expired"', 'status: "expired"'],
  ["an accepted recommendation never completes", `${M}/lifecycle.ts`, "if (acted && done) {", "if (false) {"],
  ["the wording says 'weak'", `${M}/explain.ts`, "title: `Strengthen ${n}`", "title: `Fix your weak spot: ${n}`"],
  ["more than three Next steps", "src/server/modules/recommendations/path.ts", "nextCount < MAX_NEXT && ", ""],
];

const originals = new Map();
const restore = () => { for (const [f, s] of originals) writeFileSync(f, s); originals.clear(); if (existsSync(BACKUP)) rmSync(BACKUP, { recursive: true }); };
process.on("SIGINT", () => { restore(); process.exit(130); });

let survivors = 0;
for (const [name, file, find, replace] of mutations) {
  const src = readFileSync(file, "utf8");
  const n = src.split(find).length - 1;
  if (n !== 1) { console.log(`SKIP     ${name}: the target text occurs ${n} times in ${file} (update this script)`); survivors++; continue; }
  originals.set(file, src);
  mkdirSync(BACKUP, { recursive: true });
  writeFileSync(path.join(BACKUP, key(file)), src);
  writeFileSync(file, src.replace(find, () => replace));
  let caught = false;
  try { execSync(CMD, { stdio: "ignore", timeout: 120_000 }); } catch { caught = true; }
  restore();
  console.log(`${caught ? "caught  " : "SURVIVED"} ${name}`);
  if (!caught) survivors++;
}
console.log(`\n${mutations.length - survivors} of ${mutations.length} mutations caught.`);
process.exit(survivors ? 1 : 0);
