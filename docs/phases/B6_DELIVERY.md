# B6 Assessment Engine: Delivery Notes

Branch `b6-assessment`, on top of the B5.5 r1 baseline (commit `c53fb40de1f26a1f586c2559bb11d6b8f1846966`, verified against the supplied bundle, ZIP and checksums). Contract version implemented: **1.0.0 (unchanged)**. Specification: `docs/architecture/b6-b9/B6_ASSESSMENT_ENGINE_SPEC.md`.

## 0. Read these first (the three things most likely to bite the integration)

1. **B9's review route collides with a baseline file.** `app/api/v1/subjects/[id]/review/route.ts` already exists and exports only `POST` (B4 graph bulk review: accept or reject many proposals). B9's specification puts `GET /subjects/{id}/review` (overview), `GET .../review/schedule` and `POST .../review/sessions` under the same prefix. B6 does not touch the file. The integration owner chooses one of two safe options: (a) add a `GET` export to that file that delegates to B9's handler (the two verbs do not clash), or (b) move B9's overview to `GET /subjects/{id}/review/overview` and update B9's page client. Option (a) keeps B9's specification as written. Do not replace the file wholesale: the existing `POST` is baseline behaviour with its own tests.
2. **Every phase must edit `docs/handoff/CURRENT_PROJECT_STATE.md`.** `npm run check:docs` fails unless every route file, database table and migration is named in it. The integration handoff lists only three expected overlapping files; that list is incomplete (corrected in `INTEGRATION_OWNER_HANDOFF.md` section 7). B6's additions are one clearly delimited section (7f), twelve rows in section 9, one migration name in section 4 and one row in section 15. Expect textual conflicts with B7, B8 and B9 in that file and in `docs/handoff/TESTING_AND_VERIFICATION.md`, `docs/CHANGELOG.md`, `docs/milestones/CURRENT_STATUS.md`, `docs/API_CONTRACTS.md`, and the pinned sidebar list in `tests/recallmap-foundation.test.ts`. Keep every phase's block; re-run `check:docs`.
3. **The kit's mock composer changed (CCR-B6-1).** `MockAssessmentComposer` used to return an empty result when nothing could be asked; the specification, the master plan and the real composer fail with `validation_failed`. The mock now fails identically, and the `AssessmentComposer` port comment says so. B9 must treat a failed compose as "no session stored". If B9's agent coded against the old mock, one of its tests may have relied on `questionCount: 0`; the fix belongs in B9.

## 1. What was built

| Area | Where | Notes |
|---|---|---|
| Schema, migration | `src/server/db/schema/assessment.ts`, `drizzle/0006_assessment.sql` | 8 tables; 3 hand-written triggers (section 4) |
| Pure engine | `src/server/modules/assessment/` `text.ts`, `question-types.ts`, `graders.ts`, `validate.ts`, `generator.ts`, `rule-based-generator.ts` | no I/O, no AI, deterministic |
| Not-wired AI | `ai-generator.ts`, `rubric-grader.ts` | built, tested with a fake provider, imported by nothing in the runtime |
| Persistence | `repository.ts` | every function takes the learner id |
| Services | `question-service.ts`, `assessment-service.ts`, `concepts.ts` | generation, bank, flagging, coverage, compose, attempts, answers, submit, abandon, history |
| Ports provided | `evidence-reader.ts` (`evidence`), `composer.ts` (`assessmentComposer`) | registered by `createB6Runtime` |
| Deletion hook | `material-hooks.ts` | runs inside the material deletion transaction |
| HTTP | `src/server/http/assessment-handlers.ts`, 12 route files, `src/contracts/assessment.ts` | strict request bodies |
| Phase seam | `src/server/phases/b6.ts` | the only wiring file edited |
| UI | `components/recallmap/practice/` (`PracticeHome`, `AttemptRunner`, `AttemptPage`, `ContinuePractice`), `app/dashboard/practice/page.tsx`, `app/dashboard/practice/attempt/[id]/page.tsx`, `lib/recallmap/assessment-api.ts` | one nav line (Practice) |
| Tests | `tests/server/assessment/`, `tests/server/db/assessment.test.ts`, `tests/assessment-ui.test.tsx`, the B6 section of `scripts/e2e-server.sh` | numbers in section 8 |

How a question is made: the learner's own verified sentence (graph evidence, re-checked against the material text) with one term masked (cloze multiple choice, cloze short answer) or a true or false statement (true as written, or false by swapping in an unconnected concept's name). Nothing is invented; the statement on the Practice screen says the questions are built by rule and are not written by AI.

## 2. Event and port behaviour (what B7 and B9 can rely on)

- `evidence.recorded` is emitted once per submitted attempt that wrote at least one evidence row (dedupe key `attempt:<attemptId>`), in the same transaction. Payload: `attemptId`, `assessmentId`, `assessmentKind`, `evidenceIds`, `conceptIds`, `maxSeq`. A skipped-only or fully ungradable attempt emits nothing.
- `evidence.exclusion_changed` is emitted when flagging excludes at least one evidence row (dedupe key `flag:<questionId>`).
- Evidence order: for one learner and one subject, `seq` order equals commit order (a per-learner-and-subject advisory lock is held from before the first evidence insert until commit). A consumer reading "seq greater than my cursor" cannot skip a late-committing row. B7 should still reconcile by pulling, as its specification says.
- `EvidenceReader` filters every query by learner and subject and hides excluded evidence unless asked. It returns evidence under the concept id as recorded; a merged concept's old evidence keeps the old id, so a consumer resolves ids through `ConfirmedGraphReader.resolveConcepts`.
- `AssessmentComposer.compose` fails with `AppError validation_failed` and `details { reason, skipped }` (`reason` is `concept_not_confirmed` when no requested concept is confirmed, otherwise `no_validated_questions`) when nothing can be asked, and stores nothing. Otherwise it returns and lists skipped concepts. Kind `retention_check` is allowed through the port only; the HTTP endpoint refuses it.
- A B9 session redirect target exists: `/dashboard/practice/attempt/{attemptId}`.

## 3. HTTP status and error contract (resolved)

The master plan said `no_validated_questions` is HTTP 422. The frozen error table (`src/contracts/errors.ts`) maps `validation_failed` to 400 and has no 422 for it, and the B6 specification says `validation_failed` plus a reason. **The code is authoritative: 400 with `details.reason`.** The master plan is corrected (section 12 and the table in section 22). Other statuses: 404 for an unknown or foreign id (identical), 409 for `attempt_already_in_progress` (with `details.attemptId`), `attempt_not_in_progress` and `question_retired`, 400 `invalid_response` and `assessment_too_large`, 401 signed out, 403 CSRF.

## 4. Database guarantees (tested with raw SQL, no application code)

- `assessment_question_versions`: immutable; the only change is `live` to `scrubbed` with all content cleared (a check constraint refuses a scrubbed row that still holds text).
- `assessment_evidence`: immutable; the only change is setting an exclusion once (never changed, never cleared); a direct `DELETE` is refused (only a subject or account cascade removes evidence, detected by trigger depth).
- A source of a deleted material keeps no quote, offsets or ids (check constraint).
- Evidence cannot exist for an ungrounded question (`source_grounded = true` check), an observation must agree with its score, deterministic grading has confidence 1, one evidence row per answer, one open attempt per assessment.
- Every table has `user_id` and `subject_id` with the composite owner key to `subjects`; children also reference their parent by `(id, user_id)`.

## 5. Deviations from the specification, each reviewed

| # | Deviation | Verdict and reason |
|---|---|---|
| D1 | `ON DELETE CASCADE` on foreign keys between B6 tables (spec: "no cascade needed" for some) | **Retained.** PostgreSQL checks `NO ACTION` per nested cascade statement; several cascade paths from `subjects` can raise a spurious violation. Questions are never deleted by the application, so behaviour is unchanged. Subject and account deletion are tested. |
| D2 | `assessment_questions.flag_reason` column (not in the spec's column list) | **Retained.** `FlagQuestionRequest.reason` had nowhere to be stored. Nullable, B6-owned table. |
| D3 | Multiple-choice options may carry an internal `conceptId` | **Retained.** It is the only way to fill the contract field `chosenConceptId`. Never sent to the learner (checked on raw responses). |
| D4 | `existing` count in the generate response | **Retained.** Otherwise a repeat run reports every question as rejected. Additive. |
| D5 | Sources are re-verified at submit as well as at compose | **Retained.** PD-3 says evidence only from grounded questions; compose-time checking alone leaves a window. A lost quote makes the answer ungradable, never incorrect. |
| D6 | In open attempts a question retired as `source_changed` is ungradable (spec text lists only `quality_flag`, `invalid`, scrubbed) | **Retained**, same reason as D5. `superseded` and `concept_removed` stay gradable. |
| D7 | `RubricGrader` is in `rubric-grader.ts`, not `graders.ts` | **Retained.** The AI-gate structural test needs the wired grader's file to import nothing from `providers/`. |
| D8 | Direct delete of evidence is refused by trigger | **Retained.** Beyond the spec; cheap, tested, and matches "no delete path except subject cascade". It means ad-hoc cleanup SQL must disable the trigger or delete the subject. |
| D9 | AI generator limited to multiple choice and short answer | **Retained.** A true or false answer has no answer text to verify against the quote. Not wired anyway. |
| D10 | Distractors that already appear in the sentence are excluded from multiple choice (spec states this only for true or false) | **Retained.** A distractor visible in the stem is a giveaway. |
| D11 | One baseline test edited: the pinned sidebar list in `tests/recallmap-foundation.test.ts` | **Required**, the spec allows exactly one nav line and the test pins the list. B7 and B9 will touch the same assertion. |
| D12 | Kit mock behaviour changed (CCR-B6-1): composer fails when nothing can be asked; `countsBySubject` ordered by concept id | **Retained, documented.** Section 0 item 3. No contract shape changed, so the version stays 1.0.0. The conformance test fails if either is reverted. |
| D13 | Page route: first built as `?attempt=<id>`, **corrected** to the spec's `/dashboard/practice/attempt/{id}` | **Corrected before delivery.** B9 redirects to that URL. |
| D14 | Practice hub query parameters `subject`, `concepts` (comma list), `kind` preselect the form | **Retained**, additive (the deep link B8 may use). |

Nothing was dropped silently: every point where the specification and the code disagreed is in this table or in section 3.

## 6. Assumptions and product decisions this work depends on

All are marked **BLOCKED - PRODUCT DECISION REQUIRED** in the master plan; B6 implemented the stated default in one place each.

| Decision | Default implemented | Where | If the owner chooses differently |
|---|---|---|---|
| PD-2 evidence survives deletion of its source | Evidence kept; quotes and question text erased | `repository.ts` `eraseMaterial` (it never touches evidence) | Deleting evidence would also need a B7 recompute event; not implemented. |
| PD-3 only source-grounded questions yield evidence | Enforced at compose, at submit and by a database check | `assessment-service.ts`, schema check | Allowing practice-only questions needs a column and a B7 rule. |
| PD-4 skipped answers are not evidence | A skipped or blank answer writes nothing and counts neither way | `graders.ts` `skipped` | Treating skipped as incorrect would contradict "not assessed is never a weakness". |
| PD-6 rule-based generation on the learner's own material | The only wired generator | `phases/b6.ts` | Wiring the AI generator needs DR-18 (provider) first. |
| DR-18 AI provider | None approved; none used | structural tests | n/a |
| PD-1, PD-5, PD-7, PD-8 | Not B6's (states, retention eligibility, review ladder, recommendation limits) | | |

Other assumptions: question text is the learner's own (copyright of the learner's material is not B6's concern); `retention_check` assessments are created only through the port; size default 8, maximum 20; generation default 3 questions per concept, maximum 6.

## 7. Integration-owner instructions (summary; full detail in `docs/phases/INTEGRATION_OWNER_HANDOFF_B6.md`)

1. Merge B6 first. The migration is `drizzle/0006_assessment.sql` (additive; the file holds three hand-written trigger blocks that `drizzle-kit generate` does not know about: do not regenerate it). `drizzle-kit generate` reports no changes against the committed snapshot.
2. Files B6 changed outside its own paths (all expected, listed in the integration handoff): `lib/recallmap/nav.ts` (one line), `tests/recallmap-foundation.test.ts` (sidebar list), `tests/server/db/migrations.test.ts` (table list), `src/testing/learning/mocks.ts` and `tests/learning-kit/kit.test.ts` (CCR-B6-1), `src/server/ports/ports.ts` (comment only), `scripts/e2e-server.sh` (B6 section), the documents named in section 0 item 2, and the master plan and owner handoff (corrections).
3. `src/server/phases/index.ts` and `src/server/composition.ts` are untouched: `createB6Runtime` already plugs into the seam.
4. Dashboard: place `ContinuePractice` (props: `subjectId`) once, for signed-in learners. It renders nothing when there is nothing to continue.
5. After merging B7 and B9, run `tests/server/assessment/evidence-conformance.test.ts` (mock versus real) and expect `PortRegistry.describe()` to show `evidence` and `assessmentComposer` as `real`.
6. Mutation checks: `tests/server/assessment/mutation-checks.mjs` (run in batches, never with uncommitted changes in `src/`; it restores files itself but a hard-killed run can leave a mutation behind, so always run `git checkout -- src` afterwards and check `git status`).

## 8. Verification (all from the final commit)

Environment: Node 24.23.0, PostgreSQL 16.15, a fresh database per suite.

| Check | Baseline (c53fb40) | B6 final |
|---|---|---|
| Typecheck | clean | clean |
| Lint | 0 errors, 1 warning | 0 errors, 1 warning (the same one) |
| Import cycles | none (134 files) | none (151 files) |
| Unit and component tests (`npm test`) | 426 in 31 files | **493 in 37 files** |
| Database tests (`npm run test:db`) | 249 in 12 files | **311 in 13 files** (62 are `tests/server/db/assessment.test.ts`) |
| Real-server end-to-end on the production build (`scripts/e2e-server.sh`) | 200 | **243** (43 are B6) |
| `npm run check:docs` | passes | passes |
| Mutation checks | n/a | 20 of 20 caught |

B6's unit-side files: text and grading (16), validation and generation (22), the AI gate (7), `spreadByConcept` (4), the mock-versus-real conformance test (2, needs the database), 16 component tests (67 new unit and component tests in all). The kit test file `tests/learning-kit/kit.test.ts` gained assertions inside its existing composer test, not new tests.

Two defects were found by the final verification itself and fixed before delivery: (1) the step that keeps two questions about one concept apart was a one-shot swap and failed about one run in three (a database test caught it); it is replaced by `spreadByConcept` with a property test over 2000 shapes; (2) the end-to-end script assumed the first question was multiple choice or true or false, so it failed when composition put a short-answer question first; it now answers any format, and was run twice with the same result. Every figure above is from the final code; the end-to-end figure is from the final script and the final source (the commits after it change documents only).

Mutation checks (20 mutations of product rules, each must make a suite fail): **20 caught, 0 missed.** Honest history: a first run reported one missed mutation, which exposed a real hole in a test (the in-progress "no answer key" check scanned a zod-parsed response, and zod silently removes unknown fields, so a leaked `isCorrect` was invisible); the test now scans the raw response and the mutation is caught. One isolation mutation (removing the learner filter from `attemptById` alone) is an **equivalent mutant**: the next call re-filters, so the endpoint still answers 404; the mutation now removes both layers and is caught. Twice a timed-out mutation run left a mutation in the source; the first was committed by mistake (checkpoint 9) and repaired in the next commit, verified byte-identical to the verified code; the script now refuses to start on a dirty tree and restores files on signals.

## 9. Not verified

- **No real browser.** The UI is covered by component tests and by HTTP-level page checks (the pages render and are guarded); it has not been seen or used in a browser, and no accessibility audit was run.
- **No real AI model and no provider.** The AI generator and rubric grader were tested only against the fake provider and are not wired.
- Behaviour with B7, B8 or B9 present: only the mocks and the conformance test were used. Event delivery to real consumers is untested (B6 has none; with none registered no delivery rows are created).
- Performance and load. Concurrency was tested for double submit, concurrent generation and evidence ordering, at small scale only.
- Question quality on real learner material beyond the 22-concept sample (rule-based questions are modest by design; learners can flag).
- Production database and Google sign-in (as for the baseline).

## 10. Known limitations (B6)

- **KI-B6-1** Rule-based questions are bounded by the source sentences: cloze and "which term" patterns can feel mechanical, and a concept without a 40 to 300 character sentence containing its name gets no questions (reported as `no_usable_passage`).
- **KI-B6-2** Only up to two passages per concept are used and one true or false per concept; the bank per concept is small (about three questions).
- **KI-B6-3** Free-text grading is deterministic: exact or near-exact (typing tolerance) plus optional keywords. Meaning-equivalent answers in other words are marked incorrect until a rubric grader is approved. Learners can see the correct answer; there is no appeal beyond flagging.
- **KI-B6-4** No editing or authoring of questions, no question versions beyond version 1, no timed or adaptive assessments.
- **KI-B6-5** Flagging an already retired question changes nothing (including one retired for `source_changed`), so its evidence is not excluded by a later flag.
- **KI-B6-6** The attempt screen saves each answer immediately; there is no offline mode and a failed save shows a plain error.
- **KI-B6-7** Evidence cannot be deleted without deleting the subject (D8); there is no export or archive.
- **KI-B6-8** Page text is English only.

Ids here are phase-local so they do not collide with other phases; the integration owner assigns fresh `KI-` numbers when merging (the project rule is never to reuse an id).

## 11. Deferred work

Recorded in `docs/engineering/DEFERRED_ENGINEERING.md` (the B6 block): AI generation and grading wiring, question authoring, question versioning, evidence archive and export, a question-quality review screen, and a regeneration policy when a material is edited.
