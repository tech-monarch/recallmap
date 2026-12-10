# RecallMap: Current Status

Last updated 2026-12-05.

## Where we are
- **B0** complete. **B1a** (backend foundation) complete and pushed (`74856a1`). **B2** (authentication and user management) **implemented and verified locally with a mocked Google** (2026-11-08). **Nothing from B2 is pushed: no valid GitHub credential exists** (the previous tokens were revoked, and I did not reuse them). B2 exists as local commits and in the delivered ZIP. B3 has not started.
- **Confirmed by the owner (2026-11-08):** Aiven free plan supports pgvector (proceed on that basis, not tested by me on Aiven); R2 free tier only with no payment method or charges; Render free tier; previous GitHub tokens revoked; Gemini restricted to development and synthetic data. See `docs/milestones/DECISION_REGISTER.md` DR-03, DR-22, DR-24 to DR-27.
- ZIP manifests state exact counts (tracked files, the manifest, total files, directory entries, total entries). Earlier ZIPs: 144 tracked + `MANIFEST.txt` = 145 files; 186 entries including directories.

## Owner decisions of 2026-11-18 (process, not scope)
- **Lean development approach** (DR-28): features and user flows first, quality kept, lean testing, deferrals recorded in `docs/engineering/DEFERRED_ENGINEERING.md`.
- **Two-stage security** (DR-29): foundation kept and documented in `docs/security/SECURITY_STATUS.md`; comprehensive hardening after functional delivery; the app is **not** claimed secure or production-ready.
- **B4 knowledge graph keeps full product quality** (DR-30).
- **B3 authorized** (DR-31) under the lean approach. **No B3 work existed** when this was received; B3 was started and its first increment built on 2026-11-29 (see "B3 first increment" below). The owner confirmed that no other B3 session exists.
- A handoff package for a fresh AI session is in `docs/handoff/` (start with `NEXT_AI_START_HERE.md`).

## B3 first increment (2026-11-29)

**Owner direction for this build:** RecallMap is for students generally (school, university and polytechnic, independent learners), **not** exam preparation (DR-32). Build locally; Google, Aiven and R2 are not live-verified and must not block B3 or cost anything. No push (verified ZIP and bundle only).

**Implemented**
- **Curriculum (DR-32):** versioned, immutable-once-published starter outlines (two Nigerian secondary outlines by class, one generic undergraduate Computer Science outline), operator-seeded with `npm run db:seed`; nothing tied to an examination board; independent learners need no outline.
- **Subjects:** create, edit, archive, delete (with explicit confirmation) for school, tertiary and independent study; optional start from an outline node, inheriting context, level and semester.
- **Materials and the pipeline (DR-33):** pasted text and file uploads (TXT, Markdown, text-layer PDF, DOCX, PPTX); validation by extension, declared type, size and real magic bytes; storage through a local-disk object store; a pg-boss job; the worker re-validates, extracts, builds sections and chunks (with exact offsets) and writes in one transaction; retries for unexpected errors; honest `failed` states with a reason; retry, cancel, delete.
- **Front end (DR-34):** the Library screen on real data (all statuses, upload, paste, outline picker, confirmations), a snapshot endpoint polled only while something is processing, the study screen reading the learner's real extracted text. Signed-in learners never see demonstration data.
- **Fix found by the new tests:** the shared `toAppError` did not recognise a Postgres unique-violation wrapped by Drizzle (a duplicate returned `internal` instead of `conflict`); fixed and tested.

**Database:** migration `0002_library_foundation` (eight tables, composite ownership foreign keys, immutability triggers). Applied and tested on local PostgreSQL 16 only.

**Tests executed (2026-11-29, Node 24.22, local PostgreSQL 16, Google mocked):** typecheck pass; lint 0 errors/1 warning; no import cycles (75 files); **271** unit/component tests; **141** database tests (including a real pg-boss worker running the real handler); **134** real-server end-to-end checks (production build, embedded worker, local disk, real PDF/DOCX/scanned-PDF fixtures, cross-user checks, log scan); production build pass; `npm audit --omit=dev` 0. **7 new security mutation checks** (owner filter on materials, owner filter on subjects, magic-byte check on upload, worker re-validation, upload size overflow, short body, snapshot leak): all caught; two initially survived (worker re-validation, size overflow) and led to two new tests.

**Not verified / not built:** real Google, Aiven, Render, R2, any AI provider; any browser, keyboard or screen-reader check of the new screens (KI-45); OCR, scanned PDFs, images, XLSX (KI-42); R2 and direct uploads (KI-41); orphan-file reconciliation (KI-43); parsing sandbox and timeouts (KI-44). See `docs/engineering/DEFERRED_ENGINEERING.md` rows 10 and 19 to 22.

**Commit and remote status:** local only; GitHub `main` is still `74856a1`. No credential was used or requested.

**Next (as of the B3 increment):** the owner's first live Google sign-in and a browser pass over the Library; then either the remaining B3 items or B4. B4 has since been built (next section).

## B4 knowledge graph (2026-11-29)

**Design approved by the owner** with five refinements (docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md, DR-35 to DR-38): conservative deduplication (exact matches only, similarity only suggests), evidence provenance when sources change or are removed, caps that never silently discard output, atomic regeneration with learner edits always winning, and the AI gate (real learner material never reaches any extractor or provider; only synthetic sample material and a labelled rule-based test extractor).

**Implemented**
- **Engine:** concepts with stable ids and aliases; connections (prerequisite, related) kept acyclic; source-grounded evidence (every quote found verbatim in the stored text, offsets computed by the server); a pure reconciliation planner; staged extraction then one locked transaction; run reports (what was added, set aside, skipped, capped); pending work and an unread-input cursor with Continue and Try again; learner work protected (tombstones, confirmed and edited concepts never changed, locked fields); merge with stable identity; append-only history. Migration `0003_knowledge_graph` (seven tables, `materials.data_source`).
- **Evidence provenance:** verified, unverifiable and source-removed states; deleting a material erases the quote, offsets and ids of its evidence in the same transaction (database CHECK) and scrubs pending proposals; optional removal of concepts that came only from it.
- **Interface:** React Flow canvas with automatic layered layout (dagre) or a deterministic free-form layout (d3-force), the choice saved as the learner's app preference; an accessible list view; review panel (accept, edit, reject, bulk, merge suggestions, run notices); concept and connection panels with evidence (opens the material at the quoted passage); draw prerequisites by dragging; drag to arrange (kept); filters. "Try a sample subject" in the Library.
- **Honesty rules kept:** suggestions are visibly apart from accepted knowledge (dashed outline plus a text badge); inferred connections say so; the learner's own material is refused for extraction with a plain explanation, and the screen says the graph can be built by hand.

**Tests executed (2026-11-29, Node 24.22, local PostgreSQL 16, Google mocked):** typecheck pass; lint 0 errors/1 warning; no import cycles; **350** unit/component tests; **202** database tests (including 61 for the graph against real PostgreSQL); **175** real-server end-to-end checks (production build, embedded worker, real queue); production build pass; `npm audit --omit=dev` 0. **18 mutation checks** on the new rules (fuzzy auto-merge, tombstones, confirmed and locked protection, caps, silent discard, loop checks, the AI gate at the service and worker, quote verification, persist-time re-validation, evidence erasure, the subject lock, the transaction, edge and merge rules): all caught. Mutation testing also exposed that one assumption of mine (that the lock was exercised by the name-race test) was false, and a dedicated lock test was added. Extraction regression checks were re-run after the extraction fix, and the full end-to-end suite was re-run after it.

**Findings fixed on the way:** chunk overlap used to start mid-sentence (a chunk could open with a fragment, which a model or the test extractor read as a concept); it now starts at a sentence start when one is available. React Flow v13 was brand new, so the 12 line is pinned.

**Not verified / not built:** the graph canvas in a real browser, with keyboard and screen reader (KI-49); how a real model extracts (KI-47); the learner's own material cannot be extracted until a provider is approved (KI-48, DR-18); synonym duplicate detection, concept splitting and a hierarchy (KI-50, deferred rows 23 and 24); understanding states on nodes (B5).

**Roadmap acceptance for B4:** both layouts render the same data and the choice is saved (yes); cycles and disconnected concepts are handled (yes); AI proposals are never auto-confirmed (yes, tested end to end); an evaluation of concept and prerequisite quality with results recorded (**partly**: the golden sample documents check the pipeline and the test extractor; a real model's quality is unmeasured, KI-47, deferred row 25).

**Next:** the owner's browser pass over Library and Map; the provider decision (DR-18) that unlocks real extraction; then B5 (learning and assessment), which reads confirmed concepts only.

## B6 assessment engine (2026-12-06)

**Built on branch `b6-assessment`** from the B5.5 r1 baseline: rule-based question generation from the learner's own verified passages, shared validation, attempts, deterministic grading, immutable evidence with the `evidence` and `assessmentComposer` ports, flagging, deletion that erases derived text, the Practice screens. **Verified** (Node 24.23, PostgreSQL 16.15): 493 unit and component tests, 311 database tests, 243 real-server checks, 20 of 20 mutation checks caught. **Not verified:** a real browser, any AI model, behaviour alongside B7 to B9. Delivery notes: `docs/phases/B6_DELIVERY.md`. Open: the B9 route collision and the shared-document merge (section 0 of the delivery notes).

## B5.5 architecture and documentation for B6 to B9 (2026-12-05)

**Owner brief:** design the whole remaining system (B6 assessment, B7 learner intelligence, B8 adaptive recommendations, B9 retention) as one connected architecture so B7, B8 and B9 can be built in parallel by three agents while B6 is built, and a later integration owner can merge all four. **Done in B5.5:** the shared kit and the documents below. **Not done in B5.5:** any phase implementation (none of B6 to B9 exists yet).

**Delivered:** `docs/architecture/b6-b9/` with `B6_B9_MASTER_INTEGRATION_PLAN.md`, four specifications (24 required sections each), four implementation handoffs (B6 for the architect, B7, B8, B9 for independent agents) and `INTEGRATION_OWNER_HANDOFF.md`; decisions DR-42 to DR-44; issues KI-60 to KI-63; deferred 35 to 38. **Shared kit in code and tested:** frozen contracts v1.0.0 (`src/contracts/learning/`), ports and `PortRegistry` with the real `ConfirmedGraphReader`, the transactional event outbox and dispatcher (no cron needed; database time; ordering, retry, dead-lettering, lease, deduplication), the immutable `PolicyStore`, one empty wiring seam per phase, the material-deletion hook interface, labelled mocks and fixtures (including 13 learner-state scenarios checked against a reference of the policy), reserved empty schema files and the migration `0005_learning_kit`. **Verified:** 39 structural and documentation-consistency tests (one owner per table and path, no phase imports another, mocks never reachable from the application, every document names every table, port, event and migration in the registry, each specification has its 24 sections), 18 database tests of the outbox, policy store and graph adapter.

**Documents contradicted by the code, resolved** (master plan section 22): planned table names versus built names; the roadmap's old numbering; hyphenated UI state names versus underscored contract names; demo derivation rules versus the learner-state policy; the policy's same-transaction state write (DR-42); the unbuilt `activities` table.

**Open product decisions** (each marked **BLOCKED — PRODUCT DECISION REQUIRED** with options, a recommendation and an implemented default): PD-1 (= DR-04) to PD-8 (DR-44).

**Next:** B6 implementation by the architect (specification `B6_ASSESSMENT_ENGINE_SPEC.md`), in parallel with the three agents building B7, B8 and B9 from this baseline.

## B5 AI learning companion (2026-12-03)

**Owner brief:** build the AI Learning Companion on the B4 package; no AI provider, key or real learner data to any external service (DR-18, DR-37); no assessment, mastery, recommendation or scheduling work. Design: `docs/architecture/B5_COMPANION_DESIGN.md`; decisions DR-39 to DR-41.

**Implemented**
- **Conversations** per subject (start, continue, delete; titles; optional focus on a confirmed concept), persisted with their messages; a follow-up keeps the topic; they survive a server restart (tested).
- **Context** from the learner's own data only: **confirmed** concepts and confirmed connections between confirmed concepts (proposed and rejected are never used), the graph's verified evidence, and full-text search over the subject's processed materials, optionally limited to the material open in the reader.
- **Honest sources:** every quote is an exact slice of the stored text, shown with its material, section and page and a link that opens it in the reader; sources are re-verified on every read (`verified`, `unverifiable`, `source_removed`); a grounding gate removes invented citations and relabels unsupported claims as "general knowledge" whatever engine wrote them; when the materials do not contain an answer the reply says so.
- **Failures:** the learner's message is stored first; a failed reply is stored, shown in plain words, and retried in place. Rate limit, size limits and a conversation cap.
- **Deletion:** deleting a material erases the quotes, offsets and ids its replies showed in the same transaction (database CHECK); deleting a conversation or subject removes everything beneath.
- **Interface:** Study Sessions (signed in) is the conversation screen (subject, conversation list, focus picker, quick follow-up actions, empty states for no material and for unreviewed suggestions, error states). The study reader's tutor panel is the same companion for real materials; the demo tutor remains for signed-out visitors only. Practice questions are not shown for real materials (they arrive with assessments).
- **The AI gate:** the running engine is a **local simulated companion**, labelled "not an AI model" on screen and in every stored reply; it offers only what it can do (no analogies or step-by-step). A real-model engine through `AiGateway` is built and tested with a fake provider but **not wired**; the gateway is unchanged and refuses it in synthetic mode (tested, provider never called).

**Tests executed (2026-12-03, Node 24.23, local PostgreSQL 16.15, Google mocked):** typecheck pass; lint 0 errors/1 warning (as before); no import cycles (105 files); **385** unit/component tests, **231** database tests, **200** real-server end-to-end checks (baseline 350, 202, 175 reproduced first); production build; 16 mutation checks on the new rules (15 caught; 1 equivalent: `conceptEvidence`'s own user filter is backed by a later scoped check). Three mutants first survived (unscoped inner reads, proposed edges); tests were added and they are now caught. The real-server run found a real defect (one common word made an unrelated sentence a source), fixed (DR-40).

**Not verified / not built:** a real model (KI-52); the interface in a real browser, with keyboard, screen reader or phone (KI-53); retrieval of paraphrase and synonyms (KI-54); real Google, Aiven, R2; the original B4 Git history (KI-55). Streaming, rename/search/export, long-conversation memory, semantic retrieval, real-model cost and safety controls, and a real-model evaluation are deferred (`DEFERRED_ENGINEERING.md` 27 to 34).

**Next:** the owner decides DR-39 point 3 (simulated engine on the learner's own material) and, separately, the provider decision (DR-18). Then the later milestones (assessment, learner intelligence, progress and retention), which can read `conversation_messages` and the confirmed graph.

## B2 handoff

**Implemented**
- **Google sign-in:** Authorization Code + PKCE (S256) + state + nonce through Arctic; the ID token is verified server-side with `jose` (RS256 only, issuer, audience, expiry, issued-at age, required claims, `azp`, verified email, nonce). Arctic's own `decodeIdToken` verifies nothing and is not used.
- **Accounts:** identity is (Google, `sub`); returning users recognised; **no email-based linking** (a different Google account with an existing email is refused); suspended/deleting accounts refused; concurrent first sign-ins serialized (advisory lock) so exactly one account is created.
- **Sessions:** opaque 256-bit tokens, only hashes stored; absolute (14 d) and idle (7 d) expiry; rotation after 12 h; revocation; sign-out and sign-out-everywhere; `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` + `__Host-` over https.
- **User management:** `GET/PATCH /api/v1/me` (name only), app and learning preferences, onboarding completion, session list and revoke. Identity only from the server-side session; client-supplied ids are ignored or rejected.
- **Authorization and protection:** `authed()` wrapper with CSRF origin + client-header check; server page guards and `proxy.ts` for `/dashboard/*` and `/onboarding` (on when sign-in is configured; `PROTECT_APP_ROUTES=false` keeps a public demo; invalid configuration fails closed); in-memory rate limit on the sign-in endpoints; baseline security headers.
- **Frontend (incremental, no redesign):** Google-only sign-in screen, working onboarding, user name and **Sign out** in the sidebar via the existing `useDisplayName()` hook; sign-up/forgot/reset routes redirect to sign-in (components parked).
- **Infrastructure preparation:** all settings are environment-based and validated; `.env.example` updated; Google client setup, Render variables and a first-live-sign-in checklist in `docs/deployment/SETUP_GUIDE.md` section 5.

**Architecture and security decisions:** see `docs/architecture/SECURITY_ARCHITECTURE.md` section 6, `docs/architecture/SYSTEM_ARCHITECTURE.md` (B2 additions) and DR-26/DR-27. Notably: page guards use a non-rotating `identify` (server components cannot set cookies); redirects are built from `APP_ORIGIN`, never the request Host; the rate limiter is per process.

**Database changes:** migration `0001_oauth_nonce` (`oauth_states.nonce_hash`). Applied and tested on local PostgreSQL 16 only.

**Files:** new `src/server/modules/auth/{crypto-box,safe-redirect,oauth-state-repository,google-id-token,google-client,account-service,auth-service}.ts`, `src/server/modules/users/service.ts`, `src/server/http/{csrf,rate-limiter,auth-handlers}.ts`, `src/server/composition.ts`, `src/contracts/me.ts`, ten route files under `app/api/v1/{auth,me}`, `proxy.ts`, `lib/auth/{client,server-guard}.ts`, `lib/recallmap/me-store.tsx`, `components/auth/OnboardingForm.tsx`, `scripts/e2e-{helper.mts,server.sh}`, tests (`tests/server/*`, `tests/server/db/{auth-flow,auth-routes}.test.ts`, `tests/auth-ui.test.tsx`). Modified: config, session service/cookies/repositories, route wrapper, sign-in/onboarding/dashboard pages, sidebar, `DashLayout`, `next.config.ts`, `.env.example`, `package.json`, documentation.

**Tests executed (2026-11-08, Node 24.22.2, local PostgreSQL 16.15, Google mocked):** typecheck pass; lint 0 errors/1 warning; no import cycles; **236** unit/component tests pass; **107** database tests pass; **89** real-server end-to-end checks pass; production build pass; `npm audit` production 0, whole tree 17 low/moderate and 0 high/critical; **22 security mutations all caught**. Details, defects found and fixed: `docs/testing/TEST_EXECUTION_REPORT.md` ER-005.

**Known limitations and unresolved issues** (`docs/KNOWN_ISSUES.md`, open: KI-08..11, 13, 16..19, 21..22, 24..29, 31..40): **real Google sign-in never run** (KI-36) and Google's key URL not read from the live discovery document (KI-35); nothing verified on Aiven, Render or R2; no CSP (KI-33); rate limiter in memory (KI-32); signed-in users still see demo content until B3 (KI-34); no account deletion or email change (KI-37); sign-in data must be disclosed in a privacy policy that does not exist yet (KI-38); parked legacy code (KI-39); no browser or accessibility testing of the new screens (KI-40); CI workflow not active (KI-26); `docker-compose.yml` untested (KI-27); AI provider comparison still in progress; DR-18 and DR-02 still block production AI.

**External setup steps still required (yours):**
1. Google Cloud: create the OAuth client and consent screen, register the redirect URIs, set the environment variables, run `npm run db:migrate`, confirm `jwks_uri`, and run the **first live sign-in checklist** (`SETUP_GUIDE.md` section 5). Tell me each step's result.
2. Aiven: create the free service, set `DATABASE_URL`, run `npm run db:migrate`; optionally `npm run verify:infra`.
3. Render: create the free web service with the environment variables and `NODE_VERSION=24`.
4. R2: create a free-tier bucket only if Cloudflare does not require a payment method (otherwise stop and tell me).
5. GitHub: provide a **new** token through a secure mechanism if you want me to push (with Workflows read/write only if you want the CI file installed), or push the ZIP contents yourself.
6. Verify whether the primary Gemini project has billing enabled (DR-02).

**Commit and remote status:** the B2 commits are local only (see the delivery log and `MANIFEST.txt` in the ZIP for the exact hash). **Push: not performed, no valid credential; the remote `main` is still at `74856a1`.**

**Next recommended milestone:** B3 (curriculum, subjects, document library) after your first live sign-in succeeds and the database is created; the B3 AI stages stay blocked by DR-18.

## Research status
Provider comparison (`docs/architecture/AI_PROVIDER_COMPARISON.md`) is **in progress, not complete** (not advanced in B2).

## Delivery log
| Date | Update | ZIP | Commit | Push verified |
|---|---|---|---|---|
| 2026-11-04 | Planning documents | `RecallMap_2026-11-04_B0_Planning_Docs_1.zip` | `e7208012` | yes |
| 2026-11-04 | Status correction | `RecallMap_2026-11-04_B0_Planning_Docs_2.zip` | `95274908` | yes |
| 2026-11-04 | B0 engineering foundation | `RecallMap_2026-11-04_B0_Engineering_Foundation.zip` | `566579c` | yes |
| 2026-11-05 | B1 feasibility documents | `RecallMap_2026-11-05_B1_Feasibility_Docs.zip` | `b0e7a52` | yes |
| 2026-11-05 | Free-tier infrastructure plan | `RecallMap_2026-11-05_B1_FreeTier_Infrastructure_Plan.zip` | `da17084` | yes |
| 2026-11-07 | B1a backend foundation | `RecallMap_2026-11-07_B1a_Backend_Foundation.zip` | `74856a1` | yes |
| 2026-11-08 | B2 authentication and user management | `RecallMap_2026-11-08_B2_Authentication.zip` | see `MANIFEST.txt` in the ZIP | **no (no credential)** |
| 2026-11-29 | B3 first increment: curriculum, subjects, library, document pipeline | `RecallMap_2026-11-29_B3_Library.zip` | see `MANIFEST.txt` in the ZIP | **no (not pushed by instruction)** |
| 2026-11-29 | B4 knowledge graph (engine, review, map, sample subject) | `RecallMap_2026-11-29_B4_KnowledgeGraph.zip` | see `MANIFEST.txt` in the ZIP | **no (not pushed by instruction)** |
