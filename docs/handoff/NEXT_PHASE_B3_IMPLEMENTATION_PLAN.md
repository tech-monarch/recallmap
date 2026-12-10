# B3 Implementation Plan: Curriculum, Subjects, Library and Document Ingestion

> **UPDATE 2026-11-29: the first increment of this plan is BUILT** (subjects, curriculum outlines, library, uploads, worker pipeline for TXT/Markdown/text-layer PDF/DOCX/PPTX, honest statuses, real-data library screens). What was built, and where it deliberately differs from this plan (simpler schema, no `processing_runs` or deletion-request tables, server-side upload because there is no R2 adapter, no OCR, no embeddings), is recorded in `CURRENT_PROJECT_STATE.md` section 7b and DR-32 to DR-34. The text below is the original planning blueprint and is kept for reference.
>
> **Original status line:** B3 was AUTHORIZED but NOT STARTED when this plan was written. On 2026-11-18 the owner wrote to continue B3 under the lean-development approach (DR-28, DR-29, DR-31). No B3 code, migration, route or dependency exists yet: that message arrived while this handoff package was being finished, so if a B3 session exists elsewhere its commits are not here and the owner must supply them. Build the **lean subset** described in section 0. Everything else below is a **proposal for review** unless labelled **Approved**; do not treat proposals as settled, and do not lock decisions that still need research or measurement. Proposed table, file and endpoint names appear in plain text or code blocks on purpose: they do not exist yet.

## 0. Lean mode for B3 (owner decisions of 2026-11-18, DR-28)

Build B3 as a **working product feature set first**: a signed-in learner creates subjects, adds materials (pasted text and uploads), sees honest processing status, and reads the extracted text, all with the existing polished UI and **no demo data mixed in**. Rules for this build:

- **Pragmatic pipeline:** the simplest reliable document workflow that genuinely works. Formats in order of value: pasted text, TXT and Markdown, text-layer PDF, then DOCX and PPTX, then scanned PDFs and images (local OCR), then XLSX. If a format slips, record it in `docs/engineering/DEFERRED_ENGINEERING.md` (entry 10); do not fake it. Use existing libraries; no custom frameworks.
- **Compress the stages** in section 12 into increments: (1) data layer plus subjects, curriculum and library UI; (2) materials, uploads, extraction, sections and chunks, status; (3) deletion; (4) embeddings only when DR-18 permits (gated). Skip ceremony between them.
- **Keep the security foundation and the B3-specific protections:** every new user-owned query takes a `UserContext`; upload validation (declared type, size, magic bytes, limits) and safe server-generated keys; private storage; no document text in logs; no unsafe file handling. Do not weaken auth, sessions, CSRF or isolation.
- **Lean verification:** typecheck each stage; lint if quick; a **small** set of critical tests (cross-user access for the new endpoints using one shared pattern, upload validation, pipeline success plus one failure path, essential database integrity); one smoke run of the main flow; a build at checkpoints. No mutation campaigns, no exhaustive per-format fixture suites, no repeated large security suites (Stage 2, DR-29).
- **Decide small things yourself;** flag only material decisions (architecture, security, cost, product, data integrity). Update the milestone documentation and the deferred-engineering register, then commit and package as usual.
- **B4 is exempt from lean product quality** (DR-30): lay the B3 foundations so B4 can be built to its full vision (see `PRODUCT_RULES_AND_NON_NEGOTIABLES.md` Part 4).

## 1. Goal and scope

B3 turns the demo "library" into real, owned data and brings learning materials into the system:

- shared **curriculum templates** and a learner's own **subject instances**;
- a persistent **library** of materials (uploaded files and pasted text) per subject;
- **secure uploads** to private storage, a **background pipeline** that validates, extracts text (OCR where needed), splits it into sections and chunks, and records **source references**;
- processing **states** the learner can trust;
- connecting the existing front end to real data through one data-access layer, with **demo mode kept explicit and isolated**.

**Out of scope for B3** (do not start): concept extraction and the knowledge graph (B4), the tutor, question generation, assessments, evidence and the learner-state engine (B5 to B6), recommendations, retention, legal pages, account deletion beyond material and subject deletion, any live Gemini call, any paid service. Embeddings are in scope **only** as a gated final stage (section 12, stage B3.7).

Two tracks:
- **B3-core (no AI provider needed):** curriculum, subjects, library, uploads, extraction, OCR, chunks, states, deletion, front-end wiring.
- **B3-AI (gated):** chunk embeddings. Blocked by DR-18 (provider terms for under-18 audiences) and constrained to **synthetic data**; also needs the pgvector extension on the real database.

## 2. Approved decisions versus proposals

| Topic | Approved (owner directive) | Proposed (needs approval or measurement) |
|---|---|---|
| Formats from launch | PDF, DOCX, PPTX, TXT, Markdown, PNG, JPG/JPEG, XLSX where relevant, scanned PDFs via OCR, pasted text; many documents per subject | Order of delivery (text first, scanned and images last); which libraries (DR-23); OCR approach (DR-07) |
| Pipeline | Presigned R2 upload, verified completion, queued job, staged processing, explicit states, idempotent, failure never shown as ready, originals preserved, source references kept | Exact stage boundaries, state names (below), retry numbers |
| Curriculum | Shared templates and versions separate from personalised subject instances; learners never mutate templates; curriculum is data, not code | Who authors templates and which systems ship first (DR-09); node kinds; seeding method |
| Ownership and security | Every user-owned operation scoped to the authenticated user; private R2; validate type, size, signature, structure; protect against zip bombs and malicious content | Specific limits (sizes, page counts, per-user caps) |
| Data layer in the UI | One authoritative source; no silent demo fallback; demo explicit | Which client cache library, if any (DR-12) |
| Embeddings | pgvector, model and dimension stored per chunk | Model and dimension (DR-06), exact search first, whether and when to add an index |
| Workers | pg-boss, idempotent handlers, embedded for development, standalone for heavy work | Concurrency numbers, memory caps for the free instance |

## 3. User flows

1. **Create a subject:** name and optional description; optionally choose a curriculum template version, which pins that version; or start independent. Rename, archive, delete (with a confirmation and a deletion job).
2. **Add pasted text:** title and text; stored as a material; processed through the same pipeline (no upload step).
3. **Upload a file:** the learner picks a file; the app asks the server for an upload authorization; the browser sends the file straight to R2; the app tells the server it finished; the server verifies the object; processing starts.
4. **Watch progress:** the library shows each material's real status (below). A sleeping or absent worker is shown as "waiting for a worker", never as progress (the heartbeat and status service already exist).
5. **When processing finishes** the material is readable (sections with page references); concept proposals arrive in B4.
6. **Failure:** a stable error code and a plain message; retry, cancel and delete actions.
7. **Delete a material or subject:** it disappears from the UI immediately; a job removes the stored file, chunks and embeddings.

## 4. Proposed processing states

```
uploaded -> queued -> processing -> extracting -> (ocr) -> chunking -> (embedding) -> ready
                                  \-> failed (failed_stage, error_code)     cancelled
```
The directive's longer list also contains "Generating concepts" and "Awaiting review"; those belong to B4. In B3 `ready` means text was extracted and chunked. `ready` is set only when every required stage succeeded; a failed document is never shown as processed.

## 5. Database entities likely required (proposals; see `docs/architecture/DATABASE_SCHEMA.md` sections 2 and 3)

```
curriculum_templates(id, slug, title, education_system, board, level, status)
curriculum_versions(id, template_id, version, status, published_at)        -- immutable once published
curriculum_nodes(id, version_id, parent_id, kind subject|topic|objective, code, title, description, position)
subject_instances(id, user_id, title, description, curriculum_version_id null, status active|archived|deleting)
materials(id, user_id, subject_id, kind file|pasted_text, original_filename, declared_mime, detected_mime,
          size_bytes, sha256, storage_key, status, failed_stage, error_code, page_count, extraction_method, timestamps)
processing_runs(id, material_id, user_id, stage, status, attempt, pipeline_version, job_id, error_code, timestamps)
material_sections(id, material_id, ordinal, heading, page_start, page_end)
chunks(id, material_id, section_id, user_id, subject_id, ordinal, text, token_count, char_start, char_end, page,
       embedding vector(N) null, embedding_model null, embedding_dim null)   -- vector column only in the gated stage
deletion_requests(id, user_id, scope, target_id, status, requested_at, completed_at)
```
Rules: every user-owned row carries `user_id` and every repository function takes a `UserContext`; unique (user, subject, sha256) catches duplicate uploads; foreign keys cascade only inside a learner's own subtree and never from learner deletes into template tables; chunk offsets and pages exist so B4 can cite sources and verify citations. Migrations stay forward-only; the vector extension is created in its own migration by an admin role **only** in the gated stage (the owner states the Aiven free plan supports it; never tested by the assistant). Storage budget on the free database: about 6 KB per chunk at 768 dimensions, 1 GB total (`docs/deployment/FREE_TIER_INFRASTRUCTURE.md`).

## 6. API requirements (proposals; extend `docs/architecture/API_DOCUMENTATION.md`)

Follow the existing pattern exactly: thin route files, contracts in `src/contracts`, handlers behind the authenticated wrapper (session from the cookie, Origin plus client-header check, no-store), errors in the standard envelope, ownership returning 404 for foreign ids.

- Subjects: list, create, read, update, archive, delete (with a confirmation field).
- Curriculum (read only for learners): list templates; read a published version tree.
- Materials: list by subject; declare an upload (returns a presigned PUT target); complete an upload (verifies the object, enqueues); add pasted text; read one material with status and sections; retry; cancel; delete.
- Job or material status endpoint that reports the queue's own state plus whether a worker is alive.
- Rate limits on upload authorization and job creation (the current limiter is per process, KI-32).
- New error codes only by adding to the shared list (for example for unsupported or oversized files; `unsupported_file`, `payload_too_large` and `processing_failed` already exist).

## 7. Frontend integration points (existing code to connect, not rewrite)

- `lib/recallmap/library-store.tsx` (in-memory subjects and materials) and `app/dashboard/library/page.tsx`: replace the in-memory source with the API while keeping the screens.
- `lib/recallmap/knowledge.ts` reads demo constants directly while Progress and History read client-held learner data: introduce **one** data-access interface with two implementations, an API-backed one for signed-in users and an explicit demo one; loading, error, empty and ready are distinct states; **an API failure must show an error, never demo data**.
- `components/recallmap/StudyWorkspace.tsx`: material reading should show real extracted sections (tutor and questions stay demo until B5).
- `components/dashboard/DashLayout.tsx` already hosts the providers; `lib/recallmap/me-store.tsx` supplies the signed-in user; `proxy.ts` and `lib/auth/server-guard.ts` already protect the workspace.
- Signed-in users still see demo content today (KI-34); B3 removes that for subjects and materials. An explicit demo area is still a design item (DR-26).
- Keep the design system, tokens and layout; no redesign.

## 8. File upload and document-processing flow (approved shape, proposed details)

1. The learner declares file name, type and size; the server validates ownership, extension, declared type, size and per-user caps (`DEV_MAX_UPLOAD_MB` and `DEV_MAX_PAGES` are **parsed in the configuration but enforced nowhere yet**; B3 must enforce them) and issues a presigned **PUT** that signs the content type and exact length (R2 presigned URLs cannot enforce a length range). The object key is server-generated from ids, never from the filename.
2. The browser uploads directly to R2 (needs the bucket CORS rule).
3. The learner's app calls "complete": the server checks the object exists and its size and type match (HEAD), records the sha256 when available, creates the processing run and enqueues one job with a singleton key.
4. The worker validates **magic bytes**, structure and limits (page count, uncompressed size, entry counts for zip-based formats); rejects encrypted, corrupt, macro-enabled or unsupported files; then extracts text.
5. Scanned PDFs and images go to OCR when text-layer yield is too low. Running OCR locally in a standalone worker avoids sending images to any provider; whether to use a provider is DR-07 and is blocked by DR-18.
6. Sections and chunks (about 500 to 800 tokens with small overlap, offsets and pages stored) are written in a transaction together with the stage status, so a crash leaves either "not done" or "done".
7. Each stage is idempotent, keyed by material, stage and pipeline version; retries use the existing retry and dead-letter queue settings; the user sees stable error codes.
8. Originals are kept; extracted text lives in the database; logs never contain document content.

## 9. Subject and curriculum organisation

Templates are seeded by script through an operator-only path (no learner authoring, no admin interface in B3 unless approved, DR-09). A learner who picks a template gets a subject instance pinned to that version; changing to a newer version is an explicit action that records what changed. Independent (self-directed) subjects have no template. Education systems, boards and levels are data. Which systems and boards ship first is an owner decision.

## 10. Knowledge-map foundations to lay in B3 (and what to leave for B4)

Lay: subject instances and the curriculum node tree; sections and chunks with offsets and pages so concepts can later cite sources; ownership everywhere. Leave for B4: concept and prerequisite tables, provenance and review status, AI proposal job, the layout library evaluation (DR-08), the hierarchical and dynamic layouts, and replacing the hardcoded map positions.

## 11. Dependencies and blockers

**Owner actions before or during B3:** create the Aiven free database and run the migrations; complete the first live Google sign-in (B3 builds on authenticated users); decide the R2 question (free tier only, no card; if Cloudflare demands one, B3.4 stays on the in-memory fake); optionally create the Render service; supply a new Git credential through a secure mechanism or push the bundle yourself; verify the primary Gemini project's billing tier (DR-02).

**Decisions to obtain:** DR-23 (extraction libraries), DR-07 (OCR), DR-06 (embedding model and dimension, only for B3.7), DR-09 (who authors curriculum templates and which systems first), DR-12 (client data library), and the state-model names above.

**Hard blockers:** DR-18 blocks every AI step (embeddings; any provider-based OCR). Free-tier limits constrain work: 1 GB database, 20 connections, a free Render instance that sleeps and has small memory (unverified), so development caps and a local standalone worker are expected. Node 24 compatibility of the chosen document libraries must be verified (some require Node 24, `docs/architecture/TECH_RESEARCH.md` section 3).

## 12. Suggested implementation stages

Lean compression (section 0): treat B3.1 and B3.2 as one increment, B3.3 to B3.6 as one or two, B3.7 as gated, and B3.8 and B3.9 as deletion plus a smoke test. The full table is the reference for completeness, not a ceremony checklist.

| Stage | Content | Acceptance criteria (summary) |
|---|---|---|
| **B3.0 Preparation** | Owner approvals and decisions above; confirm database and R2 situation; reconcile the documents with the code; branch plan | A written approval; decisions recorded in the register; baseline `npm run validate`, `test:db`, `test:e2e` green |
| **B3.1 Data layer** | One data-access interface (API and explicit demo implementations); loading/error/empty states; remove direct demo reads for library data | No screen shows demo data after an API failure (tested); demo mode explicit; existing tests still pass |
| **B3.2 Curriculum and subjects** | Migration; repositories; services; endpoints; seed script; library screens create, rename, archive, delete subjects | Cross-user tests for every endpoint; templates immutable after publish; deletion job removes everything under a subject |
| **B3.3 Materials and pasted text** | Materials table and API; pasted text through the pipeline stub; status service wired to the UI | Statuses come from the queue, never invented; sleeping worker shown honestly |
| **B3.4 Uploads and R2** | R2 adapter behind the existing interface; presign, complete, HEAD verification, size and type checks, caps, rate limits | Upload security tests (wrong magic bytes, mismatched type, oversize, key reuse, traversal); works on the free tier without a payment method, or stays on the fake and says so |
| **B3.5 Extraction pipeline** | Worker stages for formats in order: TXT/MD, PDF text, DOCX, PPTX, XLSX, then OCR and images; limits and isolation | Fixture suite incl. corrupt, encrypted, zip-bomb, macro-enabled; each failure ends `failed` with a code; idempotent reruns |
| **B3.6 Sections and chunks** | Sectioning, chunking with offsets and pages; transactional stage writes | Re-processing yields the same chunks; offsets map back to the original text |
| **B3.7 Embeddings (gated)** | Vector extension migration, embedding stage, exact search; **synthetic data only** until DR-18 | Only after DR-18 allows or the owner explicitly accepts synthetic-only scope; model and dimension recorded per chunk |
| **B3.8 Deletion and retention** | Material, subject and conversation-free deletion flows; orphan reconciliation | R2 objects, chunks and embeddings removed; foreign data untouched |
| **B3.9 Hardening and handoff** | Security suites (SEC-UPLOAD, SEC-AUTHZ for new routes), mutation checks on ownership, e2e additions, documentation, ZIP and bundle | All gates in the delivery routine; documents truthful |

## 13. Tests required (lean, DR-28)

A small, high-value set: cross-user access attempts on the new endpoints (one shared helper pattern, not one test per route variation); upload validation (wrong or mismatched type, oversize, bad magic bytes, unsafe key) and the safe-key builder; the pipeline's success path and one representative failure path ending in `failed` with an error code; essential database integrity (ownership, cascade on deletion); one smoke run of the main flow (create subject, add text, upload, see status, read result). Lightweight or no tests for ordinary UI and simple CRUD. No live AI calls in tests. Keep security-sensitive checks; skip exhaustive permutations. Planned cases SEC-UPLOAD and wider mutation checks are deferred to the Stage 2 hardening phase (`docs/security/SECURITY_STATUS.md`).

## 14. Risks and open questions

Extraction quality (PDF layout, scanned notes); parser vulnerabilities and resource use on a small free instance; storage growth against 1 GB; whether R2 can be used without a card; Aiven power-off during processing; the per-process rate limiter; Node version constraints of libraries; the owner's legal position on documents that may contain minors' personal data (DR-15, DR-16, DR-18).

## 15. Rules for whoever builds B3

Follow `PRODUCT_RULES_AND_NON_NEGOTIABLES.md` and the lean-development rules in its Part 4, and record deferrals in `docs/engineering/DEFERRED_ENGINEERING.md`. In particular: user data isolation, no silent demo fallback, no invented history, no AI decisions about learner state, synthetic data only for AI, no paid services, no front-end redesign, truthful documents, and the full delivery routine (verify, commit, push if access exists, ZIP with exact manifest counts, Git bundle, update the status file and register).
