# RecallMap: Architecture and Technical Decisions

This document explains **why** the system is built the way it is. The authoritative, detailed record of every decision is `docs/milestones/DECISION_REGISTER.md`; decision IDs (`DR-nn`) are preserved here and must not be renumbered. Deeper design documents: `docs/architecture/` (system architecture, database schema, API, AI and documents, learner-state policy, security, feasibility, research, provider comparison).

## 1. Who decides what

- **The owner has final authority** over product and architecture. Decisions the owner approved (the Master Directive sections A to G and later replies) are settled; **do not silently replace them**. If an approved decision has a real technical problem, explain it and ask.
- Some decisions in the register were **made by the assistant inside a milestone** and are flagged as reversible: DR-26 (route protection default), DR-27 (account-linking policy, session lifetimes, name policy, rate limit values). The owner may change them.
- DR-28 to DR-31 (lean development, staged security, B4 quality bar, B3 authorization) are owner process decisions of 2026-11-18 and apply to how architecture is built, not to the approved architecture itself.
- Items marked **Proposed** in documents are not approved (for example the learner-state thresholds, DR-04, and the whole B3 plan).

## 2. Decision index (*generated from the register on the handoff date*)

- **DR-01**: B0 hygiene changes: RESOLVED 2026-11-04 (owner said "begin"; applied as recommended)
- **DR-02**: AI data terms and tier (Blocking for any learner-content AI feature; OPEN: owner has not yet confirmed whether the primary project has billing enabled)
- **DR-03**: Infrastructure feasibility: DECIDED 2026-11-05: Aiven free PostgreSQL plan. SETTLED 2026-11-08: the owner confirms the free plan supports pgvector; we proceed on that basis (not a blocker)
- **DR-04**: Learner-state thresholds and choices (B6)
- **DR-05**: Hosting for web and worker: DECIDED 2026-11-05: Render free tier initially; persistent worker is NOT available free (see DR-21)
- **DR-06**: Embedding model and dimension (B3) (Phase 0 default: 768 dimensions)
- **DR-07**: OCR approach (B3)
- **DR-08**: Graph layout libraries (B4)
- **DR-09**: Curriculum template authoring (B3)
- **DR-10**: Relationship types (B4)
- **DR-11**: Fate of email/password screens (B2): RESOLVED 2026-11-08: removed from the product (owner: no email/password for now). Routes redirect to sign-in; sign-in screen is Google-only; components parked (KI-39)
- **DR-12**: Frontend data-access library (B3)
- **DR-13**: Operator access and incident contacts (B8)
- **DR-14**: Target markets beyond Nigeria
- **DR-15**: Minors and onboarding fields
- **DR-16**: Legal counsel (Deferred to B2 start)
- **DR-17**: Optional: gamification
- **DR-18**: Gemini API age and consumer-use restrictions: PARTIALLY DECIDED 2026-11-05; remains a production compliance blocker
- **DR-19**: OAuth/session library (B2): IMPLEMENTED 2026-11-08 (approved 2026-11-07 with conditions; all conditions met in code and tests except the live-Google run, KI-35/KI-36; verification results in `docs/architecture/TECH_...
- **DR-20**: Node runtime version (B1a): APPROVED 2026-11-07: Node 24 LTS; pinned and verified
- **DR-21**: Worker mode on the free tier (B1a): APPROVED 2026-11-07 for development, with limitations; implemented in B1a
- **DR-22**: Cloudflare R2: SETTLED 2026-11-08: use the free tier only; add no payment method, upgrade nothing, authorize no charges (whether Cloudflare *requires* a card to activate R2 remains unverified)
- **DR-23**: Document extraction and OCR stack (B3)
- **DR-24**: Hosting, GitHub access and AI scope (confirmed by the owner)
- **DR-25**: B2 authorization and boundaries
- **DR-26**: Route protection and the public demo (proposed within B2, decided by me; reversible by one setting)
- **DR-27**: Decisions made inside B2 (mine; each is configurable or easy to reverse; owner may change any)
- **DR-28**: Lean development approach (owner, 2026-11-18): applies from B3 onward, until after the owner's SIWES defence
- **DR-29**: Two-stage security strategy (owner, 2026-11-18)
- **DR-30**: Knowledge graph (B4) keeps full product quality (owner, 2026-11-18)
- **DR-31**: B3 authorization (owner message of 2026-11-18)

## 3. Why this technology stack

| Choice | Reasoning | Status |
|---|---|---|
| Next.js App Router, React 19, TypeScript, Tailwind 4, shadcn/base-ui, Vitest | The front end already existed and is valuable; the directive says preserve it and improve incrementally (A6, B1). No framework migration without a demonstrated need | Approved |
| Next.js route handlers as a **thin** API plus a **separate worker process** option | Start with one deployable and keep the business logic framework-free so the API can later move out of Next.js "as a deployment and transport change, not a rewrite" (D1, D8) | Approved |
| PostgreSQL + Drizzle ORM + pgvector | One database holds relational learning data, the job queue and vectors; typed schema and SQL migrations; pgvector avoids a separate vector service (D3) | Approved |
| pg-boss (jobs in PostgreSQL) | No Redis to run or pay for; retries, expiry, dead-letter and deduplication are built in; fits the bootstrapped budget. Redis only if pg-boss is shown unsuitable | Approved (preferred) |
| Zod everywhere at boundaries | TypeScript types do not validate untrusted runtime data: requests, env, job payloads, AI output (D9) | Approved |
| Google OAuth only; Arctic + `jose` (DR-19) | Launch scope is Google only. Arctic is a small, maintained OAuth client library that leaves session design to us; `jose` verifies ID tokens because Arctic does not | Approved |
| Opaque, hashed, server-side sessions | Revocable, no secrets in the browser, matches the approved session design (D2) | Approved |
| Cloudflare R2 (private) | Cheap object storage with a free allowance and no egress fees; S3-compatible presigned uploads | Approved (free tier only, DR-22) |
| Gemini Developer API behind an interface | Owner's choice for development; **restricted to synthetic data** because its terms bar apps directed at or likely accessed by under-18s (DR-18) | Approved with restriction |
| Node 24 LTS (DR-20) | Needed by the planned document libraries and supported by Render; pinned in `.nvmrc` and `engines` | Approved |
| Render free, Aiven free, R2 free (DR-03, DR-05, DR-22) | Bootstrapped founder: no paid service without explicit approval | Approved; every service must stay independently upgradable |

## 4. Application architecture and separation of concerns

Layers: **transport** (route files, `src/server/http`) -> **application services** (modules) -> **domain rules** (pure functions; the learner-state engine will live here) -> **repositories** (Drizzle) -> **PostgreSQL**; **provider adapters** (AI, storage) behind interfaces; **jobs** (pg-boss) calling the same services.

- **`src/contracts`** holds the Zod schemas shared by UI and server and imports nothing from either (clean ownership boundary so front end and back end can later deploy separately).
- **Composition root** (`src/server/composition.ts`) is the only place real adapters are wired in. It is built lazily so the app runs with no environment.
- **Boundaries are enforced**, not hoped for: ESLint `no-restricted-imports` (server/contracts must not import React, Next or front-end code; modules must not import each other's repositories) and `npm run check:cycles`. Both were negative-tested with deliberate violations.
- **Extraction path** to a standalone API is documented in `docs/architecture/SYSTEM_ARCHITECTURE.md` section 8. Cookies would need a shared parent domain at that point.
- The approved module list (auth, users, curriculum, subjects, library, documents, knowledge, learning, assessment, evidence, progress, recommendations, tutor, AI providers, jobs) is a target; **implemented so far: auth, users, preferences, jobs, AI providers (gateway), storage (interface)**.

## 5. Database and repository design

- UUID primary keys, `timestamptz`, explicit check constraints, forward-only SQL migrations generated by Drizzle Kit and applied by a script, **never at application boot** (`scripts/migrate.ts` refuses production without `MIGRATE_CONFIRM=yes`).
- **Ownership by construction:** every repository function for user-owned data requires an authenticated `UserContext`, validates the id and filters by it; there is deliberately **no unscoped read or write of user data**. A malformed or missing id yields `unauthenticated`.
- **Separation of graph and evidence** (A2) is a schema rule for B3 to B6: concepts and prerequisites describe the subject; attempts, answers, evidence and states describe the learner. A concept can exist with no evidence.
- **Evidence is the source of truth; learner state is a derived, recomputable cache** with a stored derivation and policy version; history is append-only (design in `docs/architecture/DATABASE_SCHEMA.md` and `LEARNER_STATE_POLICY.md`, **Planned**).
- **Shared curriculum templates are immutable once published; learners own separate subject instances** that reference a pinned version and never mutate the template (D3, C2). **Planned.**
- **Connections:** the free Aiven plan allows 20 connections with no pooler (about 17 usable). Pools are budgeted in configuration (API 5, worker 2, pg-boss 3) and the sum is validated at startup. One long-lived pool per process; never a pool per request. pg-boss uses the direct connection and no LISTEN/NOTIFY on the free plan.
- **Upgrade without code change:** `DATABASE_URL` (direct) and optional `DATABASE_POOLED_URL` are the only difference between plans.
- **Vector search (planned):** start with exact cosine search filtered by learner and subject; add an index only when measured (an index with a selective filter can return too few rows). Store model name and dimension on every vector so models can change.

## 6. Authentication and authorization

- **Google only** (D2); email/password was removed from the product by the owner (DR-11).
- **ID token verification is done with `jose`** because Arctic's `decodeIdToken` only decodes (verified by reading its source).
- **State and PKCE:** state is single use and must match both a database row and an HttpOnly cookie (blocks login CSRF); the PKCE verifier is sealed at rest; a nonce is bound to the sign-in.
- **Account linking (DR-27, assistant's decision):** identity is (Google, `sub`), never the email. A different `sub` with an existing email is refused with `account_conflict`. Reason: a recycled address or changed Workspace ownership could otherwise hand someone another person's account. Cost: a user who recreates their Google account needs support.
- **Authorization is on the server for every request:** the session cookie is resolved server-side; any user id in a path, query, header or body is ignored or rejected; another user's resource looks exactly like a missing one (404).
- **Two-layer page protection:** `proxy.ts` is only a cookie-presence redirect; the server page guard does the real database check and **fails closed** on invalid configuration. Both are off when sign-in is not configured (open demo) and `PROTECT_APP_ROUTES=false` forces a public demo (DR-26).

## 7. Session security

Opaque 256-bit token; only its SHA-256 hash is stored; absolute 14-day and idle 7-day limits and 12-hour rotation (all configurable); revocation, sign-out and sign-out-everywhere; `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` and the `__Host-` prefix over https, never a `Domain`; IP kept only as a keyed hash and user agent truncated. **Server components cannot set cookies**, so page guards use a non-rotating `identify`; rotating there would revoke the old token while the browser never receives the new one.

## 8. AI provider abstraction

- **Vendor-neutral interface** (`AiProvider`: generate, embed) and a single entry point, `AiGateway`. A new vendor means one adapter plus a mapping from its errors to failure kinds.
- **Data-mode guard (DR-18):** in `synthetic` mode the gateway refuses learner-derived tasks and sources; `real` mode needs production plus an approval reference. This is a technical guard, **not** a legal resolution.
- **Credential slots:** primary (owner's key) first; the secondary (another person's key) only for secondary-eligible, non-personal tasks and only after a transient failure (rate limit, quota, unavailable, timeout). **Never** on invalid request, auth, permission or safety errors, and not while the primary is unhealthy for an auth reason. The secondary stays disabled until six gates (G1 to G6) pass. Keys are server-only, never logged.
- **Validated output:** structured output is parsed and checked with Zod, one repair attempt, never trusted raw.
- **Status:** the gateway exists and is tested but is **not used by any feature** and has no real adapter.

## 9. File storage architecture

Private R2 bucket; server-generated keys `u/<userId>/m/<materialId>/original` (never from filenames); presigned **PUT** URLs that sign the content type and exact length (R2 cannot enforce a length range because it does not support POST policies, verified); completion verifies the real size and type with a HEAD request; the worker re-validates magic bytes, structure and limits; originals are preserved; documents and extracted text are untrusted. **Only the interface and an in-memory fake exist.**

## 10. Background job processing

pg-boss in the same PostgreSQL. Handlers must be idempotent, honour the abort signal, and keep payload contents out of logs; retries are on by default; `singletonKey` deduplicates **only** on `exclusive`/`short`/`stately` queues; at least two consumers so one stuck job cannot block the queue. Worker modes: `off` (default), `embedded` (inside the web process; **development only**, stops when a free Render service sleeps), `standalone` (`npm run worker`; later a paid Render Background Worker). A heartbeat table lets the app say "waiting for a worker" instead of implying progress. On shutdown the embedded worker holds `process.exit` (only after a signal) until a bounded drain finishes (Next.js would otherwise exit first).

## 11. Error handling and logging

One error envelope `{ error: { code, message, requestId } }` with stable codes; unknown errors become a generic `internal` message; database outages become `503 database_unavailable` and are **never** replaced by demo data; the OAuth callback always redirects with a short error code and never exposes provider detail. Logs are structured JSON with request ids and redaction by key and by value pattern (tokens, keys, connection strings, emails, names, free text); tests and a real-server scan check that tokens, codes, state, ID tokens and emails never reach the logs.

## 12. Security decisions in brief

CSRF origin and client-header check on state-changing requests; rate limiting on sign-in endpoints; baseline security headers (no CSP yet); synthetic-data rule for AI; private storage; least privilege; no secrets in repo or ZIP; dependency audit gate (no unresolved high or critical); secret scans on every delivery; a documented security test plan and executed mutation checks. Full list and gaps: `docs/architecture/SECURITY_ARCHITECTURE.md`.

## 13. Scalability considerations

Designed to grow without overengineering: connection budgeting and pooling by configuration; background processing separated from requests; pagination and cursor APIs planned; per-user AI budgets planned; the in-memory rate limiter is per process and must be replaced before running several instances (KI-32). Free-tier limits (1 GB database, 20 connections, sleeping web service, no free worker) are documented with explicit upgrade triggers in `docs/deployment/FREE_TIER_INFRASTRUCTURE.md`. **No paid upgrade may happen without the owner's explicit approval.**

## 14. Important rejected alternatives

| Alternative | Why it was rejected | Decided by |
|---|---|---|
| Supabase as backend | The owner wants a custom API and PostgreSQL | Owner directive |
| Redis / BullMQ for jobs | Extra infrastructure and cost; pg-boss in PostgreSQL is enough | Owner directive (Redis only with a demonstrated need) |
| Microservices | Premature complexity; modular monolith with extractable boundaries instead | Owner directive |
| A separate API service from day one | Audit recommended it; the owner chose Next.js API plus a worker with an extraction path | Owner (Master Directive D1) |
| Email/password authentication | Out of scope; removes password storage, reset and email-delivery needs | Owner (DR-11) |
| Auth.js / next-auth | Reported in security-patch mode (maintenance moved to Better Auth), database sessions fit poorly with Next 16's proxy | Owner approved Arctic (DR-19) |
| Better Auth | Credible, but adds its own schema and API surface that conflict with our identity tables and isolation tests | Assistant analysis, approved via DR-19 |
| JWT or stateless sessions | Cannot be revoked before expiry; browser-held secrets | Approved session design |
| Linking accounts by email | Account-takeover risk with recycled addresses | Assistant (DR-27); owner may revisit |
| Trusting `decodeIdToken` | Verifies nothing | Verified in source; `jose` required |
| Cross-origin API with cookies at the start | Safari and SameSite complications; same-origin first | Architecture decision D1 |
| Protecting pages only with middleware | Cookie presence is not authorization | Assistant (two-layer guard) |
| Relying on `content-length-range` for R2 uploads | Impossible with R2 presigned PUT | Verified against Cloudflare docs |
| Vertex AI, billing, or another key as an automatic fix for the age restriction | Not assumed to resolve it; archived Cloud terms carry the same prohibition | Owner instruction (DR-18) |
| Two Gemini keys as extra capacity | Quotas are per project; keys from one project share them; the secondary belongs to another person | Owner clarification (D6) |
| AI deciding learner states or recommendations freely | Violates the evidence rule | Owner directive (A, C8, C11) |
| Time spent, XP, streaks, leaderboards as progress | Not evidence of understanding | Owner directive (A3) |
| An ANN (HNSW) index from the start | Per-subject corpora are small; filtered ANN can under-return | Assistant proposal (DR-06 area) |
| A custom graph-layout engine | Prefer established libraries | Owner directive (B5) |
| The npm `xlsx` package for spreadsheets | Stale and with known advisories | Assistant research (DR-23) |
| Rewriting or redesigning the front end | Directive: preserve and improve incrementally | Owner directive |
