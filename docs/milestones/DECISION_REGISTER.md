# RecallMap: Outstanding Decision Register

> **Update 2026-11-05.** Owner decisions recorded: DR-03 (Aiven free plan), DR-05 (Render free tier), DR-18 (continue with Gemini Developer API using synthetic data only; remains a production compliance blocker), DR-02 (billing still unverified, owner will check). New: DR-19 to DR-23. Details: `docs/deployment/FREE_TIER_INFRASTRUCTURE.md`.

Decisions already settled by the owner (Master Directive A-G and the 2026-11-04 clarifications: S1, S2, S3, worker/queue, GitHub auth) are **not** listed. Classification: **Blocking** (needed before implementation starts), **Milestone-specific**, **Deferred**, **Optional**. Last updated 2026-11-04.

## Blocking

### DR-01 B0 hygiene changes: **RESOLVED 2026-11-04** (owner said "begin"; applied as recommended)
> Outcome: (a) Next 16.4.5, (b) ESLint 9 + eslint-config-next 16, (c) fonts self-hosted, (d) nested zip removed and `*.zip` ignored, (e) `.gitattributes` added, (f) `.env.example` tracked, (g) unused dependencies removed after re-verification. **Correction:** `shadcn` was proposed for removal but is imported by `app/globals.css`, so it moved to devDependencies instead; `cn` is the official shadcn-ui package and stays. Evidence: `docs/testing/TEST_EXECUTION_REPORT.md` ER-002. The original text follows for the record.

- **Decide:** approve these repository changes: (a) upgrade `next` to a patched version (registry latest is 16.4.5; confirm compatibility); (b) fix lint by moving **forward** (ESLint 9 + `eslint-config-next` 16.x matching Next, not downgrading the config); (c) self-host the three fonts with `next/font/local` so builds do not need Google at build time and visitors do not hit Google Fonts; (d) remove the redundant `recallmap.zip` from the repository (history keeps it) and ignore `*.zip`; (e) add `.gitattributes` (`* text=auto eol=lf`) to stop CRLF churn; (f) track `.env.example` (fix the `.env*` ignore pattern); (g) remove genuinely unused dependencies after re-verifying (`zod` is **kept**, it is now required).
- **Why:** audit baseline found a critical advisory on the installed Next version, a broken lint, a network-dependent build, and repository hygiene issues.
- **Approaches:** apply all in one B0 update (recommended), or only (a),(b),(f) first.
- **Recommendation:** all, as separate small commits, each with tests/typecheck re-run; font change is visual-neutral if the same font files are used.
- **Consequences:** skipping (a) leaves a deployed app on a version with published critical advisories (the code paths appear unused here, but that is not verified for a deployed instance).

### DR-02 AI data terms and tier (Blocking for any learner-content AI feature; **OPEN**: owner has not yet confirmed whether the primary project has billing enabled)
- **Decide:** (1) the owner verifies the primary key's project, billing tier and data-use terms; (2) approve the **secondary-eligible task list** in `AI_AND_DOCUMENT_PIPELINE.md` 1.4, including whether `concept_extraction` on uploaded documents remains eligible given documents may contain personal data (optional per-document opt-out).
- **Why:** **verified 2026-11-05:** Google's terms say unpaid-quota content is used to improve products and may be read by human reviewers, with a warning not to submit sensitive or personal information; paid (billing-enabled project) content is not used to improve products. Learner content may include minors' data. See also DR-18.
- **Approaches:** billed project for learner content (recommended); or restrict AI to non-personal tasks until resolved.
- **Consequences:** until resolved, `AI_LEARNER_CONTENT_ENABLED=false` in production, so the tutor and grading stay off there (staging uses synthetic data).

### DR-03 Infrastructure feasibility: **DECIDED 2026-11-05: Aiven free PostgreSQL plan. SETTLED 2026-11-08: the owner confirms the free plan supports pgvector; we proceed on that basis (not a blocker)**
> Outcome: free-plan facts documented (1 GB disk, 20 connections, no pooling, may power off when idle, no static IPs); simulation shows Drizzle, pgvector and pg-boss work within those limits; **pgvector support on the free plan is owner-confirmed (2026-11-08) and treated as settled; I have not tested it on Aiven myself.** The acceptance script (`docs/deployment/SETUP_GUIDE.md` 7.3) remains available as a diagnostic for version, connection limits and restart behaviour, not as a gate on pgvector. If `CREATE EXTENSION vector` ever fails on the real service, report it and pgvector-dependent work will pause with the alternative documented. No paid plan may be purchased without approval. Original text follows.
- **Decide/verify:** Aiven plan and PostgreSQL version support pgvector and the privileges to create extensions and the `pgboss` schema; connection limits; pg-boss compatibility and direct-connection behaviour; R2 presign and limits.
- **Approaches:** verify against live documentation and a scratch database; fall back to a different Postgres host or a different queue only if a check fails (Redis only if pg-boss is demonstrably unsuitable).
- **Recommendation:** run the checks first in B1 and record sources and dates.
- **Consequences:** a failed check changes B1 scope; no schema work starts before it passes.

### DR-05 Hosting for web and worker: **DECIDED 2026-11-05: Render free tier initially; persistent worker is NOT available free (see DR-21)**
> Outcome: free web service spins down after 15 minutes idle; free instances are not available for Background Workers or Cron Jobs. Cheapest workaround: embedded worker in the web process for cloud development plus a local standalone worker for heavy jobs; first paid step if needed is the Render Starter web service. Original text follows.
- **Decide:** where Next.js runs (serverless versus persistent host) and where the persistent worker runs.
- **Approaches:** (1) Next.js on a serverless host plus a small always-on worker host (cheap, needs strict DB pool limits and a pooler); (2) both on one persistent host or container platform (simpler connections and one deployment, no serverless limits); (3) managed container service for both.
- **Recommendation:** (2) for the first release unless you already operate a serverless deployment you want to keep; it avoids connection-pool surprises and lets the worker share the runtime.
- **Consequences:** drives connection budgeting, cost, deployment pipeline, and cookie/domain setup.

### DR-18 Gemini API age and consumer-use restrictions: **PARTIALLY DECIDED 2026-11-05; remains a production compliance blocker** (2026-12-09: owner instruction DR-45 allows real AI for the owner's own notes; the compliance question below is unchanged)
> Owner decision: keep using the Gemini Developer API for **development, experimentation and testing with synthetic data only**; continue building tutor, graph generation, question generation and document understanding; **no real learner information, identifiable student data or minors' educational content** while the contractual and privacy issues are unresolved; keep the AI integration provider-independent; continue investigating Google's terms and alternatives. The audience stays secondary-school students, independent candidates and other learners (**not** adults-only). Enabling billing, using another key, or switching to Vertex AI are **not** assumed to resolve the age restriction. Technical guard: `AI_DATA_MODE` (`docs/deployment/FREE_TIER_INFRASTRUCTURE.md` 4.2). Alternatives research: `docs/architecture/TECH_RESEARCH.md` section 5. Original analysis follows.
- **Decide:** how RecallMap complies with Google's Gemini API Additional Terms, which say the Services must not be used in an application directed towards or likely to be accessed by individuals under 18, are for professional/business (not consumer) use, and require paid services for users in the EEA, Switzerland and the UK. Details and sources: `docs/architecture/FEASIBILITY_VERIFICATION.md` F1.
- **Approaches:** (A) make RecallMap an 18+ product with an age gate and adult-only positioning; (B) use Gemini through Google Cloud if its terms permit your audience (to be verified); (C) change or add an AI provider whose terms permit school-age users (needs your approval, the adapter design allows it); (D) ask Google for written clarification.
- **Recommendation:** treat this as blocking for the AI stages (concept extraction, embeddings, tutor, grading) and get qualified legal advice before any of them ship; decide your target learner age first (DR-15). Start with option A or B only after verification. Non-AI B1/B2 work is unaffected.
- **Consequences:** if unresolved, no learner-facing AI can ship on the Gemini Developer API.
- **Update 2026-11-07:** provider research started (`docs/architecture/AI_PROVIDER_COMPARISON.md`, **in progress, not complete**). Verified: the Gemini Developer API restriction; the same prohibition in archived Google Cloud generative-AI preview terms (current Cloud GA terms **not read**); Anthropic's and OpenAI's official guidance both **permit** minor-facing API products with safeguards (AI disclosure, public compliance statement, moderation and similar), which is not the same as being compliant. Data retention/training, DPA/ZDR eligibility, pricing, payment feasibility from Nigeria, embeddings and quality evaluation are still open. This outranks DR-02 (the paid tier fixes data use but does not remove the age clause).

## Milestone-specific

### DR-04 Learner-state thresholds and choices (B6)
- **Decide:** approve or change the v1 draft in `LEARNER_STATE_POLICY.md`, including **Choice A** (below minimum evidence -> Not assessed, versus cap at Partial), **Choice C** (`sessions_demo`: 2, 1, or none), and the numbers.
- **Recommendation:** A, keep `sessions_demo = 2`, run in shadow mode on real data before finalizing.
- **Consequences:** shapes every progress screen; changing later is a versioned recompute, not a rewrite.

### DR-06 Embedding model and dimension (B3) (Phase 0 default: 768 dimensions)
- **Verified 2026-11-05:** `gemini-embedding-2` (multimodal, 8,192-token input) and `gemini-embedding-001` (text, 2,048 tokens); dimensions 128-3072, recommended 768/1536/3072; the models' spaces are incompatible. Depends on DR-18 (whether Gemini can be used at all).
- **Recommendation:** `gemini-embedding-2` at 768 or 1536 dimensions if Gemini remains the provider; store model and dimension on each chunk; start with exact search.

### DR-07 OCR approach (B3)
- **Approaches:** worker-local OCR (private, heavier, quality varies) versus Gemini multimodal (quality, but sends images to a provider; subject to DR-02) versus a dedicated OCR API.
- **Recommendation:** text-layer extraction first; evaluate local OCR on a sample of real scanned notes before choosing; do not route scanned pages through the secondary key.

### DR-08 Graph layout libraries (B4)
- **Recommendation (updated 2026-11-05):** prototype `@dagrejs/dagre` (hierarchical, maintained, MIT) and `d3-force` (dynamic) with `@xyflow/react` as an optional renderer; `elkjs` is capable but EPL/GPL licensed; the old `dagre` package is unmaintained. Pick on keyboard accessibility, touch, bundle size; no custom engine.

### DR-09 Curriculum template authoring (B3)
- **Decide:** who creates shared templates (seed data by you, admin UI, community, AI-assisted drafts reviewed by you) and which boards/systems ship first.
- **Recommendation:** seed a small set by script with an operator-only path; no learner authoring of shared templates; no admin UI until needed.

### DR-10 Relationship types (B4)
- **Recommendation:** ship `prerequisite` only; keep `related` in the schema for the dynamic layout later.

### DR-11 Fate of email/password screens (B2): **RESOLVED 2026-11-08: removed from the product** (owner: no email/password for now). Routes redirect to sign-in; sign-in screen is Google-only; components parked (KI-39)
- **Approaches:** hide (keep code parked), delete, or keep for a later release.
- **Recommendation:** remove from navigation and routes for launch, keep the code in a clearly marked parked folder or in Git history; delete the dead env variables.

### DR-12 Frontend data-access library (B3)
- **Approaches:** TanStack Query, SWR, or plain `fetch` + context; with the `DataSource` interface in all cases.
- **Recommendation:** TanStack Query (cache invalidation after attempts, optimistic updates, retry control), added only when B3 needs it.

### DR-13 Operator access and incident contacts (B8)
- **Decide:** who is the operator/administrator, how operator endpoints are allowlisted, who receives alerts.

## Deferred / optional

### DR-14 Target markets beyond Nigeria
- **Why:** determines GDPR/COPPA-type obligations. Recommendation: decide before marketing outside Nigeria; counsel review.

### DR-15 Minors and onboarding fields
- **Decide:** minimum age, guardian consent approach, and whether onboarding collects age or only education level.
- **Recommendation:** collect education level, not date of birth, unless counsel requires age; legal review before launch to school-age users. Blocks the child safety page, not B1.

### DR-16 Legal counsel (Deferred to B2 start)
- **Decide:** who reviews the legal pages and the Nigerian data protection obligations. Without review no compliance claim may be made.

### DR-17 Optional: gamification
- Out of scope per directive (never a substitute for evidence-based progress). Revisit only as supplementary analytics.

## Added 2026-11-05

### DR-19 OAuth/session library (B2): **IMPLEMENTED 2026-11-08** (approved 2026-11-07 with conditions; all conditions met in code and tests except the live-Google run, KI-35/KI-36; verification results in `docs/architecture/TECH_RESEARCH.md` 1a**
> Conditions recorded: Authorization Code + PKCE + state; **ID tokens must be verified server-side with `jose`** (Arctic's `decodeIdToken` does not verify anything); opaque hashed sessions with expiry, rotation and revocation; ownership enforced in services and repositories; Google only. Open B2 verification: Google's live `jwks_uri`, `jose` engines and maintenance, clock skew. Original text follows.
- **Approaches:** Arctic + our own session layer; Better Auth; Auth.js; hand-rolled.
- **Recommendation:** Arctic 3.x with our own opaque hashed DB sessions (framework-independent, supports revocation, matches the approved session design). Auth.js is in security-patch mode per third-party reports and its DB sessions fit poorly with Next 16's proxy. Details: `docs/architecture/TECH_RESEARCH.md` section 1.
- **Consequences:** more code we own (session table, rotation, revocation) but no framework schema to adopt.

### DR-20 Node runtime version (B1a): **APPROVED 2026-11-07: Node 24 LTS; pinned and verified**
> Pinned in `.nvmrc` and `engines` (`>=24.0.0 <25`); CI workflow reads `.nvmrc`. Render supports Node 24 (docs verified). Typecheck, lint, 185 tests, 34 database tests and the production build passed on Node 24.22.2 (ER-004). Document-processing libraries to be re-verified in B3; if any has a Node 24 issue it will be documented before the runtime decision is revisited. Original text follows.
- **Decide:** the Node version for local, CI and Render.
- **Facts:** pg-boss needs 22.12+; `pdfjs-dist` 22.13+ or 24; `unpdf` needs 24; `officeparser` has strict patched ranges.
- **Recommendation:** Node 24 LTS, pinned in `engines` and `.nvmrc`, after confirming Render honours `NODE_VERSION` and CI passes on it. The audit sandbox has Node 22.23.4.

### DR-21 Worker mode on the free tier (B1a): **APPROVED 2026-11-07 for development, with limitations; implemented in B1a**
> `WORKER_MODE=embedded|standalone|off`; embedded starts once per process; at least two consumers; signal-aware handlers; idempotent, resumable jobs; heartbeat-based status so the UI never implies a sleeping worker finished a job; local standalone worker for heavy tasks. **Not production background processing.** Original text follows.
- **Decide:** approve `WORKER_MODE=embedded|standalone|off`, with `embedded` as the Render-free default and a local `standalone` worker for heavy jobs.
- **Why:** Render free instances cannot be Background Workers and a free web service sleeps after 15 idle minutes.
- **Recommendation:** approve. Handlers must be idempotent, honour `job.signal`, run with at least two consumers, and development caps (5 MB, 20 pages) protect the small free instance. First paid step if unreliable: Render Starter web service (about $7/month, third-party figure).
- **Consequences:** scheduled jobs (backups, revision scan) do not run reliably in Phase 0.

### DR-22 Cloudflare R2: **SETTLED 2026-11-08: use the free tier only; add no payment method, upgrade nothing, authorize no charges** (whether Cloudflare *requires* a card to activate R2 remains unverified)
> **Owner decision (2026-11-08): free tier only, work within the free allowance (10 GB-month, 1M writes, 10M reads); no payment method, no upgrade, no charges.** If Cloudflare insists on a payment method to activate R2, that is a genuine blocker: stop, report it, and keep using the in-memory/local object store. Earlier instruction (2026-11-07): do not add a card or authorize any payment without explicit approval. Findings: Cloudflare's product page says no credit card required; the current R2 get-started page says only that R2 is free to get started; an older cached docs copy said R2 must be purchased before the first bucket; third-party tutorials say a card is requested for verification. Exact dashboard steps for you are in `docs/deployment/SETUP_GUIDE.md` section 4. Nothing in the repository needs R2 yet. Original text follows.
- **Decide:** whether you are willing to add a payment method if R2 requires one even for the free allowance (10 GB, 1M writes, 10M reads, free egress; overage billed).
- **Status:** Unverified whether it is required. Recommendation: check in the Cloudflare dashboard, tell me the answer, and add no card without deciding. Fallback for development: fakes or a local S3-compatible store until B3.

### DR-23 Document extraction and OCR stack (B3)
- **Recommendation:** `file-type` for magic bytes, `pdfjs-dist` (or `unpdf` on Node 24) for PDF text, `mammoth` for DOCX, evaluate `officeparser`, avoid the stale npm `xlsx`, run local OCR (`tesseract.js` or equivalent) only in a local/standalone worker. Details and licences: `docs/architecture/TECH_RESEARCH.md` section 3. Depends on DR-20 and DR-07.

## Added 2026-11-08

### DR-24 Hosting, GitHub access and AI scope (confirmed by the owner)
- **Hosting:** continue on Render's free tier; no paid services or infrastructure upgrades without explicit approval.
- **GitHub:** the earlier tokens are revoked and must not be reused or attempted; pushes need a new credential supplied through a secure mechanism. Until one exists, work is committed locally and delivered as a verified ZIP, and the handoff states plainly that nothing was pushed.
- **AI:** Gemini stays restricted to development and synthetic data until the production compliance questions (DR-18) are resolved. The live Gemini integration is not part of B2.

### DR-25 B2 authorization and boundaries
B2 (authentication and user management) is authorized: Google OAuth with Arctic + `jose`, opaque hashed sessions, user profile and preferences, protected routes, tests with mocked Google. Not part of B2: B3, document processing, the live Gemini integration, real learner data to AI providers, email/password authentication.

### DR-26 Route protection and the public demo (proposed within B2, decided by me; reversible by one setting)
- **Decision:** when Google sign-in is configured, `/dashboard/*` and `/onboarding` require a valid session (`PROTECT_APP_ROUTES`, default `true` when auth is configured). When auth is **not** configured, the app behaves as before (open demo workspace), so local development and the existing frontend keep working.
- **Why:** the owner asked that unauthenticated users cannot access protected data and that the existing frontend is preserved incrementally.
- **Consequence:** with protection on, the sign-in page's "Explore the demo workspace" link is hidden (it would just redirect to sign-in). Authenticated users still see the demo workspace content until B3 replaces it with their own data; it is labelled "Demo workspace" and contains no user data. Setting `PROTECT_APP_ROUTES=false` restores a public demo. An explicit `/demo` area remains a later design item.

### DR-27 Decisions made inside B2 (mine; each is configurable or easy to reverse; owner may change any)
- **Account linking:** identity is (Google, `sub`); a different `sub` with an existing email is refused with `account_conflict`, never merged. Reason: with a recycled address or changed Workspace ownership, automatic linking could hand one person another's account. Cost: a user who recreates their Google account gets an error and needs support.
- **Session lifetimes:** absolute 14 days, idle 7 days, rotation after 12 hours (`SESSION_*` variables).
- **Name policy:** the Google name fills an empty display name once; a name the user edited is never overwritten. Avatar follows Google. Only the name is editable.
- **Rate limiting:** 30 requests per minute per client per sign-in route, in memory (KI-32).
- **Sign-in page:** Google-only; hides the demo link when routes are protected (DR-26).

## Added 2026-11-18 (owner's process decisions)

### DR-28 Lean development approach (owner, 2026-11-18): applies from B3 onward, until after the owner's SIWES defence
Prioritise real product features, a complete working user flow, a polished experience, the existing architecture and essential security and data integrity. **Not** a cheap MVP: quality of the product, code structure and security foundations stay. Make minor engineering decisions independently; flag only material ones (architecture, security, cost, product, data integrity). Testing is a **small, high-value suite** (authentication, authorization and cross-user isolation, critical database operations, AI data boundaries, core learning logic, critical flows, security-sensitive features); lightweight tests for ordinary UI, utilities and routine CRUD; per milestone: typecheck, lint if fast, relevant critical tests, a build at checkpoints, a smoke test. Pragmatic implementations are fine if they genuinely work, keep the user experience, do not compromise security or data, do not violate product principles and do not create architectural dead ends; **never fake functionality or hard-code results**. Every deferral or lighter implementation is recorded in `docs/engineering/DEFERRED_ENGINEERING.md`. Temporary: the long-term engineering standard is not abandoned.

### DR-29 Two-stage security strategy (owner, 2026-11-18)
**Stage 1 (now):** keep all existing security architecture; test the security behaviour of each new feature; lean checks for obvious vulnerabilities, data exposure, broken access control and integrity problems; no repeated huge suites or full audits per milestone. **Stage 2:** a dedicated comprehensive hardening phase after functional delivery (checklist in `docs/security/SECURITY_STATUS.md`). The deferral is not permission to remove authentication, bypass authorization, expose data, disable controls, hardcode secrets, ignore obvious vulnerabilities, handle files unsafely or use real sensitive learner data carelessly. A critical issue must be fixed immediately; a decision that would introduce a major risk or change the security architecture must be flagged. The application must **not** be described as fully secure, production-ready or comprehensively audited.

### DR-30 Knowledge graph (B4) keeps full product quality (owner, 2026-11-18)
The lean approach must **not** reduce B4's quality, intelligence, usability or visual sophistication. Required: a meaningful concept and prerequisite graph (not a decorative visualisation); accurate relationships; AI proposals grounded in sources and **never accepted automatically**; add, edit, remove, connect, disconnect, reject; cycle validation and integrity; hierarchical and dynamic (force-directed) layouts that never alter graph data; selected concept and context preserved on switching; saved layout preference; graceful handling of disconnected and varied structures; a polished, intuitive, responsive, accessible experience; a clear visual distinction between confirmed and AI-suggested knowledge. No fake or hardcoded graph, no basic library demo. Lean is allowed only around it: a compact but representative quality evaluation (documented), established graph libraries, no excess abstraction or infrastructure, practical validation, a simple but genuine review workflow, simple persistence with a path to grow. A trade-off that would materially hurt accuracy, learning value, interactivity or visual quality must be flagged, never made silently.

### DR-31 B3 authorization (owner message of 2026-11-18)
The owner instructed to continue B3 under the lean approach (DR-28, DR-29). **Fact check recorded for honesty:** when that message arrived, no B3 work existed in this repository (B3 had not been started; the handoff package was being finished). If a separate B3 session exists, its commits are not here and must be supplied. Treat B3 as authorized; prerequisites that need the owner (Aiven database, R2 decision, real Google sign-in, push access) still apply, and B3-core can proceed against the local database and the in-memory object store while they are pending.

### DR-32 Curriculum model: generic first, no examination board at the centre (owner correction of 2026-11-29)
RecallMap is for students generally: school (JSS and SSS), university and polytechnic, other tertiary learners, and independent learners with no formal curriculum. It is **not** an examination-preparation product. **Decision (owner):** the learning structure accommodates all of these from the foundation; WAEC, NECO, JAMB and similar bodies may only ever be optional alignment, never the structure. **As built:** a `subject` has a `context` (school, tertiary, independent) and free-text level and period labels (for example "SS 2", "200 Level", "Semester 1"); curriculum templates are optional, shared, versioned and immutable once published, and carry an honest `source_note`. Independent learners need no template. Seed content: two Nigerian secondary starter outlines (JSS 1 to 3, SS 1 to 3, subject names only, not tied to any exam body) and one generic undergraduate Computer Science outline showing levels, semesters, courses and modules. Each is labelled as a starter, not an official scheme. Learners cannot author templates (operator seeding with `npm run db:seed`); a revision is a new version.

### DR-33 Document pipeline for B3 (mine, under the lean approach; resolves DR-23 and the B3 part of DR-07)
Libraries: `file-type` (magic bytes), `unpdf` (text-layer PDF, per page), `mammoth` (DOCX to headings and text), `jszip` (PPTX slide text and zip safety checks). All load on Node 24 and add 0 production audit findings. Formats in this increment: TXT, Markdown, text-layer PDF, DOCX, PPTX, pasted text. **Not supported yet:** scanned PDFs, images, XLSX, OCR (a file with no text layer fails with an honest message). Upload path: declare (type, extension and size checked, nothing stored), then `PUT` the bytes through the server because no R2 adapter exists (exact declared size enforced on the stream, magic bytes checked, SHA-256 recorded), then queue; the worker re-validates the stored bytes. Limits: `DEV_MAX_UPLOAD_MB`, `DEV_MAX_PAGES`, 1.5 million extracted characters, 2,000 zip entries, 100 MB declared inflated size, 50 subjects per learner, 100 materials per subject. Macro files are refused. Sections and chunks keep character offsets into one stored text so later citations can point back exactly. Reversible: formats and libraries can change without a data migration of learner text.

### DR-34 Library state in the browser (mine)
Two clearly separate sources: a signed-in learner sees only server data (one snapshot endpoint, polled every 3 s then 10 s only while something is processing, paused in a hidden tab); a signed-out visitor sees labelled demonstration data held in the browser. While the account is being checked, or if it cannot be determined, nothing is shown, so demonstration data can never stand in for a real library. Existing demo consumers keep working through the same `useLibrary()` shape.

### DR-35 Knowledge graph design (owner-approved 2026-11-29; full text in docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md)
Stable concept ids; exact-only automatic matching with similarity producing learner-facing merge suggestions; source-grounded evidence with verified offsets; learner work protected (tombstones, confirmed and edited concepts never changed, locked fields); atomic regeneration under a per-subject lock with learner edits always winning; caps that never discard output (pending work and a continuation); an acyclic prerequisite graph; `review_status` (proposed, confirmed, rejected) as the single switch that later stages must respect (confirmed data only).

### DR-36 Evidence provenance when a source changes or is removed (owner refinement, 2026-11-29)
Evidence is `verified`, `unverifiable` or `source_removed`. Reading always re-checks against the current text. Deleting a material erases the quote, offsets and ids of its evidence in the same transaction (database CHECK), keeping only a title snapshot; pending proposals from it are scrubbed; the learner may also remove AI concepts that came only from it (never ones they accepted, edited or connected). Re-processing re-locates quotes or marks them unverifiable.

### DR-37 The AI gate for extraction (owner, 2026-11-29)
Only synthetic (sample) material may be extracted, by a labelled rule-based test extractor. The learner's own material is never sent to an extractor or provider until the owner explicitly approves a real provider (DR-18). Three independent checks: service, worker (before any provider call) and the gateway. The prompt, schema validation, quote verification and review flow are built so a real provider can be dropped in behind the same gateway.

### DR-38 Graph interface libraries (mine, lean approach)
React Flow v12 (pinned to the 12 line: v13 was brand new with an API I could not verify) and `@dagrejs/dagre` for layout; both MIT, 0 production audit findings. No graph engine was written.

### DR-39 B5 is the AI learning companion; engines and the AI gate (owner brief 2026-12-03; implementation choices mine, flagged for confirmation)
**Owner:** B5 is the AI Learning Companion; assessment grading, mastery, adaptive recommendations and spaced repetition belong to later milestones and were not started. The AI gate (DR-18, DR-37) stays in force: no provider, key or real learner data to an external service. **Mine:** (1) The running engine is a **local simulated companion** that arranges passages and confirmed concepts and states what it cannot do; it has no path to any provider (structurally tested). (2) A real-model engine through `AiGateway` exists, is tested with a fake provider only, and is **not wired**; enabling it is one deliberate edit in `companion/runtime.ts` after approval. (3) **To confirm:** the simulated engine runs on the learner's **own** material (local, non-generative, nothing leaves the process), unlike B4's extractor, which was refused it. This is what makes B5 usable on real study material before a provider is approved. If the owner prefers the stricter B4 stance, restrict retrieval to `data_source = 'synthetic'` (two queries). (4) `tutor_reply` stays learner content in the gateway; the gateway was not changed.

### DR-40 Companion data, provenance and relevance (mine)
Conversations are per subject. Quotes live only in `message_sources`; concept pieces store only the concept id; so deleting a material erases its quotes in the same transaction (database CHECK) and no second copy of a concept summary is made. Sources are re-verified against the current text on every read. Only confirmed concepts, and confirmed connections between confirmed concepts, are context. A passage must match every term of a short question and at least 60% of a longer one: an honest "not found" beats a misleading source (found by the real-server run: one common word had made an unrelated sentence a source). Every reply passes a grounding gate that removes invented citations and relabels unsupported claims as general knowledge, whatever engine wrote it. A failed reply is stored and retried in place; the learner's message is stored first.

### DR-41 Package, history and environment (process)
The B4 package contained no Git history and no bundle (its manifest named a separate bundle that was not supplied). A baseline repository was **reconstructed** from the ZIP (which is a `git archive` of B4's commit); B5 commits sit on it and do not share B4's commit ids. `git format-patch` output is delivered so the B5 work can be applied to the original repository. Verified on Node 24.23 (via the npm `node` package) and PostgreSQL 16.15 installed locally.

### DR-42 B5.5: the architecture of B6 to B9 (mine; owner brief 2026-12-04)
B6 (assessment), B7 (learner intelligence), B8 (adaptive recommendations) and B9 (retention) are one system built from one baseline by four implementers. **Rules:** phases meet only through frozen contracts (`src/contracts/learning/`, version 1.0.0), ports (`EvidenceReader`, `AssessmentComposer`, `LearnerStateReader`, `RevisionStatusReader`, `ConfirmedGraphReader`) and events carried by a transactional outbox (`learning_events`, `learning_event_deliveries`); no phase imports another (tested). Events are triggers and tables are truth: every consumer is idempotent and has a pull reconcile, so no correctness depends on cron or a persistent worker (pg-boss `schedule` is off; DR-21). Time comes from the database. Cross-phase references are soft ids (no foreign keys); phase migrations are reserved (`0006` to `0009`) and additive; each phase has one wiring seam (`src/server/phases/bN.ts`) so `composition.ts` is edited once. Evidence is observation; states are interpretation; recommendations are advice; schedules are time. Mocks validate against the real zod contracts and the production `PortRegistry` refuses them. **Deviation recorded:** `LEARNER_STATE_POLICY.md` section 6 says state transitions are written in the same transaction as the evidence insert; B7 instead derives state as a consumer of `evidence.recorded` (plus pull on read), writing states and transitions atomically for the exact evidence set it used, because the phases are built separately and the worker is not persistent. The `activities` table of the original schema plan is not built: history is derived from attempts, transitions, review outcomes and conversations. `policy_versions` is one shared kit table with a `kind`.

### DR-43 B6 design decisions (mine)
One evidence row per graded answer for the question's primary concept; evidence rows immutable except a one-way exclusion; review sessions are B6 assessments of kind `retention_check` (no second grading pipeline); stored question statuses are only `validated` and `retired`; questions are per learner and subject; the rule-based generator (local, not AI) and deterministic grader are the only wired paths; the AI generator and rubric grader are built behind the gateway and unwired; skipped answers, ungradable answers and ungrounded questions produce no evidence. Evidence from a question whose source was deleted keeps counting while the question text is erased.

### DR-44 Open product decisions for B6 to B9 (pending the owner; defaults implemented)
PD-1 (= DR-04) learner-state thresholds and Choices A, B, C (default draft v1, Choice A, `sessions_demo = 2`); PD-2 evidence survives deletion of its source (default yes); PD-3 only source-grounded questions yield evidence (default yes); PD-4 skipped answers are not evidence (default yes); PD-5 only demonstrated concepts are scheduled automatically (default); PD-6 rule-based generation on the learner's own material (default allowed, same reasoning as DR-39 point 3); PD-7 review ladder 1, 3, 7, 14, 30, 60, 120 days with recalled at 0.8 and forgot below 0.5; PD-8 at most 5 active recommendations, one per concept, cooldowns 3, 14, 14, 30 days. Each is marked **BLOCKED — PRODUCT DECISION REQUIRED** in `docs/architecture/b6-b9/`, with options and a recommendation, and is a single configuration value or code location.

### DR-45 Owner instruction: enable real AI for the owner's own notes, locally and in production (2026-12-09). Recorded as an instruction, **not** as a resolution of DR-18
> Owner instruction (chat, 2026-12-09), after being shown DR-18 and Google's terms: AI should work (graph extraction first, then the companion) on **the owner's own notes, both in local development and in production**.
- **Implemented:** `AI_DATA_MODE=real` is allowed when `APP_ENV` is `local` or `production` (previously production only), requires `AI_REAL_DATA_APPROVAL_REF` and `GEMINI_API_KEY_PRIMARY`; a Gemini adapter and an AI runtime; extraction and the companion use them only then. Default behaviour is unchanged. `cloud-dev` still refuses real mode.
- **What this does not do:** it does not make production use for learners compliant. DR-18 (Google's terms prohibit apps likely to be accessed by under-18s; unpaid-quota content may be used to improve products and read by reviewers) and DR-15/DR-27 (minors' data) remain **open**. The approval reference is the owner's own written record; the code only checks that it is present and does not judge it. A billing-enabled Google project is not used for product improvement under the terms checked on 2026-11-05 (verify again).
- **Consequences:** while real mode is on, text from uploaded materials and the learner's companion questions leave the machine for Google. Use only material you are content to send. Do not enable it for other people's data until DR-18 is resolved.
- **Revert:** set `AI_DATA_MODE=synthetic` (or remove it). Nothing else needs changing.
