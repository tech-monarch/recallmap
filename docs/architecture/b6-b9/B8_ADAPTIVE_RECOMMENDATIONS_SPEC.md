# B8 Adaptive Recommendation Engine: Implementation Specification

Contract version **1.0.0**. Self-contained for an agent that has not seen the conversation. Read first: `B6_B9_MASTER_INTEGRATION_PLAN.md` and `docs/architecture/LEARNER_STATE_POLICY.md` section 7 (rules R1 to R5). Baseline: the B5.5 package.

## 1. Phase purpose

B8 decides **what the learner should do next** and says **why**: a short, ranked, explainable list of recommendations per subject, each pointing at a real page where the learner can act (study the material, ask the companion, take a check, review). Recommendations come from deterministic rules over the confirmed knowledge graph, the learner's states (B7) and revision status (B9). AI never selects them.

## 2. Scope

Rule engine R0 to R5; ranking; per-subject recommendation list with history, accept and dismiss with feedback and cooldowns; learner-set **goals**; **learning path** (ordered concepts); deterministic explanations; refresh on events and on read; the API; the recommendation UI and a dashboard "next step" component; policy `recommendation` v1 draft.

## 3. Explicit exclusions

No states, evidence or assessments (B7, B6). No scheduling or due calculation (B9; B8 reads `due`). No AI selection or ranking (AI may only reword an explanation later; not built, DR-18). No generated study content. No gamification. No cross-learner or popularity signals. B8 never writes to another phase's tables and never creates assessments itself (it links to the Practice page).

## 4. Existing functionality to reuse

| Need | Reuse | Path |
|---|---|---|
| Confirmed graph, prerequisite edges (`from` is a prerequisite OF `to`), topics | `ConfirmedGraphReader` (real adapter) | `src/server/ports/graph-reader.ts` |
| Learner states, total over concepts | `LearnerStateReader` (mock until B7) | `src/server/ports/ports.ts`, `src/testing/learning/mocks.ts` |
| Due concepts | `RevisionStatusReader` (mock until B9) | same |
| Links to other phases' pages | `links.*`, `ROUTES` | `src/contracts/learning/routes.ts` |
| Events | `LearningEvents`, consumer id `b8` | `src/server/events/learning-events.ts` |
| Policy snapshots | `PolicyStore` kind `recommendation` | `src/server/events/policy-store.ts` |
| Where the learner studied a concept | `graph_evidence` (verified, read only) via `graphRepo.db` and `strpos`-checked quotes | baseline |
| Learning preferences | `PreferencesService.getLearning` | `src/server/modules/preferences/service.ts` |
| Demo to replace for signed-in learners | `recommendedActivities` in `lib/recallmap/progress.ts` and the dashboard cards (read only; the integration owner edits `app/dashboard/page.tsx`) | |
| Handler/test patterns | `companion-handlers.ts`, `buildStack` | |

## 5. Architecture and module design

```
src/server/modules/recommendations/
  policy.ts       PolicyConfig + DEFAULT_POLICY (v1 draft) + hash
  eligibility.ts  PURE: eligible(input) -> Candidate[]  (rules R0..R5)
  rank.ts         PURE: rank(candidates, policy, history) -> ranked, limited
  explain.ts      PURE: deterministic explanation + facts per candidate
  actions.ts      PURE: action for a candidate using links.* (no imports from other phases)
  path.ts         PURE: learningPath(graph, states, goals)
  repository.ts   recommendations, learning_goals (every function takes userId)
  engine.ts       RecommendationEngine: refresh(userId, subjectId), reconcile
  consumer.ts     EventConsumer id 'b8'
src/contracts/recommendations-api.ts
src/server/http/recommendation-handlers.ts
src/server/db/schema/recommendations.ts     2 tables
src/server/phases/b8.ts                      createB8Runtime: engine, consumer, handlers; provides nothing
components/recallmap/recommendations/        RecommendationList, RecommendationCard, GoalEditor, LearningPath, NextStepWidget
lib/recallmap/recommendations-api.ts
```
All of `eligibility`, `rank`, `explain`, `actions`, `path` are pure.

## 6. Database changes (migration `0008_recommendations`, schema file `recommendations.ts`)

Common: composite FK `(subject_id, user_id)` to `subjects` cascade; `concept_id` soft.

**`learning_goals`**: `id`; `title text` (1 to 120); `concept_ids jsonb` (1 to 30 uuids, soft); `target_date date null`; `status text` in (`active`,`achieved`,`archived`); `achieved_at null`; `created_at`; `updated_at`. Index `(user_id, subject_id, status)`. Limit 10 active goals per subject (service).

**`recommendations`**: `id`; `concept_id`; `concept_name text`; `rule_code text` in the six codes; `rank int`; `title text`; `explanation jsonb` (`{text, basis:'deterministic'|'ai', facts:string[]}`); `action jsonb` (`{type, label, href}`); `status text` in (`offered`,`accepted`,`dismissed`,`completed`,`expired`,`superseded`); `dismissed_reason text null` in (`not_relevant`,`too_easy`,`already_know_this`,`not_now`); `suppress_until timestamptz null`; `facts_hash text` (hash of the inputs that made it eligible, to avoid churn); `policy_version int`; `created_at`; `updated_at`; `acted_at null`. **Partial unique index** `(user_id, concept_id, rule_code) where status in ('offered','accepted')` (one live recommendation per concept and rule). Indexes `(user_id, subject_id, status, rank)`.

## 7. TypeScript contracts

Frozen cross-phase: `RecommendationDto`, `RULE_CODES`, `ACTION_TYPES`, `recommendedActionSchema` (href must start with `/dashboard/`), `RECOMMENDATION_STATUSES`, `DISMISSAL_REASONS`, `links.*`.

B8 API contracts (`src/contracts/recommendations-api.ts`): `RecommendationsResponse {items: RecommendationDto[], basis:'states'|'no_evidence'|'nothing_needed', message:string|null, policy:{version,status}, generatedAt}`; `DismissRequest {reason}`; `GoalDto {id, title, concepts:[{id,name}], targetDate:string|null, status, progress:{demonstrated:number, total:number}, achievedAt}`; `CreateGoalRequest {title, conceptIds: uuid[1..30], targetDate?: YYYY-MM-DD}`; `LearningPathResponse {steps:[{conceptId, name, state, prerequisites:string[], isNext:boolean, inGoal:boolean}], goalId:string|null}`.

`PolicyConfig`: `{ maxActive: 5, perConceptLimit: 1, perTopicLimit: 2, cooldownDays: {not_relevant: 30, too_easy: 14, already_know_this: 14, not_now: 3}, base: {R4_revision_due: 80, R1_prerequisite: 70, R3_repeated_difficulty: 65, R2_partial: 55, R5_ready_to_proceed: 50, R0_get_started: 40}, goalBoost: 15, overdueBonusPerDay: 1, overdueBonusCap: 20, startConcepts: 3, expireAfterDays: 21 }`.

## 8. API specifications

All `/api/v1`, session auth, foreign ids 404, standard errors, CSRF on writes. Reads call `events.drain(userId, {consumer:'b8'})` then `engine.refresh` if stale.

| Method and route | Body | Success | Errors | Limit |
|---|---|---|---|---|
| `GET /subjects/{id}/recommendations` | | `RecommendationsResponse` (at most `maxActive`, ranked) | 404 | |
| `POST /recommendations/{id}/accept` | none | 200 `RecommendationDto` (status `accepted`; the client then follows `action.href`) | 404; 409 `recommendation_not_actionable` if not `offered` | 60/min |
| `POST /recommendations/{id}/dismiss` | `DismissRequest` | 200 `RecommendationDto` (status `dismissed`, `suppress_until` set from the cooldown) | 404; 409 | 60/min |
| `GET /subjects/{id}/goals` | | `{items: GoalDto[]}` | 404 | |
| `POST /subjects/{id}/goals` | `CreateGoalRequest` | 201 `GoalDto` | 404 subject; 400 body; 400 `goal_concept_not_confirmed` if any id is not a confirmed concept; 409 over 10 active | 30/min |
| `DELETE /goals/{id}` | | 204 (status becomes `archived`; idempotent) | 404 | 30/min |
| `GET /subjects/{id}/learning-path?goalId` | | `LearningPathResponse` | 404 | |

## 9. Business logic

**9.1 Inputs** per refresh: confirmed graph; `LearnerStateReader.getSubjectStates` (total); `RevisionStatusReader.getSubjectRevisions`; active goals; this learner's recent recommendations (for cooldowns and churn control); verified `graph_evidence` per concept (to find a material to study).

**9.2 Eligibility** (pure; every rule fires only on stated facts):
- **R4 revision due:** `revision.status = due` and state is `demonstrated` or `partial`. Action `retention_check` -> `links.review(subjectId, conceptId)`.
- **R3 repeated difficulty:** state `suspected_gap` (by definition at least 2 sittings). Action `ask_companion` (`links.askCompanion(subjectId, conceptId)`) with a follow-up check offered after (`take_assessment` as a second recommendation only after the first is completed).
- **R1 prerequisite:** the concept is `partial` or `suspected_gap` **and** has a confirmed prerequisite that is not `demonstrated` (including `not_assessed`). The recommendation targets the **frontier prerequisite**: among that concept's undemonstrated prerequisites (transitively), one whose own prerequisites are all demonstrated; if several, the one with most dependents among undemonstrated targets. Action `review_prerequisite`: study its material (`links.studyMaterial`) if a verified source exists, otherwise `links.askCompanion`. *Clarification of the policy:* R1 is not raised for a `not_assessed` target, because "not assessed is not a weakness"; that target's prerequisite is handled by R5 or R0.
- **R2 partial:** state `partial` and not already covered by R1 for the same concept. Action `take_assessment` kind `follow_up` -> `links.takeAssessment(subjectId, [conceptId], "follow_up")`.
- **R5 ready to proceed:** state `not_assessed`, **all** confirmed prerequisites `demonstrated`, and (if prerequisites exist) at least one; or the concept has no prerequisites and is not a root already covered by R0. Action `take_assessment` kind `check` ("See what you know about X").
- **R0 get started:** the subject has confirmed concepts and **no** learner has any answer recorded for **any** concept (every state is `not_assessed` with `observedAnswers = 0`). Up to `startConcepts` (3) root concepts (no confirmed prerequisites), by number of dependents then name. Action `take_assessment` kind `check`, or `study_material` if the learner prefers reading (preference). Wording: "Find out what you already know about X".
A concept can be eligible under several rules; `rank` keeps the highest.

**9.3 Ranking** (pure): `score = base[rule] + (concept in an active goal ? goalBoost : 0) + (R4 ? min(overdueDays × overdueBonusPerDay, overdueBonusCap) : 0)`; ties by prerequisite depth ascending (shallower first), then concept name. Then apply: one per concept (`perConceptLimit`), at most `perTopicLimit` per topic, at most `maxActive` overall, and drop candidates whose `(concept, rule)` is within a dismissal cooldown (`suppress_until`). If a goal is active, candidates inside the goal's concept closure (goal concepts plus their prerequisites) are preferred by the boost only; others are not hidden.

**9.4 Explanations** (pure templates; `basis = 'deterministic'`; `facts` lists the numbers used): e.g. R4 "Foreign key was demonstrated and is due for review (3 days overdue)"; R1 "Your answers on Join have been mixed, and Foreign key, which it builds on, hasn't been demonstrated yet"; R2 "Join is partly there: 4 answers so far"; R5 "You've demonstrated everything Foreign key builds on, so you're ready to see what you know about it"; R0 "You haven't answered anything in this subject yet. Start by finding out what you already know." **Wording rule (tested):** for a concept whose state is `not_assessed`, the explanation and title never contain `weak`, `weakness`, `gap`, `struggl`, `poor`, `fail`, `behind`, `wrong`. A `suspected_gap` may use the approved word "suspected" or neutral phrasing; no alarm language anywhere.

**9.5 Lifecycle and churn control.** `refresh(userId, subjectId)`: compute candidates; compare with live (`offered` or `accepted`) rows by `(concept, rule)`: unchanged `facts_hash` -> keep (no new row, no rank flicker beyond reorder); changed facts -> update text and facts, keep id; no longer eligible -> `expired` if untouched or `superseded` if a different rule now applies to the concept (`superseded` when replaced, `expired` when simply no longer eligible); new -> insert `offered`. An `accepted` recommendation completes when the learner's later state for that concept changed or after `expireAfterDays` it expires. `completed` is set when the concept's state moved since acceptance. History is kept (rows are not deleted).

**9.6 Triggers.** Consumer `b8`: on `learner_state.changed` and `review.completed` call `refresh` for that subject (idempotent). Pull: the read path calls `refresh` if the newest state `computed_at` or revision change is newer than the newest recommendation `updated_at`, or the list is empty and the subject has confirmed concepts. A dead event only delays.

**9.7 Learning objectives and path.** A goal is a set of confirmed concepts. `progress.demonstrated` counts goal concepts currently `demonstrated`; the goal becomes `achieved` when all are (set during refresh, once). `learning-path`: topologically order the goal closure (or the whole confirmed graph without a goal) by prerequisite edges (the graph is acyclic; guard against cycles anyway by ignoring an edge that would create one), mark `isNext` for concepts with all prerequisites `demonstrated` that are not `demonstrated` themselves (at most 3), `inGoal`. The path is computed on read; no table.

**9.8 Insufficient evidence.** No evidence anywhere: R0 only, `basis = 'no_evidence'`. Some evidence but nothing eligible: empty list with `basis = 'nothing_needed'` and a calm message ("Nothing needs attention right now."); never invent a recommendation. Unavailable ports: the endpoint answers with the last stored recommendations and `message` "Recommendations may be out of date."

**9.9 Dismissal and feedback.** Dismiss sets `suppress_until = now + cooldownDays[reason]`. `already_know_this` also lets R5 or R2 offer a **check** next time (the action type `take_assessment`) instead of study actions for that concept. Feedback is stored on the row (reason) and reused only for this learner.

## 10. User workflows

Learner opens the dashboard (card "Your next step") or the subject's recommendations; reads up to five suggestions each with a reason; follows one (accept then navigate) or dismisses it with a reason; sets a goal ("understand joins") and sees how many of its concepts are demonstrated and the order to study them; after a check or review the list updates.

## 11. UI and UX requirements

`RecommendationCard`: title, one-sentence reason with a "Why this?" expander listing the facts, a primary action button, "Not now / Already know this / Not relevant / Too easy" dismiss menu. `NextStepWidget` for the dashboard (top recommendation plus link). `LearningPath`: ordered list with state badges using the shared `STATE_LABEL`; "Next" markers. `GoalEditor`: pick confirmed concepts, title, optional date. Empty states: no confirmed concepts (link to the Knowledge Map), no evidence yet (R0), nothing needed. Calm tone, no urgency or guilt, no streaks, no percentages as knowledge. Accessible, keyboard operable, mobile first. Do not edit `app/dashboard/page.tsx` or `nav.ts`: deliver the widget and describe the placement.

## 12. Error handling

Standard errors with `details.reason`. A failed refresh leaves existing recommendations untouched and is retried by the kit; the read path never returns a 500 for a refresh failure (it serves stored rows with the "may be out of date" message). Invalid dismiss reasons are 400. Accepting a non-offered recommendation is 409.

## 13. Security and authorization

Session auth; identity only from the session; every query scoped by `userId`; foreign recommendation, goal or concept ids are 404; goals may reference only the learner's own confirmed concepts; hrefs are built server-side from `links.*` and validated to start with `/dashboard/`; the client cannot supply an action. No learner content is sent anywhere. The consumer re-reads states through the port; event payloads are hints.

## 14. AI behaviour and limitations

None at runtime. The policy doc requires that an AI may rank or explain **only from the eligible set** and that the server rejects any id outside it (LS-21): B8 implements `selectFromEligible(ids, eligible)` as a pure guard now with a test, so a future AI step cannot add recommendations. The `recommendation_explanation` gateway task is learner content and refused in synthetic mode; not wired.

## 15. Dependencies

Consumes: `learnerState` (B7, mock until integration), `revisionStatus` (B9, mock until integration), `confirmedGraph` (real). Events: consumes `learner_state.changed`, `review.completed`; emits none. Provides no port.

## 16. Mock interfaces for unavailable dependencies

`MockLearnerStateProvider({ graph, states: { [conceptId]: 'partial', ... }, revisions, conflicting })` (total over `FIXTURE_GRAPH` concepts, so unassessed concepts are returned as `not_assessed`), `MockRevisionStatusProvider([revisionRow(conceptId, 'due', {overdueDays: 4})])`, `MockConfirmedGraphReader(FIXTURE_GRAPH)` or the real adapter; `createMockPortRegistry({ states, revisions })`. Realistic cases using `FIXTURE_GRAPH` (Table -> Primary key -> Foreign key -> Join; Primary key -> Index; Foreign key -> Normalisation; Transaction unconnected): new learner (all not assessed: R0 offers Table); Table demonstrated, Primary key not assessed (R5 offers Primary key); Foreign key suspected gap with Primary key partial (R3 for Foreign key, R1 target Primary key); Join partial with Foreign key partial (R2 and R1); Index demonstrated and due (R4); everything demonstrated (nothing needed). At integration, B7's real reader replaces the mock with no change; a conformance test runs the engine against the mock and the real reader on the same states.

## 17. Testing requirements

Unit (pure): each rule from the fixture cases above including the exclusion of R1 for a not-assessed target; ranking order, goal boost, overdue bonus, per-concept and per-topic limits, cooldown filtering; explanations (facts match inputs; the forbidden-words test across every template and every state); actions are `/dashboard/` links built from `links`; learning path ordering and `isNext`; cycle guard; the eligible-set guard (LS-21). Database (real PostgreSQL, mocks for states): refresh idempotent (same inputs, no new rows, ids stable); churn control; expire and supersede; unique live recommendation per concept and rule (the partial index); dismiss sets the cooldown and the next refresh respects it; accept then complete after a state change; consumer idempotency; reconcile repairs a dropped event; goals CRUD, limit of 10, only confirmed concepts, progress counts; isolation (B gets 404 for A's recommendation and goal ids and sees none of A's); events drain-then-read. Component: card, actions, dismiss menu, empty states, forbidden words absent, no percentages. Mutation checks: R1 raised for not-assessed targets, cooldown ignored, unscoped read, action href not validated, ineligible id accepted.

## 18. Acceptance criteria

A new learner sees R0 only and nothing that calls a concept weak; a not-assessed concept never appears in an R1, R2 or R3 recommendation or in any text as a problem; every recommendation has a rule code, facts and an `/dashboard/` action; refresh is idempotent; at most five live recommendations, one per concept; cooldowns respected; the eligible-set guard rejects an outside id; isolation passes; B8 imports nothing from another phase; `migrations.test.ts` lists the two tables; `drizzle-kit generate` reports no schema changes for B8.

## 19. Implementation sequence

(1) Contracts and `PolicyConfig`; (2) pure eligibility, rank, explain, actions, path with tests; (3) schema and migration; (4) repository and engine (DB tests with mocks); (5) consumer and reconcile; (6) handlers, routes, `b8.ts`; (7) goals; (8) UI and widget; (9) mutation checks, docs, packaging.

## 20. Migration strategy

One additive migration `0008_recommendations` from `recommendations.ts` only; the partial unique index is expressed in the schema (and checked in the SQL). Never edit other migrations or `drizzle/meta/`.

## 21. Integration instructions

Merge B8 last. Its consumer registers `b8`; its mocks are replaced by B7's and B9's real providers via `PortRegistry`. The integration owner places `NextStepWidget` on the dashboard and replaces the demo `recommendedActivities` cards for signed-in learners; runs the conformance tests (mock vs real states) and the end-to-end workflow; confirms R4 appears after B9 marks a concept due. Check links resolve: `/dashboard/practice` (B6), `/dashboard/review` (B9), `/dashboard/sessions?subject=...&focus=...` (B5, supported by the baseline).

## 22. Deferred work

AI reordering and rewording from the eligible set; learning-style personalisation beyond the saved preference; time-of-day or session-length awareness; recommending specific passages; cross-subject recommendations; notification delivery; A/B evaluation of rules; goal sharing. Record in `docs/engineering/DEFERRED_ENGINEERING.md`.

## 23. Known risks and edge cases

A dense graph with many undemonstrated prerequisites could produce a long frontier (limited by the per-topic and maximum counts); a learner who dismisses everything sees an empty list (honest); a subject with no prerequisite edges yields R0, R2, R3, R4 and R5 only for roots (acceptable); recommendations depend on B7's draft thresholds, so they shift when the policy is activated (a recompute and refresh follow); a deleted or merged concept expires its recommendations at the next refresh; `ask_companion` focus requires the B5 companion to accept `?focus=` (the baseline does).

## 24. Decisions recorded

**BLOCKED — PRODUCT DECISION REQUIRED (PD-8):** recommendation limits and cooldowns; proceed on the draft defaults (cap 5, one per concept, cooldowns 3, 14, 14, 30 days), kept in the versioned `recommendation` policy. R1 is limited to partial and suspected-gap targets (clarification of the policy, consistent with "not assessed is not a weakness"). History kept; no AI selection; learning paths computed on read.
