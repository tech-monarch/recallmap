# Changelog

## 2026-12-09: Real AI for graph extraction and the companion (branch `ai-enablement`, owner instruction DR-45)
- **Added:** a Gemini adapter over Node's `fetch` (no new dependency), an AI runtime factory, and wiring into concept extraction (web process and worker) and the companion. Off by default; on only with `AI_DATA_MODE=real` + `AI_REAL_DATA_APPROVAL_REF` + `GEMINI_API_KEY_PRIMARY` in `local` or `production`. New env `GEMINI_MODEL`.
- **Changed:** the config guard (real mode now allowed in `local`, still refused in `cloud-dev`, and now requires the key); the extraction gate (`extractionAllowed(dataSource, learnerContent)`), extraction runs record the real data source, the graph overview names the model instead of "Test extractor" when AI is on.
- **Tests:** 26 new pure tests (adapter, gateway integration, factory, gate) pass under the stand-in runner; the config test was rewritten; one DB test written, not executed.
- **Not verified:** any live call to Gemini; the model name; answer quality. B6's AI question generator and grader remain unwired.

## 2026-12-08: Integration of B6, B7, B8, B9 and the landing page (branch `integrated-application`)
- **Merged** B6 Assessment, B7 Learner Intelligence, B9 Retention, B8 Recommendations (in that order) and the landing page Phase A onto the B5.5 r1 baseline `c53fb40`, preserving each phase's history. Audit, report, decision register, verification report and runbook are in `docs/integration/`.
- **Fixed:** B8 and B9 hand-written migration timestamps that would have caused migrations 0008 and 0009 to be skipped on a database that had already applied 0006 or 0007; the journal `idx` collisions; the missing B8 and B9 sections of the project state (`check:docs`); the dashboard showing demo-derived zeros beside real widgets for signed-in learners.
- **Added:** the Next Steps page (`/dashboard/recommendations`) and navigation entries for Review and Next Steps; `GET /api/v1/subjects/{id}/review` beside the baseline `POST`; dashboard widgets for signed-in learners; a central 44-table migration test list; a conformance test of B7's suite against B6's real reader and an integrated learning-cycle test (both unexecuted); an integration section in `scripts/e2e-server.sh` (unexecuted); `scripts/integration-verify.sh`.
- **Landing page:** new availability label "Built · in testing"; copy and claims reconciled with what now exists; no capability is stated as simply available.
- **Not verified:** typecheck, lint, vitest, every database test, migrations on PostgreSQL, `drizzle-kit generate`, the production build, the real-server E2E and the real application in a browser (no registry, no PostgreSQL, no Next.js in the integration environment). 356 pure-logic tests passed under a stand-in runner. See `docs/integration/VERIFICATION_REPORT.md`.

## 2026-12-06: B6 assessment engine
- **Added:** migration `0006_assessment` (8 tables, 3 triggers); the assessment module (rule-based question generation, shared validation, deterministic grading, attempts, evidence, flagging, material-deletion hook); the `evidence` and `assessmentComposer` port providers; 12 API routes; the Practice screens (`/dashboard/practice`, `/dashboard/practice/attempt/{id}`) and one sidebar entry; an AI question generator and rubric grader that are built but not wired.
- **Changed (documented contract clarification CCR-B6-1, contract version unchanged at 1.0.0):** `MockAssessmentComposer` now fails like the real composer when nothing can be asked, and its counts are ordered by concept; the `AssessmentComposer` port comment states the failure behaviour. The master plan's HTTP status for that failure is corrected from 422 to 400 (the frozen error table has no 422 for it).
- **Found:** B9's `GET /subjects/{id}/review` collides with the existing B4 route file; `check:docs` forces every phase to edit `CURRENT_PROJECT_STATE.md` (both in `docs/phases/B6_DELIVERY.md` section 0).
- **Not added:** states, recommendations, scheduling (B7 to B9), any AI provider, dependency, environment variable or paid service.

## 2026-12-07: Public landing page (Phase A, branch `landing-page`)
- **Added:** a complete public marketing page at `/` (`app/page.tsx`, `components/landing/`, ten sections): navigation with an accessible mobile menu, hero, how-it-works loop, product showcase, features, evidence and progress, retention, audiences, final call to action, footer. Every capability carries an availability label (In the app today, Early version, Preview with sample data, In development); illustrations are captioned as samples. `docs/landing/` (handoff, claims register, verification report, 21 screenshots), `tests/landing-page.test.tsx`, and `tools/landing-preview/` (a static-preview builder used because the authoring sandbox had no registry access; not part of the app).
- **Changed:** `app/page.tsx` replaces the earlier basic page. Only real routes are linked (`/auth/login`, `/dashboard`, in-page anchors).
- **Not added:** any dependency, route, API, schema, migration, environment variable, image asset or AI provider. No server code was touched.
- **Unverified:** the real Next.js build, `npm test` (the new test file has never run), lint and the project typecheck. See `docs/landing/VERIFICATION_REPORT.md`.

## 2026-12-05: B5.5 revision r1
- **Fixed:** the phase seam typing (`disabledPhaseRuntimes`), found while implementing B6; added `tests/learning-kit/seams.test.ts`. Agents start from the r1 package.

## 2026-12-05: B5.5 architecture and documentation for B6 to B9
- **Added:** `docs/architecture/b6-b9/` (master integration plan, B6 to B9 specifications, four implementation handoffs, integration owner handoff); the shared learning kit (frozen contracts v1.0.0, ports, event outbox and dispatcher, policy store, phase seams, mocks and fixtures); migration `0005_learning_kit`; DR-42 to DR-44, KI-60 to KI-63, deferred 35 to 38; 39 structural and documentation-consistency tests and 18 database tests.
- **Changed:** `composition.ts` builds the four phase runtimes through `src/server/phases/`; `MaterialsService` accepts a list of removal hooks (`extraHooks`); the companion screen accepts `?focus=<conceptId>`; the evidence contract carries optional `optionText` and `chosenConceptId` (for observed confusion patterns).
- **Not added:** any B6 to B9 behaviour, any dependency, any AI provider, any environment variable.

## 2026-12-03: B5 AI learning companion
- **Added:** migration `0004_companion` (conversations, messages, message sources; full-text index on chunks); the companion module (retrieval, confirmed-graph context, grounding gate, simulated engine, gateway engine not wired, service, material-deletion hook); four route files; the conversation screen on Study Sessions and in the study reader; `docs/architecture/B5_COMPANION_DESIGN.md`; DR-39 to DR-41, KI-52 to KI-59, deferred 27 to 34.
- **Changed:** the study reader's tutor panel is the real companion for signed-in learners' materials (the demo tutor stays for signed-out visitors); material deletion also erases companion sources; the navigation tagline.
- **Fixed on the way:** a single common word could make an unrelated sentence a "source" (found by the real-server run); passages now need every term of a short question and at least 60% of a longer one.
- **Not added:** any AI provider, key or dependency. The AI gate is unchanged.
- **Verified locally (Node 24.23, PostgreSQL 16.15, Google mocked):** 385 unit/component, 231 database, 200 end-to-end checks, build, typecheck, lint, cycles, 16 mutation checks. Not verified: a real model, a real browser.

## 2026-11-29: B4 knowledge graph
- **Design:** approved by the owner with five refinements (docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md, DR-35 to DR-38): conservative exact-only matching, evidence provenance, caps that never discard output, atomic regeneration, the AI gate.
- **Added:** migration `0003_knowledge_graph` (concepts, aliases, connections, evidence, merge suggestions, extraction runs, revisions; `materials.data_source`); the reconciliation planner, staged and atomic extraction under a per-subject lock, a `concept.extract` worker job, a labelled rule-based test extractor and the versioned extraction prompt, the evidence hooks for material deletion and reprocessing, the sample subject; 14 endpoints; the React Flow map (layered via dagre, free-form via d3-force, saved layout preference), list view, review panel, concept and connection panels; "Try a sample subject" and a deletion choice in the Library; the study view opens at a quoted passage.
- **Dependencies added (production):** `@xyflow/react` (12.x), `@dagrejs/dagre`, `d3-force` (0 audit findings).
- **Changed:** chunk overlap now starts at a sentence start when possible (it used to open mid-sentence).
- **Verified locally (Node 24.22, PostgreSQL 16, Google mocked):** 202 database, 175 end-to-end checks, build, typecheck, lint, cycles, 18 mutation checks. Not verified: the canvas in a real browser, a real model's extraction.

## 2026-11-29 (later): extraction quality fixes
- **Fixed:** LaTeX ligatures were being erased from PDF text ("first" became "rst", because pdf.js emits them as control characters that normalisation deleted); words hyphenated at line ends are rejoined; running headers, footers and page numbers repeated across pages are removed (conservatively); Word tables read as one line per row. Pipeline version bumped to 2 and recorded per material. Two real LaTeX-generated PDFs added as test fixtures. Known remaining limits: KI-46.

## 2026-11-29: B3 first increment: curriculum, subjects, library and document pipeline
- **Direction:** RecallMap is for students generally, not exam preparation; no examination board shapes the structure (DR-32).
- **Added:** migration `0002_library_foundation` (curriculum templates, versions, nodes; subjects; materials; material texts; sections; chunks; immutability triggers); `npm run db:seed` with three starter outlines; subjects, materials, curriculum and library endpoints; the `document.process` worker handler; ingestion modules (formats, magic bytes, extractors, sections and chunks); a local-disk object store (`STORAGE_DRIVER`, `STORAGE_LOCAL_DIR`); the Library screen and study text on real data; a client API helper.
- **Dependencies added (production):** `file-type`, `unpdf`, `mammoth`, `jszip` (0 audit findings).
- **Fixed:** `toAppError` now recognises a Postgres unique violation wrapped by Drizzle (duplicates returned `internal`, now `conflict`).
- **Changed:** the library store separates real data (signed in) from demonstration data (signed out) and never mixes them; audience wording corrected in the handoff documents; `scripts/check-docs.mjs` reads every schema file and no longer asserts that B3 has not started.
- **Verified locally (Node 24.22, PostgreSQL 16, Google mocked):** 271 unit/component, 141 database, 134 end-to-end checks, 7 new mutation checks, build, typecheck, lint, cycles. Not verified: real Google, Aiven, Render, R2, AI, any browser.

## 2026-11-18: Handoff package and process decisions (documentation only)
- Added `docs/handoff/` (overview, current state, architecture and decisions, product rules, infrastructure, testing, B3 plan, next-AI guide, README), `START_HERE.md`, `scripts/check-docs.mjs` (`npm run check:docs`), `docs/engineering/DEFERRED_ENGINEERING.md`, `docs/security/SECURITY_STATUS.md`.
- Recorded owner decisions DR-28 to DR-31 (lean development, two-stage security, B4 quality bar, B3 authorization).
- Re-verified the tree on 2026-11-18: 236 unit/component, 107 database, 89 end-to-end checks, build, lint, typecheck passing. Dates typed in earlier documents were found to be unreliable; git commit dates are authoritative.
- No application code changed.

## 2026-11-08: B2 authentication and user management (implementation, verified locally with a mocked Google)
- **Added:** Google OAuth (Arctic) with PKCE, state, nonce; ID-token verification with `jose`; account resolution without email-based linking; session wiring (create, validate, rotate, revoke), sign-out and sign-out-everywhere; endpoints `/auth/google/start|callback`, `/auth/signout`, `/auth/signout-all`, `/me`, `/me/app-preferences`, `/me/learning-preferences`, `/me/onboarding/complete`, `/me/sessions`; CSRF origin check, auth rate limiter, baseline security headers; server page guards and `proxy.ts`; Google-only sign-in screen, working onboarding, sidebar sign-out; real-server end-to-end script.
- **Dependencies added:** `arctic`, `jose` (production).
- **Database:** migration `0001_oauth_nonce` (`oauth_states.nonce_hash`).
- **Changed:** sign-up, forgot-password and reset-password routes redirect to sign-in; `.env.example` gains the sign-in settings; owner decisions recorded (pgvector on Aiven free, R2 free tier only, tokens revoked).
- **Tests:** 236 unit/component, 107 database, 89 end-to-end checks; 22 mutations caught. **Fixed during the work:** concurrent first sign-in race (advisory lock).
- **No paid service used. Google was never called. Nothing pushed (no valid credential).**

## 2026-11-07: B1a backend foundation (implementation, verified locally)
- **Added:** Zod environment configuration with connection-budget and DR-18 guards; shared contracts; redacting structured logger; error envelope and route wrapper; Drizzle schema and migration `0000_identity_foundation` (users, auth_identities, sessions, oauth_states, app_preferences, learning_preferences, worker_heartbeats); user-scoped repositories and services (users, preferences, sessions); session tokens/cookies; vendor-neutral AI interfaces, fake provider, circuit breaker and gateway; object-store interface and fake; pg-boss worker (embedded and standalone) with heartbeats and job status; `GET /api/v1/health`; `instrumentation.ts` embedded-worker hook; `worker/index.ts`; `scripts/migrate.ts`, `scripts/verify-infra.ts`, `scripts/check-cycles.mjs`.
- **Tooling:** Node 24 pinned (`.nvmrc`, `engines`); ESLint boundary rules; split Vitest configs (`npm test`, `npm run test:db`); `.env.example` rewritten; `docker-compose.yml` and init SQL (untested); GitHub Actions workflow proposal stored as `docs/deployment/ci.yml.example` (never run; **not active**: the token cannot push workflow files).
- **Dependencies added:** `drizzle-orm`, `pg`, `pg-boss` (runtime); `drizzle-kit`, `@types/pg`, `tsx` (dev).
- **Database changes:** first migration only; no extensions.
- **Tests:** 185 unit/component (69 new) and 34 database integration tests pass; real-server scenarios and acceptance-script runs recorded in ER-004.
- **Fixed during the work:** empty-enum config bug; gateway fallback gaps; embedded SIGTERM drain.
- **Docs:** provider comparison started (in progress), Arctic/ID-token verification, Render Node 24 verified, R2 payment-method question documented as unverified, decisions DR-19 to DR-22 updated.
- **No frontend feature changes. No breaking changes. Nothing is deployed and no paid service was used.**

## 2026-11-05: Free-tier infrastructure planning (documentation only)
- Added `docs/deployment/FREE_TIER_INFRASTRUCTURE.md`, `docs/deployment/SETUP_GUIDE.md`, `docs/architecture/TECH_RESEARCH.md`, `docs/testing/INFRA_COMPATIBILITY_SPIKE.md` (ER-003).
- Recorded owner decisions: Aiven free plan (DR-03), Render free tier (DR-05), Gemini with synthetic data only and DR-18 as a production blocker, DR-02 still open; added DR-19 to DR-23.
- Findings: Aiven free = 1 GB / 20 connections / no pooling / may power off; Render free has no free worker and spins down after 15 idle minutes; R2 free allowance verified; Drizzle + pgvector + pg-boss work within a simulated 20-connection limit; pg-boss needs `exclusive`-style queue policies for deduplication.
- **No application code, dependency or configuration changes.**

## 2026-11-05: B1 feasibility verification (documentation only)
- Added `docs/architecture/FEASIBILITY_VERIFICATION.md` (sources and dates). Findings: Gemini API terms forbid use in applications directed at or likely accessed by under-18s (new DR-18, KI-20); unpaid versus paid data-use terms confirmed; Nigeria is an available region; R2 presigned URLs cannot enforce a length range (design corrected); Aiven pgvector 0.8.1 and PgBouncer facts; pg-boss requirements; Gemini embedding models and dimensions.
- No code, dependency, or configuration changes.

## 2026-11-04: B0 engineering foundation (code and configuration)
- **Security:** `next` 16.3.8 -> 16.4.5 (affected by two critical RCE advisories and one high DoS advisory). `npm audit`: 23 findings (1 critical) -> 13 (0 high, 0 critical); production dependencies 0.
- **Tooling:** ESLint 8 -> 9.39.5, `eslint-config-next` 14 -> 16.4.5; `npm run lint` now runs (exit 0, 1 warning). Fixed `useIsMobile` (`react-hooks/set-state-in-effect`) using `useSyncExternalStore`; removed a stale `eslint-disable`.
- **Build:** fonts self-hosted (`app/fonts/`, `next/font/local`); production build passes without Google network access.
- **Dependencies removed:** `recharts`, `react-hook-form`, `@hookform/resolvers`, `@google/genai`, `framer-motion`, `react-icons`; deleted two unrendered components (`ScrollToTop`, `DiagonalLines`). `shadcn` moved to devDependencies.
- **Repository:** removed nested `recallmap.zip`; `.gitignore` now tracks `.env.example` and ignores `*.zip`; added `.gitattributes` (LF); removed unused `/sw.js` header rules from `next.config.ts`.
- **Docs:** corrected `HANDOFF.md` and `MILESTONE_STATUS.md`; resolved KI-01..06, 14, 15; added ER-002 test report; DR-01 marked resolved.
- **No database, API, authentication or feature changes. No breaking changes.** Tests: typecheck, 116 tests, lint, build and a start-server smoke test all pass.

## 2026-11-04: Planning and documentation (B0 inspection, no code changes)
- Added architecture, schema, API, AI/document pipeline, learner-state policy, security, deployment, compliance, testing, roadmap, and decision-register documents reflecting the owner's approved Master Directive (A-G) and the S1/S2/S3, worker/queue, and GitHub decisions.
- Recorded the engineering baseline (typecheck pass, 116 tests pass, lint broken, build blocked by sandbox network, `npm audit` critical Next.js advisory).
- Marked `docs/ARCHITECTURE.md` and `docs/API_CONTRACTS.md` as partly superseded.
- **No application code, dependencies, migrations, or configuration were changed.**
- Commit `e7208012` pushed to `origin/main`; status file corrected in a follow-up docs-only commit.

## 2026-10-26 (earlier history, from repository log)
- Initial commits: frontend prototype through milestone 5/6 (see `HANDOFF.md`, `MILESTONE_STATUS.md`).
