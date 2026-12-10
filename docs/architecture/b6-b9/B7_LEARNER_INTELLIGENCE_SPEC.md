# B7 Learner Intelligence Engine: Implementation Specification

Contract version **1.0.0**. Self-contained for an agent that has not seen the conversation. Read first: `B6_B9_MASTER_INTEGRATION_PLAN.md` (shared rules, ports, events, ownership) and `docs/architecture/LEARNER_STATE_POLICY.md` (the policy this phase implements; section numbers below refer to it). Baseline: the B5.5 package.

## 1. Phase purpose

B7 reads the learner's **observed evidence** (from B6) and maintains, per confirmed concept, an honest, reproducible, explainable **learner state**: `not_assessed`, `partial`, `demonstrated` or `suspected_gap`, with the history of every change and the reasons. It also detects **observed patterns** of confusion. It is the single source of truth for what the platform concludes about a learner's knowledge.

## 2. Scope

The deterministic derivation engine (policy v1 draft, versioned and immutable); the `LearnerStateReader` port provider; state, transition and misconception-pattern tables; the event consumer (`evidence.recorded`, `evidence.exclusion_changed`) with a pull-based reconcile; policy recompute; plain-language explanations; the progress summary; the API; the real-data versions of the **Progress**, **Gaps** and **History** screens for signed-in learners (the signed-out demo stays); a dashboard progress widget component.

## 3. Explicit exclusions

No assessments, questions, grading or evidence writing (B6). No recommendations or learning paths (B8). No review scheduling, intervals, due dates or forgetting model (B9); `revision` is only *read* through its port, to build the label. **No score decay over wall-clock time** (policy section 3: time belongs to B9; justified because a state is a claim about demonstrated evidence, not a prediction). No AI in the decision path: the AI misconception inference task is not built (needs a provider, DR-18). No mastery percentages, levels, points, XP or streaks (DR-17, product rule 3). No editing of states by the learner.

## 4. Existing functionality to reuse

| Need | Reuse | Path |
|---|---|---|
| Evidence | `EvidenceReader` port (mock now, B6 later) | `src/server/ports/ports.ts`, `src/testing/learning/mocks.ts` |
| Confirmed concepts, edges, merges and deletions | `ConfirmedGraphReader` (real adapter) | `src/server/ports/graph-reader.ts` |
| Revision status for the label | `RevisionStatusReader` port (mock now, B9 later) | same |
| Events, outbox, drain | `LearningEvents` | `src/server/events/learning-events.ts` |
| Immutable policy snapshots | `PolicyStore` (`kind = 'learner_state'`) | `src/server/events/policy-store.ts` |
| Contracts, `displayLabel`, `STATE_LABEL` | `src/contracts/learning/learner-state.ts` | |
| Scenarios with expected states | `policyScenarios()` (13, verified against a reference) | `src/testing/learning/fixtures.ts` |
| Screens to make real | `ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx`, their pages under `app/dashboard/{progress,gaps,history}/` and the demo shape `LearnerData` | `components/recallmap/`, `lib/recallmap/types.ts` |
| Demo logic (do NOT reuse for real data) | `lib/recallmap/progress.ts`, `history.ts` | rules differ from the policy (master plan 22, item 4) |
| Handler and test patterns | `companion-handlers.ts`, `tests/server/db/companion.test.ts`, `buildStack` | |

## 5. Architecture and module design

```
src/server/modules/learner-intelligence/
  policy.ts          PolicyConfig (zod) + DEFAULT_POLICY (v1 draft values) + thresholdsHash
  derive.ts          PURE: deriveConceptState(evidence[], policy) -> DerivedState  (replay fold, no I/O)
  explain.ts         PURE: explanation lines from a derivation
  misconceptions.ts  PURE: detectPatterns(evidence[]) -> PatternCandidate[]
  repository.ts      learner_concept_states, learner_state_transitions, misconception_patterns (every function takes userId)
  engine.ts          LearnerStateEngine: recomputeConcepts, recomputeSubject, reconcile, onPolicyChange
  reader.ts          LearnerStateReader implementation (total over confirmed concepts; fills `revision`)
  consumer.ts        EventConsumer id 'b7'
  progress.ts        ProgressSummary builder
src/contracts/learner-intelligence.ts          API contracts (B7 owned)
src/server/http/learner-state-handlers.ts
src/server/db/schema/learner-intelligence.ts   3 tables
src/server/phases/b7.ts                         createB7Runtime: engine, consumer, handlers, provides {learnerState}
components/recallmap/progress/                  adapter, ProgressWidget, StateBadge, WhyThisState, DraftPolicyBanner
components/recallmap/{ProgressView,GapsView,HistoryView}.tsx   real-data mode
lib/recallmap/learner-state-api.ts
```

**Purity rule.** `derive.ts`, `explain.ts` and `misconceptions.ts` are pure functions of their inputs: same evidence and policy give byte-identical output (LS-20). The engine does all I/O.

**Replay semantics (determinism with hysteresis).** Hysteresis makes a state depend on the previous state. To keep a from-scratch recompute identical to incremental updates, `deriveConceptState` **replays**: it takes the concept's non-excluded evidence ordered by `seq` and folds it one row at a time: after row *i*, take the window of the last 8 rows (up to *i*), compute `W, S, n, sessions`, and apply the rules with the state after row *i-1* as the previous state. The state after the last row is the result. The replay's transitions are what B7 compares with the stored state.

## 6. Database changes (migration `0007_learner_intelligence`, schema file `src/server/db/schema/learner-intelligence.ts`)

Common: `user_id`, `subject_id` with composite FK to `subjects(id, user_id)` ON DELETE CASCADE; `concept_id uuid` is soft (no FK); no cross-phase FKs.

**`learner_concept_states`** (derived cache; rebuildable). PK `(user_id, concept_id)`. `subject_id`; `concept_name text`; `state text` in the four states; `policy_version int`; `derivation jsonb` (a `StateDerivation`); `explanation jsonb` (string array); `conflicting boolean`; `observed_answers int`; `evidence_seq_through bigint` (highest evidence seq used); `last_evidence_at timestamptz null`; `computed_at`. Index `(user_id, subject_id, state)`. CHECK `observed_answers >= 0`.

**`learner_state_transitions`** (append-only history). `id uuid`; `subject_id`; `concept_id`; `concept_name`; `from_state text null`; `to_state text`; `policy_version int`; `reason text` in (`new_evidence`,`policy_recompute`,`question_retired`,`concept_changed`,`reconcile`); `evidence_seq bigint`; `at timestamptz`. Indexes `(user_id, subject_id, at desc)`, `(user_id, concept_id, at desc)`. **Trigger**: UPDATE raises (append-only); DELETE is allowed only by cascade from the subject.

**`misconception_patterns`** (observed, deterministic; not AI). `id`; `subject_id`; `pattern_key text` (`UNIQUE (user_id, pattern_key)`); `kind text` in (`repeated_wrong_question`,`confused_with`); `concept_id`; `related_concept_id uuid null`; `question_id uuid null`; `occurrences int`; `sittings int`; `first_seen_at`; `last_seen_at`; `evidence_ids jsonb` (at most 10); `status text` in (`active`,`resolved`); `resolved_at null`.

Policy snapshots use the kit table `policy_versions` (kind `learner_state`). No new kit table.

## 7. TypeScript contracts

Frozen cross-phase (already in the repo): `LearnerConceptStateDto`, `StateDerivation`, `StateTransitionDto`, `RevisionDto`, `displayLabel`, `STATE_LABEL`, `learner_state.changed` payload, `LearnerStateReader`.

B7-owned API contracts (`src/contracts/learner-intelligence.ts`):

```ts
PolicyInfo      = { version: number; status: 'draft'|'active'|'retired'; thresholdsHash: string }
ProgressSummary = { totalConcepts: number; demonstrated: number; partial: number; suspectedGap: number; notAssessed: number;
                    earlyEvidence: number /* not_assessed concepts with observedAnswers > 0 */; needsReview: number; mixedResults: number }
SubjectStateResponse = { policy: PolicyInfo; summary: ProgressSummary; concepts: LearnerConceptStateDto[]; generatedAt: string }
ConceptStateResponse = { state: LearnerConceptStateDto; transitions: StateTransitionDto[] /* newest first, max 50 */;
                         evidence: { id: string; observation: Observation; score: number; format: QuestionFormat; difficulty: Difficulty;
                                     presentationNumber: number; context: AssessmentKind; observedAt: string; weight: number | null }[] /* window rows */;
                         patterns: PatternDto[] }
PatternDto      = { id: string; kind: 'repeated_wrong_question'|'confused_with'; conceptId: string; conceptName: string;
                    relatedConceptId: string | null; relatedConceptName: string | null; occurrences: number; sittings: number;
                    firstSeenAt: string; lastSeenAt: string; status: 'active'|'resolved'; text: string }
HistoryResponse = { items: (StateTransitionDto & { conceptName: string })[]; nextCursor: string | null }
RecomputeResponse = { recomputed: number; changed: number; policy: PolicyInfo }
```

`PolicyConfig` (the `config` stored in `policy_versions`): `{ formatWeights: {multiple_choice: 0.6, true_false: 0.4, short_answer_deterministic: 1.0, short_answer_ai: 0.7}, difficultyMultipliers: {easy: 0.8, medium: 1.0, hard: 1.2}, repeatDecay: 0.5, window: 8, nMin: 3, wMin: 1.5, wDemo: 2.4, sessionsDemo: 2, sessionsGap: 2, sDemo: 0.8, sGapBelow: 0.5, holdDemonstratedAtOrAbove: 0.7, leaveGapAtOrAbove: 0.55, belowMinimum: 'not_assessed' /* Choice A; 'partial' is Choice B */, conflictScoreHigh: 0.8, conflictScoreLow: 0.4, conflictLookback: 3, aiConfidenceFloor: 0.75 }`.

## 8. API specifications

All `/api/v1`, session auth, foreign ids 404, standard error body. Before every read the handler calls `events.drain(userId, {consumer:'b7'})` and then `engine.reconcile(userId, subjectId)` (cheap: compares evidence counts with state rows), so a read always reflects the evidence.

| Method and route | Success | Errors | Limit |
|---|---|---|---|
| `GET /subjects/{id}/learner-state` | `SubjectStateResponse`: **one entry per confirmed concept** (not assessed included), sorted by name | 404 subject | |
| `GET /concepts/{id}/learner-state` | `ConceptStateResponse` | 404 (unknown, foreign, or not a confirmed concept of the learner) | |
| `GET /subjects/{id}/learner-state/history?limit&cursor` | `HistoryResponse`, newest first | 404 | |
| `GET /subjects/{id}/learner-state/misconceptions` | `{ items: PatternDto[] }` active first | 404 | |
| `POST /subjects/{id}/learner-state/recompute` | `RecomputeResponse` (idempotent; rebuilds every concept from evidence under the active policy) | 404 | 6/min |

No write endpoint changes a state directly. `revision` in each state is filled from the `revisionStatus` port when it is available and `null` otherwise.

## 9. Business logic

**9.1 Inputs.** Only observed, graded evidence that is not excluded, for **confirmed** concepts after merge resolution (evidence recorded under a merged concept id is attributed to the survivor; evidence whose concept resolves to `null`, `proposed` or `rejected` is outside progress and keeps no state). Evidence from B6 is already grounded and validated; B7 does not re-check it. **Inferred evidence does not exist in B6's table and never feeds state** (LS-15).

**9.2 Weights** (policy section 3). `weight = formatWeight × difficultyMultiplier × repeatDecay^(presentationNumber - 1)`, where `formatWeight` is by `format` and `gradingMethod` (`short_answer` deterministic 1.0, `ai_rubric` 0.7 multiplied by `gradingConfidence`; rows with `gradingConfidence` below `aiConfidenceFloor` are skipped). Window: the last `window` (8) rows by `seq` after exclusion.

**9.3 Window quantities.** `W = Σ weight`; `S = Σ(weight × score) / W` (null when W = 0); `n` = distinct `questionId`; `sittings` = distinct `attemptId` (policy: sessions = sittings).

**9.4 Rules**, evaluated in this order after each replayed row, with `prev` the previous state (initially `not_assessed`):
1. `n < nMin` or `W < wMin`: `not_assessed` under Choice A (`partial` under Choice B). Rule name `insufficient_evidence`.
2. `prev = demonstrated` and `S >= holdDemonstratedAtOrAbove` (0.70): `demonstrated` (`hold_demonstrated`). `prev = suspected_gap` and `S < leaveGapAtOrAbove` (0.55) and `sessions >= sessionsGap`: `suspected_gap` (`hold_suspected_gap`). (Hysteresis. Holding applies only when the minimum evidence in rule 1 is met.)
3. `S >= sDemo` and `W >= wDemo` and `sittings >= sessionsDemo`: `demonstrated`.
4. `S < sGapBelow` and `sittings >= sessionsGap`: `suspected_gap`.
5. Otherwise `partial`.
`conflicting = true` when the last `conflictLookback` (3) scores in the window alternate strictly between `>= conflictScoreHigh` and `<= conflictScoreLow`. It changes no state.

**9.5 Verification table.** `policyScenarios()` in the kit encodes LS-01..LS-08, LS-11..LS-14, LS-17 with expected states. The engine must reproduce them. Add the policy's remaining cases as tests: LS-09 (demonstrated then window S 0.75 stays demonstrated), LS-10 (S 0.65 becomes partial), LS-15, LS-16 (a state never depends on another concept's state), LS-18 (`displayLabel`), LS-19 (policy v1 to v2 recompute appends `policy_recompute` transitions and leaves evidence rows unchanged), LS-20 (repeated recompute gives identical derivation and `thresholdsHash`). LS-21 belongs to B8.

**9.6 Persistence.** `recomputeConcepts(userId, subjectId, conceptIds, reason)`: in **one transaction**, for each concept read evidence through `EvidenceReader` (oldest first, non-excluded, all rows up to a cap of 500 per concept), derive, compare with the stored state; if the state value differs (or none is stored and the result is not `not_assessed`) insert a transition (`from` null for the first non-`not_assessed` result) with the given reason; upsert the state row with `derivation`, `explanation`, `conflicting`, `observed_answers`, `evidence_seq_through`; recompute misconception patterns for that concept; then, if any concept was touched, `emit('learner_state.changed', {touched, changed, policyVersion})` with `dedupeKey = "state:" + max seq`. A concept that is `not_assessed` and has no evidence gets **no row** (absence means not assessed; the reader synthesises it).

**9.7 Consumer.** For `evidence.recorded`: resolve the payload's concept ids through the graph reader, call `recomputeConcepts(..., 'new_evidence')` for the confirmed ones. For `evidence.exclusion_changed`: same with `'question_retired'`. Idempotent: a repeat finds no change in derivation and writes nothing (it may still emit nothing because nothing changed).

**9.8 Reconcile (the safety net, run on every read and by the recompute endpoint).** `counts = EvidenceReader.countsBySubject`; for each confirmed concept compare `counts.observed` with the stored `observed_answers` (absent row means 0); any difference, a state row for a concept that is no longer confirmed (delete the row, record a `concept_changed` transition only if it was not `not_assessed`), or a `policy_version` different from the active one triggers `recomputeConcepts` with reason `reconcile` (or `policy_recompute` for a version change). A dead event therefore only delays.

**9.9 Policy lifecycle.** At startup `PolicyStore.ensure('learner_state', DEFAULT_POLICY)` registers the draft. If the owner has activated a version, use it; otherwise use the newest draft and mark every response `policy.status = 'draft'`. **BLOCKED — PRODUCT DECISION REQUIRED (PD-1 = DR-04):** the owner approves the thresholds and Choices A, B, C. Proceed on the draft v1 (Choice A, `sessionsDemo = 2`); the UI shows a visible "draft rules" note until activation. Activation is an owner action (an operator script `scripts/` or a documented SQL call), never automatic. Changing the config creates version N+1; `recomputeSubject` under it appends `policy_recompute` transitions.

**9.10 Explanations** (`explain.ts`, deterministic templates, at most 5 lines): the rule in words ("Based on 5 answers to 4 different questions in 2 sittings"), the weighted result ("Weighted result 0.84"; never a percentage label), why it is not yet classified ("Needs at least 3 different questions; you have 2"), a hysteresis note ("Stays Demonstrated until the recent result falls below 0.70"), a conflicting note ("Recent answers were mixed"). A `not_assessed` state with answers says "Early evidence: 2 answers recorded; not enough to classify yet." No explanation ever calls a `not_assessed` concept weak.

**9.11 Misconception patterns** (`misconceptions.ts`, observed and deterministic): `repeated_wrong_question`: the same `questionId` answered incorrectly in at least 2 distinct sittings; `confused_with`: incorrect multiple-choice evidence whose `response.chosenConceptId` is the same other concept in at least 2 distinct sittings for the concept. `status = resolved` when a later sitting answers that question (or that concept) correctly. Text is factual ("In 2 sittings you chose Foreign key where Primary key was the answer"). It is labelled a **pattern**, not a diagnosis, and affects no state.

**9.12 Progress summary** counts the states above; `earlyEvidence` counts `not_assessed` concepts with `observedAnswers > 0`; `needsReview` counts states whose `displayLabel(...).needsReview` is true given `revision`.

## 10. User workflows

Learner opens **Progress**: sees each confirmed concept with its state, the count of answers behind it, and "Not assessed" explicitly where nothing counts; opens a concept to read why and see the answers in the window and any pattern; opens **Gaps** to see suspected gaps and partial concepts with the evidence (never not-assessed concepts); opens **History** to see state changes over time next to their assessments and conversations. Nothing here changes unless the learner answers questions.

## 11. UI and UX requirements

Make `ProgressView`, `GapsView`, `HistoryView` read the real API for signed-in learners through an adapter (`components/recallmap/progress/adapter.ts`) that maps `suspected_gap` to the UI's `suspected-gap` and produces the existing `LearnerData`-compatible shape where the components need it; the signed-out demo keeps its demo data and its "demonstration" labelling unchanged. Show: state badge using `STATE_LABEL`; "Needs review" badge from `displayLabel`; "mixed results" hint; "early evidence" for not-assessed concepts with answers; "Why this state?" panel with the explanation lines and the evidence in the window; the visible **draft rules** note while the policy is `draft`; empty states ("No confirmed concepts yet", "No answers recorded yet: take a check in Practice"). Forbidden: mastery or progress percentages, levels, grades, streaks, XP, "weak" for not-assessed, red alarm styling for a suspected gap (use calm colour and the word "suspected"). Accessibility: badges have text, not colour alone; expandable panels are keyboard operable. Provide `ProgressWidget.tsx` (counts and a link) for the dashboard; the integration owner places it.

## 12. Error handling

Standard errors. If the evidence port is unavailable the read returns the stored states with `stale: true` and a visible "may be out of date" note rather than failing. A consumer failure records an error code and retries (kit); reconcile repairs. A recompute never partially applies: one transaction. No internal messages to clients.

## 13. Security and authorization

Session auth, identity only from the session, every repository function takes `userId`, foreign ids 404, composite owner keys, `EvidenceReader` is called with the session's `userId` only. States are never written from request bodies. Tests prove learner B receives nothing of A's states, transitions or patterns through any route, and that a state cannot be forged by a crafted event (the consumer re-reads evidence; it trusts only the ids in the event as a hint).

## 14. AI behaviour and limitations

None at runtime. The policy is deterministic. The AI misconception inference task (`misconception_inference`, learner content) is **not built**; if later built it may only write `inferred` hypotheses into a separate table that never feeds `derive.ts` (LS-15), and it is behind DR-18. AI may later *explain* a state in friendlier words, but the template explanation remains the source of truth.

## 15. Dependencies

Consumes: `evidence` (B6, mock until integration), `confirmedGraph` (real), `revisionStatus` (B9, mock until integration; optional). Provides: `learnerState`. Events: consumes `evidence.recorded`, `evidence.exclusion_changed`; emits `learner_state.changed`.

## 16. Mock interfaces for unavailable dependencies

Use `MockEvidenceProvider(items)` (validates every item against `assessmentEvidenceSchema`; hides excluded evidence unless asked; ordered by `seq`) and `MockRevisionStatusProvider(rows)` with `revisionRow(...)`; `MockConfirmedGraphReader` for pure unit tests or the real adapter in database tests. Build test registries with `createMockPortRegistry({ evidence, ... })`. Fixtures: `policyScenarios()`, `EvidenceBuilder`, `FIXTURE_GRAPH`, `FX`. For database tests insert evidence by writing rows through the mock into the engine (the engine takes an `EvidenceReader`, so tests need no B6 tables). At integration, B6's real reader replaces the mock with no change in B7; a **conformance test** (`tests/server/learner-intelligence/evidence-conformance.test.ts`) runs the engine on identical data through the mock and, once available, the real reader, and compares states.

## 17. Testing requirements

Unit (pure): every scenario from `policyScenarios()` and LS-09, LS-10, LS-15 to LS-20 as listed in 9.5; replay determinism (recompute equals incremental); hysteresis both directions; Choice B variant; weights for every format and difficulty; repeat decay; window of 8; conflicting-evidence flag; excluded evidence ignored; explanation templates (no forbidden words for not-assessed); misconception detection and resolution; policy config hashing. Database (real PostgreSQL, real session path, evidence from the mock): consumer idempotency (same event twice leaves one transition); transitions appended in order and immutable; reconcile repairs a dropped delivery; policy change recompute; merged concept attributed to the survivor; deleted or unconfirmed concept removes the row; the reader is total over confirmed concepts (not assessed returned, never omitted); isolation (B gets 404 or nothing for A's concepts, states, transitions, patterns; evidence ports never queried with another learner's id); `learner_state.changed` emitted in the same transaction and only when something was touched. API: all five routes, drain-then-read, limit on recompute. Component (jsdom): adapter mapping, badge text, "Why this state?", draft banner, empty states, forbidden words absent, demo mode unchanged. Mutation checks: hysteresis removed, excluded evidence counted, not-assessed given a row, unscoped state read, policy version not stored.

## 18. Acceptance criteria

Every policy test case LS-01 to LS-20 passes with the draft policy; states are reproducible (same evidence and policy, same derivation hash); every state row carries its `policyVersion` and derivation with the evidence ids used; `not_assessed` concepts have no row and are returned explicitly by the reader and the API; no UI text uses forbidden words; the draft note shows while the policy is draft; the demo screens are unchanged; isolation tests pass; B7 imports nothing from another phase (structural test); `migrations.test.ts` lists the three tables; `drizzle-kit generate` reports no schema changes for B7.

## 19. Implementation sequence

(1) Contracts file and `PolicyConfig`; (2) pure `derive.ts` with the scenario tests; (3) `explain.ts`, `misconceptions.ts`; (4) schema, migration, trigger; (5) repository and engine with recompute and reconcile (DB tests with the mock evidence); (6) reader and consumer; (7) handlers, routes, `b7.ts`; (8) adapter and screens; (9) widget; (10) mutation checks, docs, packaging.

## 20. Migration strategy

One additive migration `0007_learner_intelligence` from `learner-intelligence.ts` only, with the append-only trigger appended after a `--> statement-breakpoint`. Never touch another migration or `drizzle/meta/` beyond your own generated snapshot (the integration owner owns `meta`). If drizzle numbers it differently, rename the file and journal entry to the reserved name.

## 21. Integration instructions

At integration the runtime registers the real `learnerState` provider; B8 and B9 stop using the mock with no code change. Merge B7 after B6 (real evidence) and before or with B9. The integration owner: copy `0007_learner_intelligence.sql` and its journal entry; place `ProgressWidget` on the dashboard; run the conformance test against B6's real reader; check `PortRegistry.describe()` shows `learnerState: real`. The owner must also activate (or keep draft) the policy version; this spec's default is draft.

## 22. Deferred work

Wilson-interval or Bayesian knowledge tracing as policy v2; AI-assisted misconception inference and friendlier AI explanations (DR-18); per-topic roll-ups; learner-visible "what would change this state" hints; state snapshots for analytics; calibration against real attempts (shadow mode report). Record in `docs/engineering/DEFERRED_ENGINEERING.md`.

## 23. Known risks and edge cases

Thresholds are uncalibrated and tiny samples are statistically weak (policy section 8); a policy change recomputes every learner (bounded by the 500-row cap and per-subject transactions); evidence under a merged concept whose survivor already has evidence interleaves by `seq` (replay handles it); a concept confirmed after evidence exists (rare) produces a state on the next reconcile; two sittings in one minute count as two sittings (they are distinct attempts); evidence excluded after a state was `demonstrated` can demote it (by design, with a `question_retired` transition); the demo screens' numbers will not match real ones (labelled).

## 24. Decisions recorded

PD-1 default (draft v1, Choice A, `sessionsDemo = 2`); replay semantics for determinism; absence of a row means `not_assessed`; observed-only misconception patterns; no decay. Contract additions made at B5.5: the evidence `response` carries optional `optionText` and `chosenConceptId` for the confusion pattern.
