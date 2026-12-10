# RecallMap: Testing and Verification

All results below are from a real run on **2026-11-18** of the exact tree being handed over (generated from the run's own log and report files, not estimated). They were obtained **locally** against stand-ins (local PostgreSQL 16 limited to 20 connections, a mocked Google, fake AI and storage). **None of this is external verification.**

## 1. Commands

| Command | What it does | Needs |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | nothing |
| `npm run lint` | ESLint 9 including the architecture boundary rules | nothing |
| `npm run check:cycles` | import-cycle check over `src/` and `worker/` | nothing |
| `npm test` | unit and component tests (database tests excluded) | nothing |
| `npm run test:db` | database integration tests (migrations, constraints, isolation, sessions, sign-in flow, HTTP endpoints, worker, queue) | `TEST_DATABASE_URL` pointing at a PostgreSQL whose **database name contains "test"**: the suite **drops everything** in it and refuses other names |
| `npm run build` | production build | nothing |
| `npm run test:e2e` | real production server driven over HTTP in four configurations (`scripts/e2e-server.sh`) | a built app, a migrated test database in `TEST_DATABASE_URL`, `curl`, port 3200 free |
| `npm run validate` | typecheck, lint, tests, cycle check | nothing |
| `npm run verify:infra` | **owner-run** acceptance diagnostic against a real PostgreSQL service | admin `DATABASE_URL` |

Use **Node 24** (`.nvmrc`). A fully local database for the database tests: `docker-compose.yml` (untested) or a native PostgreSQL 14 to 17 with a database named, for example, `recallmap_test` and an owner role.

## 2. Latest verified run (2026-11-18)

Environment: sandbox on 2026-11-28; Node v24.22.3; local PostgreSQL 16.15-0ubuntu0.24.04.1) (`max_connections=20`, non-superuser owner role); Google mocked. Tree: the clean B2 tip, commit `b5c92c6` (0 uncommitted changes when the run started); handoff documents and scripts were added afterwards and do not change the application code.

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | passed, no diagnostics |
| Lint | `npm run lint` | 1 problem (0 errors, 1 warning); the one warning is an unused variable in `components/reusables/BrandMark.tsx` (KI-18) |
| Import cycles | `npm run check:cycles` | No import cycles in 75 files. |
| Unit and component tests | `npm test` | **271 passed, 0 failed**, 23 files |
| Database tests | `npm run test:db` | **141 passed, 0 failed**, 8 files |
| Production build | `npm run build` | passed (Next 16.4.5, Turbopack, `Proxy (Middleware)` recognised, 0 static pages generated) |
| End-to-end | `npm run test:e2e` | **134 checks passed, 0 failed** (five configurations; section 5 is the B3 library) |
| Dependency audit, production | `npm audit --omit=dev` | 0 vulnerabilities |
| Dependency audit, whole tree | `npm audit` | 14 (low 0, moderate 14, high 0, critical 0); all in development tooling; the gate is "no unresolved high or critical" |
| Security mutations | procedure, see section 6 | 22 of 22 caught earlier (not re-run); 7 new B3 mutations all caught, two only after adding tests |

## 3. Unit and component test inventory (*generated from the Vitest report*)

| Test file | Tests |
|---|---|
| `tests/auth-api.test.ts` | 6 |
| `tests/auth-ui.test.tsx` | 26 |
| `tests/history.test.ts` | 12 |
| `tests/knowledge.test.ts` | 7 |
| `tests/library-store.test.tsx` | 3 |
| `tests/map-and-gaps.test.tsx` | 6 |
| `tests/preferences.test.tsx` | 12 |
| `tests/progress-history-views.test.tsx` | 13 |
| `tests/progress.test.ts` | 26 |
| `tests/recallmap-foundation.test.ts` | 5 |
| `tests/safe-redirect.test.ts` | 17 |
| `tests/server/ai-gateway.test.ts` | 23 |
| `tests/server/auth-primitives.test.ts` | 11 |
| `tests/server/config.test.ts` | 11 |
| `tests/server/google-id-token.test.ts` | 14 |
| `tests/server/http.test.ts` | 10 |
| `tests/server/logger.test.ts` | 8 |
| `tests/server/storage-health-payloads.test.ts` | 10 |
| `tests/server/tokens-cookie.test.ts` | 7 |
| `tests/study-workspace.test.tsx` | 4 |
| `tests/tutor.test.ts` | 5 |
| `tests/server/ingestion.test.ts` (B3) | 14 |
| `tests/library-view.test.tsx` (B3) | 20 |
| **Total** | **271** in 23 files (the table above predates B3; `http.test.ts` gained 1) |

Front-end tests at the top level cover the pure learning logic (progress, history, knowledge state, tutor boundary, grading), the library and preferences stores, the map, gaps, progress and history views, the study workspace, safe-redirect and the (parked) email/password client; `tests/auth-ui.test.tsx` covers the sign-in screen, the browser API client, the user store and the onboarding form. `tests/server/*.test.ts` cover configuration, logging and redaction, error mapping and the route wrapper, session tokens and cookies, the ID-token verifier, auth primitives, the AI gateway, storage keys, health status and job payloads.

## 4. Database integration tests (*generated*)

| Test file | Tests |
|---|---|
| `tests/server/db/auth-flow.test.ts` | 38 |
| `tests/server/db/auth-routes.test.ts` | 35 |
| `tests/server/db/isolation.test.ts` | 10 |
| `tests/server/db/jobs.test.ts` | 8 |
| `tests/server/db/migrations.test.ts` | 7 |
| `tests/server/db/sessions.test.ts` | 9 |
| **Total** | **107** in 6 files |

Instructions: start a PostgreSQL with `max_connections=20`, create a database whose name contains `test` owned by a non-superuser role, then `TEST_DATABASE_URL=postgres://user:pw@localhost:5432/recallmap_test npm run test:db`. Files run one at a time because they share the database. Tests are skipped (not failed) when `TEST_DATABASE_URL` is unset. **If the database is unreachable the files fail with `ECONNREFUSED`**; in the assistant's sandbox PostgreSQL stopped between tool calls, so start it in the same command that uses it.

## 5. End-to-end tests (*generated*)

`scripts/e2e-server.sh` starts the **production build** (`next start`, so run `npm run build` first) on port 3200 in four configurations and checks real HTTP responses. Google is never called; the helper `scripts/e2e-helper.mts` creates users and sessions directly in the test database (it refuses names without "test").

| Scenario | Checks passed |
|---|---|
| Google sign-in configured, routes protected | 65 |
| Sign-in not configured (frontend-only mode) | 9 |
| Sign-in configured, `PROTECT_APP_ROUTES=false` | 4 |
| Invalid configuration (fails closed) | 4 |
| Log hygiene across all runs | 7 |
| **Total** | **89** (0 failed) |

Covered: redirects for unauthenticated users, the sign-in page content, the authorization URL (S256 PKCE, state, nonce, client id, callback), state-cookie attributes, forged and replayed callbacks, a spoofed Host header, 401 envelopes, CSRF refusals (missing or foreign Origin, missing client header), security headers, onboarding gating, preference validation, cross-user session revocation (404), sign-out, a not-configured server, protection switched off, invalid configuration failing closed, and a log scan for tokens, secrets, names and emails.

## 6. Security mutation results

(Under the lean policy in section 11 these campaigns are no longer repeated every milestone; they return in the Stage 2 hardening phase or when security-critical code changes.) A "mutation check" deliberately breaks one security rule in the source, reruns the relevant tests and requires them to **fail**, then restores the source. **22 of 22 mutations were caught** (recorded in `docs/testing/TEST_EXECUTION_REPORT.md` ER-005):

| Group | Rule broken (each caught) |
|---|---|
| ID token (4) | ignore audience; ignore issuer; ignore `email_verified`; ignore nonce |
| Sign-in flow (5) | link accounts by email; ignore the state cookie; state not single use; state expiry unchecked; advisory lock removed (failed on every run) |
| HTTP layer (12) | CSRF origin check removed; CSRF client-header check removed; session cookie loses `HttpOnly`; loses `SameSite`; never `Secure`; redirect built from the request URL; sign-out does not revoke; no rate limit on sign-in start; rotated cookie not sent; responses cacheable; session revoke not user-scoped; session list not user-scoped |
| Page guard (1) | guard no longer redirects without a valid session (end-to-end caught a forged cookie getting `200`) |

Earlier, in B1a: four deliberate architecture violations (lint must fail), one deliberate import cycle (check must fail), and two ownership-filter mutations (isolation tests must fail) were all caught. These are **procedures**, not automated tests: repeat them after changing security-critical code (break the rule, run `npm run test:db` and `npm run test:e2e`, restore, confirm).

## 7. Fresh-clone verification procedure

**A. Normal (with repository access):**
```bash
git clone https://github.com/tech-monarch/recallmap fresh && cd fresh   # then fetch/merge the Git bundle (see README.md) if main is behind
nvm use && npm ci
npm run typecheck && npm run lint && npm run check:cycles && npm test
TEST_DATABASE_URL=postgres://.../recallmap_test npm run test:db
npm run build && TEST_DATABASE_URL=postgres://.../recallmap_test npm run test:e2e
npm audit --omit=dev
```
**B. Recovery from the delivery files** (proven on 2026-11-18, when the assistant's working directory was lost): clone GitHub `main` (`74856a1`), then `git fetch <bundle> main:b2-import && git merge --ff-only b2-import`. The result reproduced the B2 tip `b5c92c6` and matched the delivered ZIP byte for byte (apart from `MANIFEST.txt`). Alternatively unzip the ZIP and `git init` is **not** needed: the ZIP is the full tree without history.
**C. Documentation consistency:** `node scripts/check-docs.mjs` checks that paths, npm scripts, environment variables, routes, tables, decision and issue ids mentioned in the handoff documents exist in the repository. It does not prove prose is true; read the code.

## 8. Known test limitations

- **No browser testing of any kind** (no Playwright, no visual, keyboard or screen-reader checks). The sign-in screen, onboarding, sidebar sign-out and every workspace screen were verified only by component tests and raw HTTP responses (KI-17, KI-40).
- **Google is mocked.** The mock reproduces Google where it matters (PKCE verifier binding, nonce, RS256 signing, single-use codes) but is not Google.
- **Local PostgreSQL 16 is not Aiven** (different build, reserved connections, restart behaviour, TLS parameters).
- **The CI workflow has never run** (stored as `docs/deployment/ci.yml.example`); **`docker-compose.yml` is untested**.
- **No code-coverage tool is configured.** Do not quote coverage percentages; use the inventories above.
- AI behaviour is tested only with fakes: no live provider, no AI evaluation sets (planned for B5).
- Real-time behaviour (rate limiting windows, session expiry) uses injected clocks, not real waiting.
- Free-tier resource limits (Render memory, Aiven power-off) cannot be simulated locally.
- Several tests were written after the code and were judged by mutation checks, not by test-first development.

## 9. External acceptance tests still outstanding (owner or next AI with access)

1. **First live Google sign-in** following `docs/deployment/SETUP_GUIDE.md` section 5, including the `jwks_uri` check. Report each step.
2. **Aiven:** create the free service, run `npm run db:migrate`, run `npm run verify:infra` (optionally `-- --migrate`, `-- --watch-reconnect` during a console restart); confirm version, real connection limit and reconnection behaviour.
3. **Render:** deploy the free web service; confirm build, start, cold-start behaviour, `GET /api/v1/health`, and embedded-worker behaviour while awake and after sleep.
4. **R2:** resolve the payment-method question; if a free bucket is possible, verify presigned PUT, HEAD, CORS and lifecycle behaviour (B3).
5. **Gemini:** a development key through a secure mechanism and live synthetic-data calls once an adapter exists; verify the primary key's billing tier (DR-02).
6. **GitHub Actions:** activate the workflow and check its first run.
7. **Browser, keyboard and accessibility checks** of all new screens; responsive checks.
8. `docker compose up -d` for the local database.

## 10. Rules when you add tests

Every new route needs validation, ownership (cross-user) and rate-limit tests; every learner-state rule needs the cases in `docs/architecture/LEARNER_STATE_POLICY.md` section 9; AI calls are never made in CI (fakes only); test data is synthetic; a result is "passed" only if you ran it, and results go into `docs/testing/TEST_EXECUTION_REPORT.md` with date, environment and commands.

## 11. Verification policy going forward (lean, owner decision DR-28)

The suites above were built before the owner asked for a lean approach and are **kept**; do not delete useful tests, and keep running them as a quick regression gate (`npm run validate` is fast). For **new** work from B3 onward:

- **Required:** tests for authentication and sessions, authorization and cross-user isolation, critical database operations and integrity, AI data-handling boundaries, core learning and assessment logic, critical user flows and major API behaviour, and any security-sensitive or high-risk feature.
- **Lightweight:** ordinary UI components, simple utilities, non-critical presentation and routine CRUD get a few meaningful tests or a shared pattern, plus manual smoke testing. Do not write redundant tests or enumerate every state combination.
- **Per milestone:** typecheck; lint if quick; the relevant critical tests; a production build at checkpoints (not after every small change); a concise smoke test of the main flow (`npm run test:e2e` extends easily); keep the cross-user and ownership tests for anything new that stores user data.
- **Do not:** run huge security suites, exhaustive mutation campaigns or attack permutations after every milestone (that is the Stage 2 hardening phase, `docs/security/SECURITY_STATUS.md`); remove protections to make tests pass; fabricate or assume results.
- Record anything left untested on purpose in `docs/engineering/DEFERRED_ENGINEERING.md` (entry 2).

## B3 additions (2026-11-29)

- **Database tests** `tests/server/db/library.test.ts` (31): curriculum seeding, idempotence and immutability triggers; subjects for independent, tertiary and school learners; every endpoint refused for another user's ids (404, nothing changed); composite foreign key refusing cross-user rows; CSRF header; pasted text and PDF, DOCX and PPTX through the pipeline; duplicate content; renamed executables; short, long and chunked bodies; scanned PDF failing honestly and retrying; worker re-validation; missing original; queue unreachable; cascade deletion (rows and stored files); undeletable file not undoing a deletion.
- **Real queue** `tests/server/db/library-queue.test.ts` (3): a real pg-boss worker with the real handler. Materials stay `queued` with no worker and `workerAlive` false, then finish when one starts, different materials do not block each other (the `exclusive` policy is per key), a permanent failure is not retried, an unexpected error is retried and succeeds (the retry delay is shortened for that test only).
- **No-database tests** `tests/server/ingestion.test.ts` (14): generated real PDF, DOCX and PPTX bytes; magic-byte validation; corrupt, scanned, macro, password and zip-bomb cases; chunk offsets map exactly back into the text; local store refuses path traversal; stream size enforcement.
- **Component tests** `tests/library-view.test.tsx` (20): real data versus demonstration data, an unknown account showing nothing, every status wording, upload (client header and body), unsupported types refused in the browser, duplicates, confirmations, outline prefill, polling that stops.
- **Real server** `scripts/e2e-server.sh` section 5: production build, embedded worker, local disk, real files, cross-user checks, rejected uploads, scanned PDF failure and retry, deletion removing every stored file, and a log scan proving no document text, filename or email is logged.
- **Mutation checks (7, all caught):** owner filter removed from materials and from subjects; magic-byte check removed from upload; worker re-validation removed; upload size overflow check removed; short-body check removed; snapshot returning every user's materials. Two survived the first test set (worker re-validation: the PDF extractor happened to fail on the garbage anyway; size overflow: masked by the Content-Length check) and two tests were added to isolate them.
- **Setup note:** PostgreSQL must be running for the database and end-to-end suites; when it is down the database tests are *skipped*, not failed, so check the pass count (a skipped run proves nothing).

## B4 additions (2026-11-29)

- **Pure logic, no database** `tests/server/graph-reconcile.test.ts` (31): name normalisation; similarity (ordinal-only differences score zero); locating a quote despite whitespace and quote-style differences; the reconciliation planner: exact-only automatic matching, merge suggestions, AI aliases never match, retired names do, ambiguity, tombstones, confirmed and learner concepts never changed, locked fields, caps (60 per run, 300 per subject, related-per-concept) that keep output as pending, continuation, loops, confidence floors, stated versus inferred, idempotence.
- **Real PostgreSQL, real session path** `tests/server/db/graph-extraction.test.ts` (31) and `graph-review.test.ts` (30): the sample subject and the full extraction against golden expectations (concepts, prerequisite pairs, every quote at its stored offsets); idempotent reruns; fuzzy suggestions and merge; **the AI gate at three levels** (service refusal, worker refusal before any provider call with a spy proving zero calls, gateway refusal); mixed subjects report the skipped material; caps with Continue (60 of 70, subject cap of 300, unread input past the batch limit); **atomicity** (a failure injected mid-write leaves a byte-identical graph, a provider failure and a schema-breaking answer likewise); **learner wins during a run** (a concept created, a concept rejected, a field edited, a material deleted while the model works); tombstones; confirmed and locked protection; renames keep identity; one run per subject and stale-run expiry; fabricated quotes dropped with reasons; **evidence provenance** (deletion erases quote, offsets and ids and keeps a title snapshot, the database refuses a removed record that holds content, optional removal of concepts that came only from the source, deletion and graph rewrite are one transaction, pending work scrubbed, reprocessing relocates or marks unverifiable, clearing removed records); review (accept, reject, restore, bulk with a skipped list, cascade and restore of connections); learner concepts and name rules; connections (loops with the loop named, accept needs accepted concepts, related stored once per pair, adopting an AI connection); merging (identity, aliases, redirected connections, loop refusal changes nothing, confirmation never lost); history; **isolation on every graph endpoint** (404, nothing changed) and database constraints (cross-user and cross-subject rows, learner proposals, self-connections, evidence targets); the subject lock really serialises.
- **Component tests** `tests/graph-workspace.test.tsx` (29) and `tests/graph-layout.test.ts` (11): counts and wording that distinguish suggestions, filters, errors with retry, the AI-gate message, runs (started, refused, capped with Continue, failed with Try again, set-aside and skipped lists, blocked material notice), reviewing (accept, reject, accept all asks first, bulk selection, duplicates are only offered), a concept's evidence in all three states (link opens the material at the passage, history not proof, removed shows only the title and none of its words), editing, own versus AI concepts, merge confirmation, a loop message shown where the learner is looking, inferred connections explained; layouts (layered, free-form deterministic and non-overlapping, positions kept) and the saved layout preference.
- **Real server** `scripts/e2e-server.sh` section 6: production build, embedded worker, real queue: the sample subject is processed, extraction runs on the real worker (22 concepts, quote-backed and inferred connections), one run at a time, cross-user checks, accept all, a rerun that adds nothing and keeps the learner's wording, the learner's own material refused (403) with the reason, a hand-built concept, deleting a source erasing its words from the evidence, and a log scan proving no document text, concept wording or email is logged.
- **Mutation checks (18, all caught):** fuzzy names auto-merging; tombstones ignored; confirmed concepts editable by the extractor; locked fields ignored; caps ignored; capped concepts silently discarded; loop check removed (extraction, learner edge, merge); the AI gate open at the service; the worker's own gate removed; quotes accepted without verification; persist-time re-validation removed; removed evidence not erased; the subject lock removed; no transaction around writes; accepting a connection without accepted concepts; rejecting a concept leaving its connections active. Three assumptions of mine were exposed by this and fixed with new tests: the lock was not actually exercised, quote fabrication was untested, and a material deleted during a run was untested.
- **Setup note, again:** if PostgreSQL is not running the database suites are skipped, not failed. A mutation run that "caught nothing" because everything was skipped was detected and redone.
- **Not verified:** the canvas in a real browser (KI-49), a real model's extraction (KI-47).

## B5 additions (2026-12-03)

**Baseline first:** before any change, the B4 package was checked against its manifest (354 files, 121 directories, 475 entries, no secrets) and its results reproduced: typecheck, lint (1 warning), no cycles, 350 unit, 202 database tests.

**Now:** **385** unit/component (28 files), **231** database (11 files), **200** real-server checks (175 plus 25), production build, typecheck, lint 0 errors/1 warning, no import cycles (105 files). `npm audit --omit=dev`: 0 (full audit: dev-tool advisories, KI-59).

- **Pure logic** `tests/server/companion-unit.test.ts` (22): search terms (only letters and digits reach a query), sentence splitting with true offsets, intent and struggle detection, request schema; the grounding gate (invented citations removed and renumbered, unsupported claims relabelled general, quotes carry no text, concepts only if confirmed and in context, grounding computed not trusted); passage relevance (one common word is not a source; exact slices; example preference); the simulated engine (honest nothing-found, only given labels, cannot do analogy); the real-model prompt (files are data, only the given context); **structural AI gate**: the simulated engine imports nothing that can reach a provider or the network, nothing in the application imports the real-model engine, composition builds the companion without a gateway or key.
- **Real PostgreSQL, real session path** `tests/server/db/companion.test.ts` (29): answers from the learner's passages with every quote verified at its offsets; nothing material-derived stored in message rows; honest not-found, empty subject; unverifiable after a text change; material scoping; **confirmed only** (proposed, confirmed, rejected; edges that are only proposed; prerequisites); follow-ups keep their topic; the conversation survives a fresh server instance; failure stored and retried in place without duplicates; crash stored without leaking its message; rate limit per user; cap; validation; **isolation** (404 for read, write, retry, delete, overview, create; identical text in another learner's library never retrieved; every repository and retrieval read scoped on its own; the database refuses cross-learner rows); deletion cascades; material deletion erases quotes, offsets and ids (database CHECK refuses a half-erased source); the gate (the real-model engine is refused in synthetic mode with the provider never called; with a provider approved in a test, the prompt holds only this learner's confirmed context and invented citations never reach the learner).
- **Component tests** `tests/companion-ui.test.tsx` (13): quotes with source and reader link, simulated label, general knowledge marked and uncited, cited sources listed, changed and deleted sources, live concept cards, failure with Try again; no-material and waiting-suggestions states; create-then-send without losing the reply; only the engine's follow-ups offered; refusal puts the words back; load error; over-long question.
- **Real server** `scripts/e2e-server.sh` section 6 (25 new checks): auth, CSRF, cross-user 404s, quoted word for word with its source, not-found, refused follow-up, unknown fields, the learner's own note found locally while AI extraction of it is still refused (403), quotes erased on material deletion, conversation delete. **This run found a real defect** (see DR-40) that unit and database tests had missed.
- **Mutation checks (16 run, 15 caught, 1 equivalent):** unscoped conversation reads (two places), unscoped retrieval, unscoped quote check; proposed concepts and proposed edges used as knowledge; invented citations kept; unsupported claim kept as "source"; material deletion not erasing sources; real-model engine wired into the runtime; message cap off; failure thrown instead of stored; text smuggled into a quote; unchecked concept pieces; a foreign material accepted for scoping. Three first survived (tests only reached them through an earlier check); tests were added and all three are now caught. The survivor `conceptEvidence` without its own user filter is equivalent: the next step (`quotesExist`) is scoped and drops foreign rows.

**Not verified:** a real model; the interface in a real browser, with keyboard, screen reader or phone (KI-53); retrieval quality on real, messy study material beyond the synthetic sample and the owner-style note.

## B5.5 additions (2026-12-05)

Suites run on Node 24.23 and PostgreSQL 16.15: typecheck, lint, cycles; `tests/learning-kit/kit.test.ts` and `tests/learning-kit/docs.test.ts` (39); `tests/server/db/learning-kit.test.ts` (18, real PostgreSQL). **Kit database tests:** the outbox commits and rolls back with the producer's transaction; dedupe keys are per learner; a payload that breaks its contract writes nothing; an event cannot name another learner's subject (composite key); deleting a subject deletes its events; each event reaches each consumer once, in order, only for the learner drained; a consumer that is not wired leaves its deliveries pending; failure keeps order, backs off, retries and stores only an error code; after 8 attempts a delivery is dead and later events proceed; two drains at once deliver each event once (lease); registration is validated; `drainAfterCommit` never throws; policy versions are stable under key order, per kind, concurrency-safe, immutable, forward-only; the real `ConfirmedGraphReader` returns only confirmed concepts and edges whose two ends and the edge itself are confirmed, never another learner's graph, and resolves merged, deleted and unconfirmed concepts honestly. **A real defect was found by these tests:** comparing against the application clock instead of the database clock could delay delivery when the hosts' clocks differ; the dispatcher now uses the database time (a test clock is injectable for tests only). **Structural and documentation tests** are described in the master plan section 21.

## B6 additions (2026-12-06)

Suites run on Node 24.23 and PostgreSQL 16.15 from the final commit: typecheck, lint, cycles (151 files); unit and component tests 493 in 37 files; database tests 311 in 13 files; real-server end-to-end 243 checks on the production build. B6's own: `tests/server/assessment/` (text, grading, validation and generation, the AI gate, the same-concept spreading property test, the mock-versus-real conformance test), `tests/server/db/assessment.test.ts` (database guarantees by raw SQL, then the engine through the real runtime: generation, composition, answering, grading, evidence, ordering under concurrency, the ports, flagging, material deletion, drift, merge, isolation, cascade), `tests/assessment-ui.test.tsx`, the B6 section of `scripts/e2e-server.sh`. **Mutation checks:** `tests/server/assessment/mutation-checks.mjs`, 20 mutations of product rules (evidence lock, idempotent submit, grounding at submit and compose, reader isolation and exclusion, flag exclusion, learner scoping, answer-key leak, erasure on deletion, skipped never wrong, typing tolerance, partial credit, validator rules, generator masking and distractors): 20 caught. One test hole was found this way and fixed (a leak check that scanned a zod-parsed response). **Not verified:** a real browser, a real model, B7 to B9 behaviour.

