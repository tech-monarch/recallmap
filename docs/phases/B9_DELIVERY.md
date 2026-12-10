# B9 Delivery: Retention Engine

Phase B9, built on the B5.5 r1 baseline (commit `c53fb40de1f26a1f586c2559bb11d6b8f1846966`, branch `b5.5`) on branch `b9-retention`. Contract version 1.0.0. Nothing was pushed.

> **Read this first: verification status.** The sandbox this was built in had **no PostgreSQL, no network, Node 22 (the project requires 24), and no `node_modules`** (`vitest`, `drizzle-orm`, `pg`, `next`, `jsdom` and others were unavailable). Therefore **`npm ci`, the project typecheck, lint, cycles, the official vitest run, every database test, every component test, the end-to-end script, `drizzle-kit generate` and `check:docs` were NOT run.** What was executed is listed exactly in "Verification of the delivery". Treat everything not listed there as **written but unverified**. Section "Commands for final verification" is what the next person must run.

## Summary

B9 helps a learner keep what they have demonstrated. It is built as the specification describes:

- **Pure logic** (`src/server/modules/retention/`): the interval ladder and outcome rules (`schedule.ts`), outcomes from B6 evidence (`outcomes.ts`), eligibility from B7 states (`eligibility.ts`), the draft policy (`policy.ts`), calm wording (`text.ts`).
- **Three tables and one migration** `0009_retention`: `revision_status`, `review_sessions`, `review_outcomes`. `due` is never stored; it is derived at read time.
- **Engine** (`engine.ts`): sync from states, start a review (a B6 `retention_check` assessment through `AssessmentComposer`; no second grading path), completion from evidence in one transaction with the `review.completed` event, close, opt in and out, pull reconcile on every read.
- **Port provider** `RetentionReader` for `revisionStatus` (B7 label, B8 rule R4); **event consumer** `b9`.
- **API** (7 endpoints), the **Review page**, `ReviewDueWidget`, and a client library.

It consumes `evidence`, `assessmentComposer`, `learnerState`, `confirmedGraph` only through `deps.ports.require(...)` and events; it imports no other phase and no mock.

## Baseline and final test numbers

| Suite | Baseline (as reported by the B5.5 r1 manifest; **not reproduced here**) | Final |
|---|---|---|
| Unit and component (vitest) | 426 | **not run**; B9 adds 45 pure-logic tests, 13 component tests |
| Database (vitest, PostgreSQL 16) | 249 | **not run**; B9 adds 33 database tests |
| Real-server end-to-end | 200 | not run |
| Typecheck, lint, cycles, `check:docs` | pass, 1 lint warning | not run |

**What was run:** the 45 pure-logic tests (`schedule`, `outcomes`, `eligibility`, `conformance`) were executed with `tsx` under a **temporary minimal stand-in for vitest and with zod 3.25** (the project pins vitest 5 and zod 4): **45 passed, 0 failed**. The stand-in is sandbox-only and not in the package. This is real evidence for the pure rules and not a substitute for the official run.

## Files changed

Everything is inside B9's ownership except one advisory file. `git diff --stat c53fb40..HEAD` is in `docs/phases/B9_FILES_CHANGED.txt`.

Edited: `src/server/phases/b9.ts` (the seam, replaced), `src/server/db/schema/retention.ts` (the reserved empty file, filled), `drizzle/meta/_journal.json` (**one entry appended**, advisory; see Migration record), `docs/engineering/DEFERRED_ENGINEERING.md` (an append-only B9 block).

## New files

- `src/contracts/retention-api.ts`
- `src/server/modules/retention/`: `types.ts`, `policy.ts`, `schedule.ts`, `outcomes.ts`, `eligibility.ts`, `text.ts`, `dto.ts`, `repository.ts`, `engine.ts`, `reader.ts`, `consumer.ts`
- `src/server/http/retention-handlers.ts`
- Routes: `app/api/v1/subjects/[id]/review/{overview,schedule,sessions}/route.ts`, `.../review/concepts/[conceptId]/route.ts`, `app/api/v1/review-sessions/[id]/route.ts`, `app/api/v1/review-sessions/[id]/close/route.ts`
- `app/dashboard/review/page.tsx`, `components/recallmap/review/` (`ReviewHome`, `DueList`, `UpcomingList` (also `EligibleList`), `ReviewHistory`, `ReviewDueWidget`, `wording.ts`), `lib/recallmap/retention-api.ts`
- `drizzle/0009_retention.sql`
- Tests: `tests/server/retention/{schedule,outcomes,eligibility,conformance}.test.ts`, `tests/server/db/retention.test.ts`, `tests/retention-ui.test.tsx`
- `docs/phases/B9_DELIVERY.md` (this file)

## Migration record

- **File:** `drizzle/0009_retention.sql`, from `src/server/db/schema/retention.ts` only. Creates the three tables, their check constraints, composite foreign keys `(subject_id, user_id)` to `subjects` (cascade), `(session_id, user_id)` from outcomes to sessions (cascade), and four indexes, including the partial unique index `review_sessions_one_open_uq` (one open review per learner and subject, enforced by the database).
- **No other migration or existing table was altered. No hand-written trigger SQL.** No cross-phase foreign key: `concept_id`, `assessment_id`, `attempt_id` are soft.
- **The SQL was written by hand in drizzle-kit's output style because `drizzle-kit` could not be installed.** So "`drizzle-kit generate` reports no schema changes" is **unverified**. If it generates anything, the SQL differs from the schema in some detail: make the schema file the truth, fix the SQL, delete the generated file (INTEGRATION_OWNER_HANDOFF section 12).
- **Journal entry** (appended to `drizzle/meta/_journal.json`; needed so the migrator applies it): `{"idx": 6, "version": "7", "when": 1796450000000, "tag": "0009_retention", "breakpoints": true}`. `idx` 6 is local; the integration owner re-indexes by union. **No snapshot** (`0009_snapshot.json`) was produced (it needs drizzle-kit); the integration owner regenerates `meta/`.
- **Apply:** `npm run db:migrate` (or `runMigrations`) after `0005`.

## Mocks and adapters used or created

Used (tests only): `MockEvidenceProvider`, `MockAssessmentComposer`, `MockLearnerStateProvider`, `MockConfirmedGraphReader` from `src/testing/learning/`. The database test wraps them in thin labelled-mock objects so a test can change states and evidence mid-test; those wrappers live in the test file. **Created:** none in application code. `RetentionReader` is the real provider of `revisionStatus`. No application file imports a mock.

## Event consumers and events

- **Consumer** `b9` (`consumer.ts`): `evidence.recorded` (acts only when `assessmentKind = 'retention_check'`) and `learner_state.changed` (sync from states). Both idempotent; an unknown assessment id is ignored; reconcile repairs.
- **Emits** `review.completed` (`{sessionId, assessmentId, outcomes[{conceptId, outcome, nextDueAt}]}`), dedupe key `review:<sessionId>`, in the same transaction as the outcomes and the schedule update.
- **Provides** port `revisionStatus` (`RetentionReader`). **Registers no material hook** (B9 stores no learner content).

## Assumptions

1. **Session expiry (24 hours):** an open session older than 24 hours is returned with `stale: true` and shown as "unfinished". It is never closed automatically; the learner closes it (a new one cannot start meanwhile). Deferred B9-8.
2. **Rung after a pause:** a concept resumed after a pause (suspected gap or removed concept) restarts at **rung 0**; `lapses` and `last_reviewed_at` are kept. A learner who opts back in also restarts at rung 0.
3. **Two schedules for one concept after a merge:** the survivor's row stays and the absorbed row is deleted; when both are scheduled the **earlier `due_at`**, the **lower rung**, `force_due` if either, and the **higher `lapses`** win. If the survivor has no row, the absorbed row is moved to it.
4. **Overdue in words:** "Ready to refresh", "Ready to refresh since yesterday", "Ready to refresh for N days". The word "overdue" never appears in the UI; the API field is still `overdueDays`.
5. A review's clock is the **database's `now()`** (the kit's rule), taken per operation; tests inject a fixed clock.
6. The **first attempt that produces evidence** completes a session (the event's attempt on the event path, the lowest-`seq` evidence's attempt on the reconcile path: the same attempt). Retakes are ignored.
7. A concept **paused while its review was open** keeps its pause: its outcome is recorded (`rung_after = rung_before`, `next_due_at` null) and its schedule is not changed.
8. `counts.scheduled` counts every scheduled concept, including due ones.
9. The retention policy is registered with the `PolicyStore` lazily at first use (not at construction), so building the runtime needs no database.

## Defaults for blocked product decisions

- **PD-5 (eligibility): implemented default A.** Only `demonstrated` concepts enter automatically; the learner may add `partial` ones. Options B and C change only the `demonstrated` test in the "enrol" branch of `eligibility.ts` and the manual-add list (`MANUAL_ADD_STATES`) in the same file.
- **PD-7 (ladder and thresholds): implemented the specification's defaults** in `policy.ts`: ladder 1, 3, 7, 14, 30, 60, 120 days; recalled at or above 0.8; forgot below 0.5; partial interval factor 0.5; early review does not advance; regression forces due. Registered as a **draft** `retention` policy version; **not activated** (activation is the owner's).
- PD-1 to PD-4, PD-6, PD-8 and DR-18 were not touched. **No AI provider, key, paid service or external call.**

## Deviations from the specification

All are additive or refinements; none changes a frozen contract.

1. **Alias route `GET /api/v1/subjects/{id}/review/overview`.** The specification puts the overview at `GET /subjects/{id}/review`, but `app/api/v1/subjects/[id]/review/route.ts` **already exists** (B4's `POST` bulk concept review) and is a baseline file this phase may not edit. The client uses the alias. See Integration instructions for the one-line addition that makes the specified path work too.
2. **Additional response fields** (optional or extra, so a client written to the spec still works): `DueConceptDto.lastOutcome` (the spec's UI asks for "last result"), `ReviewSessionDto.stale`, `ReviewSessionDto.skipped` (only on the start response; the spec says skipped concepts "are listed to the learner" but gives the DTO no field), `ReviewOverviewResponse.recentSessions` (the spec's history list) and `.notice` (the spec's "stored schedules with a note").
3. **Suspected gaps cannot be added by hand** (`PUT` answers 409 `concept_not_eligible_for_review`, and they are not in `eligible`). The spec only forbids `not_assessed` and unconfirmed concepts, but sync pauses a scheduled suspected-gap concept, so allowing it would be undone on the next read.
4. **`force_due` applies only to `auto` rows, and only when B7 has seen evidence since the last review.** The spec says "a scheduled row and state partial: force due". Without this guard, a review that leaves the state at partial (B7 recomputes from the review's own answers) would make the concept due again on every sync, forever (handoff integration problem 3). A partial concept the learner added by hand is partial by design.
5. **`not_assessed` also pauses `manual` rows** (the spec says only `auto`); the frozen table has no "not assessed" pause reason, so `suspected_gap` is stored. It only affects resumption, which needs `demonstrated` either way.
6. **A partial unique index** `review_sessions_one_open_uq` backs "one open session per subject" (the spec lists only a non-unique index).
7. After `forgot`, the next due date is `ladder[0]` days (the spec says "1 day"; identical by default).
8. The mean score is **rounded to three decimals before the thresholds** are applied, so the stored `numeric(4,3)` value and the decision always agree.

## Contract Change Requests

None. (A `paused_reason` value for "not assessed", `RevisionStatusRow` exposing the paused reason, and a `skipped` field on a shared type were considered and not needed.)

## Contradictions found between documents and the code

1. **`tests/server/db/migrations.test.ts`.** B9 spec section 18 says it "lists the three tables"; the integration owner handoff section 7 says B7, B8 and B9 must **not** edit it. **Not edited.** Consequence: on this branch alone, the test "applies on an empty database and creates the identity, library ... tables" will **fail** (exact table list). The fix is one array edit at integration: add `"review_outcomes"`, `"review_sessions"`, `"revision_status"` (B6 and B7 add theirs). My own tests assert the three tables independently.
2. The route collision above (deviation 1).
3. The B5.5 README states 424 unit tests; the manifest and completion report state 426. Immaterial.

## Known limitations

- **Unverified by execution** (see the status box): the engine, repository, handlers, schema, SQL and UI have never run against PostgreSQL or a browser. Drizzle API usage that is most likely to need a fix at first run: `.for("update")` on a select, `selectDistinctOn`, the partial unique index, `numeric(..., { mode: "number" })`, and `Db.execute` result shape in the clock.
- Every read runs `events.drain`, `reconcile` (one evidence read per open session) and `syncFromStates`. Correct and simple; it costs a few queries per page load. Fine for the free-tier scale.
- Evidence is read with a limit of 500 newest rows per concept set; a review adds at most 20, so its rows are always included.
- A race between two simultaneous "Start review" calls can leave an orphan B6 assessment (the second compose succeeds, the insert then fails on the unique index and the learner gets a 409). The database guarantees one open session; the orphan is B6's data and harmless.
- The ladder is uncalibrated (KI-60); it ignores concept difficulty and per-learner forgetting.
- Component tests use jsdom only (no browser, keyboard or screen-reader check).

## Deferred items

Also in `docs/engineering/DEFERRED_ENGINEERING.md` (rows B9-1 to B9-10): per-concept and per-learner adaptation, practice counting as review, notifications, calendar export, session length and budgets, leech handling, cross-subject review, automatic closing of stale sessions, choice of sitting, interface checks.

## Integration instructions

1. **Merge order** B6, B7, B9, B8. B9's files are disjoint from the other phases'. The only shared files B9 touched: `drizzle/meta/_journal.json` (one entry; union by index) and `docs/engineering/DEFERRED_ENGINEERING.md` (append-only block).
2. **Wiring:** `createB9Runtime` (in `src/server/phases/b9.ts`) returns `{ handlers, consumers: [b9], materialHooks: [], provides: { revisionStatus }, engine }`. `phases/index.ts` already registers all of it; no edit needed. After merge, `PortRegistry.describe()` must show `revisionStatus: real`.
3. **Navigation entry** (edit `lib/recallmap/nav.ts` once): name "Review", short "Review", href `/dashboard/review`, icon `RefreshCw` (lucide), tagline "Keep what you know.", mobile "more".
4. **Dashboard** (edit `app/dashboard/page.tsx` once): for a signed-in learner render `<ReviewDueWidget subjectId={activeSubjectId} />` (`components/recallmap/review/ReviewDueWidget`) beside the other widgets. It renders nothing when nothing is scheduled or the call fails.
5. **Make the specified overview path work:** add to `app/api/v1/subjects/[id]/review/route.ts` (B4's file, next to its `POST`): `export const GET = (req: Request, c?: unknown) => getAuthRuntime().phases.b9.handlers.overview(req, c);`. Then optionally point `lib/recallmap/retention-api.ts` at `/review`. The alias stays valid.
6. **`migrations.test.ts`:** add the three table names (Contradiction 1).
7. **Migration:** copy `0009_retention.sql`, union the journal entry in index order, run `npx drizzle-kit generate` and expect no changes (Migration record).
8. **Conformance:** re-run `tests/server/retention/conformance.test.ts` and the engine tests with B6's real `EvidenceReader` and `AssessmentComposer` on the same data; outcomes must be identical. Check that B6 returns `skipped` (kept due) and the attempt id (stored), and that a submitted `retention_check` attempt emits `evidence.recorded` with `assessmentKind: 'retention_check'`.
9. **End-to-end (master plan section 16):** demonstrate a concept; it becomes due; start a review; submit the attempt through B6's page; the session completes through the event and, with `learning_event_deliveries` rows deleted, through reconcile; the interval grows.
10. **Integration problems from the handoff, and how B9 behaves:** (1) the real composer's attempt id is stored and `skipped` concepts stay due; (2) an event before the session row is ignored and reconcile repairs it (tested); (3) B7 re-deriving a state after a review cannot re-force it due (deviation 4); (4) there is no foreign key to B6 or B7; (5) the reader returns rows only for scheduled or paused concepts, `status` derived at read time.

## Commands for final verification

```
# Node 24, PostgreSQL 16
git clone RecallMap_2026-12-06_B9_Retention.bundle RecallMap && cd RecallMap && git checkout b9-retention
npm ci
export TEST_DATABASE_URL=postgres://user:pw@localhost:5432/recallmap_test   # the name must contain "test"
npm run validate            # typecheck, lint (baseline: 1 warning), tests, cycles
npm run test:db             # expect only the migrations.test.ts table-list failure described above, until the three names are added
npx drizzle-kit generate    # expect: no schema changes (after copying the journal entry)
npm run check:docs          # needs a Git checkout
npm run build && npm run test:e2e
```

Mutation checks to run on the engine (break the rule, confirm a test fails, restore): store `due` in `revision_status.status` (expect the constraint test), drop the `userId` filter in `repository.getRow` (expect the isolation test), take outcomes from any attempt in `engine.completeSession`.

## Mutation checks

| Rule | Result |
|---|---|
| Non-demonstrated concept enrolled (`eligibility.ts`) | **Caught** (pure test; executed in the sandbox) |
| Early review advances the rung (`schedule.ts`) | **Caught** (executed) |
| Outcome from other attempts' evidence (`outcomes.ts`) | **Caught** (executed) |
| Recalled threshold `>=` changed to `>` (`outcomes.ts`) | **Caught** (executed) |
| Due boundary `<=` changed to `<` (`schedule.ts`) | **Caught** (executed) |
| `due` stored instead of derived | **Not run.** The database test "refuses a stored 'due'" is written; it needs PostgreSQL |
| Unscoped read (`userId` dropped from a repository query) | **Not run.** The isolation test is written; it needs PostgreSQL |

## Verification of the delivery

Done in this environment:
- The supplied bundle: SHA-256 equals the value in the supplied SHA256 file; `git bundle verify` reports a complete history; the clone's HEAD is `c53fb40de1f26a1f586c2559bb11d6b8f1846966`; the clone's tracked files equal the supplied ZIP byte for byte (the one emoji-named file name differs only in how the extraction tool wrote it).
- 45 pure-logic tests executed (stand-in vitest, zod 3.25): all passed. Five mutation checks caught.
- TypeScript 6.0.3 on the pure modules and `retention-api.ts`: no errors. On the rest of B9 the only errors are caused by the missing `drizzle-orm`, `pg` and `vitest` types (implicit `any` or `never`), so type correctness of the drizzle-dependent code is **unverified**.
- Structural audit by search: no import of another phase or of a mock from B9 application code; no `gemini`, `apiKey`, provider import or `fetch(` in B9 server code; no secrets; every repository query is scoped by the learner's id; no file changed outside B9's ownership except the advisory journal entry and the append-only deferred block.

Package checks (ZIP, bundle, manifest, secrets, nothing pushed) are recorded in `MANIFEST.txt` next to this package after they were run.

Not done: everything in the status box at the top.
