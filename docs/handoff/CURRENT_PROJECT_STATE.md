# RecallMap: Current Project State (at handoff)

This document describes the **actual** state of the repository when this package was prepared. **If it disagrees with the code, the code wins**; reconcile and correct the documentation (see `NEXT_AI_START_HERE.md`). Sections marked *generated* were produced from the repository itself on the handoff date.

## 0. How to read status words

| Word | Meaning |
|---|---|
| **Implemented** | The code exists in the repository. |
| **Tested** | Automated tests (or scripted real-HTTP checks) pass **locally** against stand-ins: local PostgreSQL 16, a mocked Google, fake AI and storage. |
| **Externally verified** | Proven against the real third-party service (real Google, real Aiven, real Render, real R2, a real AI provider). **Nothing in this project is externally verified yet.** |
| **Unverified** | Believed or reported to work, but not checked here. |
| **Planned** | Designed or documented, no code. |

A passing mock or simulation is **never** evidence that an external integration works.

## 1. Snapshot

- **Handoff date:** 2026-11-18 (sandbox clock). **Branch:** `main`.
- **Remote `main` (GitHub `tech-monarch/recallmap`, public):** `74856a1` (end of B1a).
- **Local-only commits:** the six B2 commits, the handoff documentation commits and the B3 commit(s) added on 2026-11-29; none are pushed because the owner revoked all GitHub tokens. They exist in the delivered Git bundle and ZIP. B2 tip before this handoff was `b5c92c6`; the final hash is in `MANIFEST.txt` of the ZIP and in the delivery message.
- **Milestones:** B0, B1a and B2 are complete **locally**. **B5 (the AI learning companion, with a simulated engine and no AI model) was built on 2026-12-03, section 7d.** **B3 (curriculum, subjects, library, document ingestion) was started and its first increment built on 2026-11-29** (section 7b), **and B4 (the knowledge graph) was built on the same date** (section 7c); AI stages of B3 (embeddings, OCR by AI) remain gated and unbuilt.
- **Recovery was proven on 2026-11-18:** after the working sandbox was reset, GitHub `main` plus the bundle reproduced the B2 tip exactly and matched the delivered ZIP byte for byte.
- **Owner decisions of 2026-11-18** change how work proceeds, not what exists: a lean development approach (DR-28), a two-stage security strategy (DR-29), full quality for the knowledge graph B4 (DR-30), and B3 authorized (DR-31). See `docs/engineering/DEFERRED_ENGINEERING.md` and `docs/security/SECURITY_STATUS.md`.
- **Date discrepancy found 2026-11-29:** the handoff documentation commit is dated 2026-11-28 by git although the package and its documents say 2026-11-18. Git is authoritative.
- **Dates in older documents are unreliable.** Many documents written before 2026-11-18 carry dates the assistant typed from an assumed calendar (some by up to about nine days). **Git commit dates are authoritative** (table in section 15). The ZIP file names contain their original, partly wrong, dates and cannot be changed.

## 2. Technology stack (*generated*)

| Component | Version | Role |
|---|---|---|
| Node.js | 24.22.3 | runtime; Node 24 LTS pinned in `.nvmrc` and `engines` |
| Next.js | 16.4.5 | framework (App Router, Turbopack, `proxy.ts`) |
| React / React DOM | 19.2.8 | UI |
| TypeScript | 5.9.3 | language, strict |
| Tailwind CSS | 4.3.3 | styling (v4) |
| Drizzle ORM | 0.45.4 | database access and schema |
| drizzle-kit | 0.31.11 | migration generation (dev) |
| pg (node-postgres) | 8.23.1 | PostgreSQL driver |
| pg-boss | 12.38.1 | PostgreSQL-backed job queue |
| arctic | 3.7.0 | OAuth client (Google) |
| jose | 6.2.15 | ID-token verification |
| zod | 4.6.7 | runtime validation |
| Vitest | 5.0.5 | tests |
| ESLint | 9.39.5 | lint with architecture boundary rules |
| tsx | 4.23.15 | runs scripts and the worker |
| PostgreSQL (local test stand-in) | 16.15-0ubuntu0.24.04.1) | used by the database tests; production target is Aiven (version unverified) |

Hosting plan (all free tiers, not yet deployed): Render free web service, Aiven free PostgreSQL, Cloudflare R2 free tier, Gemini Developer API for **synthetic-data development only**.

## 3. Architecture in one picture

```
Browser --cookie session--> Next.js (UI + thin /api/v1 route handlers)
                                 |  composition root (src/server/composition.ts)
                                 v
            application services (framework-free)  --> repositories (Drizzle) --> PostgreSQL
                                 |                                             (pg-boss queue tables live here too)
                                 +--> provider adapters: AI gateway (library only), object store (fake only)
Worker (same code): embedded in the web process, or standalone via `npm run worker`
```

Rules enforced by lint and tests: server and contracts code never import React, Next.js or front-end modules; modules never import each other's repositories; no import cycles; every user-owned repository function takes an authenticated `UserContext` and filters by it.

## 4. Repository layout

| Path | Contents |
|---|---|
| `app/` | Next.js App Router: pages and the thin API route files under `app/api/v1/` |
| `components/` | `recallmap/` (workspace views and shared styles), `auth/` (sign-in screen, onboarding form, parked legacy forms), `dashboard/` (shell, sidebar), `theme/`, `ui/` (generated shadcn/base-ui primitives), `reusables/` |
| `lib/recallmap/` | Front-end domain types, **demo data**, pure derivations (progress, history, knowledge), stores (library, preferences, user/me, theme) |
| `lib/auth/` | Browser API client, server page guard, parked email/password client |
| `src/contracts/` | Zod schemas and types shared by UI and server (errors, health, jobs, preferences, me) |
| `src/server/` | `platform/` (config, logger, errors, request context), `db/` (schema, client, migrate), `modules/` (auth, users, preferences), `http/` (route wrapper, CSRF, rate limiter, auth handlers), `providers/` (ai, storage), `jobs/` (queues, runtime, heartbeat, status, embedded), `composition.ts`, `health.ts` |
| `worker/index.ts` | Standalone worker entry (`npm run worker`) |
| `drizzle/` | SQL migrations (`0000_identity_foundation`, `0001_oauth_nonce`, `0002_library_foundation`, `0003_knowledge_graph`, `0004_companion`, `0005_learning_kit`, `0006_assessment`) |
| `scripts/` | `migrate.ts`, `verify-infra.ts`, `check-cycles.mjs`, `e2e-server.sh`, `e2e-helper.mts` |
| `tests/` | Front-end tests at top level; `tests/server/` unit tests; `tests/server/db/` database integration tests; `tests/server/helpers/` fakes |
| `docs/` | Architecture, deployment, compliance, testing, milestones, and this `handoff/` package |
| `proxy.ts`, `instrumentation.ts` | Next.js proxy (cookie gate) and the embedded-worker start hook |
| `docker-compose.yml`, `docker/` | Local PostgreSQL with 20 connections and pgvector (**untested**: no Docker was available) |

Old root documents kept for history: `HANDOFF.md`, `MILESTONE_STATUS.md` (milestone-5 era, carry correction notes), `AGENTS.md` and `CLAUDE.md` (a note that this Next.js version differs from what an AI may remember: read `node_modules/next/dist/docs` before relying on memory).

## 5. Front end

**Status: Implemented (the prototype), running on hardcoded demo data; Tested at logic and component level; never checked in a browser or on devices (KI-17, KI-40).**

Routes (from the production build, *generated*):

| Route | Rendering |
|---|---|
| `/` | Static |
| `/_not-found` | Static |
| `/auth/forgot-password` | Static |
| `/auth/login` | Dynamic (server-rendered) |
| `/auth/reset-password` | Static |
| `/auth/signup` | Static |
| `/dashboard` | Dynamic (server-rendered) |
| `/dashboard/gaps` | Dynamic (server-rendered) |
| `/dashboard/history` | Dynamic (server-rendered) |
| `/dashboard/library` | Dynamic (server-rendered) |
| `/dashboard/map` | Dynamic (server-rendered) |
| `/dashboard/preferences` | Dynamic (server-rendered) |
| `/dashboard/progress` | Dynamic (server-rendered) |
| `/dashboard/sessions` | Dynamic (server-rendered) |
| `/onboarding` | Dynamic (server-rendered) |

- `/auth/signup`, `/auth/forgot-password`, `/auth/reset-password` only redirect to `/auth/login` (email/password was removed from the product). Their old components remain in `components/auth/` and `lib/auth/api.ts` as **parked, unused code** (KI-39).
- `/dashboard/*` and `/onboarding` are protected when Google sign-in is configured (`PROTECT_APP_ROUTES`); with sign-in not configured the dashboard stays an open demo.
- **Demo data:** all workspace screens read hardcoded content from `lib/recallmap/demo-*.ts` (13 demo concepts, canned tutor answers for 5 of them, 3 practice questions). Two parallel data paths exist (client-held `LearnerData` with an `isDemo` flag, and direct reads of demo constants in `knowledge.ts`); unifying them behind one `DataSource` is a B3 task (KI-09).
- **Hardcoded map layout:** `KnowledgeGraph.tsx` places nodes from fixed coordinates per demo concept id; unknown ids would stack in the centre (KI-08).
- **Real behaviour in the UI today:** the sign-in screen, onboarding form, user name and sign-out in the sidebar (via `useDisplayName()`), local deterministic grading of the 3 demo questions, client-side derivations over demo data, theme and preferences kept in `localStorage`.
- Design tokens: brand `#0866ff`; fonts Manrope, Source Sans 3 and JetBrains Mono, **self-hosted** in `app/fonts/`.

## 6. Backend architecture

**Status: Implemented and Tested locally (B1a, B2); never run against Aiven, Render or R2.**

- **Transport:** thin route files call handlers built by `createAuthHandlers` through the lazily built composition root `getAuthRuntime()`. `route()` (in `src/server/http/route.ts`) gives every endpoint a request id, the standard error envelope and no stack traces.
- **Services and repositories:** users, preferences, sessions, accounts, OAuth state, each behind a repository that requires a `UserContext` for user-owned data.
- **Config:** one Zod-validated module (`src/server/platform/config.ts`); invalid configuration is reported by variable **name** only and the front end still runs with no environment at all.
- **Logging:** structured JSON with key-based and pattern-based redaction of secrets and personal data.
- **Errors:** stable codes (`src/contracts/errors.ts`), including `not_configured` and `database_unavailable`.

## 7. Database (*generated*)

PostgreSQL via Drizzle ORM. **No extensions are required by the current schema**; `pgvector` is deliberately not enabled yet (owner states the Aiven free plan supports it; not tested by the assistant).

| Table | Columns |
|---|---|
| `users` | `id`, `email`, `email_verified`, `name`, `avatar_url`, `status`, `onboarded_at`, `deletion_requested_at`, `created_at`, `updated_at` |
| `auth_identities` | `id`, `user_id`, `provider`, `provider_subject`, `created_at` |
| `sessions` | `id_hash`, `user_id`, `created_at`, `last_seen_at`, `expires_at`, `revoked_at`, `replaced_by_id_hash`, `user_agent`, `ip_hash` |
| `oauth_states` | `state_hash`, `code_verifier_enc`, `nonce_hash`, `redirect_to`, `expires_at`, `created_at` |
| `app_preferences` | `user_id`, `theme`, `map_layout`, `accessibility`, `updated_at` |
| `learning_preferences` | `user_id`, `goals`, `education_level`, `explanation_style`, `explanation_depth`, `question_difficulty`, `pace`, `revision_preferences`, `updated_at` |
| `worker_heartbeats` | `instance_id`, `mode`, `started_at`, `last_seen_at` |

Ownership: `app_preferences`, `learning_preferences` and `sessions` are keyed to a user; deleting a user cascades to sessions, identities and preferences. `users.email` is unique case-insensitively; `auth_identities` is unique on (provider, provider_subject); check constraints limit status, provider, theme, map layout and goals length (300). `worker_heartbeats` is operational and holds no learner data.

Migrations: `drizzle/0000_identity_foundation.sql` (the seven identity and operations tables), `drizzle/0001_oauth_nonce.sql` (`oauth_states.nonce_hash`) and `drizzle/0002_library_foundation.sql` (the B3 tables in section 7b, plus the immutability triggers on published curriculum) and `drizzle/0003_knowledge_graph.sql` (the B4 tables in section 7c and `materials.data_source`). All three were applied and tested on a local PostgreSQL 16 with a non-superuser owner and a 20-connection limit. **They have not been applied to Aiven.** Everything described in `docs/architecture/DATABASE_SCHEMA.md` beyond the seven tables above and the B3 tables in section 7b is **Planned**.

## 7b. B3 library data model and behaviour (added 2026-11-29)

| Table | Purpose |
|---|---|
| `curriculum_templates` | Shared starter outlines: `slug`, `title`, `audience` (school, tertiary, general), optional `region`, `source_note` (what the outline is and is not) |
| `curriculum_versions` | Versions of a template; **published versions are immutable** (database trigger) |
| `curriculum_nodes` | Tree of `level`, `subject`, `course`, `module`, `topic`, `objective` nodes with free-text `level_label` and `period_label` |
| `subjects` | A learner's subject: `context` (school, tertiary or independent), optional level and period labels, optional pinned curriculum version and node (a copy, never a live link) |
| `materials` | One uploaded file or pasted text: status (`awaiting_upload`, `queued`, `processing`, `ready`, `failed`, `cancelled`), stage, stable error code and plain message, SHA-256, page count |
| `material_texts` | The full normalised extracted text, kept apart so list queries stay light |
| `material_sections` | Sections (heading, page range) as character offsets into the text |
| `chunks` | Retrieval units (about 600 tokens) with offsets back into the text; no embedding column yet (DR-18) |

Ownership is enforced twice: every repository function takes a user context and filters by it, and composite foreign keys `(id, user_id)` make a cross-user row impossible in the database. Deleting a subject or a user cascades to everything beneath it. The same file cannot be added twice to one subject (unique SHA-256 per subject).

**Behaviour.** A learner creates a subject (independent study needs no template, level or institution; a school or tertiary subject may start from an outline and inherits context, level and semester). They add pasted text or declare a file, send its bytes (`PUT .../content`, through the server because there is no R2 yet) and the material is queued. The worker re-validates the stored bytes, extracts text (TXT, Markdown, text-layer PDF by page, DOCX with headings, PPTX by slide), builds sections and chunks and writes everything in one transaction; unexpected errors are retried by the queue, permanent ones end as `failed` with a reason. The library screen polls `GET /api/v1/library` only while something is processing. Starter outlines are seeded by the operator with `npm run db:seed`.

**Honesty rules kept:** a `queued` material with no running worker is shown as waiting for the worker; a failed document is never shown as ready; a signed-in learner never sees demonstration data; if the account cannot be determined nothing is shown.

**Not built in B3 so far:** OCR and image or scanned-PDF reading, XLSX, embeddings, an R2 adapter with direct browser uploads, `processing_runs` history, orphan-file reconciliation, curriculum authoring screens. See `docs/engineering/DEFERRED_ENGINEERING.md`.

## 7c. B4 knowledge graph (added 2026-11-29)

| Table | Purpose |
|---|---|
| `concepts` | A learner's concept: name (and normalised name), summary, topic, `origin` (ai, learner), `review_status` (proposed, confirmed, rejected), `locked_fields`, `merged_into_id`, optional dragged position. Rejected rows are kept as tombstones |
| `concept_aliases` | Other names: `ai` (weak, never matched on) and `rename` or `merge` (names the learner retired, matched automatically) |
| `concept_edges` | `prerequisite` or `related` connections with origin, review status, `basis` (stated, inferred, learner), rationale, confidence; the prerequisite graph is kept acyclic |
| `graph_evidence` | Where a concept or connection came from: `verified`, `unverifiable` or `source_removed` (a CHECK guarantees a removed source leaves no quote, offsets or ids) |
| `merge_suggestions` | Possible duplicates for the learner to decide; similarity never merges |
| `extraction_runs` | One run: status, provider, data source, a report of what was added, set aside, skipped and capped, pending proposals and an unread-input cursor so nothing is discarded, and a link to the run it continues |
| `graph_revisions` | Append-only history of who (learner or ai) changed what |

`materials` gained `data_source` (`learner` or `synthetic`); only the server sets `synthetic` (the sample subject). Ownership is enforced by composite `(id, subject_id, user_id)` keys, so a cross-user or cross-subject row is impossible in the database.

**Behaviour.** `POST .../extractions` creates a run and queues a `concept.extract` job (one per subject at a time). The worker stages the model output (verifying every quote against the stored text) without touching the graph, then writes everything in one transaction under a per-subject lock, reconciling against the graph as it is then. The only extractor is a rule-based test extractor reading synthetic material (DR-37); the learner's own material is refused three ways. The Map screen (React Flow canvas and a list view) shows suggestions apart from accepted concepts and lets the learner accept, edit, reject, merge, connect, restore and review in bulk.

**Not built:** a real model behind the gateway (gated), splitting concepts, a hierarchy, embeddings, using understanding states (B5). See DR-35 to DR-38, KI-47 to KI-51 and `docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md`.

## 7d. B5 AI learning companion (added 2026-12-03)

Design: `docs/architecture/B5_COMPANION_DESIGN.md`. Migration `drizzle/0004_companion.sql`. **No AI model is connected**: the running engine is a local simulated companion (labelled as such on screen and in every stored reply).

| Table | Purpose |
|---|---|
| `conversations` | A learner's conversation about one subject; optional focus concept; owner-composite foreign key to `subjects` (cascade) |
| `conversation_messages` | Learner and companion messages with intent, status (`ok`/`failed`), the reply as typed pieces (text, quote by label, concept by id), grounding, engine kind and name, used concepts, search context. Never holds a quote from a material |
| `message_sources` | Passages a reply showed: quote, offsets, material and chunk ids, title snapshot; states `verified`, `unverifiable`, `source_removed` (a removed source holds no quote, offsets or ids: database CHECK) |

`chunks` also gained `chunks_fts_idx` (full-text index). Code: `src/server/modules/companion/` (`text`, `retrieval`, `context`, `simulated-engine`, `ai-engine` (not wired), `grounding`, `repository`, `service`, `material-hooks`, `runtime`), `src/server/http/companion-handlers.ts`, `components/recallmap/companion/`, `lib/recallmap/companion-api.ts`. Material deletion calls `CompanionMaterialHooks` in the same transaction as the graph hook.

## 7e. B5.5 shared learning kit (added 2026-12-04)

Design and the plan for B6 to B9: `docs/architecture/b6-b9/` (master integration plan, four specifications, four implementation handoffs, integration owner handoff). Migration `drizzle/0005_learning_kit.sql`. **In the B5.5 package no phase was implemented; B6 is implemented on branch `b6-assessment` (section 7f); B7 to B9 are built separately and merged by the integration owner.**

| Table | Purpose |
|---|---|
| `learning_events` | Transactional outbox: an event written in the producer's transaction; identity is the global order; optional dedupe key per learner |
| `learning_event_deliveries` | One row per (event, consumer b7, b8, b9) with status, attempts, backoff time, lease and an error code only |
| `policy_versions` | Immutable snapshots of rule configuration by kind (learner_state, recommendation, retention); a trigger forbids changing a snapshot and reactivating a retired one |

Code: `src/contracts/learning/` (frozen contracts v1.0.0, ownership registry), `src/server/ports/` (ports, `PortRegistry`, real `GraphRepositoryConfirmedReader`), `src/server/events/` (`LearningEvents` outbox and dispatcher, `PolicyStore`), `src/server/phases/` (one empty wiring seam per phase and the composition of all four), `src/server/modules/library/removal-hooks.ts` (material deletion hook interface), `src/testing/learning/` (labelled mocks and fixtures), reserved empty schema files for each phase. The companion screen accepts `?focus=<conceptId>` to open a new focused conversation.

## 7f. B6 assessment engine (added 2026-12-06, branch `b6-assessment`)

Migration `drizzle/0006_assessment.sql` (additive; three hand-written trigger blocks). Delivery notes: `docs/phases/B6_DELIVERY.md`; integration instructions: `docs/phases/INTEGRATION_OWNER_HANDOFF_B6.md`. Every table has `user_id` and `subject_id` with the composite owner key to `subjects` (cascade); concept and material ids are soft references.

| Table | Purpose |
|---|---|
| `assessment_questions` | The identity of a question: concept as recorded, origin, generator version, status `validated` or `retired` with a reason, dedupe key (unique per learner and subject) |
| `assessment_question_versions` | The content (prompt, options, answer key, difficulty); immutable by trigger; scrubbed (content cleared) when its only source material is deleted |
| `assessment_question_sources` | The learner's own passage a version rests on: quote, offsets, material and chunk ids, title snapshot; states `verified`, `unverifiable`, `source_removed` (a removed source holds no quote, offsets or ids: database CHECK) |
| `assessments` | A fixed set of questions of a kind (`practice`, `check`, `follow_up`, `retention_check`) with its origin (learner, recommendation or review session) |
| `assessment_items` | The questions of an assessment in order, with the concept snapshot |
| `assessment_attempts` | One sitting; at most one `in_progress` per assessment (partial unique index); summary when graded |
| `assessment_answers` | One row per item per attempt: option order, the learner's response, status (`draft`, `skipped`, `graded`, `ungradable`) and the grading result |
| `assessment_evidence` | The frozen contract `AssessmentEvidence`: one immutable row per graded answer, global `seq`, optional one-way exclusion; no direct delete (trigger); survives deletion of its source material |

Behaviour: questions are built by rule from the learner's verified graph passages (not by AI; no provider is approved); every question is validated and grounded before it is stored; a skipped answer is never evidence and never a weakness; grading is deterministic (typing tolerance, keyword partial credit); submit is atomic and idempotent and emits one `evidence.recorded` event; flagging a question retires it, excludes its evidence and emits `evidence.exclusion_changed`; deleting a material erases every quote and question text derived from it in the same transaction. Code: `src/server/modules/assessment/`, `src/server/http/assessment-handlers.ts`, `src/contracts/assessment.ts`, `src/server/phases/b6.ts` (provides the `evidence` and `assessmentComposer` ports); screens `/dashboard/practice` and `/dashboard/practice/attempt/{id}`.

## 7g. B7 learner intelligence (added 2026-12-07, delivered as a separate phase package; append-only block, keep it when merging with the other phases' blocks)

Specification: `docs/architecture/b6-b9/B7_LEARNER_INTELLIGENCE_SPEC.md`. Delivery notes: `docs/phases/B7_DELIVERY.md`. Migration `drizzle/0007_learner_intelligence.sql` (three tables, one hand-written append-only trigger). **No AI model, no provider, no network call.** The learner-state thresholds are an unapproved draft (PD-1, Choice A, `sessionsDemo = 2`); the screens say so. Until B6 is installed there is no evidence service: reads show every concept as not assessed and say results may be out of date.

| Table | Purpose |
|---|---|
| `learner_concept_states` | One derived row per concept that has answers on record: state, policy version, the derivation (rule, evidence ids and weights, W, S, n, sittings, thresholds hash), plain-language explanation, mixed-results flag, observed answers. No row means not assessed with nothing recorded. Rebuildable from evidence |
| `learner_state_transitions` | Append-only history of every change of state with its reason (a trigger refuses UPDATE and a direct DELETE; only the subject's deletion removes rows) |
| `misconception_patterns` | Observed patterns (a question answered wrongly in two sittings; the same wrong concept chosen in two sittings). Deterministic, not AI, not a diagnosis, and they change no state |

Code: `src/server/modules/learner-intelligence/` (`derive`, `explain`, `misconceptions`, `policy`, `engine`, `repository`, `reader`, `consumer`, `progress`, `dto`), `src/server/http/learner-state-handlers.ts`, `src/contracts/learner-intelligence.ts`, `src/server/phases/b7.ts`, `components/recallmap/progress/`, `lib/recallmap/learner-state-api.ts`. A signed-in learner sees the real Progress, Gaps and History screens; a signed-out visitor keeps the labelled demonstration unchanged.

| Route | Methods | What it does |
|---|---|---|
| `/api/v1/subjects/[id]/learner-state` | GET | One state per confirmed concept (explicit not assessed where nothing is recorded), the policy in force, a summary of counts (no percentages) and a stale flag |
| `/api/v1/subjects/[id]/learner-state/history` | GET | State changes newest first, paged with an opaque cursor |
| `/api/v1/subjects/[id]/learner-state/misconceptions` | GET | Observed patterns, active first |
| `/api/v1/subjects/[id]/learner-state/recompute` | POST | Rebuilds the subject's states from evidence under the policy in force; takes no body; 6 a minute per learner |
| `/api/v1/concepts/[id]/learner-state` | GET | One concept: state, why, the answers behind it, its history and patterns |


## 7h. B8 adaptive recommendations (merged 2026-12-08; delivered as a separate phase package)

Delivery notes: `docs/phases/B8_DELIVERY.md`. Migration `drizzle/0008_recommendations.sql` (hand-written to match `src/server/db/schema/recommendations.ts`; `drizzle-kit generate` has **not** been run, so "no schema changes" is unverified). **No AI model, no provider.** Recommendations are advice: deterministic rules R0 to R5 over B7 learner state and B9 revision status, with fixed explanation templates; they never change state and never read raw evidence. The rule configuration is registered as a **draft** policy (PD-8 default, not approved).

| Table | Purpose |
|---|---|
| `recommendations` | One row per offered suggestion for a learner, subject and concept: the rule that produced it, rank, plain-language reason, validated action, status (offered, accepted, dismissed, completed, expired, superseded). One live row per learner, concept and rule (partial unique index). `concept_id` is a soft id |
| `learning_goals` | A learner's own goal in a subject: a title and a small set of concepts (soft ids), with a status. Progress is a count of concepts demonstrated, never a percentage |

| Route | Methods | What it does |
|---|---|---|
| `/api/v1/subjects/[id]/recommendations` | GET | The learner's current suggestions for a subject (refreshed on read from authoritative state), or an explanatory message |
| `/api/v1/recommendations/[id]/accept` | POST | Accept a suggestion; returns its validated action link |
| `/api/v1/recommendations/[id]/dismiss` | POST | Dismiss with a reason; the suggestion is suppressed for a period |
| `/api/v1/subjects/[id]/goals` | GET, POST | List and create goals |
| `/api/v1/goals/[id]` | DELETE | Archive a goal |
| `/api/v1/subjects/[id]/learning-path` | GET | An ordered path of confirmed concepts, optionally toward a goal |

Code: `src/server/modules/recommendations/`, `src/server/http/recommendation-handlers.ts`, `src/contracts/recommendations-api.ts`, `components/recallmap/recommendations/`, `lib/recallmap/recommendations-api.ts`. Page: `/dashboard/recommendations` (navigation entry "Next Steps"; placed by the integration owner because B8 delivered the panel without a page). Dashboard: `NextStepWidget` for signed-in learners.

## 7i. B9 retention (merged 2026-12-08; delivered as a separate phase package)

Delivery notes: `docs/phases/B9_DELIVERY.md`. Migration `drizzle/0009_retention.sql` (hand-written; `drizzle-kit generate` **not** run). **No AI model.** Retention is time: eligibility is read from B7 learner state (default A, PD-5), the interval ladder and thresholds are the **draft** PD-7 defaults, and a review is a B6 `retention_check` assessment (no second grading or evidence path). "Due" is never stored; it is derived at read time.

| Table | Purpose |
|---|---|
| `revision_status` | One row per scheduled or paused concept: enrolment (auto, manual or opted out), status (not scheduled or scheduled), ladder rung, last reviewed, next due, lapses. No `due` status is stored |
| `review_sessions` | A short retrieval session: the B6 assessment and attempt it uses (soft ids), status; at most one open session per learner and subject (partial unique index) |
| `review_outcomes` | What a review showed for one concept: outcome, rung before and after, due before and next due, linked to its attempt |

| Route | Methods | What it does |
|---|---|---|
| `/api/v1/subjects/[id]/review` | GET (POST is the baseline bulk concept review) | The retention overview. Alias of `/review/overview` |
| `/api/v1/subjects/[id]/review/overview` | GET | Counts, what is due, what is upcoming |
| `/api/v1/subjects/[id]/review/schedule` | GET | The schedule and eligible concepts |
| `/api/v1/subjects/[id]/review/sessions` | POST | Start a review (composes a B6 `retention_check`; nothing is stored if composition fails) |
| `/api/v1/subjects/[id]/review/concepts/[conceptId]` | PUT, DELETE | Add a concept to review, or stop reviewing it |
| `/api/v1/review-sessions/[id]` | GET | One review session and its outcomes |
| `/api/v1/review-sessions/[id]/close` | POST | Close an open session |

Code: `src/server/modules/retention/`, `src/server/http/retention-handlers.ts`, `src/contracts/retention-api.ts`, `components/recallmap/review/`, `lib/recallmap/retention-api.ts`. Page: `/dashboard/review` (navigation entry "Review"). Dashboard: `ReviewDueWidget` for signed-in learners.

## 8. Authentication and sessions

**Status: Implemented and Tested with a mocked Google. Externally verified: no. A real Google sign-in has never been run.**

- Google OAuth 2.0 Authorization Code with PKCE (S256), `state`, and a `nonce`, using Arctic. Arctic's `decodeIdToken` verifies nothing, so the ID token is verified separately with `jose` (RS256 only; issuer; audience; expiry; issued-at age; required claims; `azp` for several audiences; `email_verified` strictly `true`; nonce hash).
- The PKCE verifier is sealed at rest (AES-256-GCM, key derived from `SESSION_SECRET`); state is single use and must match both the database row and an HttpOnly cookie.
- Accounts are identified by (Google, `sub`). A different Google account with an existing email is **refused**, never merged. Suspended or deleting accounts are refused. Concurrent first sign-ins are serialized with an advisory lock.
- Sessions: 256-bit opaque token in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`__Host-rm_session` and `Secure` over https; no `Domain`); only the SHA-256 hash is stored; absolute 14 days, idle 7 days, rotation after 12 hours on API requests; revocation, sign-out, sign-out-everywhere.
- Page guards use a **non-rotating** `identify` (server components cannot set cookies); API routes rotate.
- State-changing API calls require `Origin` = `APP_ORIGIN` **and** the header `x-recallmap-client: web`.
- Not implemented: account deletion, email change, operator/admin access, Content-Security-Policy.

## 9. API endpoints (*generated from the route files*)

| Endpoint | Methods | Purpose |
|---|---|---|
| `/api/sidebar-images` |  | Lists decorative sidebar photos from `public/sidebar-images` (legacy; public) |
| `/api/v1/auth/google/callback` | GET | Finishes sign-in; always redirects (success sets the session cookie; failure to `/auth/login?error=<code>`) (public, rate limited) |
| `/api/v1/auth/google/start` | GET | Starts Google sign-in: state, PKCE, nonce, redirect to Google (public, rate limited) |
| `/api/v1/auth/signout` | POST | Revokes the current session; `204`; harmless without a session |
| `/api/v1/auth/signout-all` | POST | Revokes all of the caller's sessions (session required) |
| `/api/v1/curriculum/templates` | GET | Published starter outlines (school, tertiary, general) with their provenance note (session required) |
| `/api/v1/curriculum/templates/[slug]` | GET | One outline's latest published version as a flat node list (session required) |
| `/api/v1/library` | GET | Everything the library screens need in one call: subjects, materials, `workerAlive` (session required) |
| `/api/v1/materials/[id]` | GET, DELETE | One material (status, stage, error); DELETE removes it, its text and its stored file (session required; 404 for any other user's id) |
| `/api/v1/materials/[id]/cancel` | POST | Cancels a queued or processing material |
| `/api/v1/materials/[id]/content` | PUT | The file bytes for a declared upload: exact declared size, magic bytes checked, then queued |
| `/api/v1/materials/[id]/retry` | POST | Re-queues a failed or cancelled material |
| `/api/v1/materials/[id]/text` | GET | The extracted text as sections (only the owner; never the original file) |
| `/api/v1/subjects` | GET, POST | List and create subjects (optionally from a curriculum node) |
| `/api/v1/subjects/[id]` | GET, PATCH, DELETE | One subject; DELETE needs `?confirm=yes` and removes everything under it |
| `/api/v1/subjects/[id]/materials` | GET, POST | List materials; POST adds pasted text |
| `/api/v1/subjects/[id]/materials/uploads` | POST | Declares a file upload (name, type, size) and reserves the material |
| `/api/v1/concepts/[id]` | PATCH, DELETE | Edit a concept (locks the edited fields) or move it; DELETE removes a concept the learner made (an AI concept is rejected instead) |
| `/api/v1/concepts/[id]/merge` | POST | Merge this concept into another (the other keeps its identity) |
| `/api/v1/concepts/[id]/review` | POST | `confirm`, `reject` or `restore` an AI concept |
| `/api/v1/edges/[id]` | DELETE | Remove a connection the learner drew |
| `/api/v1/edges/[id]/review` | POST | `confirm`, `reject` or `restore` a connection |
| `/api/v1/evidence` | GET, DELETE | Evidence of one concept or connection, re-checked against the current text; DELETE clears the title-only records of removed sources |
| `/api/v1/extractions/[id]/continue` | POST | Continue a partial run (or retry a failed one) |
| `/api/v1/merge-suggestions/[id]` | POST | `accept` (merge) or `dismiss` a possible duplicate |
| `/api/v1/sample-subject` | POST | Create the sample subject (synthetic material) |
| `/api/v1/subjects/[id]/concepts` | POST | Add a concept the learner makes (confirmed at once) |
| `/api/v1/subjects/[id]/edges` | POST | Draw a connection (prerequisite or related) |
| `/api/v1/subjects/[id]/extractions` | POST | Start an extraction run (synthetic material only; 403 for the learner's own) |
| `/api/v1/subjects/[id]/graph` | GET | The subject's concepts, connections, suggestions, runs and whether extraction is available and why not |
| `/api/v1/subjects/[id]/companion` | GET, POST | GET: the engine in use, readiness (processed materials, confirmed and waiting concepts), the subject's conversations and its confirmed concepts. POST: start a conversation (optionally focused on a confirmed concept) |
| `/api/v1/conversations/[id]` | GET, DELETE | A conversation with its messages and re-verified sources; delete it |
| `/api/v1/conversations/[id]/messages` | POST | Send a question or a follow-up action; returns the learner's message and the companion's reply (a stored failure if it could not answer) |
| `/api/v1/conversations/[id]/messages/[messageId]/retry` | POST | Answer a failed reply in place |
| `/api/v1/subjects/[id]/questions/generate` | POST | Generate validated, grounded questions for the confirmed concepts (all, or the given ones); idempotent; reports per concept what was made, what was rejected and why |
| `/api/v1/subjects/[id]/questions` | GET | The question bank (filter by concept and status, cursor paging) |
| `/api/v1/questions/[id]` | GET | One question: prompt, options (no key), its verified source passage and the checks it passed |
| `/api/v1/questions/[id]/flag` | POST | Flag a question as wrong or unclear: retire it, exclude its evidence, tell B7; idempotent |
| `/api/v1/subjects/[id]/assessment-coverage` | GET | Per confirmed concept: validated questions by format and difficulty, answers and sittings; the generator statement |
| `/api/v1/subjects/[id]/assessments` | GET, POST | GET: assessment history with attempts. POST: compose an assessment (kind `practice`, `check` or `follow_up`; 1 to 20 questions) and open its first attempt; fails with `validation_failed` and a reason when nothing can be asked |
| `/api/v1/assessments/[id]` | GET | One assessment with its attempts |
| `/api/v1/assessments/[id]/attempts` | POST | Retake: a new attempt with a new option order (409 while one is open) |
| `/api/v1/attempts/[id]` | GET | An attempt: the questions while in progress (no answer key, no feedback), the results once graded |
| `/api/v1/attempts/[id]/answers/[position]` | PUT | Save or clear one answer (validated against what was served) |
| `/api/v1/attempts/[id]/submit` | POST | Grade the attempt, write evidence for graded answers; atomic and idempotent |
| `/api/v1/attempts/[id]/abandon` | POST | Set an attempt aside; writes nothing; idempotent |
| `/api/v1/subjects/[id]/review` | POST | Accept or reject many proposals at once (concepts first); anything it could not do is listed |
| `/api/v1/health` | GET | Shallow health: configuration, database, worker state (public; `200` ok or degraded, `503` down) |
| `/api/v1/me` | GET, PATCH | GET profile with preferences; PATCH display name only (session required) |
| `/api/v1/me/app-preferences` | PUT | Partial update of application preferences (session required) |
| `/api/v1/me/learning-preferences` | PUT | Partial update of learning preferences (session required) |
| `/api/v1/me/onboarding/complete` | POST | Marks onboarding complete, idempotent (session required) |
| `/api/v1/me/sessions` | GET | Lists the caller's active sessions (session required) |
| `/api/v1/me/sessions/[id]` | DELETE | Revokes one of the caller's sessions; 404 for any other id (session required) |

State-changing methods additionally require `Origin` equal to `APP_ORIGIN` and the header `x-recallmap-client: web`. When Google sign-in is not configured every auth and user endpoint answers `503 not_configured`.

Behaviour of each is in `docs/architecture/API_DOCUMENTATION.md` section 7. The B3 endpoints are in section 7b below. Everything else in that document (knowledge, learning, tutor, progress, recommendations) is **Planned**.

## 10. AI abstraction and provider status

- **Implemented and Tested (library only):** `AiProvider` interface, task registry (`secondaryEligible`, `learnerContent`), `FakeAiProvider`, circuit breaker, and `AiGateway` with the data-mode guard (synthetic mode refuses learner-derived prompts), primary-first routing, bounded retries, secondary fallback only for eligible tasks and transient failures, Zod-validated structured output, usage records without prompts or keys.
- **Wired only when the owner switches real AI on (2026-12-09, owner instruction, DR-45):** `src/server/providers/ai/runtime.ts` builds the gateway in `real` mode over a Gemini adapter (`gemini.ts`, REST through Node's `fetch`, **no SDK and no new dependency**), but only when `AI_DATA_MODE=real`, `AI_REAL_DATA_APPROVAL_REF` and `GEMINI_API_KEY_PRIMARY` are all set (validated in `config.ts`; `local` and `production` allowed, `cloud-dev` never). **By default nothing changes:** no AI runtime exists, the knowledge graph uses the synthetic-only test extractor and the companion is the simulated one. When on, it feeds exactly two features: **concept extraction** (`graph/extraction-service.ts`, the worker and the web process both build it) and the **companion** (`GatewayCompanionEngine`). Extraction proposals are suggestions only (never confirmed by the model) and every kept quote is verified verbatim against the learner's passage. **Not wired to AI:** B6's question generator and rubric grader (`ai-generator.ts`, `rubric-grader.ts`, still imported by nothing), recommendation explanations, embeddings (the adapter refuses them), and B7 to B9 (deterministic by design).
- **Adapter status: written without network access, never called against the live API.** Its request and response handling is covered by 23 tests against a fake `fetch` (header-only key, failure classification, key redaction, structured-output validation through the real gateway); Google's live behaviour, the default model name `gemini-2.5-flash` and answer quality are **unverified** (KI-AI-1, KI-AI-2, KI-52).
- **Provider status:** Gemini Developer API may be used for development with **synthetic data only**; its terms prohibit applications directed at or likely to be accessed by under-18s, which blocks production use for this audience (DR-18, open). The alternative-provider comparison (`docs/architecture/AI_PROVIDER_COMPARISON.md`) is **in progress and incomplete**. The secondary Gemini key (another person's) stays disabled until six gates pass.

## 11. Storage abstraction and status

- **Implemented and Tested:** `ObjectStore` interface, in-memory fake, safe server-generated key builder (`u/<userId>/m/<materialId>/original`), traversal-proof validation.
- **A local-disk `ObjectStore` exists** (`src/server/providers/storage/local.ts`, selected by `STORAGE_DRIVER=local`, default) and holds uploaded originals under `STORAGE_LOCAL_DIR`. It is for development: a free web host's disk is ephemeral (KI-41). **No Cloudflare R2 adapter exists.** R2 is free-tier only; whether Cloudflare requires a payment method to activate it is **unverified** and no card may be added.

## 12. Worker and background jobs

**Implemented and Tested locally** (database tests and real-server scenarios): pg-boss v12 on the **direct** database connection with its own small pool, three modes (`WORKER_MODE=off|embedded|standalone`), at least two consumers per queue, `AbortSignal`-aware handlers, validated payloads, retry and dead-letter queues, `exclusive` policy for per-material deduplication, heartbeat table so the UI can tell a sleeping service from a running worker, a job-status service that never reports "completed" unless the queue recorded it, graceful drain on SIGTERM.

- The embedded mode starts once per process from `instrumentation.ts` and is **development only** (it stops when a free Render service sleeps). It is not production background processing.
- **Three handlers are registered** (`src/server/jobs/registry.ts`): `system.ping`, `document.process` (B3, runs `processMaterial`) and `concept.extract` (B4, runs `ExtractionService.execute`).
- Never exercised on Aiven or Render.

## 13. Configuration

The complete environment-variable reference, with defaults and status, is in `INFRASTRUCTURE_AND_EXTERNAL_SERVICES.md` section 8 (checked against `config.ts` by `scripts/check-docs.mjs`). `.env.example` holds placeholders only.

## 14. Testing and deployment readiness

Test results are in `TESTING_AND_VERIFICATION.md` (latest run 2026-11-29: 350 unit/component tests, 202 database tests, 175 real-server end-to-end checks, typecheck, lint, build all passing).

**Deployment readiness: not deployed and not yet deployable as a product.** Missing: a real Aiven database with migrations applied, Render service and variables, a Google OAuth client, any real learner-facing data features, backups and monitoring, legal pages, active CI, and a Content-Security-Policy.

## 15. Functionality status

| Area | Implemented | Tested (local) | Externally verified | Notes |
|---|---|---|---|---|
| Front-end prototype screens | Yes (demo data) | Logic and component tests | No | never viewed in a browser (KI-17) |
| Google sign-in flow | Yes | Yes (mocked Google; database and end-to-end) | **No** | first live run is the owner's checklist |
| ID-token verification | Yes | Yes, mutation-tested | **No** | Google's signing-key URL default not confirmed against the live discovery document (KI-35) |
| Sessions, sign-out, revocation, rotation | Yes | Yes | n/a | cookie behaviour checked with curl-level tests, not browsers |
| Profile, preferences, onboarding endpoints | Yes | Yes | n/a | the preferences **screen** still saves to `localStorage` (partial) |
| Route protection and page guards | Yes | Yes (real server) | n/a | off when sign-in is not configured |
| CSRF check, security headers | Yes | Yes | n/a | **no CSP** (KI-33) |
| Rate limiting | Partial | Start endpoint tested | n/a | per process, trusts first `X-Forwarded-For` hop (KI-32) |
| Health endpoint | Yes | Yes | n/a | shallow, public |
| Database schema and migrations | Yes (7 identity/operations tables + 8 B3 library tables) | Yes | **No** | not applied to Aiven |
| pgvector | Not used by schema | Simulated earlier | **No** | owner-confirmed available on Aiven free |
| Worker (embedded and standalone) | Yes | Yes (real queue, real handler) | **No** | handlers: `system.ping` and `document.process` (B3) |
| AI gateway, fakes, Gemini adapter | Yes (adapter: fake fetch only) | Yes (adapter: 23 tests, fake fetch) | **No** | off by default; extraction and companion use it only when the owner sets AI_DATA_MODE=real; never called live |
| Object store interface, fake and **local-disk store** | Yes | Yes | n/a | local disk is development only; **no R2 adapter** (KI-41) |
| CI workflow | File only | No | n/a | stored as `docs/deployment/ci.yml.example`, **not active** (KI-26) |
| `docker-compose.yml` | File only | No | n/a | (KI-27) |
| Curriculum templates (versioned, immutable once published), subjects for school, tertiary and independent study, library | Yes | Yes (database, component, real server) | n/a | `docs/handoff/NEXT_PHASE_B3_IMPLEMENTATION_PLAN.md`; never viewed in a browser (KI-17) |
| Upload and document processing (TXT, Markdown, text-layer PDF, DOCX, PPTX, pasted text) | Yes | Yes (real queue and real server) | n/a | scanned PDFs, images, XLSX and OCR are **not** supported (KI-42); embeddings **Planned**, gated by DR-18 |
| Knowledge graph: concepts, prerequisites, evidence, review, merge, regeneration, graph screen (layered and free-form) | Yes | Yes (pure logic, real PostgreSQL, real server, component tests) | n/a | built on a rule-based **test extractor** over sample material; real model gated (DR-37, KI-47, KI-48); canvas never seen in a real browser (KI-49) |
| Question generation, assessment attempts, grading, evidence (B6) | Yes (rule-based, deterministic; no AI) | Yes (pure logic, mutation-checked, real PostgreSQL, real server, component tests) | n/a | not seen in a browser (KI-53); AI generation and rubric grading built but not wired (DR-18) |
| Learner-state engine, recommendations | **Planned** | | | B6 (thresholds not approved, DR-04) |
| Progress and history from real evidence, retention | **Planned** | | | B7 (UI derivations exist on demo data) |
| Account deletion, backups, monitoring, legal pages | **Planned** | | | B8 and earlier where noted |

## 16. Open issues and technical debt (*generated from `docs/KNOWN_ISSUES.md`: rows not marked resolved*)

| Id | Type | Issue | Status |
|---|---|---|---|
| KI-04 | Docs | HANDOFF/MILESTONE_STATUS claim 109 tests in 11 files; actual 116 in 12; palette and font descriptions disagree with the code (brand `#0866ff`, Manrope/Source Sans 3/JetBrains ... | Partly resolved: corrections added to `HANDOFF.md` and `MILESTONE_STATUS.md`; or... |
| KI-08 | Functional | Map layout hardcoded per concept id; unknown ids stack at the centre | Confirmed |
| KI-09 | Architecture | Two parallel data paths (demo constants vs `LearnerData`/`isDemo`) | Confirmed |
| KI-10 | Functional | Tutor canned for 5 of 13 demo concepts; free-text ignored; practice has 3 questions and results are not recorded | Confirmed |
| KI-13 | Accessibility | Drawer has no focus trap; inline `onClose` may re-run its focus effect on parent re-render; tab semantics incomplete | Confirmed (no trap) / Potential (focus bounce) |
| KI-16 | Provenance | Sidebar photos have unknown source and licence | Potential |
| KI-17 | Responsive/a11y | Never checked in a browser or on devices | Not executed |
| KI-18 | Lint | 1 warning: unused `iconClassName` in `components/reusables/BrandMark.tsx` (component not rendered anywhere) | Confirmed |
| KI-19 | Dependencies | `npm audit`: 13 low/moderate findings in dev tooling (0 in production dependencies); npm reports ESLint 9.39.5 as no longer supported by its maintainers | Confirmed |
| KI-20 | Provider terms / risk | Gemini API terms (effective 2026-03-23) forbid use in an application directed at or likely to be accessed by under-18s; RecallMap's intended audience may include school-age le... | Confirmed from the published terms; applicability to RecallMap is a legal questi... |
| KI-21 | Infrastructure limit | Render free tier has **no free Background Worker or Cron Job** and sleeps after 15 idle minutes | Confirmed (official docs) |
| KI-22 | Infrastructure limit | Aiven free: 1 GB disk, 20 connections (about 17 usable), no pooling, may be powered off when inactive, no static IPs | Confirmed (official docs, simulation) |
| KI-24 | Risk | Embedded worker in a 512 MB (unverified) free instance may be interrupted by sleep or run out of memory on large documents | Potential |
| KI-26 | Risk | **No CI is active.** The workflow could not be pushed: GitHub rejected it because the token lacks the `workflow` permission. It is stored as `docs/deployment/ci.yml.example` a... | Confirmed (push rejected 2026-11-07) |
| KI-27 | Risk | `docker-compose.yml` and `docker/postgres/init.sql` are untested (no Docker in the audit sandbox); the `pgvector/pgvector:pg17` tag is unverified | Unverified |
| KI-28 | Risk | The Aiven diagnostic (`npm run verify:infra`) has not been run on the real service: version, real connection limits, restart behaviour | Pending owner action (no longer a blocker) |
| KI-29 | Limitation | No Gemini or other provider adapter exists; nothing calls a real AI provider | Known |
| KI-31 | Dependencies | `npm audit`: 17 moderate/low findings, all in dev tooling (direct: `drizzle-kit`, `eslint-config-next`, `shadcn`); 0 high/critical; production dependencies 0 | Confirmed |
| KI-32 | Risk | The auth rate limiter is in memory per process (resets on restart, not shared between instances) and trusts the first `X-Forwarded-For` hop, which a client can supply when no ... | Known |
| KI-33 | Security | No Content-Security-Policy (the theme bootstrap is an inline script); other baseline headers are set | Known |
| KI-34 | Product | Signed-in learners now see their own library; the other screens (map, gaps, progress, history, tutor) show honest empty states or demonstration-labelled tutor replies until B4 to B6 | Partly resolved in B3 |
| KI-35 | Verification | Google's signing-key URL defaults to the documented value; it was not read from the live discovery document (sandbox cannot reach Google) | Open |
| KI-36 | Verification | **A real Google sign-in has never been run**; everything is tested with a mocked Google | Open |
| KI-37 | Limitation | No account deletion and no email change flow (a Google-side email change is followed automatically when the new address is free) | Known |
| KI-38 | Privacy | Sessions store a truncated user agent (300 characters) and a keyed IP hash; sign-in stores email, name and avatar URL. These must be disclosed in the privacy policy and given ... | Known |
| KI-39 | Cleanup | Parked email/password code remains in the repository (`SignUpScreen`, `ForgotPasswordForm`, `ResetPasswordForm`, the email/password functions in `lib/auth/api.ts` and their te... | Known |
| KI-40 | Verification | The new screens (sign-in, onboarding, sidebar sign-out) were verified by component tests and real-HTTP checks only: no browser, keyboard-navigation or screen-reader check | Not executed |
| KI-41 | Infrastructure | Uploaded originals are stored on the local disk (`STORAGE_DRIVER=local`); a free web host's disk is ephemeral and the R2 adapter with direct uploads is not built | Open |
| KI-42 | Limitation | Scanned PDFs, images, XLSX and OCR are not supported; such files end as `failed` with an honest reason | Open |
| KI-43 | Risk | If a stored file cannot be removed when its material or subject is deleted, the file is orphaned (the rows are already gone, a warning is logged); there is no reconciliation job yet | Open |
| KI-44 | Risk | Documents are parsed in the worker process (the web process in embedded mode) with size, page, entry-count and declared-inflated-size limits but no per-file timeout or memory sandbox; the zip-bomb check trusts declared sizes (the unzip itself rejects a lie) | Open |
| KI-46 | Limitation | Extraction was checked on realistic synthetic documents only; ligatures, hyphenation, running headers and Word tables were fixed; mathematics, PDF tables and figures remain limited | Open |
| KI-45 | Verification | The new library screens were verified by component tests and real HTTP only; no browser, keyboard, screen-reader or phone check was done, and the upload progress is a plain "Uploading" state | Open |

Full text, evidence and proposed fixes: `docs/KNOWN_ISSUES.md`.

## 17. Commit history (*generated; authoritative dates*)

| Commit | Date (git) | Where | Subject |
|---|---|---|---|
| `51f062f` | 2026-10-26 | GitHub | Initial project upload |
| `7d67170` | 2026-10-26 | GitHub | fixed deployment bugs |
| `e720801` | 2026-11-05 | GitHub | docs: planning blueprint for approved architecture (no code changes) |
| `9527490` | 2026-11-05 | GitHub | docs: record verified push of planning commit in status and changelog |
| `b93d01f` | 2026-11-05 | GitHub | chore: repository hygiene (track .env.example, ignore archives, normalize EOL, drop nested zip  |
| `e115fdd` | 2026-11-05 | GitHub | fix(security,tooling): upgrade next to 16.4.5; move ESLint to 9.x with matching eslint-config-n |
| `9e3a087` | 2026-11-05 | GitHub | fix(lint): make useIsMobile a useSyncExternalStore (react-hooks/set-state-in-effect); drop stal |
| `4a72ead` | 2026-11-05 | GitHub | chore(deps): remove unused dependencies and dead components; shadcn to devDependencies |
| `0be1b0f` | 2026-11-05 | GitHub | feat(build): self-host Manrope, Source Sans 3 and JetBrains Mono via next/font/local |
| `566579c` | 2026-11-05 | GitHub | docs: reconcile documentation after B0 (ER-002 results, known issues, status, changelog, correc |
| `b0e7a52` | 2026-11-05 | GitHub | docs: B1 feasibility verification (sources and dates); add DR-18 Gemini age restriction; correc |
| `da17084` | 2026-11-06 | GitHub | docs: free-tier infrastructure plan (Aiven free, Render free, R2), setup guide, remaining tech  |
| `1d77470` | 2026-11-08 | GitHub | feat(server): B1a backend foundation (config, logging, errors, identity schema, repositories, s |
| `917bdd7` | 2026-11-08 | GitHub | test(server): 69 unit tests and 34 database integration tests for the B1a foundation |
| `96e65fd` | 2026-11-08 | GitHub | build: pin Node 24, add backend dependencies and scripts, architecture lint rules, cycle check, |
| `4e5aa37` | 2026-11-08 | GitHub | docs: B1a handoff, ER-004 evidence, provider comparison (in progress), Arctic/ID-token verifica |
| `ecebe35` | 2026-11-08 | GitHub | docs: record clean-clone verification of the B1a commits in ER-004 |
| `74856a1` | 2026-11-08 | GitHub | docs: keep the CI workflow as docs/deployment/ci.yml.example (GitHub rejected pushing it: token |
| `8333835` | 2026-11-08 | **local only** | docs: record owner-confirmed infrastructure decisions (pgvector on Aiven free, R2 free tier onl |
| `e6d79a0` | 2026-11-09 | **local only** | feat(auth): Google OAuth core (Arctic + jose), account resolution, auth service, users service  |
| `57305dc` | 2026-11-10 | **local only** | feat(auth): HTTP layer for sign-in, sessions and user endpoints (B2 stage 3) |
| `4697dcb` | 2026-11-14 | **local only** | feat(auth): frontend integration, route protection, onboarding, security headers (B2 stage 4) |
| `c076944` | 2026-11-15 | **local only** | docs: B2 handoff, ER-005 evidence, security architecture, API, setup guide (Google client + fir |
| `b5c92c6` | 2026-11-16 | **local only** | docs: record clean-clone verification of the B2 commits in ER-005 |

24 commits at generation time; the handoff documentation commit itself is added on top and is not listed. Commits marked local-only are in the delivered bundle and ZIP, not on GitHub.
