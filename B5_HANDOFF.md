# RecallMap B5 handoff: AI Learning Companion

**Read first:** what B5 is and is not. The companion is **real** (conversations, retrieval, sources, persistence, isolation, deletion, interface) and the writer behind it is a **simulated companion, not an AI model**. No provider, key or real learner data was used or activated. The AI gate is unchanged.

## What was built
- Per-subject conversations (start, continue, delete), persisted, with follow-ups that keep their topic.
- Context from the learner's own data only: **confirmed** concepts and confirmed connections between confirmed concepts (proposed and rejected are never used), the graph's verified evidence, and full-text search over processed materials (optionally limited to the material open in the reader).
- Source-grounded replies: exact quotes with material, section and page and a link into the reader; re-verified on every read; honest "not found"; general knowledge marked as such; invented citations impossible (grounding gate, tested with a lying engine).
- Failed replies stored and retried in place; the learner's message is never lost. Rate limit, size and cap limits.
- Deleting a material erases the quotes, offsets and ids its replies showed, in the same transaction (database CHECK).
- Screens: Study Sessions (signed in) and the study reader's companion panel. The signed-out demo is unchanged.
- Migration `drizzle/0004_companion.sql` (three tables, a full-text index). No new dependency.

Design: `docs/architecture/B5_COMPANION_DESIGN.md`. Decisions DR-39 to DR-41; issues KI-52 to KI-59; deferred rows 27 to 34.

## Decisions for the owner
1. **DR-39 (3):** the simulated companion runs on the learner's **own** material (local, nothing leaves the server process), unlike B4's extractor. Confirm, or restrict retrieval to `data_source = 'synthetic'` (two queries).
2. **DR-18:** approving a provider is separate. To enable a real model, see the design doc: one edit in `modules/companion/runtime.ts`, after the cost and safety controls (deferred 31) and the evaluation (deferred 33).

## Verified (2026-12-03, Node 24.23, PostgreSQL 16.15, Google mocked)
Baseline B4 reproduced first (350 unit, 202 database). Now: typecheck pass; lint 0 errors, 1 warning (same as B4); no import cycles (105 files); **385** unit/component, **231** database, **200** real-server end-to-end checks (production build); `npm audit --omit=dev` 0 (full audit lists dev-tool advisories, KI-59); `check:docs` passes (in a Git checkout); 16 mutation checks on the new rules (15 caught, 1 equivalent). The real-server run found and fixed one real defect (a single common word could make an unrelated sentence a source).

**Not verified:** a real model (KI-52); the interface in a real browser, keyboard, screen reader or phone (KI-53); retrieval of paraphrase and synonyms (KI-54); real Google, Aiven, R2.

## Restore and run
Windows PowerShell (Node 24 and a PostgreSQL database; use a database whose name contains `test` for tests):
```powershell
Expand-Archive .\RecallMap_2026-12-03_B5_AICompanion.zip -DestinationPath .
cd .\RecallMap
npm ci
Copy-Item .env.example .env.local        # then fill in DATABASE_URL, SESSION_SECRET, Google values; never commit it
npm run db:migrate                        # applies drizzle/0000 .. 0004 in order
npm run db:seed                           # starter curriculum outlines (optional)
npm run dev                               # and, in a second window: npm run worker
$env:TEST_DATABASE_URL = "postgres://user:pw@localhost:5432/recallmap_test"
npm run validate; npm run test:db
npm run build; bash scripts/e2e-server.sh   # needs bash, curl, port 3200
```
`npm run check:docs` needs a Git checkout (it uses `git ls-files`), so run it in a clone of the bundle, not in the unzipped folder. One image in `public/sidebar-images/` has an emoji in its name (from B4); some unzip tools mangle it, which is harmless.

macOS/Linux: the same commands (`cp .env.example .env.local`, `export TEST_DATABASE_URL=...`). Try the companion: sign in, create the sample subject in My Library, wait for processing, review and accept concepts in the Knowledge Map, then open Study Sessions.

From the Git bundle: `git clone RecallMap_2026-12-03_B5_AICompanion.bundle RecallMap-from-bundle`.

## Git history note (KI-55)
The B4 package had **no Git history** (its manifest named a separate bundle that was not supplied). The repository in the bundle starts at a **reconstructed baseline** (the B4 ZIP, which is a `git archive` of B4's commit) followed by the B5 commits. To put B5 on your original repository: `git am RecallMap_2026-12-03_B5_patches.mbox` on a branch at B4's commit (`e5bd21e5`); the B5 patches were verified to apply to the baseline tree.

## Restore check performed
The delivered ZIP was extracted into an empty folder, `npm ci` run, and typecheck, lint, cycles, 385 unit and 231 database tests all passed from it; the bundle was cloned (HEAD equals the manifest commit) and `check:docs` passed there; the patch series replays on the B4 baseline to an identical tree.

## Recovery artifacts
`recovery/`: snapshots 00 (pre-B5 baseline), 01 (backend), 02 (UI and tests), 03 (e2e verified), 04 and 05 (final candidates; 04 contained a stale B4 manifest, corrected in 05), 06 (final, delivered), each a ZIP, a bundle and a manifest. None was overwritten or deleted. Nothing was pushed; no credential was used.
