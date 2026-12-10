# B8 Adaptive Recommendation Engine: delivery notes

Phase B8, branch `b8-recommendations`, built on the B5.5 r1 baseline commit `c53fb40de1f26a1f586c2559bb11d6b8f1846966`. Frozen contract version implemented: **1.0.0** (no contract changed). Migration reserved and used: **`0008_recommendations`**.

**Read this first: verification status.** This phase was written in an environment with **no network, no Node 24, no PostgreSQL and no installed project dependencies**. The project's own typecheck, lint, cycle check, vitest suites, database suites, real-server end-to-end run, production build and `drizzle-kit generate` were therefore **NOT RUN**. What was run is listed exactly in "Verification" below, with its limits. Nothing in this document claims a result that was not produced.

Status labels used throughout: **tested** = executed here with the output shown; **partly verified** = executed under a substitute that proves less than the project toolchain; **written, not executed** = exists, never run; **unverified** = not checked in any way.

## Summary

B8 turns the learner's states (B7), revision status (B9) and confirmed graph into at most five calm, explained next steps, lets the learner accept or dismiss them, set goals, and see a learning path. It is **rule-based and deterministic**: no AI, no provider, no network call, no randomness, no stored client state.

* **Rules R0 to R5**, exactly as specified: R0 get started (only when nothing has been answered anywhere), R1 prerequisite first (frontier prerequisite of a partial or suspected-gap concept), R2 partial, R3 repeated difficulty (suspected gap), R4 revision due (demonstrated or partial concepts only), R5 ready to proceed. A not-assessed concept is never treated as a weakness: R1, R2 and R3 cannot fire from one, and no wording describes it as a problem (tested over 16,384 state combinations).
* **Ranking and limits**: base score per rule, goal boost (a goal only boosts, never hides), R4 overdue bonus (capped), per-concept limit 1, per-topic limit 2, overall cap 5, dismissal cooldowns 3/14/14/30 days.
* **Explanations** are fixed templates with the facts they rest on ("Why this?"). **Actions** are built only from `links.*` and validated against the frozen schema (always `/dashboard/...`).
* **Lifecycle**: offered, accepted, dismissed, completed, expired, superseded. History is kept; nothing is deleted. A refresh with unchanged inputs writes nothing.
* **Goals** (up to 10 active per subject, confirmed concepts only, archive is idempotent, achieved once) and a **learning path** (topological order of a goal's closure or of the whole graph; up to three "Next").
* **Integration shape**: one event consumer `b8` (`learner_state.changed`, `review.completed`); no port provided, no event emitted. Events are triggers, tables are truth: the same refresh runs on every list read, so a lost or dead event only delays.
* **The eligible-set guard** (`selectFromEligible`) is built and tested so that, if an AI step is ever added, it can only choose among eligible candidates (LS-21).

## Baseline and final test numbers

| | Baseline (as stated in the B5.5 r1 README) | This phase |
|---|---|---|
| Unit and component tests (vitest) | 424 (30 files). **Not re-run here.** The number is the baseline author's. | **Not run** with vitest. |
| Database tests | 249 (12 files). **Not re-run here.** | **Not run.** |
| Real-server end-to-end | 200 checks. **Not re-run here.** | **Not run.** |
| Pure-logic B8 tests | n/a | **66 tests in 7 files executed under a minimal stand-in runner (not vitest)**: 66 passed, 0 failed. Output: `66 passed, 0 failed, 0 skipped (SHIM runner, not vitest)`. |
| B8 tests written but not executed anywhere | n/a | `tests/server/db/recommendations.test.ts` (15 tests, real PostgreSQL), `tests/recommendations-ui.test.tsx` (components, jsdom). |

**Expected final numbers after integration are not claimed.** The integration owner records them.

## Files changed

Baseline files modified (four):

* `src/server/db/schema/recommendations.ts` (the reserved empty file, now the two tables).
* `src/server/phases/b8.ts` (the reserved wiring seam, now the runtime).
* `drizzle/meta/_journal.json` (one entry appended; see Migration record).
* `docs/engineering/DEFERRED_ENGINEERING.md` (a block appended).

`git diff --stat c53fb40..HEAD` is reproduced in the package README.

## New files

* **Migration**: `drizzle/0008_recommendations.sql`.
* **Contracts (B8's own)**: `src/contracts/recommendations-api.ts`.
* **Engine (pure)**: `src/server/modules/recommendations/{policy,types,graph,eligibility,rank,explain,actions,plan,path,lifecycle}.ts`.
* **Engine (stateful)**: `.../repository.ts`, `.../engine.ts`, `.../consumer.ts`, `.../service.ts`.
* **HTTP**: `src/server/http/recommendation-handlers.ts` and the route files under `app/api/v1/{recommendations,goals}/` and `app/api/v1/subjects/[id]/{recommendations,goals,learning-path}/`.
* **Client and UI**: `lib/recallmap/recommendations-api.ts`, `components/recallmap/recommendations/{RecommendationCard,RecommendationList,NextStepWidget,LearningPath,GoalEditor,RecommendationsPanel,useRecommendations}.ts(x)`.
* **Tests**: `tests/server/recommendations/{helpers,rules,ranking,wording,lifecycle,path,scenarios,structure}.ts`, `tests/server/recommendations/mutation-check.mjs`, `tests/server/db/recommendations.test.ts`, `tests/recommendations-ui.test.tsx`.
* **Docs**: this file.

API (all session-authenticated; identity from the session only): `GET /api/v1/subjects/:id/recommendations`; `POST /api/v1/recommendations/:id/accept`; `POST /api/v1/recommendations/:id/dismiss` (`{reason}`); `GET|POST /api/v1/subjects/:id/goals`; `DELETE /api/v1/goals/:id`; `GET /api/v1/subjects/:id/learning-path[?goalId=]`. A foreign or unknown id is a 404; acting on a recommendation that is no longer offered is 409 `recommendation_not_actionable`; more than 10 active goals is 409 `goal_limit`; an unconfirmed or foreign concept in a goal is 400 `goal_concept_not_confirmed`; accept and dismiss are limited to 60 a minute and goal changes to 30 a minute per learner.

## Migration record

* SQL file: `drizzle/0008_recommendations.sql` (reserved name). **Written by hand to match `src/server/db/schema/recommendations.ts`** in drizzle-kit's output style. **`drizzle-kit generate` was NOT run**; whether it reports "no changes" is **unverified**. The integration owner must run it (handoff section 12).
* Schema file: `src/server/db/schema/recommendations.ts` (already exported from `schema/index.ts` by the baseline).
* Tables: `learning_goals`, `recommendations` only. Both carry `user_id` and the composite `(subject_id, user_id)` foreign key to `subjects`, cascading on delete. `concept_id` and `concept_ids` are soft ids (no foreign key). One partial unique index (`recommendations_live_uq`: one live row per learner, concept and rule) and check constraints for rules, statuses, reasons, ranks, titles and goal sizes.
* Journal entry appended to `drizzle/meta/_journal.json`: `{"idx": 6, "version": "7", "when": 1796450000000, "tag": "0008_recommendations", "breakpoints": true}`. The idx is 6 because this branch is built from the baseline alone; the integration owner unions the four journals in index order (the migrator applies by journal order). **No snapshot file was produced** (it needs drizzle-kit); the integration owner regenerates `drizzle/meta` snapshots if drizzle-kit asks.
* Apply: the normal `npm run db:migrate` (not run here).
* **No other migration and no existing table was altered** (tested structurally: `tests/server/recommendations/structure.test.ts` asserts only `CREATE TABLE` for the two tables, no `ALTER` of others, no `DROP`/`DELETE`/`UPDATE`, and no foreign key except to `subjects`; executed under the stand-in runner).

## Mocks and adapters used or created

* Used (from the kit, unchanged): `MockLearnerStateProvider`, `MockRevisionStatusProvider`, `FIXTURE_GRAPH`, `stateDto`, `revisionRow`, in tests only. The DB test uses the **real** `GraphRepositoryConfirmedReader` over the B4 tables and wraps the two mocks so a test can change or break what they return.
* Created: none in application code. Test helper `tests/server/recommendations/helpers.ts` builds the engine's input from the fixture graph.
* Application code imports no mock: tested structurally (`structure.test.ts`).
* **Conformance** (`scenarios.test.ts`): the state mock's output is parsed with `learnerConceptStateSchema`, is total over the confirmed concepts, empty for another learner, and gives the same recommendations as the plain input. The provider list in that file is where the integration owner adds B7's real reader and B9's real provider.

## Event consumers and events

* Consumer `b8`: types `learner_state.changed`, `review.completed`. It calls `engine.refresh(userId, subjectId, {throwOnFailure: true})`: the payload is only a hint; the states are re-read through the port. A failure throws so the dispatcher retries with backoff.
* Events emitted: none. Ports provided: none.
* Read path: a list request first drains this learner's pending `b8` events (best effort), then refreshes, then reads. Deleting `learning_event_deliveries` rows therefore loses nothing (test written, not executed).

## Assumptions

1. **Frontier prerequisite.** Among a partial or suspected-gap concept's undemonstrated prerequisites (walking up only through undemonstrated ones), the candidates are those whose own prerequisites are all demonstrated. If several, the one that **most undemonstrated concepts transitively build on**; then the shallower; then by name. Consequence: in the specification's third situation (Foreign key a suspected gap, Primary key partial) the R1 target is Primary key only if Table is demonstrated, otherwise Table (tested both ways).
2. **Several mixed concepts, one frontier.** They are merged into one R1 recommendation about the frontier concept (one live row per concept and rule); the text names the first and counts the others.
3. **Topic grouping when `topic` is null.** A concept without a topic belongs to **no group**: the per-topic limit does not apply to it.
4. **Repeated dismissals.** The cooldown is per concept and rule and starts at each dismissal (a later dismissal of the same pair starts a new cooldown). There is no escalation after repeated dismissals. A dismissed R0 is not back-filled with a fourth root.
5. **"Already know this".** Within the 60-day history window it makes R1 and R0 offer a check instead of study actions for that concept.
6. **Goal closure.** The goal's concepts plus everything they transitively build on, over the confirmed prerequisite edges only. The same definition drives the ranking boost and the path.
7. **R0 root order.** Roots (no prerequisites) by number of transitive dependents, then name; at most three.
8. **R3 follow-up.** The follow-up check is offered once an earlier "talk it through" suggestion for the concept was accepted and has since ended (expired, completed or superseded) while the state is still a suspected gap.
9. **Reading preference.** The learning preferences have no "reading" field, so R0's study option (when a verified source exists) is used only if `revisionPreferences.preferReading === true`. Otherwise R0 is a check.
10. **Goal progress** is a count of the goal's still-existing concepts that are demonstrated; a merged concept is followed to its survivor, a deleted one is dropped. It is never a percentage of knowledge.
11. **Basis for an empty subject** (no confirmed concepts) is `no_evidence` with a message pointing to the Knowledge Map.

## Defaults for blocked product decisions

* **PD-8 (recommendation limits)**: implemented as the specified defaults, in one place (`src/server/modules/recommendations/policy.ts`): cap 5, one per concept, two per topic, cooldowns not_now 3 / too_easy 14 / already_know_this 14 / not_relevant 30 days, goal boost 15, overdue bonus 1 a day capped at 20, expire an accepted recommendation after 21 days, three starter concepts. Registered with the shared `PolicyStore` as kind `recommendation` (a draft version); **nothing activates it**. **BLOCKED — PRODUCT DECISION REQUIRED.** Alternative: change the numbers there and a new draft version is created.
* **PD-1 (learner-state thresholds)**: not touched; B8 only reads B7's states.
* **DR-18 (AI provider)**: no provider, no AI step; the guard exists for the day one is approved.

## Deviations from the specification

1. **Completion rule.** The specification says an accepted recommendation completes "when the concept's state has moved since acceptance". The tables have no per-row state snapshot, so it completes when the learner has **acted since accepting**: new evidence for the concept (`lastEvidenceAt`) or a review (`lastReviewedAt`) later than the acceptance time. If the concept is still eligible afterwards a new row is offered. This is a deliberate substitute, not a silent change.
2. **No stale gate** (specification 9.6, "refresh if stale"). Every list read reads the ports and diffs; it writes only when something changed. A superset of the specified behaviour (correct, idempotent), at the cost of three port reads per read (deferred item B8-2).
3. **No page route.** The registry reserves no page for B8, so no `page.tsx` is delivered; the screen (`RecommendationsPanel`) and `NextStepWidget` are components to mount (deferred item B8-5; instructions below).
4. **`tests/server/db/migrations.test.ts` is not edited**, because the integration handoff says only the integration owner updates it, once, for all phases. The specification's acceptance item 18 says otherwise. **Consequence: in this branch that existing test fails once `0008` is applied** (it compares the exact table list). It is expected to be fixed at integration.
5. **An accepted recommendation that falls out of the top five expires** (the cap is strict: at most five live rows) instead of being kept while eligible.
6. **Journal entry idx 6**, tag `0008_recommendations`, and no snapshot (see Migration record).

## Contract Change Requests

None. `LEARNING_CONTRACT_VERSION` is unchanged; no file under `src/contracts/learning/`, `src/server/ports/`, `src/server/events/`, `src/testing/learning/`, `src/server/composition.ts`, nor `src/server/phases/index.ts` was changed.

## Known limitations

* **Nothing was run in the project's own toolchain** (see the top of this file). Expect to find compile, lint or test failures in the files that need the real dependencies (the repository, engine, service, handlers, routes, the UI and the DB and UI tests): they were only syntax-checked and, for the server files, type-checked with the missing packages treated as `any`.
* The thresholds and limits are drafts (PD-8) and uncalibrated.
* The completion rule is an approximation (Deviation 1).
* The cap can expire an accepted suggestion mid-use (Deviation 5).
* `engine.refresh` reads the ports outside the write transaction; two instances could compute from slightly different reads (the later write wins, the next read repairs it; deferred item B8-7).
* No browser, keyboard, screen-reader or phone check of the UI (B8-6).
* The `explanation.facts` strings are English only.

## Deferred items

Recorded in `docs/engineering/DEFERRED_ENGINEERING.md` (B8 block, items B8-1 to B8-7): AI-reworded explanations, the read-time staleness gate, analytics, goal conveniences, the page route, interface checks, cross-instance serialisation.

## Integration instructions

1. **Merge last** (B6, B7, B9, then B8). B8 changes only the files listed above; the expected overlap with other phases is `DEFERRED_ENGINEERING.md` (append-only) and `drizzle/meta/_journal.json` (union).
2. **Migration.** Keep `0008_recommendations.sql` as is; union the journal; run `npx drizzle-kit generate` and require "no changes"; if it generates something, fix the SQL to the schema (the schema file is the truth). Update `tests/server/db/migrations.test.ts` once for all phases (Deviation 4).
3. **Ports.** Register B7's `LearnerStateReader` and B9's `RevisionStatusReader` in `PortRegistry`; B8 needs no change. Add them to the provider list in `tests/server/recommendations/scenarios.test.ts` (conformance) and confirm identical recommendations. Confirm `PortRegistry.describe()` shows them `real`.
4. **Dashboard and navigation.** In `app/dashboard/page.tsx` mount `NextStepWidget` for a signed-in learner (props: `subjectId`, optional `moreHref`); replace the demo `recommendedActivities` cards for signed-in learners only, keeping the signed-out demo. Add a page that renders `RecommendationsPanel` (props: `subjectId`, optional `navigate`) and one navigation line to it in `lib/recallmap/nav.ts`. B8 reserves no page route; choose the path.
5. **Links.** Recommendation actions resolve to `/dashboard/practice` (B6), `/dashboard/review` (B9) and `/dashboard/sessions?subject=...&focus=...` or `?material=...` (B5). Confirm each resolves after the merge; they are built only in `actions.ts` from `links.*`, so a moved page changes one place.
6. **Check R4** appears after B9 marks a concept due (needs B9's real provider).
7. **Run**: typecheck, lint (baseline warning count), `npm run check:cycles`, the unit and database suites, the isolation tests, the real-server end-to-end, and `node tests/server/recommendations/mutation-check.mjs` (set `B8_TEST_CMD` if needed; it restores its edits even after a crash).
8. **End-to-end** (integration handoff section 13): after demonstration a concept shows in review; the list converges with the outbox deliberately emptied.

## Verification

**Executed here (real output):**

* `tsc` 6.0.3 (not the project's pinned version; a different zod copy too), `strict`, over the pure B8 modules, `src/contracts/recommendations-api.ts` and the pure tests: **0 errors**.
* A best-effort `tsc` over the server files (engine, service, repository, handlers, schema, `phases/b8.ts`) with uninstalled packages as `any`: after fixes, only "implicit any" errors that arise from the missing drizzle types remain; no other error in B8 files. This proves little about drizzle query typing.
* `esbuild` syntax check of every new or changed `.ts`/`.tsx` file, including the DB and UI tests: all parse.
* **66 tests in 7 files** (`rules`, `ranking`, `wording`, `lifecycle`, `path`, `scenarios`, `structure`) executed with a minimal stand-in for vitest (`describe/it/expect` subset, outside the repository): **66 passed, 0 failed**. This proves the pure logic and the structural rules; it is **not** a vitest run.
* **Mutation check**: 17 mutations (cooldown ignored, goal hides, no cap, two per concept, no topic limit, guard accepts anything, R1 from not-assessed, R3 from partial, R4 from not-assessed, R5 ignores prerequisites, R0 with evidence, cyclic edge kept, changed fact not updated, supersede as expire, accepted never completes, "weak" wording, more than three Next): **17 of 17 caught**, run against the stand-in runner. One mutation initially **survived** (the cap on "Next", no test had more than three ready concepts); a test was added and the mutation is now caught. A run interrupted by a time limit once left one mutation in `rank.ts`; it was found by a check of every mutation target, restored, and the script now backs files up to disk and self-heals.

**Not run (all of these must be run by the integration owner or the next agent):** `npm ci`, `npm run typecheck`, `npm run lint`, `npm run check:cycles`, `npm run check:docs`, `npm test`, `npm run test:db` (needs `TEST_DATABASE_URL`, PostgreSQL 16), `npx drizzle-kit generate`, `npm run build`, the real-server end-to-end, any browser check, any real model (none exists).

Delivery verification (ZIP, bundle, commit, secret scan, nothing pushed) is recorded in the package manifest and README next to the packages.
