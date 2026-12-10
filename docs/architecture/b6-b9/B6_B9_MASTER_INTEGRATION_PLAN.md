# B6 to B9 Master Integration Plan

Status: **B5.5 architecture, contract version 1.0.0** (2026-12-04). Baseline: the B5 package (commit `6ff719e`) plus the B5.5 shared kit. This is the central reference for building B6 (Assessment), B7 (Learner Intelligence), B8 (Adaptive Recommendations) and B9 (Retention) as one connected system, with B7, B8 and B9 built in parallel by three agents while B6 is being built. Everything in `src/contracts/learning/`, `src/server/ports/`, `src/server/events/` and `src/testing/learning/` is real code with tests; this document explains it. Where this document and the code disagree, the code wins and the disagreement is a defect in this document.

## 1. Principles (apply to every phase)

1. **One source of truth per fact.** Concepts and connections: B4 (`concepts`, `concept_edges`). What a learner answered: B6 `assessment_evidence`. What it means: B7 `learner_concept_states`. What to do next: B8 `recommendations`. When to review: B9 `revision_status`. No phase copies another's facts; it reads them through a port.
2. **Evidence is observation, state is interpretation, recommendations are advice, schedules are time.** Evidence says "answered X". It never says "weak". Time passing never lowers a state; B9 schedules review instead.
3. **Not assessed is not a weakness.** Every reader that returns learner states is total over the confirmed concepts and returns `not_assessed` explicitly. No recommendation text may call a `not_assessed` concept a weakness, a gap or a problem.
4. **Events are triggers, tables are truth.** A lost event delays; it never corrupts. Every consumer is idempotent and can reconcile from the tables.
5. **Deterministic rules decide; AI only assists and never overrides.** No AI provider is approved (DR-18). Every phase works completely without one; AI paths are built behind the gateway, tested with a fake provider, and not wired.
6. **Learner isolation everywhere.** Every query is scoped by `user_id`; foreign ids are 404; composite `(id, user_id)` keys at the database level.
7. **Derived data is rebuildable.** B7 states, B8 recommendations and B9 outcomes can be recomputed from evidence and graph; only evidence, schedules' history and review sessions are primary.
8. **Lean.** No new infrastructure: no Redis, no microservices, no cron dependency (pg-boss `schedule` is off and the free-tier worker is not persistent, DR-21).

## 2. System architecture

```mermaid
flowchart LR
  subgraph Baseline["Baseline (B1 to B5, do not rewrite)"]
    L[Library and materials B3]
    G[Knowledge graph B4]
    C[Companion B5]
  end
  subgraph Kit["Shared kit (B5.5, frozen)"]
    CT[Contracts v1.0.0]
    P[Ports and PortRegistry]
    EV[Event outbox and dispatcher]
    PV[Policy versions]
  end
  B6[B6 Assessment]
  B7[B7 Learner intelligence]
  B8[B8 Recommendations]
  B9[B9 Retention]
  L --> G
  G -->|ConfirmedGraphReader| B6
  G -->|ConfirmedGraphReader| B7
  G -->|ConfirmedGraphReader| B8
  G -->|ConfirmedGraphReader| B9
  B6 -->|EvidenceReader| B7
  B6 -->|EvidenceReader| B9
  B6 -->|AssessmentComposer| B9
  B7 -->|LearnerStateReader| B8
  B7 -->|LearnerStateReader| B9
  B9 -->|RevisionStatusReader| B7
  B9 -->|RevisionStatusReader| B8
  B6 -. evidence.recorded .-> B7
  B6 -. evidence.recorded .-> B9
  B7 -. learner_state.changed .-> B8
  B7 -. learner_state.changed .-> B9
  B9 -. review.completed .-> B8
```

Solid arrows are **ports** (synchronous reads through `PortRegistry`); dotted arrows are **events** (the outbox). B7 reads B9's revision status and B9 reads B7's state: that is a cycle of ports, not of code. Neither imports the other; both are late-bound at composition. A test (`tests/learning-kit/kit.test.ts`) refuses any import between phase modules.

## 3. Dependency graph and the parallel plan

```mermaid
flowchart TD
  K[B5.5 kit: contracts, ports, events, mocks] --> B6
  K --> B7
  K --> B8
  K --> B9
  B6 -. real EvidenceReader, AssessmentComposer .-> B7
  B6 -. real EvidenceReader, AssessmentComposer .-> B9
  B7 -. real LearnerStateReader .-> B8
  B7 -. real LearnerStateReader .-> B9
  B9 -. real RevisionStatusReader .-> B7
  B9 -. real RevisionStatusReader .-> B8
  B6 --> I[Integration owner]
  B7 --> I
  B8 --> I
  B9 --> I
```

| Phase | Builds against (during parallel work) | Real provider arrives |
|---|---|---|
| B6 | Real B4 graph through `ConfirmedGraphReader`; real `LearningEvents` | Itself |
| B7 | `MockEvidenceProvider` (B6), `MockRevisionStatusProvider` (B9), real or mock graph | At integration |
| B8 | `MockLearnerStateProvider` (B7), `MockRevisionStatusProvider` (B9), real or mock graph | At integration |
| B9 | `MockEvidenceProvider` (B6), `MockAssessmentComposer` (B6), `MockLearnerStateProvider` (B7), real or mock graph | At integration |

All four start from the **same baseline commit** (the B5.5 package). Nobody waits for anybody. The mocks live in `src/testing/learning/`, validate their data against the same zod contracts the real providers use, and are refused by the production `PortRegistry` (it throws unless created with `allowMocks`, which only test code does).

## 4. Shared database model

Existing tables reused (read only by B6 to B9 unless stated): `users`, `subjects` (composite owner key `(id, user_id)` is the FK target for every learner table), `materials`, `material_texts`, `chunks`, `concepts`, `concept_edges`, `concept_aliases`, `graph_evidence`, `learning_preferences`, `conversations` (B5; unchanged). **Built names differ from the original schema plan** (section 22).

Kit tables (migration `0005_learning_kit`, already in the baseline): `learning_events`, `learning_event_deliveries`, `policy_versions`.

| Phase | Migration | Tables |
|---|---|---|
| B6 | `0006_assessment` | `assessment_questions`, `assessment_question_versions`, `assessment_question_sources`, `assessments`, `assessment_items`, `assessment_attempts`, `assessment_answers`, `assessment_evidence` |
| B7 | `0007_learner_intelligence` | `learner_concept_states`, `learner_state_transitions`, `misconception_patterns` |
| B8 | `0008_recommendations` | `learning_goals`, `recommendations` |
| B9 | `0009_retention` | `revision_status`, `review_sessions`, `review_outcomes` |

```mermaid
erDiagram
  subjects ||--o{ assessment_questions : has
  assessment_questions ||--o{ assessment_question_versions : versions
  assessment_question_versions ||--o{ assessment_question_sources : grounded_in
  subjects ||--o{ assessments : has
  assessments ||--o{ assessment_items : fixes
  assessments ||--o{ assessment_attempts : sittings
  assessment_attempts ||--o{ assessment_answers : answers
  assessment_answers ||--o| assessment_evidence : yields
  subjects ||--o{ learner_concept_states : classifies
  learner_concept_states ||--o{ learner_state_transitions : history
  subjects ||--o{ recommendations : offers
  subjects ||--o{ learning_goals : sets
  subjects ||--o{ revision_status : schedules
  subjects ||--o{ review_sessions : runs
  review_sessions ||--o{ review_outcomes : results
```

**Rules for every table:** carries `user_id` and `subject_id` with the composite foreign key `(subject_id, user_id) -> subjects(id, user_id) ON DELETE CASCADE` (deleting a subject deletes everything beneath it, the existing rule). Children of a phase table use the composite `(parent_id, user_id)` key. **Cross-phase references are soft**: a plain `uuid` column validated by the service, with no foreign key (so a phase's migration never depends on another phase's tables and runs alone). `concept_id` is always soft: concepts can be hard-deleted (B4) or merged (`merged_into_id`), and evidence must survive both. Optional later migration `0010_cross_phase_constraints` may add foreign keys after the merge (integration owner decision, not required).

**Concept handling (every phase):** store the `concept_id` as recorded plus a `concept_name` snapshot where history is shown; resolve through `ConfirmedGraphReader.resolveConcepts` when reading. `merged` resolves to the survivor; `deleted` (null) means the record stays for history and is outside progress, recommendations and schedules; `proposed` and `rejected` are outside progress.

**Deletion and retention summary**

| Event | B6 | B7 | B8 | B9 |
|---|---|---|---|---|
| Subject deleted | all rows cascade | cascade | cascade | cascade |
| Material deleted | quotes and question text derived from it erased (same transaction); questions retired `source_removed`; **evidence stays and still counts** (PD-2) | none (no material data) | recommendations naming it expire on next refresh | none |
| Concept deleted | questions retired `concept_removed` when found; evidence stays, outside progress | state and transitions kept for history, hidden from progress; reconcile drops state | recommendation expires | schedule row paused (`not_scheduled`) |
| Concept merged | evidence keeps old id | resolves to survivor on recompute | resolves | resolves; schedules merge to the earlier due date |
| Question flagged | question retired `quality_flag`; its evidence is **excluded** | recompute without it | n/a | n/a |
| Policy changed | n/a | recompute under the new version; old transitions keep their version | regenerate | reschedule only from future outcomes |

## 5. Shared contracts (frozen)

All in `src/contracts/learning/` (version `LEARNING_CONTRACT_VERSION = "1.0.0"`):

| File | Owner phase | Consumers | What |
|---|---|---|---|
| `common.ts` | central | all | ids, `KNOWLEDGE_STATES`, `REVISION_STATUSES`, `ASSESSMENT_KINDS`, `ConceptRef` |
| `evidence.ts` | B6 | B7, B9 | `AssessmentEvidence` (zod, with internal consistency refinements), query shapes |
| `learner-state.ts` | B7 | B8, B9, UI | `LearnerConceptStateDto`, `StateDerivation`, `StateTransitionDto`, `displayLabel()` |
| `retention.ts` | B9 | B7, B8 | `RevisionStatusRow`, `ReviewOutcome`, `review.completed` payload |
| `recommendations.ts` | B8 | UI | `RecommendationDto`, rule codes, action types |
| `events.ts` | central | all | `EVENT_TYPES` registry (owner and consumers), payload schemas, `parseEventPayload` |
| `errors.ts` | central | all | `LEARNING_REASONS` for `error.details.reason` |
| `routes.ts` | central | B8 mostly | canonical page routes and deep-link builders |
| `registry.ts` | central | tests | `PHASE_REGISTRY`: tables, owned paths, ports, events, migrations |

Each phase also writes its **own API contracts** (request and response shapes of its endpoints) in its own file (`src/contracts/assessment.ts`, `learner-intelligence.ts`, `recommendations-api.ts`, `retention-api.ts`). Those are owned by the phase and may change during the parallel work as long as they do not change anything above.

## 6. Ports (the only cross-phase reads) and their mocks

Defined in `src/server/ports/ports.ts`. Every call is scoped by `userId`; an implementation must never return another learner's data.

| Port | Provider | Consumers | Mock (in `src/testing/learning/mocks.ts`) |
|---|---|---|---|
| `evidence: EvidenceReader` | B6 | B7, B9 | `MockEvidenceProvider(items)` |
| `assessmentComposer: AssessmentComposer` | B6 | B9 | `MockAssessmentComposer({uncovered, unconfirmed})` |
| `learnerState: LearnerStateReader` | B7 | B8, B9 | `MockLearnerStateProvider({states, revisions, conflicting})` |
| `revisionStatus: RevisionStatusReader` | B9 | B7, B8 | `MockRevisionStatusProvider(rows)` |
| `confirmedGraph: ConfirmedGraphReader` | kit (real adapter `GraphRepositoryConfirmedReader`) | all | `MockConfirmedGraphReader(graph, merged)` |

`LearnerStateReader` is **total**: it returns one entry for every confirmed concept in the subject, `not_assessed` where nothing is recorded. The mock obeys this and a test proves it. Fixtures (`fixtures.ts`): `FX` ids, `FIXTURE_GRAPH` (7 confirmed concepts, 5 prerequisite edges, one unconnected concept), `EvidenceBuilder`, `policyScenarios()` (13 scenarios named after the LS-xx cases of `LEARNER_STATE_POLICY.md` with expected states, verified against a reference implementation of the v1 draft policy), `retentionScenario()`.

## 7. API boundaries

All endpoints follow the existing conventions: session cookie auth (Google OAuth), `Origin` and client header on writes (CSRF), strict zod bodies (unknown fields are 400), malformed or foreign ids are `404`, errors are the standard body with an optional `details.reason` from `LEARNING_REASONS`, per-learner rate limits, cursor pagination (`?cursor=` and `limit`, opaque cursor, newest first unless stated). A phase's endpoints live only under its own route directories (registry `routes`).

| Phase | Endpoints (full specs in the phase documents) |
|---|---|
| B6 | `POST /subjects/{id}/questions/generate`, `GET /subjects/{id}/questions`, `GET /questions/{id}`, `POST /questions/{id}/flag`, `GET /subjects/{id}/assessment-coverage`, `POST /subjects/{id}/assessments`, `GET /subjects/{id}/assessments`, `GET /assessments/{id}`, `POST /assessments/{id}/attempts`, `GET /attempts/{id}`, `PUT /attempts/{id}/answers/{position}`, `POST /attempts/{id}/submit`, `POST /attempts/{id}/abandon` |
| B7 | `GET /subjects/{id}/learner-state`, `GET /concepts/{id}/learner-state`, `GET /subjects/{id}/learner-state/history`, `GET /subjects/{id}/learner-state/misconceptions`, `POST /subjects/{id}/learner-state/recompute` |
| B8 | `GET /subjects/{id}/recommendations`, `POST /recommendations/{id}/accept`, `POST /recommendations/{id}/dismiss`, `GET and POST /subjects/{id}/goals`, `DELETE /goals/{id}`, `GET /subjects/{id}/learning-path` |
| B9 | `GET /subjects/{id}/review`, `POST /subjects/{id}/review/sessions`, `GET /review-sessions/{id}`, `POST /review-sessions/{id}/close`, `PUT and DELETE /subjects/{id}/review/concepts/{conceptId}`, `GET /subjects/{id}/review/schedule` |

(All paths are under `/api/v1/`.)

## 8. Events and workflows

Registry: `EVENT_TYPES` in `src/contracts/learning/events.ts`.

| Event | Producer | Consumers | When | Payload (zod in `events.ts`) |
|---|---|---|---|---|
| `evidence.recorded` | B6 | B7, B9 | In the transaction that grades an attempt and writes evidence | attemptId, assessmentId, assessmentKind, evidenceIds, conceptIds, maxSeq |
| `evidence.exclusion_changed` | B6 | B7 | In the transaction that flags a question | evidenceIds, conceptIds, reason |
| `learner_state.changed` | B7 | B8, B9 | In the transaction that rewrites states | touched, changed [{conceptId, from, to}], policyVersion |
| `review.completed` | B9 | B8 | In the transaction that records review outcomes | sessionId, assessmentId, outcomes |

**Guarantees** (implemented and tested in `src/server/events/learning-events.ts`):
- **Transactional:** `emit(tx, ...)` writes the event and one delivery row per consumer in the producer's transaction. A rollback leaves no event.
- **Ordered:** deliveries are claimed oldest first per (learner, consumer) under a lease; a failure stops that consumer for that learner so order is kept.
- **At-least-once and idempotent:** consumers may see an event twice; they must be idempotent. A `dedupeKey` (for example `attempt:<id>`) makes a repeated emit a no-op.
- **Retry:** exponential backoff (5 s doubling, capped at 15 minutes), 8 attempts, then `dead` (skipped; the consumer's reconcile path repairs). Only an error code is stored.
- **No cron, no worker needed:** a producer calls `events.drainAfterCommit(userId)` after commit (best effort, never throws); a consumer's read path calls `events.drain(userId)` before reading (read-your-writes); a worker may also drain. Time comes from the database `now()`.
- **Reconcile:** every consumer has a pull path that rebuilds its output from tables: B7 recomputes states from evidence, B8 recomputes recommendations from states and graph, B9 rebuilds outcomes from evidence. A dead or lost event therefore only delays.

```mermaid
sequenceDiagram
  participant L as Learner
  participant B6 as B6 submit
  participant DB as PostgreSQL
  participant EV as Event dispatcher
  participant B7 as B7 state engine
  participant B9 as B9 retention
  participant B8 as B8 recommendations
  L->>B6: POST /attempts/{id}/submit
  B6->>DB: one transaction: grade answers, write evidence, close attempt, emit evidence.recorded
  B6->>EV: drainAfterCommit(user)
  EV->>B7: evidence.recorded
  B7->>DB: one transaction: derive states, write transitions, emit learner_state.changed
  EV->>B9: evidence.recorded (retention_check only changes schedules)
  EV->>B8: learner_state.changed
  B8->>DB: refresh recommendations for touched concepts
  L->>B7: GET /learner-state (drain first, then read)
```

## 9. Module and file ownership

Authoritative and machine-checked: `PHASE_REGISTRY` and `INTEGRATION_OWNER_FILES` in `src/contracts/learning/registry.ts` (tests refuse overlap).

| Phase | Only this phase creates or edits |
|---|---|
| B6 | `src/server/modules/assessment/`, `src/server/http/assessment-handlers.ts`, `src/contracts/assessment.ts`, `src/server/db/schema/assessment.ts`, `src/server/phases/b6.ts`, `components/recallmap/practice/`, `lib/recallmap/assessment-api.ts`, `app/dashboard/practice/`, B6 API route directories, its tests |
| B7 | `src/server/modules/learner-intelligence/`, `src/server/http/learner-state-handlers.ts`, `src/contracts/learner-intelligence.ts`, `src/server/db/schema/learner-intelligence.ts`, `src/server/phases/b7.ts`, `components/recallmap/progress/`, `ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx`, `lib/recallmap/learner-state-api.ts`, its routes and tests |
| B8 | `src/server/modules/recommendations/`, `src/server/http/recommendation-handlers.ts`, `src/contracts/recommendations-api.ts`, `src/server/db/schema/recommendations.ts`, `src/server/phases/b8.ts`, `components/recallmap/recommendations/`, `lib/recallmap/recommendations-api.ts`, its routes and tests |
| B9 | `src/server/modules/retention/`, `src/server/http/retention-handlers.ts`, `src/contracts/retention-api.ts`, `src/server/db/schema/retention.ts`, `src/server/phases/b9.ts`, `components/recallmap/review/`, `lib/recallmap/retention-api.ts`, `app/dashboard/review/`, its routes and tests |
| **Integration owner only** | `src/contracts/learning/`, `src/server/composition.ts`, `src/server/phases/index.ts`, `src/server/events/`, `src/server/ports/`, `src/server/db/schema/index.ts` and `learning-kit.ts`, `drizzle/meta/`, `lib/recallmap/nav.ts`, `app/dashboard/page.tsx`, `src/server/jobs/`, `src/server/modules/library/materials-service.ts`, `package.json`, `package-lock.json`, `docs/milestones/DECISION_REGISTER.md` |

A phase that needs a dashboard widget or a navigation entry **delivers the component** in its own directory and describes the wiring in its handoff notes; the integration owner edits the dashboard page and the navigation. (Exception for sequencing: B6 adds its single Practice navigation line, because it ships first.) The baseline files `StudyWorkspace.tsx`, B5 companion files and all B1 to B4 files are read only for B6 to B9.

**Phase seam** (`src/server/phases/bN.ts`): `createBNRuntime(deps)` receives `PhaseDeps` (db, logger, config, `authed`, `ports`, `events`, `policy`, `graphRepo`, `prefs`, `limiter`) and returns `{ handlers, consumers, materialHooks, provides }`. Route files call `getAuthRuntime().phases.bN.handlers.<name>(req, routeCtx)`. This is how a phase is wired without touching `composition.ts`.

## 10. Contract change requests

During parallel work **no agent edits `src/contracts/learning/`, `src/server/ports/` or `src/server/events/`**. If a contract is wrong or insufficient: (1) work around it inside the phase's own files; (2) record a **Contract Change Request** in the delivery notes: contract file, exact proposed change, why, which phases are affected, whether it is backward compatible (adding an optional field is; renaming or tightening is not). The integration owner decides, edits the contract once, bumps `LEARNING_CONTRACT_VERSION`, updates mocks and fixtures, and tells the affected phases. B6 (the phase implemented first by the architect) may correct a contract during its own implementation only by following the same steps and updating section 5 and the other three specifications in the same commit.

## 11. Migration coordination

- Reserved, in this order: `0005_learning_kit` (baseline), `0006_assessment`, `0007_learner_intelligence`, `0008_recommendations`, `0009_retention`.
- A phase writes **one** migration with its reserved number and name, from its own schema file only. It generates with `npx drizzle-kit generate --name <reserved name>`, then confirms the file is numbered as reserved; if drizzle numbers it differently because of the local journal, it renames the SQL file and its journal entry to the reserved number. It does not commit changes to any other migration.
- **Meta snapshots (`drizzle/meta/`) belong to the integration owner.** A phase delivers its SQL file and the journal entry in its notes; its own `drizzle/meta/000N_snapshot.json` is delivered but treated as advisory.
- At integration: copy the four SQL files in reserved order; append their four journal entries; then run `npx drizzle-kit generate` against the merged schema. **The result must report "No schema changes".** If it produces a migration, a phase's SQL does not match its schema file: fix the SQL (not the schema) unless the schema is wrong, and re-run. Regenerate `meta/` snapshots only if drizzle-kit requires it, in reserved order.
- No migration may alter or drop an existing table or column (B3 to B5 tables, kit tables). Additive only. No cross-phase foreign keys (soft references).
- Hand-written SQL (triggers) appended to a phase migration after a `--> statement-breakpoint` line is preserved by the integration owner and must be re-checked after any regeneration.
- `tests/server/db/migrations.test.ts` lists the exact tables of an empty migrated database; the integration owner updates that list once, for all four phases.

## 12. The learner journey and what can go wrong

```mermaid
flowchart TD
  M[Materials uploaded and processed B3] --> K[Concepts extracted and confirmed B4]
  K --> S[Learning: read and ask the companion B5]
  K --> Q[Questions generated from confirmed concepts and verified passages B6]
  Q --> A[Assessment attempt B6]
  A -->|graded answers| E[Evidence B6]
  E -->|evidence.recorded| U[Learner states and transitions B7]
  U -->|learner_state.changed| R[Recommendations B8]
  U -->|eligible: demonstrated| V[Retention schedule B9]
  V -->|due| W[Review session = retention_check assessment B6]
  W --> E
  R -->|take_assessment| A
  R -->|study_material or ask_companion| S
  R -->|retention_check| W
```

| Situation | What happens, and who handles it |
|---|---|
| Answer skipped, or blank | No evidence (PD-4 default). Attempt summary counts it as skipped. Never a wrong answer. |
| Answer cannot be graded (needs AI that is not available, or confidence below the floor) | Answer stored `ungradable` or `needs_review`, shown honestly to the learner, no evidence. |
| Grading transaction fails | Nothing is written; the attempt stays in progress; the learner retries. Submit is idempotent. |
| Concept not confirmed / no validated question for a concept | Compose reports it in `skipped` with a reason; never silently dropped, never an empty assessment. When nothing at all can be asked, compose fails with `validation_failed` and `details.reason` of `concept_not_confirmed` or `no_validated_questions` (HTTP 400: the frozen error table in `src/contracts/errors.ts` has no 422 for this; corrected in B6, see the delivery notes). |
| Material deleted | B6 erases quotes and question text derived from it, retires those questions; evidence stays and counts (PD-2); B5 and B4 erase theirs. B8 stops pointing at it. |
| Material changed (re-processed) so a quote no longer exists | Question is retired `source_changed` the next time it would be served; evidence stays. |
| Concept deleted | Evidence stays for history; B7/B8/B9 hide it from progress, recommendations, schedules. |
| Concept merged | Evidence keeps the old id; every reader resolves to the survivor. |
| Question flagged bad | Question retired, its evidence excluded from derivation (`evidence.exclusion_changed`); B7 recomputes. |
| Conflicting results (right, then wrong, then right) | B7 flags `conflictingEvidence` and keeps its state rules; B8/B9 never treat the flag as a gap. |
| Missing evidence (new learner, new concept) | `not_assessed`; B8 offers "get started" (R0) or "check what you know", never a weakness. B9 schedules nothing. |
| Event lost or dead | Consumers reconcile on read; nothing is corrupted. |
| Provider not approved | B6 uses the rule-based generator and deterministic grading; B7, B8, B9 use deterministic rules and template explanations. AI paths exist and are refused by the gateway in synthetic mode. |

## 13. Integration sequence

1. Verify the baseline and each package (manifest, bundle, commit; see `INTEGRATION_OWNER_HANDOFF.md`).
2. Merge **B6** first (it provides the evidence and composer ports). Run its tests.
3. Merge **B7**: replace B7's mock evidence provider by B6's real one (registration happens in `phases/index.ts`; B7's own tests keep using the mock).
4. Merge **B9**: it needs B6 (evidence, composer) and B7 (state).
5. Merge **B8**: it needs B7 and B9.
6. Consolidate migrations, update the migration test, run `drizzle-kit generate` ("No schema changes").
7. Wire the dashboard widgets and navigation (integration owner).
8. Run the integrated end-to-end workflow (section 16) and the full acceptance list (section 17).
9. Produce recovery and release packages.

Order rationale: B6 first because everything else consumes it; B8 last because it consumes the most. Merging in a different order is possible because nothing imports across phases, but the order above gives the earliest real-data test of each port.

## 14. Mock replacement strategy

No consumer code changes. At integration the phase runtimes register their real ports (`provides` in their `createBNRuntime`), and `PortRegistry` returns them. Steps per mock: (1) confirm the real provider's output validates against the same zod contract the mock used (each phase's tests include a **conformance test**: run the mock and the real provider on the same data and compare); (2) delete nothing: the mocks stay in `src/testing/learning/` for unit tests; (3) run the consumer's DB-level tests with the real provider; (4) check no production code imports `src/testing/` (existing test).

## 15. Conflict resolution

Because ownership is disjoint, a true conflict can only occur in an integration-owner file or from an agent breaking the rules. Procedure: (1) for an integration-owner file edited by an agent, take the agent's change as a **request**, re-apply it by hand; (2) for a contract edit by an agent, reject it and treat it as a Contract Change Request; (3) for two phases touching one non-owned file, take neither diff wholesale: identify the intent of each in the handoff notes, implement both intents in the file, add a test; (4) for duplicated types, keep the one in `src/contracts/learning/` and delete the other, re-pointing imports; (5) never resolve by "take theirs" or "take ours" on a file the other side also changed without reading both.

## 16. Test strategy and end-to-end workflows

Layers (every phase): **unit** (pure logic, no DB), **database** (real PostgreSQL, real session path, `tests/server/db/`), **API/HTTP** (through the real handlers; the repository's `scripts/e2e-server.sh` runs the production build), **authorization and isolation** (404 for another learner's ids at route, repository and database level), **evidence integrity**, **failure and retry**, **component** (jsdom). Mutation checks on security-critical rules (as in B4 and B5): break a rule, confirm a test notices. Counts are not a goal.

Integrated end-to-end workflows (integration owner implements as database-level scenario tests, then a real-server script section):
1. **Happy path:** sample subject, processed, concepts confirmed; generate questions; compose a check; answer; submit; evidence recorded; states appear (partial, then demonstrated after a second sitting); recommendations update; the demonstrated concept enters the review schedule; due review session is a `retention_check`; recalled moves the interval up.
2. **Not assessed stays not assessed:** a confirmed concept never answered has no state row, shows `not_assessed`, has no schedule, and no recommendation calls it a weakness.
3. **Skipped answers:** a fully skipped attempt creates no evidence and no state change.
4. **Flagged question:** flag, evidence excluded, state recomputed, event delivered once.
5. **Material deletion:** quotes erased in questions, answers' feedback and companion; evidence still counted; nothing else lost.
6. **Concept merge and delete:** states and schedules follow the survivor; deleted concept leaves history only.
7. **Isolation:** learner B cannot read, submit to, flag, recommend on, or schedule anything of learner A, through any endpoint.
8. **AI gate:** with the gateway in synthetic mode, no phase calls a provider; AI paths fail closed.
9. **Lost event:** drop a delivery; the next read of B7/B8/B9 reconciles.
10. **Synthetic data does not leak:** sample (synthetic) subjects and mock data never appear in a real account's results; mocks are not registrable in the application.

## 17. Integration acceptance criteria

The integrated project is acceptable when **all** hold: baseline B1 to B5 test suites unchanged and passing; each phase's own suites pass; the ten workflows above pass; `drizzle-kit generate` reports no schema changes and a fresh database migrates `0000` to `0009`; `check:cycles`, typecheck and lint clean; `check:docs` passes with the phase documents updated; every port is `real` in `PortRegistry.describe()` in the running application and none is `mock`; no secret, `.env`, or learner data in the package; the AI gate tests pass; the demo (signed-out) experience is unchanged; the manifest, bundle and ZIP agree on one commit.

## 18. Product decisions

Each is **BLOCKED — PRODUCT DECISION REQUIRED** for final approval. Work does not stop: every phase implements the stated default, and the default is reversible by configuration or one small change.

| ID | Decision | Options | Recommended default (implemented) | Affects |
|---|---|---|---|---|
| PD-1 (= DR-04) | Learner-state thresholds, window, weights; Choices A, B, C of `LEARNER_STATE_POLICY.md` | as in that document | Draft v1: Choice A (a single weak first sitting cannot demote), `sessions_demo = 2`; shipped as policy version `draft`, activated by the owner after shadow review | B7, B8, B9 |
| PD-2 | Does evidence from a question whose source material was later deleted or changed still count? | (A) yes, evidence is about the learner's answer; (B) no | **A.** The question text is erased; the answer record stays and counts | B6, B7 |
| PD-3 | Do questions not grounded in a verified source passage count as evidence? | (A) no, practice only; (B) yes with lower weight | **A.** Only source-grounded questions yield evidence (the learner-state policy assesses understanding of their own materials) | B6, B7 |
| PD-4 | Skipped or "I don't know" answers | (A) no evidence; (B) count as incorrect | **A.** Not assessed is not a weakness | B6, B7 |
| PD-5 | Which concepts enter review | (A) only `demonstrated`, learner may add others; (B) demonstrated and partial; (C) all assessed | **A.** | B9, B8 |
| PD-6 | Rule-based (non-AI, local) question generation on the learner's own materials | (A) allowed; (B) synthetic materials only | **A** (same reasoning as DR-39 point 3) | B6 |
| PD-7 | Review ladder and outcome thresholds | as in the B9 spec | 1, 3, 7, 14, 30, 60, 120 days; recalled at average score 0.8 or more; forgot below 0.5; draft policy `retention` v1 | B9 |
| PD-8 | Recommendation limits and cooldowns | as in the B8 spec | At most 5 active; one per concept; dismissal cooldown 7 days; draft policy `recommendation` v1 | B8 |
| DR-18 | Approve an AI provider | unchanged | No provider. All AI paths stay unwired | all |

## 19. Known risks

1. **Draft learner-state thresholds are unvalidated** (PD-1, KI-45). Mitigation: versioned immutable policy snapshots, shadow mode, recompute on activation.
2. **Rule-based questions are modest.** Quality is bounded by the source sentences; the cloze and "which concept" patterns can feel mechanical. Mitigation: deterministic validation, learner flagging, honest labelling; AI generation built behind the gateway for later.
3. **Parallel agents drift.** Mitigation: frozen contracts, mocks that validate, structural tests, disjoint ownership, conformance tests at integration.
4. **Outbox growth** if a consumer is never wired: pending deliveries accumulate. Mitigation: documented; clean-up of old `done` rows deferred.
5. **Event ordering across consumers** is per consumer, not global; consumers must not assume another consumer has run. Mitigation: reconcile paths.
6. **Single-region free-tier database** has no horizontal scaling; evidence and event tables grow with use. Indexes are specified; archiving is deferred.
7. **The demo experience diverges from the real one** (different rules in `lib/recallmap/progress.ts`). Mitigation: signed-in screens use server states only; demo stays labelled demonstration.
8. **Minor learners** (DR-15 and the retention policy DR-27 still open): evidence is a record of a child's performance. Mitigation: deletion cascades work today; the policy decision stays open.

9. **B9's review route collides with a baseline file** (found while implementing B6). `app/api/v1/subjects/[id]/review/route.ts` already exists (B4 graph bulk review, exports `POST` only). B9's `GET /subjects/{id}/review`, `GET .../review/schedule` and `POST .../review/sessions` share the path prefix, so B9 must add `GET` to that file or move its overview endpoint; the integration owner decides (two safe options in `docs/phases/B6_DELIVERY.md`). Nothing in B6 depends on it.
10. **Every phase must edit `docs/handoff/CURRENT_PROJECT_STATE.md`**: `npm run check:docs` fails unless every route, table and migration appears in it, so the integration owner handoff's list of expected overlapping files is incomplete. Expect textual conflicts there (and in `docs/handoff/TESTING_AND_VERIFICATION.md`, `docs/CHANGELOG.md`, `docs/milestones/CURRENT_STATUS.md`, `docs/API_CONTRACTS.md` and the sidebar assertion in `tests/recallmap-foundation.test.ts`). Resolve by keeping every phase's block (they are separate sections), then re-run `check:docs`.
11. **The real `AssessmentComposer` fails where the original mock returned an empty result** (CCR-B6-1, resolved in the kit's mock and in the port's documentation; B9 must treat a failed compose as "no session stored").

## 20. Deployment considerations

Render free tier: the app is the only always-on process; the worker is dev-embedded or on demand (DR-21). Nothing in B6 to B9 requires the worker: events drain in the request path. If a persistent worker is later available, it may call `events.drain(userId)` for active learners; no code change. Migrations run with `npm run db:migrate` before the app starts; all new migrations are additive and safe to run on a database that already has B5 data. Feature exposure: each phase's pages are visible only when its runtime provides handlers; a missing phase's endpoints answer `404`/not configured. No new environment variable is introduced; no new service.

## 21. Verification of this plan

`tests/learning-kit/kit.test.ts` checks that: tables have one owner each; migrations are reserved in order; no path is owned twice or overlaps an integration-owner path; every port has a provider and a mock; every event has a registered owner and consumers; no phase imports another; nothing in the application imports the mocks. `tests/learning-kit/docs.test.ts` checks that this plan names every table, port, event and reserved migration in the registry.

## 22. Where the documents and the code disagreed (resolved)

| # | Document said | Code actually has | Resolution |
|---|---|---|---|
| 1 | `docs/architecture/DATABASE_SCHEMA.md` planned `concept_prerequisites`, `concept_sources`, `conversations` and `messages` | `concept_edges`, `graph_evidence`, `conversations`, `conversation_messages`, `message_sources` | The built names are authoritative; the phase specs use them. The planned note in `DATABASE_SCHEMA.md` is marked superseded. |
| 2 | Original roadmap: B5 learning and assessment, B6 adaptive intelligence | Owner brief: B5 companion, B6 assessment, B7 intelligence, B8 recommendations, B9 retention | The owner's numbering is authoritative (DR-39, DR-42). |
| 3 | UI types use `suspected-gap` and `not-assessed` (hyphens) | Policy and the contracts use underscores | Contracts use underscores; map at the UI edge in the B7 adapter. |
| 4 | Demo derivations in `lib/recallmap/progress.ts` use their own rules | `LEARNER_STATE_POLICY.md` defines different rules | Signed-in screens use server states from B7 only; demo stays demonstration. |
| 5 | Learner-state policy section 6: state transitions are written in the same transaction as the evidence insert | Phases are developed separately and the worker is not persistent | State derivation is a consumer of `evidence.recorded` (outbox, plus pull on read). Each derivation writes states and transitions atomically for the exact evidence set it used. Recorded as DR-42. |
| 6 | Planned tables `activities` and a per-phase `policy_versions` | Neither exists | History is derived (attempts, transitions, review outcomes, conversations); `policy_versions` is one shared kit table with a `kind`. |
| 7 | Planned names `questions`, `question_versions`, `attempts`, `answers`, `evidence` | Not built | Renamed with an `assessment_` prefix to avoid ambiguity with companion tables. |
| 8 | Section 12 said `no_validated_questions` is HTTP 422 | `src/contracts/errors.ts` maps `validation_failed` to 400 and has no 422 for it | 400 with `details.reason` (B6). The code is authoritative. |
| 9 | `MockAssessmentComposer` returned `questionCount: 0` when nothing could be asked | The spec and the real composer fail | The mock now fails the same way (CCR-B6-1); a conformance test compares them. |
