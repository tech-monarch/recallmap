# RecallMap: Development Roadmap (revised against the Master Directive)

**Status: PLAN. No milestone beyond the existing frontend prototype is started or approved for implementation.** Existing UI milestones M1-M5 (and part of M6) are history; backend work uses **B0-B8**. Complexity: S (days), M (about 1-2 weeks), L (2-4 weeks), XL (4+ weeks), as rough single-developer-with-AI estimates, to be refined after B1 feasibility. Last updated 2026-11-04.

Every milestone ends with: tests and checks run, documentation updated, security check, commit, push, verified ZIP, handoff in `docs/milestones/CURRENT_STATUS.md`.

| ID | Milestone | Depends on | Complexity |
|---|---|---|---|
| B0 | Engineering foundation | DR-01 | S |
| B1 | Infrastructure and application foundation | B0, DR-03, DR-05 | M |
| B2 | Authentication, users, privacy basics | B1 | M |
| B3 | Curriculum, subjects, document library | B2, DR-06, DR-07, DR-09; **AI stages (embeddings, concept extraction) also DR-18** | XL |
| B4 | Knowledge graph and maps | B3, DR-08 | L |
| B5 | **AI learning companion** (redefined by the owner on 2026-12-03; built with a simulated engine, DR-39). Questions, attempts, grading and evidence rows move to the assessment milestone that follows | B4, **DR-18** for a real model | L |
| B6 | Adaptive intelligence (policy engine, recommendations, companion) | B5, DR-04 | L |
| B7 | Progress, history, retention | B6 | M |
| B8 | Production readiness | all | L |

## B0: Engineering foundation (no feature work): **COMPLETE 2026-11-04 (see CURRENT_STATUS.md)**
- **Objectives:** a verified, honest baseline; repository hygiene; reconciled docs.
- **Tasks:** apply DR-01 items; re-run typecheck, tests, lint, audit; fix stale doc claims (test counts, palette/fonts); initialize workflow (branch, commit conventions); keep the frontend unchanged.
- **Deliverables:** green typecheck/tests/lint, build verified in a networked environment or with self-hosted fonts, `npm audit` with no critical/high or documented exceptions, updated docs, ZIP.
- **Acceptance:** BL-02..BL-06 re-run and recorded; `.env.example` tracked; repo has no nested ZIP.
- **Tests:** existing 116 tests still pass. **Risks:** Next upgrade breaks something (mitigate with tests and a build check).

## B1: Infrastructure and application foundation

**B1a status (2026-11-07): IMPLEMENTED and verified locally (see `CURRENT_STATUS.md`); B1b waits on owner actions** (Aiven diagnostic run, Render service, R2 free-tier bucket, Gemini dev key); **B2 authorized 2026-11-08**. **Split (2026-11-05):** **B1a** (safe now, local PostgreSQL, no paid or unverified service): Zod config, contracts, error envelope, redacting logger, boundary lint, `createDb` + Drizzle + identity tables + first migration + isolation tests, `AiProvider`/`ObjectStore` interfaces with fakes and mocked Gemini/R2 adapters, pg-boss wiring with worker modes, `/api/v1/health`, local compose file, `.env.example`, CI workflow. **B1b** (needs owner actions): Aiven acceptance test and pgvector confirmation, Render service, R2 dev bucket (DR-22), Gemini dev key via a secure mechanism. Details: `docs/deployment/FREE_TIER_INFRASTRUCTURE.md` section 8. Free-tier limits (1 GB, 20 connections, sleeping web service, no free worker) cap development data and concurrency and move scheduled jobs and backups to later phases.
- **Objectives:** the platform every module sits on.
- **Tasks:** feasibility checks (Section 5 of the AI doc); Aiven database, Drizzle setup, first migration (extensions only), Zod env validation, `src/contracts` and `src/server/platform`, repository pattern with user scoping, request context, error envelope, logging, `/health`, R2 adapter and `ObjectStore` interface, pg-boss wiring and a worker skeleton, Gemini adapter with slot logic and fakes, CI with a Postgres service container, lint rules for the boundaries.
- **Acceptance:** migrations apply on an empty DB in CI; pgvector extension present; worker starts, runs a test job with retry and dead-letter behaviour; AI adapter tests cover every row of the failure table; boundary lint passes; no secrets in repo.
- **Tests:** repository scoping tests, config tests, adapter tests, queue tests. **Risks:** Aiven/pgvector/pg-boss incompatibility (DR-03), connection limits.

## B2: Authentication, users, privacy basics: **IMPLEMENTED 2026-11-08 (verified locally with a mocked Google; real Google sign-in pending the owner's first live run; account deletion, privacy-policy drafting and the deletion-request foundation were not part of this stage)**
- **Tasks:** Google OAuth (state, PKCE, ID token verification), sessions, `/me`, session list/revoke, app and learning preferences (replace localStorage with server, keep local theme), onboarding flow, route guard, remove/park email-password screens (DR-11), deletion-request foundation, draft privacy policy and AI notice, rate limits on auth, security headers baseline, cross-user test harness.
- **Acceptance:** SEC-AUTH, SEC-SESS, SEC-CSRF, SEC-LEAK suites executed and recorded; unauthenticated `/dashboard` redirects; first-login onboarding gate works.
- **Risks:** OAuth misconfiguration, cookie domain issues, legal wording (DR-16).

## B3: Curriculum, subjects, document library: **AUTHORIZED 2026-11-18 under the lean approach (DR-28, DR-31); first increment BUILT 2026-11-29 (generic, not exam-board based: DR-32); OCR, R2 and embeddings still open. Lean subset: `docs/handoff/NEXT_PHASE_B3_IMPLEMENTATION_PLAN.md` section 0**
- **Tasks:** curriculum template/version tables and seed path; subject instances CRUD/archive/delete; uploads (presign, complete, status), worker pipeline stages 1-6 (validation, extraction for all target formats, OCR, sections, chunks, embeddings), pasted text, processing states and retry/cancel/delete, frontend library connected to the API through the `DataSource`, demo mode isolated.
- **Acceptance:** each target format yields readable sections or a clear failed state; scanned PDF OCR works on a sample; SEC-UPLOAD suite executed; no failed document ever shown as ready; orphan reconciliation job works.
- **Risks (largest in the project's infrastructure):** parser vulnerabilities and resource use, OCR quality/cost, embedding model choice, worker memory.

## B4: Knowledge graph
> **Built 2026-11-29** on a rule-based test extractor (the AI gate keeps real material out of any provider): see docs/milestones/CURRENT_STATUS.md. Open: real-model quality evaluation, canvas browser and accessibility checks.
- **Tasks:** concept/prerequisite tables with provenance, revisions and sources; AI proposal job with verified sources; review UI (add/edit/remove/connect/reject); cycle validation; hierarchical and dynamic layouts through a library; layout preference saved; selected-concept and context preserved across layouts.
- **Acceptance:** same graph renders in both layouts without changing data; cycles and disconnected nodes handled; AI proposals never auto-confirmed; evaluation set run for concept/prerequisite quality with results recorded.
- **Risks:** quality of AI prerequisite edges (biggest product risk), layout accessibility.

## B5: AI learning companion (owner redefinition, 2026-12-03; assessment moved to a later milestone)
- **Built:** see `docs/architecture/B5_COMPANION_DESIGN.md`. **Still to do for B5 to use a real model:** provider approval (DR-18), the cost and safety controls (deferred 31) and the evaluation (deferred 33).
- **Original text below is the assessment scope, kept for the milestone that now carries it.**
- **Tasks:** study sessions; tutor with grounded retrieval and labelled segments; question generation (MCQ, true/false, short answer) with validation; assessments, attempts, answers; deterministic grading and AI-graded short answers; evidence rows recorded; feedback separated from scoring.
- **Acceptance:** objective grading works with AI off; citations verified; SEC-PI and SEC-AI suites executed; AI evaluation runs recorded. `AI_LEARNER_CONTENT_ENABLED` stays false in production until DR-02 is resolved.
- **Risks:** question quality, prompt injection, cost, provider terms.

## B6: Adaptive intelligence and personalization
- **Tasks:** policy engine v1 (approved thresholds), `policy_versions`, derivations, transitions, recompute tooling and shadow mode; gap identification; recommendation eligibility and AI explanation; companion personality evaluation; learning preferences feeding prompts.
- **Acceptance:** LS-01..LS-21 pass; states reproducible from stored derivations; AI cannot produce an ineligible recommendation.
- **Risks:** thresholds uncalibrated, small-sample noise.

## B7: Progress, history, retention
- **Tasks:** progress and trends read models from evidence; persistent history; `revision_status`, scheduling engine, revision scan job, retention checks.
- **Acceptance:** dashboard numbers match evidence; time spent never affects mastery; due revisions show "Needs review" alongside the state.
- **Risks:** scheduling parameters without data.

## B8: Production readiness
- **Tasks:** full integration, Playwright suite, security and performance testing, backup jobs and restore drill, monitoring and operations dashboard, incident and recovery docs, legal pages finalized and reviewed, accessibility audit, staging then production deployment, final acceptance.
- **Acceptance:** release gates in `SECURITY_ARCHITECTURE.md` section 5 satisfied; restore verified; no critical/high unresolved issue without a reviewed exception.

## Feasibility pre-work (B1, done 2026-11-05)
See `docs/architecture/FEASIBILITY_VERIFICATION.md`. Result: infrastructure choices (Aiven + pgvector, pg-boss, R2) are feasible with one design correction (R2 presign has no length-range); the Gemini API terms raise a blocking age-restriction question (DR-18). Remaining B1 pre-work not yet done: Google OAuth library choice, graph layout and OCR/PDF library evaluation (later milestones), live Aiven plan check (needs your plan details).

## Not before their prerequisites
Retention scheduling before assessment evidence exists; AI recommendations before deterministic eligibility; secondary Gemini key before G1-G6; any learner-content AI feature in production before DR-02.


## B5.5 note (2026-12-04)
The owner's numbering is authoritative: B5 AI learning companion (done), B5.5 architecture and documentation for B6 to B9 (done), B6 assessment engine, B7 learner intelligence, B8 adaptive recommendations, B9 retention. The detailed plan, specifications and handoffs are in `docs/architecture/b6-b9/`. The older rows above that describe B6 as "adaptive intelligence" are superseded.
