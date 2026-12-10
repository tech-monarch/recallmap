# Integration Report

Integration owner: the landing-page AI, who became sole integration owner for the whole application on 2026-12-08. Branch `integrated-application`, baseline `c53fb40de1f26a1f586c2559bb11d6b8f1846966` (`b5.5`, tag `baseline-b5.5-r1`). Read `INPUT_INVENTORY_AND_AUDIT.md` first, then `VERIFICATION_REPORT.md`: **this integration is source-complete but only partly verified, because the environment had no registry access, no PostgreSQL and no Next.js.**

## 1. Merge log (first-parent history)

| Commit | Subject |
|---|---|
| `cdf2efa` | Landing: reconcile with integrated B6-B9 (new 'Built · in testing' status, corrected copy, updated test) |
| `9e3b818` | Integration: drop an E2E assertion that could fail legitimately (earlier B6 block already creates evidence) |
| `59bd916` | Integration: real-server E2E section for shared routes, B7/B8/B9 endpoints, isolation, pages and landing entry points (unexecuted) |
| `ac262ec` | Integration: B8/B9 sections in project state (check:docs passes), B7 conformance against B6's real reader, integrated learning-cycle DB test (both unexecuted) |
| `5b07c32` | Integration: wire nav (Review, Next Steps), B8 Next Steps page, B9 GET /subjects/{id}/review beside the baseline POST, signed-in dashboard widgets, central migrations test table list (44 tables) |
| `d3f045a` | Integrate landing page Phase A (landing-page @ 5128a4f) |
| `c57f9cb` | Integrate B8 Recommendations (b8-recommendations @ 1927cb6) |
| `456a8b0` | Integrate B9 Retention (b9-retention @ cb13119) |
| `f3267bd` | Integrate B7 Learner Intelligence (b7-learner-intelligence @ d98847d) |
| `b636098` | Integrate B6 Assessment (b6-assessment @ 10fc2d9) into integrated-application |

Each phase was merged with `git merge --no-ff` from its own bundle, so every phase's commits and authorship remain in the graph. Merge order B6, B7, B9, B8, Landing, as mandated. No concrete incompatibility required a different order.

## 2. Conflicts and how each was resolved

| # | File | Cause | Resolution |
|---|---|---|---|
| 1 | `drizzle/meta/_journal.json` (B7, B9, B8) | Each phase was built alone, so each numbered its entry `"idx": 6` | Rebuilt from the baseline's six entries plus the present migrations in file order: `idx` 6 to 9 for `0006_assessment`, `0007_learner_intelligence`, `0008_recommendations`, `0009_retention`. Done by a script (`fixjournal.py`) so the result is reproducible |
| 2 | same file, **a defect not a conflict** | B8 and B9 hand-wrote `"when": 1796450000000` (identical, and **earlier** than B6's 1796571831803 and B7's 1796572007483). Drizzle applies a migration only if its `when` is newer than the last applied one, so on any database that had already run 0006 or 0007, **0008 and 0009 would have been skipped silently**. A fresh database would have been fine, which is why no phase noticed | `when` made strictly increasing: 0006 `1796571831803`, 0007 `1796572007483`, 0008 `1796572100000`, 0009 `1796572200000`. SQL files and tags unchanged. A strict-monotonic assertion is in the script |
| 3 | `docs/engineering/DEFERRED_ENGINEERING.md` (all four phases and Landing) | Every package appended to the end | Union of all blocks, in merge order. Ids are phase-prefixed (`B6-1` ... `B9-10`, `L1` ... `L4`) so none collided. Integration deferrals added as `INT-1` ... |
| 4 | `docs/handoff/CURRENT_PROJECT_STATE.md` (B6, B7) | Both added a section `7f` | Union; B7's heading renumbered `7g`. B8 and B9 had added **no** section at all, which `check:docs` flagged (12 routes, 5 tables, 2 migrations undocumented); I wrote `7h` and `7i` from their delivery notes and checked the status vocabularies against the SQL constraints (two corrections made) |
| 5 | `docs/KNOWN_ISSUES.md`, `docs/CHANGELOG.md` (Landing) | Appended after the phases' rows | Union. For the table, a naive union inserted a blank line that **split the Markdown table in two**; found by a continuity check and fixed |

No source file (`.ts`, `.tsx`, `.sql`) conflicted. Overlaps were confined to documentation and the journal, as the architecture predicts.

## 3. Central integration edits (the integration-owner files)

| File | Change |
|---|---|
| `lib/recallmap/nav.ts` | Added **Review** (`/dashboard/review`) and **Next Steps** (`/dashboard/recommendations`), both under "More" on mobile. B6 had already added Practice |
| `app/api/v1/subjects/[id]/review/route.ts` | **B6/B9 collision.** The existing file is the baseline B4 bulk-review `POST`; B9's retention overview needs `GET` at the same path. Added `export const GET` (same handler as the sibling `/review/overview`); the `POST` line is unchanged. (The assignment attributes the POST to B6; it is actually baseline B4 code. Either way it is preserved) |
| `app/dashboard/recommendations/page.tsx`, `components/recallmap/recommendations/RecommendationsHome.tsx` | **New.** B8 delivered `RecommendationsPanel` with no page. The page adds only subject selection and the signed-out and empty states, in the same pattern as B9's Review page. All content comes from B8's endpoints. The route is **not** added to the frozen `ROUTES` contract (left untouched) |
| `app/dashboard/page.tsx` | Mounted `ProgressWidget` (B7), `NextStepWidget` (B8), `ReviewDueWidget` (B9) and `ContinuePractice` (B6) for signed-in learners. **Also removed the demo-derived blocks for signed-in learners**: the dashboard computed its tiles, ring, "needs attention" and per-subject progress from `EMPTY_LEARNER_DATA`, so a signed-in learner with real answers would have seen "None scored yet" and "No suspected gaps" beside the real widgets. Those blocks now render only in the signed-out demo. See limitation INT-2 |
| `tests/server/db/migrations.test.ts` | Expected table list extended centrally to all **44** tables (36 + 8): B7's patch (3 tables) was not enough on its own. The 16 new tables were derived from the migration SQL and cross-checked against the ownership registry |
| `tests/server/db/evidence-reader-b7-conformance.test.ts` | **New, not executed.** Runs B7's `describeEvidenceReaderConformance` against B6's real `AssessmentEvidenceReader` (section 6.8) |
| `tests/server/db/integration-learning-cycle.test.ts` | **New, not executed.** One learner through B6 → evidence → B7 → B8 → B9, then a second learner probing the first's ids |
| `scripts/e2e-server.sh` | New section for the shared review route, every B7/B8/B9 endpoint (401, owner 200, other learner 404), all pages, and the landing entry points. **Not executed** |
| `docs/` | Audit, this report, decisions register, verification report, runbook, claims register, state sections 7h and 7i, changelog, issues, deferrals |

Not touched: `src/contracts/learning/`, `src/server/ports/`, `src/server/events/`, `src/testing/learning/`, `src/server/phases/index.ts`, `composition.ts`, every phase's own code and migrations (except the two journal `when` values), `package.json`, the lockfile and `proxy.ts`. No dependency was added.

## 3a. Contract change requests reviewed

The integration handoff (section 5) requires any change to the frozen areas to be a reviewed Contract Change Request. Diffing the frozen areas (`src/contracts/learning`, `src/server/ports`, `src/server/events`, `src/testing/learning`, `src/server/phases/index.ts`, `src/server/composition.ts`) against the baseline, for each phase branch:

| Phase | Frozen-area changes |
|---|---|
| B6 | **`src/server/ports/ports.ts`** (comment only) and **`src/testing/learning/mocks.ts`**: CCR-B6-1, documented in `docs/phases/B6_DELIVERY.md` (D12) |
| B7, B8, B9 | none (empty diff) |

**CCR-B6-1, accepted.** (1) `MockAssessmentComposer` used to return an empty assessment when nothing could be asked; the specification, the master plan and B6's real composer fail instead. The mock now throws `AppError validation_failed` with `details.reason` (`concept_not_confirmed` or `no_validated_questions`) and `details.skipped`, and stores nothing. This is exactly the behaviour the integration assignment (section 6.9) requires to be preserved: **a 400 with the appropriate reason, and B9 treats a failed composition as no session stored.** (2) The mock's `countsBySubject` is ordered by concept id so it matches the real reader. No contract **shape** changed, so `LEARNING_CONTRACT_VERSION` correctly stays `1.0.0`. B9 was built against the older mock; its 45 pure-logic tests (including the composition-failure path) pass against the updated mock in the integrated tree. The behaviour against the real composer and database is unverified here.

## 4. Landing page integration

Merged from `landing-page @ 5128a4f`. `/` is the public page and is a static server component; only `LandingNav` is a client component. Existing sign-in and application routes are unchanged. Signed-in visitors who follow a landing CTA reach `/auth/login`, which already redirects an existing session to `/dashboard`; `/` itself is deliberately left public for everyone (no redirect), so the landing page can still be read when signed in. Metadata: absolute title, description, Open Graph and Twitter text; **no Open Graph image and no `metadataBase`** (none exists and none was invented).

**Reconciled with the integrated product.** The Phase A page called assessment, evidence, recommendations and retention "In development" and said retention was "not built yet". After the merge that is no longer true, but nothing has been observed running either, so neither "In development" (understates) nor "In the app today" (overclaims) is honest. A fifth status was added, **"Built · in testing"** (built into the app, not yet verified end to end), applied to those five capabilities. The only "In development" feature left is AI-assisted explanations (no provider is approved). Copy now says what is true: questions are built by rule from the learner's own passages with no AI model; skipping is never counted against the learner; recommendations are fixed rules with stated reasons; the rules that turn answers into states, and the review intervals, are **draft settings that have not been approved**. The claims register (`docs/landing/CLAIMS_REGISTER.md`) is rewritten accordingly. The landing test was updated to assert the new truth model.

## 5. What the integration did not do

It did not apply any migration to PostgreSQL, run `drizzle-kit generate`, typecheck against real types, lint, run vitest, run any database or component test, run the real-server E2E, build, or open the real application in a browser. Section 4 of `VERIFICATION_REPORT.md` lists exactly what was run instead and what each substitute can and cannot show.

## 6. Risks to look at first when the checks can run

1. **B8 and B9 have never been executed against a database or compiled by their own project.** Their hand-written migrations and 48 DB tests are the likeliest source of first failures.
2. Drizzle metadata: `drizzle/meta/0007_snapshot.json` predates B6's tables in its lineage and **no snapshots exist for 0008 or 0009**. Runtime migration does not read snapshots, but `drizzle-kit generate` will likely propose a migration. See INT-1.
3. The two new DB tests and the E2E section were written without being run; expect small fixes.
4. The dashboard edit is one of the largest hand edits in the integration and is syntax-checked only.
5. Draft policies change user-visible behaviour (PD-1, PD-5, PD-7, PD-8): see `PRODUCT_DECISIONS.md`.
