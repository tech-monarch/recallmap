# RecallMap: Feature Inventory

Last updated 2026-12-08 (integration of B6 to B9 and the landing page; other rows are as of the B5.5 package and may be older). Statuses: Planned, In Progress, Partially Implemented, Implemented, Tested, Blocked, Deprecated. "Tested" means automated tests exist **and were executed** (ER-001). A visible UI is never "Implemented" on its own.

| Feature | Status | Frontend | Backend | Notes / remaining |
|---|---|---|---|---|
| Landing page (public site) | Implemented, **reconciled with B6 to B9 on 2026-12-08**. Static-preview inspected in Chromium; **never built or run in Next.js**; `tests/landing-page.test.tsx` never executed | `app/page.tsx` + `components/landing/` (server components; client JS only for the mobile menu) | n/a | Availability labels live in `components/landing/content.ts` and are mapped in `docs/landing/CLAIMS_REGISTER.md`. A fifth label, "Built · in testing", marks what is built but not yet verified end to end. `/` stays public for signed-in learners; the login page redirects them to the dashboard |
| Assessment (B6): rule-based questions from the learner's own passages, attempts, grading with partial credit, evidence | Implemented; B6 reports 493 unit, 311 DB and 243 end-to-end checks on its own stack; **integrated build unverified** | `/dashboard/practice`, `components/recallmap/practice/` | `src/server/modules/assessment/`, migration `0006_assessment` | No AI model; evidence is immutable; skipped answers are never evidence. Draft defaults PD-2, PD-3, PD-4, PD-6 |
| Learner state (B7): deterministic interpretation of evidence, Progress, Gaps and History for signed-in learners | Implemented; B7 reports 500 unit, 307 DB and 200 end-to-end on its own stack; **integrated build unverified** | `/dashboard/progress`, `/gaps`, `/history`, `ProgressWidget` | `src/server/modules/learner-intelligence/`, migration `0007_learner_intelligence` | **Draft, uncalibrated thresholds (PD-1, KI-60).** Signed-out visitors still see labelled sample data |
| Recommendations (B8): rules R0 to R5, explanations, goals, learning path | Implemented; **only pure logic was ever executed** (66 tests); no database, compile or browser run by anyone | `/dashboard/recommendations`, `NextStepWidget` | `src/server/modules/recommendations/`, migration `0008_recommendations` | Draft policy (PD-8). No AI model |
| Retention (B9): eligibility from learner state, review ladder, review sessions through B6, outcomes | Implemented; **only pure logic was ever executed** (45 tests); no database, compile or browser run by anyone | `/dashboard/review`, `ReviewDueWidget` | `src/server/modules/retention/`, migration `0009_retention` | Draft policy (PD-5, PD-7). "Due" is derived at read time, never stored |
| Google sign-in | Implemented (mocked Google tested; **real Google never run**) | server-redirect link | OAuth + PKCE + ID-token verification | owner runs the first live sign-in (`SETUP_GUIDE.md` section 5) |
| Email/password, forgot/reset | Removed from the product (DR-11 resolved); old routes redirect to sign-in; components parked | n/a | none | delete parked code later |
| Session, route guard, `/me` | Implemented and tested | proxy + server guard + user store | sessions, rotation, revocation, `/me` | browser-level checks |
| Onboarding | Implemented (optional level and goals, skip allowed) | form | saves learning preferences, completes onboarding | browser-level checks |
| App and learning preferences | Server API implemented and tested; the existing UI still saves to localStorage | localStorage in the UI | `PUT /me/*-preferences` | connect the preferences screen to the API |
| Theme | Tested (unit) | light/dark/system, local | n/a | |
| Subjects (create) | Partially Implemented | in-memory | none | CRUD, archive, delete B3 |
| Curriculum templates and versions | Planned | none | none | B3 |
| Materials: PDF/DOCX/PPTX/TXT/MD/images/XLSX, OCR | Planned | PDF upload validates type then discards | none | B3 |
| Materials: pasted text | Partially Implemented | in-memory | none | B3 |
| Document processing, embeddings, pgvector | Planned | none | none | B3 |
| AI knowledge-graph generation | Planned | none | none | B4 |
| Knowledge map view | Partially Implemented (mocked data, hardcoded layout) | yes | none | B4 |
| Hierarchical and dynamic layouts, saved preference | Planned | none | none | B4 |
| Concept add/edit/remove/connect with provenance | Planned | none | none | B4 |
| AI tutor (grounded) | Planned | demo canned replies (5/13 concepts) | none | B5 |
| Question generation and assessment (MCQ, T/F, short) | Planned | 3 demo questions, local grading tested | none | B5 |
| Evidence recording | Planned | none | none | B5 |
| Learner-state engine | Planned (policy proposed, not approved) | derivations on demo data (tested) | none | B6 |
| Gap detection | Planned | demo states | none | B6 |
| Recommendations | Partially Implemented (client rules on demo data) | yes | none | eligibility + AI explanation B6 |
| Progress dashboard | Partially Implemented (derivations tested, demo data) | yes | none | B7 |
| Learning history | Partially Implemented (demo data) | yes | none | B7 |
| Revision / spaced repetition | Planned (schema reserved) | none | none | B7 |
| Demo mode isolation | Planned | mixed today | n/a | `DataSource`, B3 |
| Legal and information pages | Planned | none | n/a | B2-B8 |
| Backups, monitoring, ops dashboard | Planned | n/a | none | B8 |

## Backend foundation (B1a, 2026-11-07; verified locally on Node 24 and a 20-connection PostgreSQL 16, not on Aiven)

| Feature | Status | Notes |
|---|---|---|
| Environment configuration (Zod), connection-budget check, DR-18 guard | Tested | `src/server/platform/config.ts` |
| Error envelope, request ids, route wrapper | Tested | no stack traces or internals returned |
| Structured logger with secret and personal-data redaction | Tested | by key and by value pattern |
| Drizzle schema and migration for identity tables | Tested (local PostgreSQL only) | pgvector deliberately not enabled yet |
| User-scoped repositories and per-user isolation | Tested (repository and service level, including mutation checks) | route-level isolation tests come with the routes |
| Opaque session service (hashing, expiry, rotation, revocation) | Tested | not wired to any route; no OAuth yet |
| AI gateway (data-mode guard, eligibility, fallback rules, breaker) with a fake provider | Tested | no Gemini adapter yet; no real provider is called |
| Object-store interface and fake | Tested | no R2 adapter yet |
| pg-boss worker (embedded, standalone), heartbeat, job status | Tested (local PostgreSQL) | embedded mode is development-only |
| `GET /api/v1/health` | Tested on the real server | shallow, public |
| Boundary lint rules, cycle check | Tested (including negative checks) | |
| CI workflow | **Not active.** Stored as `docs/deployment/ci.yml.example`; never run; GitHub rejected pushing it (token lacks `workflow` permission) | |
| Aiven acceptance script (`npm run verify:infra`) | Tested locally; **not run on Aiven** | owner runs it |

## Authentication and user management (B2, 2026-11-08; Google mocked in tests, never run for real)

| Feature | Status | Notes |
|---|---|---|
| Google OAuth (Arctic) with PKCE, state, nonce | Tested (mocked) | `src/server/modules/auth` |
| ID-token verification (`jose`) | Tested | signature, issuer, audience, expiry, verified email, nonce |
| Account creation and returning users; no email-based linking | Tested | conflicts refused; concurrency safe |
| Sessions: create, validate, rotate, expire, revoke; sign-out; sign-out everywhere | Tested | hash-only storage |
| Profile read and name update; preferences; onboarding; session list/revoke | Tested | server-side identity only |
| CSRF origin check, rate limit on sign-in endpoints, security headers | Tested | no CSP yet |
| Route protection (`/dashboard/*`, `/onboarding`) | Tested on the real server | on when sign-in is configured; `PROTECT_APP_ROUTES=false` keeps a public demo |
| Account deletion, email change, admin/operator access | Not implemented | later milestones |

## B5 additions (2026-12-03)

| Feature | Status | Frontend | Backend | Notes / remaining |
|---|---|---|---|---|
| Subject conversations with the companion (start, continue, delete, history) | Implemented | yes | yes | Signed-in only; the demo tutor remains for signed-out visitors |
| Context from confirmed concepts and the learner's own passages | Implemented | yes | yes | Proposed and rejected concepts are never used |
| Source-grounded answers with verified quotes, links to the reader and honest "not found" | Implemented | yes | yes | Lexical search only (KI-54) |
| Follow-ups: simpler, deeper, example, prerequisites, related | Implemented (extractive) | yes | yes | The simulated companion cannot write new wording (KI-58) |
| Analogy and step-by-step | Not available until a model is approved | hidden | gateway engine built, not wired | DR-18 |
| Real AI explanations | **Not implemented** | n/a | engine built, tested with a fake provider only | KI-52 |
| Failed reply stored, retry in place | Implemented | yes | yes | |
| Streaming, rename/search/export, long-conversation memory | Deferred | no | no | `DEFERRED_ENGINEERING.md` 27 to 29 |
