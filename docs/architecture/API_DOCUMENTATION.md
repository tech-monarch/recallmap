# RecallMap: API Contract Proposal (v1)

**Status: PROPOSED. No endpoint is implemented.** This replaces the planning content of `docs/API_CONTRACTS.md` (kept for history, see section 5). Last updated 2026-11-04.

## 1. Conventions

- Base path `/api/v1`. Breaking changes ship as `/api/v2`; additive fields are non-breaking.
- JSON only (file bytes go directly to R2). All request and response shapes are Zod schemas in `src/contracts`, shared by UI and server; the server validates body, query and path params.
- **Authentication:** session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`). Identity is always derived from the session, never from a client-sent user id. Every route except `/auth/*` and `/health` requires a session.
- **CSRF:** unsafe methods (POST/PUT/PATCH/DELETE) require a matching `Origin` header and a custom header (for example `X-RecallMap-Client: web`); verified in tests (SEC-CSRF-*).
- **Errors:** `{ "error": { "code": string, "message": string, "requestId": string, "details"?: ... } }`. Stable codes: `unauthenticated`, `forbidden` (used sparingly, ownership failures return `not_found` to avoid leaking existence), `not_found`, `validation_failed`, `rate_limited`, `conflict`, `ai_unavailable`, `unsupported_file`, `payload_too_large`, `processing_failed`, `internal`.
- **Pagination:** cursor based (`?cursor=&limit=`), response `{ items, nextCursor? }`. No unbounded lists.
- **Idempotency:** creating POSTs that start work (upload completion, graph generation, attempt completion) accept `Idempotency-Key`.
- **Rate limits** (per user and IP, values configurable): auth, upload authorization, AI endpoints, generation jobs; `429` with `Retry-After`.
- **Ownership:** every `:id` is checked against `userId` in the repository; cross-user access returns `404`.

## 2. Endpoint groups

| Group | Endpoints | Responsibility / notes |
|---|---|---|
| Auth | `GET /auth/google` (start; sets state + PKCE), `GET /auth/google/callback`, `POST /auth/signout`, `GET /me` | callback verifies state and ID token server-side, upserts `auth_identities`/`users`, issues session, redirects to `/onboarding` (new) or `/dashboard`. `GET /me` -> `{ id, name, email, avatarUrl, onboarded, appPreferences, learningPreferences }` |
| Sessions | `GET /me/sessions`, `DELETE /me/sessions/:id` | list/revoke own sessions |
| Preferences | `PUT /me/app-preferences` (theme, mapLayout, accessibility), `PUT /me/learning-preferences`, `POST /me/onboarding/complete` | two separate resources (application vs learning preferences) |
| Account | `POST /me/deletion` (account), `GET /me/deletion/:id` | creates a deletion request; data hidden immediately |
| Curriculum | `GET /curriculum/templates`, `GET /curriculum/templates/:id/versions/:v` | read-only for learners; authoring is an admin/seed path (DR-09) |
| Subjects | `GET/POST /subjects`, `GET/PATCH /subjects/:id`, `POST /subjects/:id/archive`, `DELETE /subjects/:id` | `POST` accepts optional `curriculumVersionId`; delete requires a confirmation field and starts a deletion job |
| Materials | `GET /subjects/:id/materials`, `POST /subjects/:id/materials/uploads` (declare file -> presigned R2 PUT URL + material id), `POST /materials/:id/complete` (verify object, enqueue), `POST /subjects/:id/materials/text` (pasted text), `GET /materials/:id` (status + sections), `POST /materials/:id/retry`, `POST /materials/:id/cancel`, `DELETE /materials/:id` | upload authorization validates ownership, extension, declared MIME, size, quota; the worker re-validates magic bytes and structure. `status` values per `DATABASE_SCHEMA.md` |
| Knowledge | `GET /subjects/:id/map` (`{ concepts, prerequisites, learnerStates, revision }` as separate lists), `POST /subjects/:id/map/generate`, `POST /subjects/:id/map/confirm`, `GET/POST /subjects/:id/concepts`, `PATCH/DELETE /concepts/:id`, `PUT /concepts/:id/prerequisites`, `GET /concepts/:id/sources` | edits record provenance (`manual`/`edited`) and a `concept_revisions` row; AI proposals arrive `review_status=proposed`; cycle check on prerequisite writes |
| Learning | `POST /concepts/:id/study-sessions`, `POST /study-sessions/:id/complete`, `GET /concepts/:id/practice`, `POST /assessments` (generate/define), `POST /assessments/:id/attempts`, `POST /attempts/:id/answers`, `POST /attempts/:id/complete`, `GET /attempts/:id`, `GET /evidence?conceptId` | answers are graded deterministically where objective; short answers may be `grading_status=pending` while AI grades; the response separates `score`, `feedback`, and optional `inferredMisconception` (unconfirmed) |
| Tutor | `POST /conversations`, `GET /conversations`, `GET /conversations/:id/messages`, `POST /conversations/:id/messages`, `DELETE /conversations/:id` | server builds minimal context; reply includes labelled `segments` (grounded / general / unsupported) with verified `sources`; `503 ai_unavailable` when no eligible provider |
| Progress | `GET /progress?subjectId`, `GET /progress/trends?subjectId&from&to`, `GET /gaps?subjectId` | derived from recorded evidence, never from time spent |
| History | `GET /history?subjectId&type&cursor` | completed activities only |
| Recommendations | `GET /recommendations?subjectId`, `POST /recommendations/:id/accept`, `POST /recommendations/:id/dismiss` | only rule-eligible items; each has `ruleCode` and an explanation |
| Revision (later) | `GET /revision/due`, `POST /revision/:conceptId/complete` | built after assessment works (C12) |
| Operations | `GET /health` (public, shallow), `GET /health/deep` (authenticated operator only: DB, queue depth, worker heartbeat), `GET /ops/jobs/:id` (owner of the material only) | no internals leaked |

## 3. Request/response boundaries (selected shapes)

```text
POST /subjects/:id/materials/uploads
  <- { filename, contentType, sizeBytes, sha256? }
  -> 201 { materialId, upload: { url, method: "PUT", headers, expiresAt } }

POST /attempts/:id/answers
  <- { questionVersionId, response }            // response shape depends on question type
  -> 200 { answerId, gradingStatus: "graded"|"pending",
           score?: 0..1, correct?: boolean,
           feedback?: string,                     // explanation text, separate from the score
           inferredMisconception?: { text, confidence: "low"|"medium"|"high" } } // always unconfirmed

GET /subjects/:id/map
  -> { concepts: [...provenance, reviewStatus], prerequisites: [...],
       learnerStates: [{ conceptId, state, policyVersion }],
       revision: [{ conceptId, status, dueAt? }] }
```

## 4. Authorization matrix (summary)

| Resource | Rule |
|---|---|
| Anything under a subject, material, concept, question, attempt, conversation, recommendation | `row.user_id = session.userId` or `404` |
| Curriculum templates | any authenticated user may read published versions; writes only via admin/seed path |
| Operator endpoints | allowlist of operator user ids/role, separate from learners |
| Presigned upload URL | single object key, content-length-range, short expiry, bound to that material id |

Cross-user tests (IDOR) are generated per route from the route table so a new route cannot ship without one.

## 5. Conflicts with `docs/API_CONTRACTS.md` and the code that follows it

| # | Existing contract | Conflict / resolution |
|---|---|---|
| 1 | `POST /api/auth/sign-in`, `sign-up`, `password/forgot`, `password/reset` | Directive is **Google only**. These endpoints are dropped. The UI screens (`SignUpScreen`, `ForgotPasswordForm`, `ResetPasswordForm`, `app/auth/*`) are no longer in the launch scope and need a product decision (hide, remove, or park) in B2 (DR-11) |
| 2 | Paths under `/api/...` and a configurable `NEXT_PUBLIC_API_BASE_URL` (cross-origin backend) | New contract is `/api/v1/...` and **same-origin** initially; the configurable base URL remains for the future extraction |
| 3 | `POST /api/assessments` takes one `{questionId, answerId}` and returns correctness | New model separates `assessments` (definition), `attempts`, and per-question `answers`, with immutable `question_versions`; `AssessmentAttempt` in the UI (aggregate `correct`/`total`) becomes a derived read model |
| 4 | `PUT /api/me/preferences` (one object) | Split into app preferences and learning preferences (directive C13) |
| 5 | Material `status` is `uploaded/processing/ready/failed`; upload is multipart to the API | Richer state model; uploads go straight to R2 via presigned URL; the API never proxies file bytes |
| 6 | Tutor returns `{ text, source: "gemini", conceptId }` | Response must carry labelled `segments` and verified `sources` so grounded and general knowledge are distinguishable; `source` per segment |
| 7 | `GET /api/subjects/:id/map` returns `{ concepts, learner }` | Add `prerequisites`, provenance/review fields, `revision`, and `policyVersion`; keeps graph and learner data as separate lists (**kept**, matches A2) |
| 8 | `GET /api/progress` returns `AssessmentAttempt[]` with `takenAt` | Kept in spirit; derived from `attempts`/`answers` with real timestamps |
| 9 | `GET /api/history` completed activities only; recommendations never in history | **Kept** unchanged |
| 10 | Frontend `lib/auth/api.ts` reads per-path env overrides (`NEXT_PUBLIC_AUTH_*_PATH`) | Will be reduced to the Google start and `GET /me` calls in B2 |

## 6. Implemented so far (B1a, 2026-11-07)

| Endpoint | Status |
|---|---|
| `GET /api/v1/health` | **Implemented** (shallow, public). `200` when `ok` or `degraded`, `503` when `down` (invalid configuration, or a configured database that is unreachable). Body (`src/contracts/health.ts`): `status`, `time`, `checks.config` (`ok`/`invalid`), `checks.database` (`ok`/`unavailable`/`not_configured`), `checks.worker.mode` and `checks.worker.state` (`running`/`not_running`/`not_applicable`/`unknown`). Exposes enumerations only (no versions, hosts or error text). Sends `x-request-id` and `cache-control: no-store`. The deep authenticated variant and `/ops/jobs/:id` are **not** implemented |

The error envelope (`src/contracts/errors.ts`, `src/server/http/route.ts`) and the `route()` wrapper that produces it are implemented and tested; every other endpoint in this document is still **Proposed**.

## 7. Implemented in B2 (2026-11-08)

All JSON responses are `Cache-Control: no-store` and carry `x-request-id`. Errors use the envelope in section 1; when sign-in is not configured every endpoint below answers `503 not_configured`. State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) must send `Origin` equal to `APP_ORIGIN` **and** the header `x-recallmap-client: web`, otherwise `403 forbidden` (checked before anything else). Identity always comes from the session cookie on the server; any user id in a path, query, header or body is ignored or rejected.

| Endpoint | Auth | Behaviour |
|---|---|---|
| `GET /api/v1/auth/google/start?next=/path` | no (rate limited) | 302 to Google (authorization code + PKCE S256 + state + nonce). Sets the short-lived state cookie (`HttpOnly`, `SameSite=Lax`, `Max-Age=600`). `next` is kept only if it is a safe same-site path |
| `GET /api/v1/auth/google/callback` | no (rate limited) | Validates state (single use, bound to the cookie), exchanges the code, verifies the ID token, resolves the account, creates a session. **Always 302**: success to `/onboarding` (new or un-onboarded) or the saved path/`/dashboard`, with the session cookie; failure to `/auth/login?error=<code>` (codes: `denied`, `invalid_state`, `expired_state`, `exchange_failed`, `invalid_token`, `email_unverified`, `account_conflict`, `account_disabled`, `rate_limited`, `unavailable`, `server_error`). The state cookie is always cleared |
| `POST /api/v1/auth/signout` | optional | Revokes the current session if any; `204`, cookie cleared; repeat calls are harmless |
| `POST /api/v1/auth/signout-all` | session | Revokes all of the caller's sessions; `204` |
| `GET /api/v1/me` | session | `{ id, email, emailVerified, name, avatarUrl, onboarded, appPreferences, learningPreferences }` |
| `PATCH /api/v1/me` | session | Body `{ name }` only (1-100 characters, trimmed). Any other field (email, id, onboarding) is rejected `400` |
| `PUT /api/v1/me/app-preferences` | session | Partial update of `theme`, `mapLayout`, `accessibility`; unknown fields rejected |
| `PUT /api/v1/me/learning-preferences` | session | Partial update (goals up to 300 characters, level, styles, difficulty, pace, revision preferences) |
| `POST /api/v1/me/onboarding/complete` | session | Idempotent; the first completion time is kept |
| `GET /api/v1/me/sessions` | session | The caller's active sessions, newest first, with `current`; no IP data |
| `DELETE /api/v1/me/sessions/:id` | session | `204` for the caller's own session; **`404` for another user's or an unknown id** (indistinguishable). Revoking the current session also clears the cookie |

Session behaviour: opaque 256-bit token in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie (`__Host-rm_session` with `Secure` over https, `rm_session` over http, never a `Domain`); only the SHA-256 hash is stored; absolute limit 14 days and idle limit 7 days (configurable); when older than `SESSION_ROTATE_AFTER_HOURS` the next authenticated API request rotates it (new cookie, old token revoked, absolute expiry unchanged); a dead or forged cookie is cleared on the `401` response. Differences from section 2: `PATCH /me`, `GET/DELETE /me/sessions` and `POST /auth/signout-all` are additions; account deletion (`POST /me/deletion`) is **not** implemented.

## B3 as built (2026-11-29)

The authoritative list is `docs/handoff/CURRENT_PROJECT_STATE.md` section 9 (generated from the route files) and the contracts in `src/contracts/library.ts`. Differences from the plan above: uploads are **declare then `PUT` the bytes to the server** (`/api/v1/subjects/[id]/materials/uploads`, then `/api/v1/materials/[id]/content`) because there is no R2 adapter; there is no separate "complete" call; deleting a subject needs `?confirm=yes`; `GET /api/v1/library` returns subjects, materials and `workerAlive` in one call for the screens; curriculum is read-only for learners (`/api/v1/curriculum/templates`, `/api/v1/curriculum/templates/[slug]`). All endpoints require a session, check Origin and the client header on state changes, and answer 404 for another user's ids.

## B4 as built (2026-11-29)

Authoritative: `docs/handoff/CURRENT_PROJECT_STATE.md` section 9 (generated from the route files) and `src/contracts/graph.ts`. The graph for a subject is read with `GET /api/v1/subjects/[id]/graph` (concepts, connections, suggestions, recent runs, and whether extraction is available and why not). Extraction is `POST .../extractions` (202, one run per subject; 403 for the learner's own material) and `POST /api/v1/extractions/[id]/continue`. Learner actions are `POST/PATCH/DELETE` on concepts and connections, `.../review` (confirm, reject, restore), `.../merge`, a bulk `POST /api/v1/subjects/[id]/review`, and `POST /api/v1/merge-suggestions/[id]`. Evidence is `GET /api/v1/evidence?conceptId=` or `?edgeId=` (always re-checked against the current text). Deleting a material takes `?concepts=keep|remove`. All endpoints need a session; state changes need the Origin and client-header check; another user's ids answer 404.

## B5 as built (2026-12-03): the learning companion

All routes need a session; writes need the client header and a same-origin `Origin` (CSRF); identity comes from the session only. A conversation, message, subject or material that belongs to someone else is `404`, exactly like an unknown id. Bodies are strict (unknown fields are `400`). Contracts: `src/contracts/companion.ts`.

| Route | Method | Notes |
|---|---|---|
| `/api/v1/subjects/[id]/companion` | GET | `{ engine, readiness, conversations, concepts }`. `engine` says whether the reply writer is the simulated companion or an AI model and which follow-ups it supports. `readiness` counts processed materials, confirmed concepts and concepts still waiting for review (not used as knowledge) |
| `/api/v1/subjects/[id]/companion` | POST | Start a conversation; optional `focusConceptId` (must be confirmed, else 404). `409` at 100 conversations in the subject |
| `/api/v1/conversations/[id]` | GET | `{ conversation, messages, engine }`; each message carries `segments` (text, quote by label, concept by id with its live name and summary), `grounding`, `engine`, `usedConcepts` and `sources` re-verified against the current text |
| `/api/v1/conversations/[id]` | DELETE | `204`; removes messages and sources |
| `/api/v1/conversations/[id]/messages` | POST | `{ text?, intent?, materialId? }`. `text` is required for a question (1 to 2,000 characters). `intent` is a follow-up action the engine supports (else `400`). `materialId` prefers one of the learner's own materials (else 404). Returns `{ conversation, messages: [learner, companion] }`; if the companion could not answer, the companion message has `status: "failed"` and an `errorCode` (the learner's message is stored). `409` at 120 messages; `429` above 20 messages a minute |
| `/api/v1/conversations/[id]/messages/[messageId]/retry` | POST | Answers a failed reply in place; `409` if it is not failed |
