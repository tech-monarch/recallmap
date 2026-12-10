# Integration Owner Handoff: B6 Assessment Engine

For the integration owner who merges B6, B7, B8 and B9 (read `docs/architecture/b6-b9/INTEGRATION_OWNER_HANDOFF.md` first; this file adds what B6 found). Full detail of decisions and deviations: `docs/phases/B6_DELIVERY.md`. B6 merges **first**.

## 1. What B6 provides

- Migration `drizzle/0006_assessment.sql` and the schema file `src/server/db/schema/assessment.ts` (8 tables, 3 hand-written triggers).
- `createB6Runtime` in `src/server/phases/b6.ts`: HTTP handlers (12 routes), one material removal hook, and two ports: `evidence` (`EvidenceReader`) and `assessmentComposer` (`AssessmentComposer`). No event consumers.
- Events emitted: `evidence.recorded` (one per submitted attempt that wrote evidence) and `evidence.exclusion_changed` (one per flag that excluded evidence). Both through the transactional outbox, in the producing transaction.
- Screens `/dashboard/practice` and `/dashboard/practice/attempt/{id}`, one sidebar entry, and the dashboard widget `components/recallmap/practice/ContinuePractice.tsx` (prop `subjectId`).
- Contract version: **1.0.0, unchanged** (one clarification, section 4).

## 2. Conflicts to expect, and how to resolve them

| # | Conflict | Resolution |
|---|---|---|
| 1 | **B9's `GET /subjects/{id}/review` against the existing `app/api/v1/subjects/[id]/review/route.ts`** (baseline B4 bulk review, exports `POST` only) | Add B9's `GET` export to that file (delegating to B9's handler), keeping the `POST`; or move B9's overview to another path and update B9's page client. Never replace the file. Run `tests/server/db/graph-review.test.ts` afterwards. |
| 2 | **`docs/handoff/CURRENT_PROJECT_STATE.md`** is edited by every phase (`check:docs` requires routes, tables and migrations in it) | B6's additions are separate blocks: section 7f, twelve route rows in section 9, `0006_assessment` in the section 4 migration list, one row in section 15, one line in section 7e. Keep all phases' blocks; do not take either side wholesale. Then `npm run check:docs`. |
| 3 | Same for `docs/handoff/TESTING_AND_VERIFICATION.md`, `docs/CHANGELOG.md`, `docs/milestones/CURRENT_STATUS.md`, `docs/API_CONTRACTS.md`, `docs/KNOWN_ISSUES.md`, `docs/engineering/DEFERRED_ENGINEERING.md` | Append-style blocks; merge by keeping all. B6 uses phase-local ids `KI-B6-n` and `B6-n`; assign fresh global numbers (the project rule is never to reuse an id). Replace the "see section" cross-references if you renumber. |
| 4 | `lib/recallmap/nav.ts` and the pinned list in `tests/recallmap-foundation.test.ts` (`lists the sidebar sections`) | B6 inserted `Practice` after `Study Sessions`. B7 and B9 add their own entries to the same list and the same assertion; merge into one list and decide the order once. |
| 5 | `tests/server/db/migrations.test.ts` expected table list | B6 added its eight tables to the alphabetical list. Merge with the others' tables. |
| 6 | `drizzle/meta/_journal.json` | Union by index (`0006` is B6's). B6's `0006_snapshot.json` is included. |
| 7 | `src/testing/learning/mocks.ts`, `tests/learning-kit/kit.test.ts`, `src/server/ports/ports.ts` | B6 changed these (CCR-B6-1, section 4). B7, B8 and B9 were told these files are frozen, so they should not have touched them: if their diff of these files is non-empty, handle it as in the master handoff section 5. |
| 8 | `scripts/e2e-server.sh` | B6's section sits before the "AI gate on the real server" block and adds three checks after the first material deletion. Other phases add their own sections: keep all; every section must leave the learner and subject variables (`CKA`, `CKB`, `KSID`) intact. |

Order after B6: B7, B9, B8 as the master plan says. After **each** merge run typecheck, lint, cycles, unit tests, database tests.

## 3. Things to verify after all four are merged

1. `PortRegistry.describe()` shows `evidence` and `assessmentComposer` as `real` (and the other three ports real).
2. `tests/server/assessment/evidence-conformance.test.ts` passes (the B7 and B9 mocks versus the real providers on identical data). It needs `TEST_DATABASE_URL`.
3. `drizzle-kit generate` reports **no schema changes**. If it generates something, it is not a B6 defect unless it touches an `assessment_*` table; the three trigger blocks in `0006_assessment.sql` are hand-written and must survive.
4. Event path and reconcile: submit an attempt and confirm B7's consumer receives `evidence.recorded`; delete the delivery rows and confirm B7's reconcile recovers the same states. B6 cannot test this (it has no consumer). The `seq` order is commit order per learner and subject, so B7's cursor cannot skip a row.
5. A B9 review session: composing through the port creates a `retention_check` assessment; B9's redirect target `/dashboard/practice/attempt/{attemptId}` exists. A failed compose throws `validation_failed` (`details.reason` `concept_not_confirmed` or `no_validated_questions`) and stores nothing; B9 must store no session in that case.
6. Learner isolation of every B6 route with a second learner (B6's own test does this for all twelve; extend your route-walking test to include the new directories).
7. After the integrated run, no fixture uuid (`00000000-0000-4000-8000-...`) exists in any table (B6's tests use the real sample subject, not fixtures; the unit tests use fixture ids only in memory).
8. Evidence provenance: every `assessment_evidence` row has a graded answer, `source_grounded = true`, `origin = rule_based` (until an AI provider is approved), and deleting a material leaves the evidence and erases the quotes.

## 4. The one contract clarification (CCR-B6-1)

The master plan and the B6 specification say that when nothing at all can be asked, compose fails; the kit's mock returned `questionCount: 0` instead. B6 made the mock fail the same way and wrote the failure into the port's comment (no change of shape, so no version bump). It also ordered the mock's `countsBySubject` by concept id like the real reader (the contract does not specify an order; consumers must not rely on one). Both are guarded by the conformance test. If you object, revert `src/testing/learning/mocks.ts` and `tests/learning-kit/kit.test.ts` hunks together with the conformance test's composer case, and make B9 handle both behaviours.

## 5. Product decisions (defaults B6 implemented; do not change silently)

PD-2 (evidence survives deletion of its source), PD-3 (only source-grounded questions yield evidence), PD-4 (skipped answers are not evidence), PD-6 (rule-based generation on the learner's own material), DR-18 (no AI provider: none used). Where each lives and what changing it would require: `docs/phases/B6_DELIVERY.md` section 6.

## 6. Behaviours that may surprise another phase

- Evidence is recorded under the concept id **as the question recorded it**. After a merge the old evidence keeps the old id; new questions for the survivor record the survivor's id. Resolve through `ConfirmedGraphReader.resolveConcepts` (B7's recompute does).
- Flagged-question evidence is **excluded, never deleted**; the reader hides it by default (`includeExcluded` shows it). A B7 recompute after `evidence.exclusion_changed` must therefore re-read without it.
- The database refuses to update evidence (except one exclusion) and to delete it directly. A phase that needs to clean test data must delete the subject (or truncate in tests), not the rows.
- Compose can generate questions as a side effect (it fills a concept that has fewer than three), under a per-learner-and-subject advisory lock, so a review session start may take a moment on a new subject.
- A question is not offered if its source quote left the material, and an answered question whose quote left between compose and submit is ungradable (counts neither way).
- `retention_check` assessments cannot be created through the HTTP endpoint.

## 7. How to re-run B6's checks

```text
npm ci
$env:TEST_DATABASE_URL = "postgres://user:pw@localhost:5432/recallmap_test"   # database name must contain "test"
npm run validate            # typecheck, lint, cycles, unit tests (includes the DB-backed conformance test when the variable is set)
npm run test:db             # includes tests/server/db/assessment.test.ts
npm run build; bash scripts/e2e-server.sh     # real-server checks, B6 section "B6 assessment engine"
npm run check:docs          # in a Git checkout
node tests/server/assessment/mutation-checks.mjs "<part of a mutation name>"   # one at a time or in small batches; then: git checkout -- src; git status
```

The mutation script refuses to run when `src/` has uncommitted changes and restores each file after its run, but a process killed by the environment can leave a mutation behind. This happened twice during B6 (once committed by mistake and repaired); always check `git status` afterwards.

## 8. Not verified by B6

A real browser (keyboard, screen reader, phone); a real AI model or provider; B7, B8 and B9 running against the real B6 ports; load and performance; question quality on real study material beyond the 22-concept synthetic sample; production database and Google sign-in.
