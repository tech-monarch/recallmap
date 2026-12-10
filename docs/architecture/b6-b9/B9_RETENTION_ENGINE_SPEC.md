# B9 Retention Engine: Implementation Specification

Contract version **1.0.0**. Self-contained for an agent that has not seen the conversation. Read first: `B6_B9_MASTER_INTEGRATION_PLAN.md` and `docs/architecture/LEARNER_STATE_POLICY.md` (revision status is separate from knowledge state; "Needs review" is never a stored state). Baseline: the B5.5 package.

## 1. Phase purpose

B9 helps the learner **keep** what they have demonstrated. It decides which concepts are eligible for spaced review, when each is due, runs **review sessions** (retrieval practice) and updates the schedule from how the learner recalled. The model is a simple, explainable interval ladder, not a research-grade forgetting model.

## 2. Scope

Eligibility from learner states; the `revision_status` schedule; the interval ladder and outcome rules; due and overdue derivation on read; review sessions built through B6's `AssessmentComposer` as `retention_check` assessments; outcome calculation from B6 evidence; schedule updates, history, failed-review handling, opt-in and opt-out; the `RevisionStatusReader` port provider; the event consumer and pull reconcile; the API; the **Review** page and a dashboard "due" component; policy `retention` v1 draft.

## 3. Explicit exclusions

No question generation, grading or evidence writing (B6). No state derivation or decay (B7). No recommendations (B8; it *reads* `due`). No separate grading pipeline: a review is a B6 attempt. No notifications, emails or push (deferred). No gamification, streaks or points (DR-17). No AI. No calendar sync.

## 4. Existing functionality to reuse

| Need | Reuse | Path |
|---|---|---|
| Build a review (questions, attempt, grading, evidence) | `AssessmentComposer` port (mock until B6) with kind `retention_check` | `src/server/ports/ports.ts`, `src/testing/learning/mocks.ts` |
| Outcomes | `EvidenceReader` port (mock until B6) | same |
| Eligibility | `LearnerStateReader` port (mock until B7) | same |
| Concepts, deletions, merges | `ConfirmedGraphReader` (real) | `src/server/ports/graph-reader.ts` |
| Events | `LearningEvents`, consumer id `b9`; emits `review.completed` | `src/server/events/learning-events.ts` |
| Policy snapshots | `PolicyStore` kind `retention` | `src/server/events/policy-store.ts` |
| Deep links | `links.review`, `links.takeAssessment`, `ROUTES.review` | `src/contracts/learning/routes.ts` |
| Handler/test/UI patterns | `companion-handlers.ts`, `buildStack`, `components/recallmap/companion/`, `styles.ts` | |
| Existing demo "review" content (do not reuse for real data) | `lib/recallmap/progress.ts` demo revision logic | |

## 5. Architecture and module design

```
src/server/modules/retention/
  policy.ts        PolicyConfig + DEFAULT_POLICY (v1 draft) + hash
  schedule.ts      PURE: nextSchedule(row, outcome, reviewedAt, policy) -> row'; deriveStatus(row, now) -> RevisionStatusRow
  outcomes.ts      PURE: outcomeFromEvidence(evidence[], policy) -> { outcome, meanScore }
  eligibility.ts   PURE: eligibility(state, existingRow) -> 'enrol'|'pause'|'force_due'|'resume'|'none'
  repository.ts    revision_status, review_sessions, review_outcomes (every function takes userId)
  engine.ts        RetentionEngine: syncFromStates, startSession, completeFromEvidence, closeSession, optIn, optOut, reconcile
  reader.ts        RevisionStatusReader implementation
  consumer.ts      EventConsumer id 'b9'
src/contracts/retention-api.ts
src/server/http/retention-handlers.ts
src/server/db/schema/retention.ts          3 tables
src/server/phases/b9.ts                     createB9Runtime: engine, consumer, handlers, provides {revisionStatus}
components/recallmap/review/                ReviewHome, DueList, UpcomingList, ReviewHistory, ReviewDueWidget
app/dashboard/review/page.tsx
lib/recallmap/retention-api.ts
```
`schedule.ts`, `outcomes.ts`, `eligibility.ts` are pure and carry the logic.

## 6. Database changes (migration `0009_retention`, schema file `retention.ts`)

Common: composite FK `(subject_id, user_id)` to `subjects` cascade; `concept_id` soft; assessment and attempt ids are soft (B6 is a different phase).

**`revision_status`**: PK `(user_id, concept_id)`; `subject_id`; `concept_name`; `status text` in (`not_scheduled`,`scheduled`) (**`due` is never stored**; it is derived: `scheduled` and (`force_due` or `due_at <= now`)); `enrolment text` in (`auto`,`manual`,`opted_out`); `rung int` (0 to 6); `interval_days int`; `due_at timestamptz null`; `force_due boolean default false`; `paused_reason text null` in (`suspected_gap`,`concept_removed`,`opted_out`); `last_reviewed_at null`; `lapses int default 0`; `policy_version int`; `created_at`; `updated_at`. CHECK: `status = 'scheduled'` implies `due_at is not null`. Index `(user_id, subject_id, status, due_at)`.

**`review_sessions`**: `id`; `subject_id`; `assessment_id uuid`; `attempt_id uuid`; `concept_ids jsonb` (1 to 10); `status text` in (`open`,`completed`,`closed`); `created_at`; `completed_at null`. Index `(user_id, subject_id, status, created_at desc)`; `UNIQUE (user_id, assessment_id)`.

**`review_outcomes`**: `id`; `session_id` (composite FK `(session_id, user_id)` cascade); `subject_id`; `concept_id`; `outcome text` in (`recalled`,`partial`,`forgot`); `mean_score numeric(4,3)`; `evidence_count int`; `rung_before int`; `rung_after int`; `due_before timestamptz null`; `next_due_at timestamptz null`; `created_at`. `UNIQUE (session_id, concept_id)`.

## 7. TypeScript contracts

Frozen cross-phase: `RevisionStatusRow`, `REVIEW_OUTCOMES`, `reviewCompletedPayloadSchema`, ports `RevisionStatusReader`, `AssessmentComposer`.

B9 API contracts (`src/contracts/retention-api.ts`): `ReviewOverviewResponse {policy:{version,status}, due: DueConceptDto[], upcoming: UpcomingDto[], eligible: EligibleDto[], openSession: ReviewSessionDto|null, counts:{due, scheduled, eligible}}`; `DueConceptDto {conceptId, name, dueAt, overdueDays, rung, intervalDays, lapses, state:'demonstrated'|'partial'}`; `UpcomingDto {conceptId, name, dueAt, rung, intervalDays}`; `EligibleDto {conceptId, name, state}` (assessed and not scheduled, learner may add); `StartSessionRequest {conceptIds?: uuid[1..10], size?: 1..20 (8)}`; `ReviewSessionDto {id, assessmentId, attemptId, concepts:[{id,name}], status, createdAt, completedAt, outcomes: OutcomeDto[]}`; `OutcomeDto {conceptId, name, outcome, meanScore, rungBefore, rungAfter, nextDueAt, text}`; `ScheduleResponse {items: (RevisionStatusRow & {name:string})[]}`.

`PolicyConfig`: `{ ladderDays: [1, 3, 7, 14, 30, 60, 120], recalledAtOrAbove: 0.8, forgotBelow: 0.5, partialIntervalFactor: 0.5, minIntervalDays: 1, maxSessionConcepts: 10, earlyReviewAdvances: false, regressionForcesDue: true }`.

## 8. API specifications

All `/api/v1`, session auth, foreign ids 404, standard errors, CSRF on writes. Reads call `events.drain(userId, {consumer:'b9'})` then `engine.reconcile`.

| Method and route | Body | Success | Errors | Limit |
|---|---|---|---|---|
| `GET /subjects/{id}/review` | | `ReviewOverviewResponse` (due most overdue first) | 404 | |
| `GET /subjects/{id}/review/schedule` | | `ScheduleResponse` | 404 | |
| `POST /subjects/{id}/review/sessions` | `StartSessionRequest` | 201 `ReviewSessionDto` (status `open`; the client follows to `/dashboard/practice/attempt/{attemptId}`) | 404; 409 if a session is already open (`details.sessionId`); 400 `concept_not_eligible_for_review` for a given concept that is not scheduled; `validation_failed` + `no_validated_questions` if none of the due concepts has questions | 10/min |
| `GET /review-sessions/{id}` | | `ReviewSessionDto` (reconciles first, so a finished review shows its outcomes) | 404 | |
| `POST /review-sessions/{id}/close` | none | 200 `ReviewSessionDto` (`closed`, no outcomes; idempotent) | 404; 409 if completed | 30/min |
| `PUT /subjects/{id}/review/concepts/{conceptId}` | none | 200 `RevisionStatusRow` (opt in; `enrolment = manual`) | 404; 409 `concept_not_eligible_for_review` if the concept is `not_assessed` or not confirmed | 30/min |
| `DELETE /subjects/{id}/review/concepts/{conceptId}` | | 204 (opt out; `enrolment = opted_out`, never auto-enrolled again until opted in; idempotent) | 404 | 30/min |

## 9. Business logic

**9.1 Eligibility (what evidence qualifies).** **BLOCKED — PRODUCT DECISION REQUIRED (PD-5):** options: (A) only concepts whose state is `demonstrated` enter review automatically and the learner may add `partial` ones; (B) demonstrated and partial automatically; (C) every assessed concept. Recommended and implemented: **A**. The reasoning: retention is about keeping what is known; partial and suspected-gap concepts need learning (B8), not spaced recall. Eligibility is **derived from B7's state, never recomputed from evidence by B9** (no second source of truth). Not assessed concepts are never eligible.

**9.2 Sync from states** (`syncFromStates`, pure rule in `eligibility.ts`, applied by the engine, idempotent). For each confirmed concept with its state and any existing row:
- `demonstrated`, no row or `not_scheduled` and not `opted_out` and not paused for `suspected_gap`: **enrol** (`status = scheduled`, `rung = 0`, `interval_days = ladder[0]`, `due_at = now + 1 day`, `enrolment = auto`). A row paused for `suspected_gap` that is `demonstrated` again: **resume** at rung 0.
- scheduled row and state `partial`: **force due** (`force_due = true`) when `regressionForcesDue`; the learner reviews it, and `force_due` clears at the next outcome.
- scheduled row and state `suspected_gap`: **pause** (`status = not_scheduled`, `paused_reason = suspected_gap`, rung and lapses kept) so B8's rule R3 handles it, not a review queue.
- concept deleted or no longer confirmed: **pause** (`concept_removed`); merged: the row follows the survivor (keep the earlier `due_at`).
- `manual` enrolment is kept while the concept stays assessed; `opted_out` is never overridden.
- state `not_assessed`: nothing is created; an existing `auto` row is paused.

**9.3 Due and overdue** (derived on read, no sweep, no cron): `status = due` iff `scheduled` and (`force_due` or `due_at <= now`); `overdueDays = max(0, floor((now - due_at) / 1 day))`. Overdue is never penalised: lateness does not demote a state or change a rung by itself.

**9.4 Review session.** `POST .../review/sessions`: choose concepts = the given ones (must be scheduled) or, by default, the due concepts, most overdue first, at most `maxSessionConcepts`; call `AssessmentComposer.compose({ userId, subjectId, conceptIds, kind: 'retention_check', size, origin: { type: 'review_session', id: <new session id> } })`. Concepts the composer skipped stay due and are listed to the learner ("no questions available yet"). Insert the `review_sessions` row (`open`) with the composer's assessment and attempt ids. One open session per subject.

**9.5 Outcomes** (pure, `outcomes.ts`): for each concept in the session take the evidence rows of **that attempt** (`attemptId` from the `evidence.recorded` payload) for that concept; `mean_score` = the unweighted average of their `score`; `recalled` if `mean >= recalledAtOrAbove` (0.8), `forgot` if `mean < forgotBelow` (0.5), else `partial`. A concept with no evidence in the attempt (all skipped) gets **no outcome** and stays due. Evidence is read through `EvidenceReader` only.

**9.6 Schedule update** (pure, `schedule.ts`), at `reviewedAt = now`:
- `recalled`: if `reviewedAt >= due_at` or `force_due` (a real due review) or `earlyReviewAdvances`: `rung = min(rung + 1, 6)`, `interval = ladder[rung]`; if reviewed early (before due, not forced) and not `earlyReviewAdvances`: keep the rung and set `due_at = reviewedAt + ladder[rung]` (spacing needs time). `due_at = reviewedAt + interval`; `force_due = false`.
- `partial`: keep `rung`; `interval = max(minIntervalDays, round(ladder[rung] × partialIntervalFactor))`; `due_at = reviewedAt + interval`; `force_due = false`.
- `forgot`: `rung = 0`; `lapses + 1`; `interval = ladder[0]`; `due_at = reviewedAt + 1 day`; `force_due = false`. (B7 will reflect the recent answers in the state through the normal evidence path; B9 does not edit states.)
Always: `last_reviewed_at = reviewedAt`.

**9.7 Completion** (`completeFromEvidence`, consumer for `evidence.recorded` when `assessmentKind = 'retention_check'`): find the `open` session with `assessment_id = payload.assessmentId` (none: ignore); read the evidence for the session's concepts, keep rows with `attemptId = payload.attemptId`; compute outcomes; in **one transaction** insert `review_outcomes`, update `revision_status`, mark the session `completed`, and `emit('review.completed', {sessionId, assessmentId, outcomes}, dedupeKey 'review:'+sessionId)`. Idempotent: a `completed` session is skipped; outcomes are unique per session and concept. Retaken or later attempts of the same assessment are ignored (the session completes once).

**9.8 Pull reconcile** (run on every read and on `GET /review-sessions/{id}`): for each `open` session, read evidence for its concepts filtered by `assessmentId`; if any exists, complete it as above; sessions `open` for more than 24 hours show as "unfinished" and can be closed; run `syncFromStates` against `LearnerStateReader`. A dead event only delays.

**9.9 Non-review evidence.** Practice, check and follow-up evidence does **not** change a schedule in v1 (only B7's state change does, through 9.2). Rationale: a deliberate retrieval session is the signal the schedule is built on; simpler to explain. (Deferred: counting practice as a review.)

**9.10 Failed review.** `forgot` resets the rung and schedules the next review for tomorrow; the screen says "We'll bring this back tomorrow", never "failed". Repeated lapses (`lapses >= 3`) are shown to B8 only as the concept's state (B7), not as a B9 judgement.

**9.11 New learning.** A concept first demonstrated starts at rung 0 (1 day). A concept never assessed is never scheduled. Re-demonstration after a pause resumes at rung 0.

**9.12 RevisionStatusReader** (port provider): `getSubjectRevisions` returns a `RevisionStatusRow` for every scheduled or paused row with derived `status` and `overdueDays` (concepts with no row are absent and mean `not_scheduled`); `getDue` returns due rows most overdue first. Both are scoped by `userId`.

## 10. User workflows

Learner opens **Review**: sees "N concepts to refresh", the list with how long overdue, a **Start review** button; completes a short retrieval session (it is a B6 attempt page); sees outcomes ("You remembered X, next in 7 days", "We'll bring Y back tomorrow"); sees upcoming reviews; may add a partly-understood concept to review or stop reviewing a concept; can close an unfinished session.

## 11. UI and UX requirements

`ReviewHome`: due list (name, overdue days in words, last result), primary "Start review", empty states ("Nothing is due. Next review: <date>" / "Reviews begin once you have demonstrated a concept: take a check in Practice" with a link), upcoming list, eligible list with "Add to review", history of sessions with outcomes. `ReviewDueWidget` for the dashboard (count and link). Tone: "refresh", "bring back", never "forgotten" or "failed"; no streaks, no guilt about overdue, no percentages as knowledge. Accessible, keyboard operable, mobile first. Do not edit `nav.ts` or the dashboard page: deliver the page and widget and describe the placement and the navigation entry (route `/dashboard/review`).

## 12. Error handling

Standard errors. If the composer fails, no session is stored and the learner sees a plain message. If the evidence or state port is unavailable, reads return stored schedules with a note. Consumer failures retry via the kit; reconcile repairs. All schedule updates are one transaction with the outcome rows.

## 13. Security and authorization

Session auth; identity from the session only; every query scoped by `userId`; foreign concept, session or subject ids are 404; the composer is called with the session's `userId` and only for the learner's own scheduled concepts; the client never supplies due dates, rungs or outcomes; evidence is read through the port filtered by the session's own assessment id.

## 14. AI behaviour and limitations

None. Scheduling is deterministic. The model is an interval ladder (not SM-2, FSRS or a forgetting-curve fit): chosen because it is explainable in one sentence ("each time you remember, the gap grows"), needs no calibration data and is easy to defend; the versioned policy allows replacing it. Limitations: it ignores per-concept difficulty and per-learner forgetting rates; very small samples drive each step.

## 15. Dependencies

Consumes: `evidence` and `assessmentComposer` (B6, mocks until integration), `learnerState` (B7, mock until integration), `confirmedGraph` (real). Events: consumes `evidence.recorded` (acts only on `retention_check`) and `learner_state.changed`; emits `review.completed`. Provides: `revisionStatus`.

## 16. Mock interfaces for unavailable dependencies

`MockEvidenceProvider(retentionScenario().all)` gives `retention_check` evidence (recalled for Primary key, forgot for Join in sitting 5); `MockAssessmentComposer({uncovered:[...]})` records the compose call (assert `kind: 'retention_check'` and `origin`) and returns ids; `MockLearnerStateProvider({states:{[primaryKey]:'demonstrated', ...}})`; `MockConfirmedGraphReader`; `createMockPortRegistry`. Review-history interfaces: `RevisionStatusRow` and `ReviewOutcome` from the contracts; schedule interface: the pure functions in `schedule.ts`. At integration the real B6 and B7 providers replace the mocks with no change; conformance tests run the engine against mock and real providers on the same data.

## 17. Testing requirements

Unit (pure): ladder progression for recalled, partial, forgot; early review does not advance; overdue success advances; forgot resets and increments lapses; `deriveStatus` (due at the boundary, `force_due`, overdue days); `outcomeFromEvidence` thresholds (0.8 and 0.5 boundaries, mean of the attempt's rows only); eligibility rules for every state and existing-row combination including `opted_out` and pauses. Database (real PostgreSQL, mocks for evidence, composer and states): sync enrols only `demonstrated`; a not-assessed concept never gets a row; partial forces due; suspected gap pauses; deletion pauses; merge follows the survivor; opt in/out and the `opted_out` guard; start session calls the composer once with `retention_check` and the session origin; one open session per subject; completion from `evidence.recorded` writes outcomes, updates the schedule and emits `review.completed` once; duplicate event does nothing; a retake of the assessment does not complete again; reconcile completes a session whose event was dropped; skipped concepts keep their due date; practice evidence changes no schedule; reader returns derived status; isolation (B gets 404 or nothing for A's sessions, schedule, concepts; composer never called with another learner's id); `review.completed` emitted in the same transaction as the outcomes. Component: due list, empty states, outcomes wording, forbidden words (`forgot`, `failed`, `overdue` as blame) absent from the UI copy. Mutation checks: non-demonstrated enrolled, early review advancing, `due` stored, unscoped read, outcome from other attempts' evidence.

## 18. Acceptance criteria

Only demonstrated concepts (or learner opt-ins) are scheduled; not-assessed concepts never are; due and overdue are derived at read time with no scheduler process; a completed review writes outcomes and moves the interval exactly as 9.6; completion is idempotent; a dropped event is repaired on read; review sessions are B6 `retention_check` assessments (no second grading path); the UI uses calm wording; isolation passes; B9 imports nothing from another phase; `migrations.test.ts` lists the three tables; `drizzle-kit generate` reports no schema changes for B9.

## 19. Implementation sequence

(1) Contracts and `PolicyConfig`; (2) pure `schedule`, `outcomes`, `eligibility` with tests; (3) schema and migration; (4) repository and engine (DB tests with mocks); (5) reader and consumer, reconcile; (6) handlers, routes, `b9.ts`; (7) Review page and widget; (8) mutation checks, docs, packaging.

## 20. Migration strategy

One additive migration `0009_retention` from `retention.ts` only. Never edit other migrations or `drizzle/meta/`. No FK to B6 tables (soft ids).

## 21. Integration instructions

Merge B9 after B6 and B7. Its runtime provides `revisionStatus`; B7 and B8 stop using the mock with no change. The integration owner: add the **Review** navigation entry (`/dashboard/review`) and place `ReviewDueWidget` on the dashboard; run the end-to-end workflow from the master plan (demonstrate, due, review, recalled, interval grows); confirm that a review attempt submitted through B6's attempt page completes the session through the event and, with the event dropped, through reconcile.

## 22. Deferred work

Per-concept difficulty and per-learner adaptation of intervals (FSRS-style); counting practice as review; notifications and reminders; calendar export; session length preferences; leech handling; subject-level review budgets; review of concepts across subjects. Record in `docs/engineering/DEFERRED_ENGINEERING.md`.

## 23. Known risks and edge cases

A learner who never returns accumulates due items (shown calmly, never penalised); the 24-hour open-session rule can leave a stale session until closed (learner can close it; a new one cannot start meanwhile, so the screen offers Close); a retention check with a concept lacking questions leaves it due indefinitely (reported: "no questions available yet"; B6 generates on compose so this is rare); `force_due` after a state regression can create a review for a concept B7 later re-promotes (harmless); clock changes (daylight time) are irrelevant because due is in UTC instants; the ladder's thresholds are uncalibrated (draft policy).

## 24. Decisions recorded

PD-5 default A; PD-7 defaults (ladder 1, 3, 7, 14, 30, 60, 120 days; 0.8 and 0.5); `due` is derived, never stored; sessions reuse B6; practice evidence does not move schedules in v1; eligibility is read from B7, never recomputed.
