# B5.5 Completion Report

Date 2026-12-05. Baseline: the B5 package (commit `6ff719e`). This report is honest about what was done and what was not.

## 1. What was inspected
The whole repository structure and, in depth: the schemas and migrations (B3 library, B4 graph with merge and delete behaviour, B5 companion); the composition root and handler patterns; the AI gateway, its task registry and learner-content flags; the job queue (pg-boss with `schedule` off, free-tier non-persistent worker); the learner-state policy (`LEARNER_STATE_POLICY.md`, including its 21 required cases); the existing demo screens and derivations (`lib/recallmap/progress.ts`, `ProgressView`, `GapsView`, `HistoryView`, the dashboard page, `nav.ts`); the companion implementation as the model for grounding, the AI gate and material deletion; the decision register, schema and roadmap documents; the test conventions (`buildStack`, DB tests, mutation checks).

## 2. Architectural decisions (see DR-42 to DR-44)
Four phases, one system, built from one baseline. Phases meet only through frozen contracts, five ports and a transactional event outbox; events are triggers and tables are truth; every consumer is idempotent and reconciles by pulling; no cron or persistent worker is required; database time is used; cross-phase references are soft ids; migrations `0006` to `0009` are reserved and additive; each phase has one wiring seam and one schema file so shared files are edited once; evidence (B6) is observation, state (B7) interpretation, recommendations (B8) advice, schedules (B9) time; review sessions reuse B6 (no second grading pipeline); retention eligibility is read from B7, never recomputed. Seven places where documents and code disagreed were resolved (master plan section 22).

## 3. What each phase implements
**B6** questions (rule-based generator, shared validator), assessments, attempts, grading with partial credit, feedback, evidence (immutable) and its events, the `EvidenceReader` and `AssessmentComposer` ports, practice screens. **B7** the deterministic derivation engine (draft v1, replay semantics, hysteresis), states and append-only transitions, observed misconception patterns, the `LearnerStateReader` port, real Progress, Gaps and History screens. **B8** rules R0 to R5, ranking, deterministic explanations, goals, learning path, the recommendation UI. **B9** the interval ladder, eligibility from states, review sessions through B6, outcomes, due derived at read time, the `RevisionStatusReader` port, the Review page.

## 4. How the phases depend on each other
B6 to B7 (evidence), B6 to B9 (evidence, composer), B7 to B8 and B9 (states), B9 to B7 and B8 (revision status, a cycle of ports that is not a cycle of code), plus events. Diagrams: master plan sections 2 and 3.

## 5. How B7, B8 and B9 run in parallel with B6
All start from the **same baseline commit** in isolated copies. Each builds against labelled mocks that implement the real port interfaces and validate their data against the real zod contracts: B7 uses `MockEvidenceProvider`; B8 uses `MockLearnerStateProvider` and `MockRevisionStatusProvider`; B9 uses `MockEvidenceProvider`, `MockAssessmentComposer` and `MockLearnerStateProvider`. B6 depends only on the baseline. The kit's registry and tests keep ownership disjoint.

## 6. Mock contracts defined
Five ports and their mocks (`src/testing/learning/mocks.ts`), `FIXTURE_GRAPH`, `EvidenceBuilder`, thirteen policy scenarios named after the policy's LS cases and verified against a reference of the v1 draft policy, a retention scenario, `createMockPortRegistry`. The production `PortRegistry` refuses a mock.

## 7. How the merge works
B6, then B7, B9, B8; replace mocks by registering real providers (no consumer change); consolidate migrations and require `drizzle-kit generate` to report no changes; wire the nav and dashboard once; run ten integrated workflows including a dropped-event run; verify isolation, the AI gate and provenance. `INTEGRATION_OWNER_HANDOFF.md` covers all 21 required topics with a conflict-resolution procedure and a definition of an acceptable merge.

## 8. Unresolved product decisions
PD-1 (= DR-04) learner-state thresholds and Choices A, B, C; PD-2 evidence survives deletion of its source; PD-3 only source-grounded questions yield evidence; PD-4 skipped answers are not evidence; PD-5 retention eligibility; PD-6 rule-based generation on the learner's own material; PD-7 review ladder and thresholds; PD-8 recommendation limits; DR-18 provider. Each is marked **BLOCKED — PRODUCT DECISION REQUIRED**, with options and a recommendation; work proceeds on the stated defaults, each in one place.

## 9. Known risks
Draft thresholds uncalibrated (KI-60); specifications unverified by implementation beyond the kit (KI-61); outbox growth and no replay tool (KI-62); mocks cannot show performance or concurrency differences (KI-63); rule-based questions are modest; parallel agents may drift (mitigated by frozen contracts, structural tests and conformance tests); minors' data retention policy open (DR-15, DR-27).

## 10. Files created or changed
Created: `docs/architecture/b6-b9/` (10 documents plus this report); `src/contracts/learning/` (10 files); `src/server/ports/`, `src/server/events/`, `src/server/phases/` (7 files), `src/server/modules/library/removal-hooks.ts`; `src/server/db/schema/learning-kit.ts` and four empty phase schema files; `drizzle/0005_learning_kit.sql` (with metadata); `src/testing/learning/`; `tests/learning-kit/` (2 files), `tests/server/db/learning-kit.test.ts`. Changed: `composition.ts`, `materials-service.ts` (extra hooks), `schema/index.ts`, `CompanionHome.tsx` (`?focus=`), `migrations.test.ts`, and the project documents (state, status, decisions, issues, deferred, changelog, testing, roadmap, schema note, start-here files).

## 11. Verification results
See the delivery notes in the B5.5 README and manifest for the exact numbers of the final runs (typecheck, lint, cycles, unit and database suites, real-server end-to-end, production build, `check:docs`, ZIP, bundle, commit, secret scan). Not verified: any phase behaviour; a real browser; a real model.

## 12. Commit, ZIP and bundle
Recorded in `RecallMap_2026-12-05_B5_5_Architecture_MANIFEST.txt` next to the packages.

## 13. Revision r1 (2026-12-05, found while implementing B6)
**Defect in the delivered kit:** `disabledPhaseRuntimes` in `src/server/phases/index.ts` returned generic runtimes, so a phase that typed its own handlers precisely (as the handoffs instruct) failed `tsc` in a file that phases may not edit. **Fix:** the disabled runtimes are cast to each phase's own runtime type; `tests/learning-kit/seams.test.ts` proves both the typing freedom and that every handler of every phase answers "not configured" when sign-in is off. **Consequence:** the B7, B8 and B9 agents must start from the **r1** package (`RecallMap_2026-12-05_B5_5_r1_Architecture`), not the first B5.5 package. No contract, port, event, table or document statement changed.
