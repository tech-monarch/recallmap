# B7 Delivery Notes: Learner Intelligence Engine

Phase B7, built on the B5.5 r1 baseline (commit `c53fb40de1f26a1f586c2559bb11d6b8f1846966`, branch `b5.5`) on branch `b7-learner-intelligence`. Implements `docs/architecture/b6-b9/B7_LEARNER_INTELLIGENCE_SPEC.md` against contract version 1.0.0 and migration `0007_learner_intelligence`. No AI model, provider, key, or network call exists anywhere in B7. Nothing was pushed.

## 1. Summary

B7 turns recorded answers into an honest picture of what a learner has shown. It reads evidence only through the `EvidenceReader` port and derives, per confirmed concept, one of four states (Demonstrated, Partial, Suspected gap, Not assessed) from a weighted window of the last 8 answers under a versioned, replayable policy. A state is a claim about demonstrated evidence, never a score: there is no percentage, level, grade, streak or XP, and no time decay.

What was built, in the order of the specification:
1. **Pure derivation** (`derive.ts`): replay semantics so that a from-scratch recompute equals incremental updates; hysteresis (Demonstrated holds at or above 0.70, a suspected gap holds below 0.55); weights from format, difficulty, repeat decay and AI confidence; a floating-point tolerance (`EPS`) so exact boundaries behave as written.
2. **Explanations and observed patterns** (`explain.ts`, `misconceptions.ts`): deterministic templates of at most 5 lines; two observed pattern kinds. Patterns are observations, change no state, and are never worded as a diagnosis.
3. **Schema and migration `0007`**: `learner_concept_states`, `learner_state_transitions` (append-only by trigger), `misconception_patterns`.
4. **Engine** (`engine.ts`): recompute for concepts, recompute for a subject, reconcile (the safety net), policy resolution (active version, otherwise the newest draft). One transaction per subject, the outbox event written in the same transaction, idempotent.
5. **The real `LearnerStateReader`** (`reader.ts`), total over confirmed concepts, and **the `b7` event consumer** (`consumer.ts`).
6. **Five endpoints** and the phase runtime `createB7Runtime`.
7. **Real Progress, Gaps and History screens** for signed-in learners and the `ProgressWidget`; the signed-out demonstration is unchanged and still labelled.

## 2. Baseline and final test numbers

| Check | Baseline (`c53fb40`) | Final (B7) |
|---|---|---|
| Typecheck | clean | clean |
| Lint | 0 errors, 1 warning | 0 errors, 1 warning (the same one: `iconClassName`) |
| Import cycles | none, 134 files | none, 146 files |
| Unit and component tests | 426 passed (31 files) | **500 passed (36 files)**: 74 new |
| Database tests | 249 passed (12 files) | **306 passed, 1 failed (307)**: 58 new; the 1 failure is described below |
| Database tests with `docs/phases/B7_migrations_test.patch` applied | n/a | **307 passed (13 files)** |
| Kit structural tests (`tests/learning-kit/`) | 41 passed | 41 passed, unchanged |
| `check:docs` | passes | passes |
| `drizzle-kit generate` | n/a | "No schema changes" |
| Production build | succeeds | succeeds; the five new routes are registered |
| Real-server end-to-end (`scripts/e2e-server.sh`, unmodified) | 200 passed | 200 passed |
| Temporary B7 smoke on the same server (not part of the delivered script) | n/a | 25 of 26 passed; the 26th was my own wrong expectation (see section 9) |

**The one red baseline test.** `tests/server/db/migrations.test.ts` lists the exact set of tables. Migration `0007` adds three, so that single assertion fails in this standalone branch. The specification's acceptance line says the test should list the three tables, while the integration owner handoff (sections 6, 7 and 12) says phases other than B6 must not edit it and that the owner updates the list once for all phases. I followed the integration handoff and did **not** edit the file. The exact change is delivered as `docs/phases/B7_migrations_test.patch` (13 lines; it applies cleanly to the untouched baseline and to this tree, and with it the full database suite passes: 307 of 307).

## 3. Files changed

`git diff --stat c53fb40de1f26a1f586c2559bb11d6b8f1846966..HEAD` (before this document and the state-document section were added): 47 files changed, 7439 insertions(+), 14 deletions(-).

Modified files (8):
- `components/recallmap/GapsView.tsx`
- `components/recallmap/HistoryView.tsx`
- `components/recallmap/ProgressView.tsx`
- `docs/engineering/DEFERRED_ENGINEERING.md`
- `docs/handoff/CURRENT_PROJECT_STATE.md`
- `drizzle/meta/_journal.json`
- `src/server/db/schema/learner-intelligence.ts`
- `src/server/phases/b7.ts`

Of these, `drizzle/meta/_journal.json` is advisory (the integration owner regenerates `drizzle/meta/`), `docs/engineering/DEFERRED_ENGINEERING.md` receives an append-only block, and `docs/handoff/CURRENT_PROJECT_STATE.md` received one new section (see deviation D2). `components/recallmap/ProgressView.tsx`, `GapsView.tsx` and `HistoryView.tsx` were changed only by renaming the existing component to a `Demo…` function and adding a small wrapper that shows the real screen when the learner is signed in; the demonstration code itself is untouched.

## 4. New files (39 listed, plus this document, `docs/phases/B7_DELIVERY.md`)

- `app/api/v1/concepts/[id]/learner-state/route.ts`
- `app/api/v1/subjects/[id]/learner-state/history/route.ts`
- `app/api/v1/subjects/[id]/learner-state/misconceptions/route.ts`
- `app/api/v1/subjects/[id]/learner-state/recompute/route.ts`
- `app/api/v1/subjects/[id]/learner-state/route.ts`
- `components/recallmap/progress/ConceptStateDrawer.tsx`
- `components/recallmap/progress/DraftPolicyBanner.tsx`
- `components/recallmap/progress/ProgressWidget.tsx`
- `components/recallmap/progress/RealGaps.tsx`
- `components/recallmap/progress/RealHistory.tsx`
- `components/recallmap/progress/RealProgress.tsx`
- `components/recallmap/progress/StateBadge.tsx`
- `components/recallmap/progress/SubjectPicker.tsx`
- `components/recallmap/progress/WhyThisState.tsx`
- `components/recallmap/progress/adapter.ts`
- `components/recallmap/progress/useLearnerState.ts`
- `docs/phases/B7_migrations_test.patch`
- `drizzle/0007_learner_intelligence.sql`
- `drizzle/meta/0007_snapshot.json`
- `lib/recallmap/learner-state-api.ts`
- `src/contracts/learner-intelligence.ts`
- `src/server/http/learner-state-handlers.ts`
- `src/server/modules/learner-intelligence/consumer.ts`
- `src/server/modules/learner-intelligence/derive.ts`
- `src/server/modules/learner-intelligence/dto.ts`
- `src/server/modules/learner-intelligence/engine.ts`
- `src/server/modules/learner-intelligence/explain.ts`
- `src/server/modules/learner-intelligence/misconceptions.ts`
- `src/server/modules/learner-intelligence/policy.ts`
- `src/server/modules/learner-intelligence/progress.ts`
- `src/server/modules/learner-intelligence/reader.ts`
- `src/server/modules/learner-intelligence/repository.ts`
- `tests/learner-intelligence-ui.test.tsx`
- `tests/server/db/learner-intelligence.test.ts`
- `tests/server/learner-intelligence/conformance.test.ts`
- `tests/server/learner-intelligence/conformance.ts`
- `tests/server/learner-intelligence/derive.test.ts`
- `tests/server/learner-intelligence/explain-patterns.test.ts`
- `tests/server/learner-intelligence/structure.test.ts`

## 5. Migration record

- **File:** `drizzle/0007_learner_intelligence.sql`, generated by `npx drizzle-kit generate --name learner_intelligence` from `src/server/db/schema/learner-intelligence.ts` only, then renamed from `0006_learner_intelligence` to the reserved name (the local journal had one fewer entry). Snapshot renamed to `drizzle/meta/0007_snapshot.json` (advisory).
- **Journal entry** added by this phase (the journal index in this branch is 6 because the phase branches do not contain B6; the integration owner re-indexes while unioning):
```
+    },
+    {
+      "idx": 6,
+      "version": "7",
+      "when": 1796572007483,
+      "tag": "0007_learner_intelligence",
+      "breakpoints": true
```
- **Hand-written SQL**, after a `--> statement-breakpoint`: the function `learner_state_transitions_append_only` and the trigger `learner_state_transitions_append_only_trg`. UPDATE is always refused. DELETE is refused unless the owning subject no longer exists (a subject's or a user's deletion cascades through it). The trigger's DELETE rule relies on the cascade deleting the subject first; this is tested for both a subject's and a user's deletion.
- **Tables (3):** `learner_concept_states`, `learner_state_transitions`, `misconception_patterns`. Each row is learner-owned and subject-scoped through the composite key to `subjects (id, user_id)`, which also cascades deletion. `concept_id`, `related_concept_id` and `question_id` are soft ids: no foreign key, so a merged or deleted concept cannot break history.
- **Apply:** `npm run db:migrate` (or the test helper `resetAndMigrate`). The SQL matches the schema file: `drizzle-kit generate` reports no changes.
- **Altered no other migration and no existing table.** The only foreign keys point at `subjects`.

## 6. Mocks and adapters used or created

- **Used (tests only):** `MockEvidenceProvider` (B6) and `MockRevisionStatusProvider` (B9) from `src/testing/learning/`, plus the kit fixtures (`FX`, `EvidenceBuilder`, `policyScenarios`, `stateDto`, `revisionRow`). The real `GraphRepositoryConfirmedReader` is used in the database tests, not a mock graph.
- **Created (tests only):** `SwapEvidence` (in `tests/server/db/learner-intelligence.test.ts`) wraps the mock so a test can change its rows, make it fail, or make it misbehave by returning another learner's rows.
- **Conformance suite for the integration owner:** `tests/server/learner-intelligence/conformance.ts` exports `describeEvidenceReaderConformance(name, makeReader)`. `conformance.test.ts` runs it against the mock. After integration, call it again with a factory that returns B6's real reader over a database holding the same rows (see section 14, step 6). It checks the contract schema, ordering, `limit` semantics, exclusion, count consistency, and learner and subject isolation. The block "engine conformance" in the database test pushes every policy scenario through the port, the database and the reader.
- **No adapter was created in application code.** No application file imports a mock or `src/testing/` (a structural test enforces this).
- **UI adapter:** the mapping between the server's `suspected_gap` / `not_assessed` and the demonstration UI's `suspected-gap` / `not-assessed` lives only in `components/recallmap/progress/adapter.ts`. `lib/recallmap/types.ts` was not changed.

## 7. Event consumers and events

- **Registered consumer:** `b7`, for `evidence.recorded` and `evidence.exclusion_changed` (returned from `createB7Runtime`). Only the event's concept ids are used, as a hint of what to recompute. The engine re-reads the evidence, so a crafted or stale event cannot forge a state.
- **Emitted event:** `learner_state.changed`, in the same transaction as the state write, only when something changed. Payload: `{ touched: conceptId[], changed: { conceptId, from, to }[], policyVersion }`, at most 300 concepts per event (larger changes are chunked). Dedupe key: `state:<subject>:<maxSeq>:<policyVersion>:<hash of the touched result>`. Consumers `b8` and `b9` receive it.
- **No events are emitted by reads** unless the pre-read reconcile actually changed something.
- **Provided port:** `learnerState` (returned in `provides`). `PortRegistry.describe()` reports it as `real` (tested against a production registry that refuses mocks).
- **Required ports:** `confirmedGraph` and `evidence`; **optional:** `revisionStatus` (a concept has `revision: null` when the port is absent, and `not_scheduled` when the port exists but has no row for it).

## 8. Assumptions

1. **Replay interpretation of hysteresis.** The function folds a concept's evidence one row at a time (oldest first by `seq`). After row *i* the window is the last 8 rows up to *i*, and the previous state is the state after row *i-1*. The state after the last row is the result. Time is never an input.
2. **Cap of 500 evidence rows per concept** (newest 500, replayed oldest first). The stored `observed_answers` is the full count from `countsBySubject`, so reconcile does not loop above the cap. Only hysteresis history older than 500 answers is not replayed.
3. **A state row whose concept stops being confirmed** (rejected, set back to proposed, hard-deleted, or merged away): the row and its patterns are deleted, and if the state was anything other than not assessed, a `concept_changed` transition from that state to `not_assessed` is appended. Evidence is never touched. Evidence recorded under a merged concept is attributed to its survivor (up to 200 source ids per concept).
4. **One transition per recompute**, comparing the stored state with the new one, as the specification says. The intermediate steps of a replay are not recorded as history (`StateStep[]` is available from `deriveConceptState` for a later change).
5. **A concept with answers on record but not enough to classify** gets a `not_assessed` row (so "early evidence" can be shown) and no transition. A concept with nothing counted gets no row.
6. **Policy in force:** the version the owner activated; otherwise the newest draft. The default is registered as version 1 (a draft) on first use through `PolicyStore.ensure`. Thresholds are compared with a tolerance `EPS = 1e-9` (four weights of 0.6 sum to 2.4000000000000004). The tolerance is tested at the exact 0.80 boundary, including an input whose floating-point `S` is 0.7999999999999998.
7. **Sittings** are distinct `attemptId` values; **questions** are distinct `questionId` values (the same question answered three times is one question).
8. **The reader is a pure read** of stored states. It never recomputes, so a consumer (B8 or B9) reading inside its own event handler cannot trigger a cycle. Freshness comes from the events and from the pre-read reconcile in the five endpoints.
9. **Before every read** the endpoints drain this learner's pending `b7` events, then reconcile (a cheap count comparison). If the evidence service is unavailable the stored states are shown with `stale: true` and the UI says results may be out of date.
10. **Equality and `jsonb`.** PostgreSQL does not preserve object key order in `jsonb`, so "nothing changed" compares canonical (key-sorted) JSON. (A real defect found by a mutation check; see section 10.)
11. **Concept names:** states and transitions store a name snapshot; patterns resolve names live and are hidden if their concept is not confirmed.
12. **Rate limit** of 6 recomputes a minute per learner. A rename of a concept updates the stored name silently and emits no event.
13. **Draft banner wording:** "Draft rules. The way answers are turned into these states has not been approved yet, so treat them as a guide." Shown while the policy in force is a draft. A second note, "These results may be out of date. We could not read your latest answers just now.", shows when `stale` is true.
14. **Colour and tone.** A suspected gap uses a calm brand tint and a diamond shape, not red; every state is text and shape, never colour alone. "Needs review", "Mixed results" and "Early evidence" are separate hint badges, not states.
15. **Adapter shape:** no change to `lib/recallmap/types.ts`; the real screens use their own small row type.

## 9. Defaults for blocked product decisions

All are marked BLOCKED in the master plan and left exactly as specified; each is in one place.
- **PD-1 (= DR-04), learner-state thresholds:** draft v1, **Choice A** (below the minimum evidence a concept is Not assessed), `sessionsDemo = 2`, window 8, minimum 3 different questions and weight 1.5, demonstrated at S 0.80 and W 2.4, gap below S 0.50 across 2 sittings, hysteresis 0.70 and 0.55. Values live only in `src/server/modules/learner-intelligence/policy.ts` (`DEFAULT_POLICY`). Choice B is `belowMinimum: "partial"`; Choice C is `sessionsDemo: 1`. Both are tested. **The policy stays a draft; activation is the owner's act** (`PolicyStore.activate`). Changing a number requires a new version.
- **PD-2, PD-3, PD-4** (evidence survives deletion of its source; only source-grounded questions yield evidence; skipped answers are not evidence): consumed from B6, not decided here. B7 never sees a skipped answer.
- **PD-5 to PD-8** (retention, rule-based generation, review ladder, recommendation limits): not B7's. **DR-18** (AI provider): none; no AI path exists in B7.

## 10. Deviations from the specification

- **D1. `migrations.test.ts` was not edited** (specification section 18 versus integration handoff sections 6, 7 and 12). Delivered as a patch; 1 baseline test is red in this standalone branch until the owner applies it.
- **D2. `docs/handoff/CURRENT_PROJECT_STATE.md` received one appended section (7f).** `npm run check:docs` fails unless every route, table and migration appears in that document, and the handoff lists neither this file nor the check as owner-only or exempt. Without the section the check reports 3 failures. The section is delimited and append-only; if you prefer strict ownership, drop it with `git checkout` and add it during integration. When merging the other phases' sections, keep all of them.
- **D3. History shows state changes only.** The specification describes History beside assessments and conversations; those lists belong to B6 and B5. History links to Sessions. Recorded in the deferred register (B7-8).
- **D4. The recompute endpoint returns 503** when no evidence service is registered (before B6 is installed), instead of 200, because it cannot rebuild from nothing and must not pretend. Reads degrade to `stale: true`. This is tested.
- **D5. `ProgressWidget` is delivered but not placed** on the dashboard (the dashboard page is the integration owner's file).
- Otherwise none. Acceptance items verified: LS-01 to LS-20 (LS-01 to 08, 11 to 14 and 17 from the kit scenarios; LS-09, 10, 15, 16, 18, 19 and 20 as named tests), reproducibility (same hash), every row carries its policy version and evidence ids, explicit not-assessed in the reader and API, no forbidden words (tested in explanations, patterns and every B7 UI string), draft note, unchanged demonstration, isolation, no imports of another phase, `drizzle-kit generate` clean.

## 11. Contract Change Requests

**None.** `git diff c53fb40de1f26a1f586c2559bb11d6b8f1846966 HEAD -- src/contracts/learning src/server/ports src/server/events src/testing/learning src/server/phases/index.ts src/server/composition.ts` is empty. B7's own API contracts are in `src/contracts/learner-intelligence.ts` (B7-owned).

## 12. Verification: mutation checks

The security- and correctness-critical rules each have a deliberate-defect check: the code was broken in the stated way and the named suites had to fail. Run from a clean, committed tree (`git checkout` after each). **All 14 were caught.**

| # | Defect introduced | Result |
|---|---|---|
| M1 | Demonstrated requires S strictly above 0.80 | caught |
| M2 | Hysteresis removed (no hold at 0.70) | caught |
| M3 | Suspected gap needs only one sitting | caught |
| M4 | AI confidence floor ignored | caught |
| M5 | Excluded evidence counted | caught |
| M6 | Repeat decay removed | caught |
| M7 | Window of 9 instead of 8 | caught |
| M8 | Another learner's evidence rows not filtered out | caught |
| M9 | Repository reads states without the learner id | caught |
| M10 | Outbox event written outside the transaction | caught |
| M11 | Transition written when the state did not move | caught |
| M12 | "Nothing changed" check removed (always rewrite and emit) | caught |
| M13 | Reader omits concepts that have no row (not total) | caught |
| M14 | Policy-version change ignored by reconcile | caught |

**Honest history of the first run:** 4 mutations (M1, M9, M10, M12) survived and M8 did not apply, because the tests were too weak. I strengthened the tests, and one of the survivors exposed a **real defect**: my "unchanged" comparison used `JSON.stringify` on values that PostgreSQL's `jsonb` re-orders, so repeats silently rewrote rows (the outbox dedupe key had been hiding it). It is fixed with a key-sorted comparison and now has a test. A later run also showed that the mutation script's `git checkout` reverted an uncommitted fix; the final run was done from a committed tree.

## 13. Known limitations

- Thresholds are an uncalibrated draft (KI-60); tiny samples are statistically weak, which is why a concept needs at least 3 different questions.
- Unverified in this delivery: any real browser, keyboard or screen-reader use of the three screens (component tests only); any real AI model (none is connected, by design); B6's real evidence reader (only the mock; the conformance suite is ready for it); and behaviour under several server instances (see deferred B7-9).
- A concept confirmed after evidence exists gets its state at the next reconcile (the next read), not instantly.
- Evidence excluded after a state was Demonstrated can demote it (by design, with a `question_retired` transition).
- The demonstration screens' numbers will not match real ones (labelled).
- The temporary B7 smoke section run against the production server is not part of `scripts/e2e-server.sh`; the integration owner owns that script and should add the equivalent checks.

## 14. Integration instructions

Merge order: B6, B7, B9, B8.
1. **Migration:** keep `drizzle/0007_learner_intelligence.sql` as is; add its journal entry (section 5) in index order; regenerate `drizzle/meta/` if `drizzle-kit` demands it; confirm `npx drizzle-kit generate` prints no changes.
2. **Apply `docs/phases/B7_migrations_test.patch`** to `tests/server/db/migrations.test.ts`, or merge its three table names into the single combined list for all phases (alphabetical, as the test sorts).
3. **Wiring:** nothing to edit. `src/server/phases/index.ts` already calls `createB7Runtime` and registers the `learnerState` port and the `b7` consumer.
4. **Dashboard:** place `components/recallmap/progress/ProgressWidget.tsx` (props `subjectId`, optional `subjectName`) on `app/dashboard/page.tsx` for signed-in learners only. It renders nothing while loading, on error, or when the subject has no confirmed concepts.
5. **Navigation:** Progress, Gaps and History already exist in `lib/recallmap/nav.ts`; no change is needed.
6. **Conformance:** run `describeEvidenceReaderConformance` against B6's real reader (a small test file in B7's directory or the integration test), and re-run the "engine conformance" block of `tests/server/db/learner-intelligence.test.ts` with the real provider in place of `SwapEvidence`. Investigate any difference by asking which side violates `assessmentEvidenceSchema`.
7. **Ports:** `PortRegistry.describe()` in the running app must show `learnerState: real`.
8. **Policy activation:** if the owner activates a version other than the draft, nothing else is required: the next read reconciles each learner (concepts whose stored policy version differs are recomputed with reason `policy_recompute`). To force it, `POST /api/v1/subjects/{id}/learner-state/recompute` as that learner.
9. **Path collision to resolve:** `app/api/v1/subjects/[id]/review/route.ts` already exists in the baseline (B4's bulk concept review `POST`), and B9's plan reserves the route directory `subjects/[id]/review/`. This is not B7's file, but the owner should decide where B9's review-session routes go before merging B9.
10. **Real-server tests:** add B7 checks to `scripts/e2e-server.sh` (the temporary smoke covered: 401 without a session on all five routes, uncached responses, draft policy shown, stale flag, empty history, 400 for a bad cursor or an unknown query field, CSRF on recompute, recompute taking no body, learner B getting 404 on every route, and the three pages rendering).
11. **Docs:** merge this phase's section 7f of `docs/handoff/CURRENT_PROJECT_STATE.md` and its block in `docs/engineering/DEFERRED_ENGINEERING.md` (renumber the B7-n rows); decision and issue entries are the owner's. If B7's findings need new issue ids: the draft thresholds (KI-60 exists), the 500-row cap, and single-instance serialisation.
12. **Risks to check** (integration handoff section 21): event timing against session rows (B9); mock behaviours the real provider may not share (ordering, exclusion, `seq` gaps: the conformance suite checks them); the draft thresholds shifting B8 and B9 behaviour when activated.

## 15. How to restore and run

```powershell
Expand-Archive .\RecallMap_2026-12-07_B7_LearnerIntelligence.zip -DestinationPath .
cd .\RecallMap
npm ci                                  # Node 24
$env:TEST_DATABASE_URL = "postgres://user:pw@localhost:5432/recallmap_test"   # PostgreSQL 16, a database whose name contains "test"
npm run validate; npm run test:db
npx vitest run tests/server/learner-intelligence tests/learner-intelligence-ui.test.tsx
```
`npm run check:docs` needs a Git checkout: run it in a clone of the bundle. Expect one failing database test (the table list) until `docs/phases/B7_migrations_test.patch` is applied.

## 16. Verification of the delivery

Recorded in the package manifest (`MANIFEST.txt`, and the companion manifest file next to the package): commit, counts, hashes, and the results of extracting the ZIP, cloning the bundle, comparing both byte for byte, scanning for secrets, and applying the patch series onto the untouched baseline. No secret, `.env` file, learner data or `node_modules` is included. Nothing was pushed and no external service was contacted.
