# Integration Owner Handoff

Addressed to the future AI that will receive the completed packages for B6, B7, B8 and B9 and produce the integrated RecallMap. You have no access to the earlier conversations. This document, `B6_B9_MASTER_INTEGRATION_PLAN.md` and the code are everything you need. **Do not blindly overwrite files, and do not accept all four implementations without inspection.**

## 0. What you are integrating

Four phases were built from one baseline (the **B5.5 package**) by four AIs: B6 (the architect, who also wrote the specifications), B7, B8 and B9 (three independent agents). Ownership is disjoint by design and machine-checked (`PHASE_REGISTRY` in `src/contracts/learning/registry.ts`). Cross-phase communication is only through frozen contracts, ports and events. Your job is to merge, replace mocks with real providers, consolidate migrations, run the integrated workflows, and package.

**Definition of an acceptable merge** (all must hold): baseline B1 to B5 suites pass unchanged; every phase's own suites pass; the integrated workflows in master plan section 16 pass; a fresh database migrates `0000` to `0009`; `drizzle-kit generate` reports **no schema changes**; typecheck, lint (baseline warning count), cycles clean; `PortRegistry.describe()` in the running application shows all five ports `real` and none `mock`; the AI gate tests pass; isolation tests pass; no secret or learner data in the package; manifest, ZIP and bundle agree on one commit.

## 1. Inspect the original B5.5 baseline

You receive the B5.5 package (ZIP, bundle, manifest). Verify: manifest counts equal the archive counts; the bundle's HEAD equals the manifest commit; the baseline suites pass on a fresh install (Node 24, PostgreSQL 16). Record the numbers: they are your regression reference. Read the kit: `src/contracts/learning/`, `src/server/ports/`, `src/server/events/`, `src/server/phases/`, `src/testing/learning/`, `tests/learning-kit/`. Keep this baseline commit as the common ancestor; **never modify it**.

## 2. Inspect the completed B6 package

B6 was delivered by the architect on top of the baseline (branch `b6-assessment`). Check its manifest, bundle and commit; read `docs/phases/B6_DELIVERY.md`; confirm the evidence contract it emits is still `assessmentEvidenceSchema` at version 1.0.0 (or read the Contract Change Request and version bump if there was one); run its suites.

## 3. Inspect the B7, B8 and B9 packages

For each: `MANIFEST.txt`, the bundle, the commit hash, `docs/phases/B*_DELIVERY.md`. Verify as in section 4. Read every deviation, assumption, Contract Change Request and default for a blocked product decision. **A package that edits an integration-owner file, a contract, a port, the kit, another phase's files, or a migration other than its own is non-conforming**: take its change as a request (section 8), not as a diff.

## 4. Verify manifests and Git histories

For each package: unzip; compare file counts with the manifest (tracked files, manifest 1, total files, directory entries, total entries); `git clone <bundle>`; the clone's HEAD must equal the manifest commit; `git merge-base <phase HEAD> <baseline commit>` must be the baseline commit (the history must sit on the baseline); compare the ZIP's files with the clone's tracked files byte for byte (use a script that reads the ZIP by entry name; a shell `unzip` can mangle the emoji in one baseline file name). Scan each for secrets and `.env` files. Do not push anywhere.

## 5. Compare shared contracts

`git diff <baseline> <phase HEAD> -- src/contracts/learning src/server/ports src/server/events src/testing/learning src/server/phases/index.ts src/server/composition.ts` must be **empty** for B7, B8 and B9. If B6 changed a contract, it must have updated the other three specifications in the same commit and bumped `LEARNING_CONTRACT_VERSION`; review that change line by line and confirm the mocks and fixtures were updated. Any non-empty diff from B7 to B9 is a Contract Change Request to decide on (section 8).

## 6. Identify schema conflicts

Each phase has one schema file and one migration (`0006` to `0009`). Check: each migration touches only its reserved tables (the registry `tables` lists); no migration alters an existing table; no cross-phase foreign key exists; table names have no collision; hand-written SQL (triggers) is present and correct. Apply the four SQL files in order to a fresh database after `0005`.

## 7. Identify overlapping file changes

For each pair of phases run `git diff --name-only <baseline> <HEAD>` and intersect. The expected overlap is **only**: `docs/engineering/DEFERRED_ENGINEERING.md` (append-only blocks), `tests/server/db/migrations.test.ts` (B6 updated its tables; the others did not and must not have), and `drizzle/meta/*` (advisory). Anything else is a rule breach: investigate with `git log` for that path. **Correction found in B6:** `npm run check:docs` forces every phase to list its routes, tables and migration in `docs/handoff/CURRENT_PROJECT_STATE.md`, and the sidebar assertion in `tests/recallmap-foundation.test.ts` pins the navigation list, so those files (and `docs/handoff/TESTING_AND_VERIFICATION.md`, `docs/CHANGELOG.md`, `docs/milestones/CURRENT_STATUS.md`, `docs/API_CONTRACTS.md`, `lib/recallmap/nav.ts`) are also expected overlaps. They are not breaches: merge every phase's block and re-run `check:docs`. See `docs/phases/INTEGRATION_OWNER_HANDOFF_B6.md`.

## 8. Resolve conflicting implementations (procedure)

1. **Identify the intent** of each side from its delivery notes and tests, not from the diff alone. 2. If a phase changed an integration-owner file: re-apply the *intent* by hand in that file. 3. If a phase changed a contract: treat as a Contract Change Request: decide; if accepted, edit the contract once, bump `LEARNING_CONTRACT_VERSION`, update mocks, fixtures, the master plan and the affected specifications, and tell no one else to rewrite their code unless the change is incompatible (then fix the consumer yourself, minimally). 4. If two phases both touched a non-owned file: implement both intents in the file, add a test for each, never "take theirs" or "take ours" wholesale. 5. If two phases defined the same type: keep the one in `src/contracts/learning/` and re-point imports. 6. If a test in one phase fails after merging another: first check whether the failing test relied on a mock behaviour the real provider does not share (section 12), then decide whether the mock or the provider is wrong against the contract. 7. Record every resolution in `docs/phases/INTEGRATION_REPORT.md` with the reason.

## 9. Merge safely (order and mechanics)

Create a branch `integration` from the baseline commit. Merge in this order: **B6, B7, B9, B8** (providers before consumers; B8 consumes the most). Prefer `git merge --no-ff <phase branch from the bundle>` (add each bundle as a remote); if histories are rewritten, apply the delivered patch series with `git am`. After **each** merge: typecheck, lint, cycles, unit tests, database tests. A red result after a merge is fixed (or the merge reverted) before the next one. Keep a recovery snapshot (ZIP and bundle, named, never overwriting) after the baseline verification, after each phase merge, after migration consolidation, and before packaging.

## 10. Preserve B1 to B5

The baseline suites (unit, database, real-server) are the regression gate and must pass without edits to them (except the migration table list, section 12). Do not edit B1 to B5 files except where a phase's integration instructions require it (the navigation line and dashboard widgets). Confirm the signed-out demo experience is unchanged (component tests).

## 11. Wire phases (the integration-owner files)

`src/server/phases/index.ts` already builds every phase and registers what each `provides`, its `consumers` and `materialHooks`; confirm each phase's `createBNRuntime` returns them. Edit `lib/recallmap/nav.ts` once to add Practice (B6 may already have), Review and any others; edit `app/dashboard/page.tsx` once to add the widgets the phases delivered (`ContinuePractice`, `ProgressWidget`, `NextStepWidget`, `ReviewDueWidget`) for signed-in learners and to replace the demo `recommendedActivities` cards with the real ones; keep the signed-out demo paths.

## 12. Replace mocks, consolidate migrations, fix duplicates

**Mocks.** No code change is needed: real providers register themselves. Verify with a test or script that builds the real composition and prints `PortRegistry.describe()`: all `real`. Run each phase's **conformance tests** (mock vs real on identical data) and investigate any difference by asking which side violates the zod contract. Keep `src/testing/learning/` (unit tests still use it) and keep the structural test that nothing in the application imports it.

**Migrations.** Copy `0006` to `0009` SQL files in order (they are already numbered); append their journal entries in order; resolve `drizzle/meta/_journal.json` by union in index order. Run `npx drizzle-kit generate`: it must print no changes. If it generates something, a phase's SQL differs from its schema: fix the SQL so the schema file is the truth (unless the schema is wrong), delete the generated file, re-run. Regenerate `drizzle/meta` snapshots only if drizzle-kit demands it, in reserved order. Update the expected table list in `tests/server/db/migrations.test.ts` once for all phases. Optionally add `0010_cross_phase_constraints` for foreign keys between phase tables (not required; decide and record).

**Duplicates.** Search for duplicate zod schemas or types across phases (`grep -rn "z.enum(\\[\"correct\"" src` etc.) and keep the contract ones. Merge the `DEFERRED_ENGINEERING.md` blocks into one numbered table. Merge decision and issue entries into `docs/milestones/DECISION_REGISTER.md` and `docs/KNOWN_ISSUES.md` with fresh ids (never reuse an id).

## 13. Run the integration tests and the complete workflow

Implement the ten end-to-end workflows of the master plan section 16 as database-level scenario tests (a new file `tests/server/db/integration-learning-cycle.test.ts`, owned by you) using the real composition (`buildStack` extended with the phase runtimes) and the sample subject; then add a section to `scripts/e2e-server.sh` that drives the production build over HTTP: sign in, process the sample, confirm concepts, generate questions, compose and answer a check (two sittings), see states, see recommendations, see a concept enter review after demonstration, run a review session, see the interval move; skipped-only attempt creates nothing; flag a question; delete a material; learner B probes every endpoint of A. The cycle must complete through the event path **and** with events deliberately dropped (delete the `learning_event_deliveries` rows), proving reconcile.

## 14. Authentication and learner isolation

Run every phase's isolation tests. Add one cross-cutting test that walks every route registered under the phases' route directories with learner B's session and learner A's ids and asserts 404 or an empty result and **never** A's data (generate the route list from the file system). Confirm every table has `user_id` and the composite subject key, and that every repository function takes `userId` (grep).

## 15. AI-provider restrictions

The gateway stays in synthetic mode; no provider adapter exists. Run the structural gate tests of each phase (generators, graders, engines import nothing from `src/server/providers/`, nothing imports the real-model classes). Grep for `GEMINI`, `apiKey`, `fetch(` in the new modules: none. Confirm the AI paths (B6 AI generator and rubric grader, B5 gateway engine) are unwired and fail closed. Do not activate a provider. Do not add keys.

## 16. Data integrity and evidence provenance

Verify: evidence rows are immutable (the trigger refuses updates other than a one-way exclusion); each evidence row has a graded answer, a validated question and a verified source at the time; a skipped answer has no evidence; deleting a material erased the quotes and question text (B4, B5, B6) but kept evidence; a flagged question's evidence is excluded and states recomputed; `learner_concept_states` can be rebuilt from evidence with identical results (`POST .../recompute` twice); `revision_status` has no `due` stored; transitions are append-only.

## 17. Synthetic data must not leak into real accounts

The sample subject is synthetic (`data_source = synthetic`) and appears only for the learner who created it. Mocks and fixtures must never be reachable: the structural test and the registry guard cover imports and registration; additionally assert that no fixture uuid (`00000000-0000-4000-8000-...`) exists in any table after the end-to-end run, and that a second learner's account contains no rows from the first.

## 18. Produce the final integrated project

Update `docs/` (current state, status, decision register including DR numbers for what you decided, known issues, deferred, changelog, testing and verification with the real numbers, API documentation for all four phases, database schema notes for the new tables, security status); run `npm run check:docs` in a Git checkout. Produce: complete project ZIP, full-history bundle, manifest with exact verified counts and the commit, README and handoff, migration records, test results, list of changed files, known limitations, and the patch series from the baseline. Report honestly what was verified and what was not (no browser or provider verification unless actually done).

## 19. Recovery and release packages

Snapshots as in section 9. The original baseline and every phase package stay untouched in your working area. Nothing is pushed. Final verification before you say done: the ZIP opens; the bundle clones; the manifest, ZIP and bundle reference one commit; counts equal; no secrets, no `.env`, no learner data; the baseline is recoverable from the bundle; a fresh restore from the ZIP installs and passes the suites (unit and database); `check:docs` passes in the bundle clone.

## 20. Items you must decide or escalate

The blocked product decisions (master plan section 18) are the owner's: PD-1 (learner-state thresholds and Choices A, B, C), PD-2 to PD-8, DR-18. Implement or keep the defaults; do not silently change them; list the state of each in the integration report with the effect of choosing the alternative. Escalate anything involving cost, a provider, secrets or learner data.

## 21. Known integration risks (check each)

Timing of events versus session rows (B9); mock behaviours the real providers do not share (ordering, exclusion, totality); the draft learner-state thresholds shifting B8 and B9 behaviour on activation; the dashboard page edited by several widgets; the outbox growing if a consumer is not wired; `drizzle/meta` snapshot divergence; the one baseline file name containing an emoji when unzipping on some systems; the demo screens' rules differing from the real ones (labelled, intentional).
