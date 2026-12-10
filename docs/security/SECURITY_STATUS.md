# RecallMap Security Status

**Strategy (owner decision, DR-29, 2026-11-18): two stages.**
**Stage 1 (now, through B3, B4 and the remaining features):** keep and rely on the security foundation already built; test the security-sensitive behaviour of each new feature; run lean basic checks for obvious vulnerabilities, accidental data exposure, broken access control and data-integrity problems; do not repeat huge suites, exhaustive mutation tests or full audits each milestone.
**Stage 2 (after functional delivery):** a dedicated hardening phase (checklist in section 10).

**What this document does and does not claim.** It describes protections that **exist and were tested locally**, with real results, and states plainly what has **not** been audited. **RecallMap is not claimed to be fully secure, production-ready or comprehensively audited.** Deferring the audit is **not** permission to remove authentication, bypass authorization, expose user data, disable controls, hardcode secrets, ignore obvious vulnerabilities, handle files unsafely, or use real sensitive learner data carelessly. A critical issue found during development must be fixed immediately; a decision that would introduce a major risk or change the security architecture must be flagged to the owner.

Detail and evidence: `docs/architecture/SECURITY_ARCHITECTURE.md`, `docs/testing/TEST_EXECUTION_REPORT.md` (ER-004, ER-005), `docs/testing/SECURITY_TEST_PLAN.md`, `docs/handoff/TESTING_AND_VERIFICATION.md`.

## 1. Security architecture currently implemented

Layered design: thin transport -> framework-free services -> user-scoped repositories -> PostgreSQL. Boundaries are enforced by lint rules and an import-cycle check. Identity comes only from a server-side session; every protected endpoint resolves the session on the server; state-changing requests pass an Origin and client-header check; inputs are validated with Zod; secrets live only in environment settings and are redacted from logs; baseline security headers are set; route protection and page guards fail closed.

## 2. Authentication and Google OAuth

Google is the only sign-in method (no passwords). Authorization Code flow with PKCE (S256), a single-use `state` that must match both a database record and an HttpOnly cookie, and a nonce. The PKCE verifier is stored sealed (AES-256-GCM). The ID token is verified server-side with `jose`: RS256 only, issuer, audience, expiry, issued-at age, required claims, `azp` for several audiences, verified email, nonce. Accounts are identified by Google's account id, never by email; a different Google account with an existing email is refused. Concurrent first sign-ins create one account (advisory lock). **Never run against real Google; Google's signing-key URL default not confirmed against the live discovery document.**

## 3. Session and cookie protections

Opaque 256-bit tokens; only the SHA-256 hash is stored; absolute 14-day and idle 7-day limits; rotation after 12 hours on API requests (page guards never rotate); revocation, sign-out, sign-out-everywhere; `HttpOnly`, `SameSite=Lax`, `Path=/`, never a `Domain`; `Secure` and the `__Host-` prefix over https; dead or forged cookies are cleared; IP kept only as a keyed hash.

## 4. Authorization and ownership enforcement

Every user-owned repository function requires an authenticated `UserContext` and filters by it; there is no unscoped read or write of user data. Another user's resource looks identical to a missing one (`404`). Page protection has two layers (cookie-presence redirect in `proxy.ts`, real database check in the server guard).

## 5. User-data isolation

Verified for the data that exists today: profiles, preferences, onboarding, sessions. Cross-user read, update and revoke attempts fail; client-supplied user ids in paths, queries, headers and bodies are ignored or rejected. **New user-owned data in B3 onward must follow the same pattern and get a cross-user test.**

## 6. CSRF protection

State-changing requests need `Origin` equal to `APP_ORIGIN` and the header `x-recallmap-client: web`, in addition to `SameSite=Lax`. Redirects use `APP_ORIGIN`, never the request Host.

## 7. Rate limiting (and its limits)

An in-memory per-client limiter with `Retry-After` protects the sign-in start and callback endpoints (default 30 per minute). **Limitations:** per process, resets on restart, trusts the first `X-Forwarded-For` hop, nothing yet on uploads, AI or jobs (KI-32).

## 8. Input validation and secret management

Zod validates request bodies and queries, environment settings (names only in errors), job payloads and AI output; JSON bodies are size-limited; unknown fields are rejected on edit endpoints. Secrets: environment only (never `NEXT_PUBLIC_`), `.env.example` holds placeholders, logs redact secrets, tokens, emails, names and free text by key and by pattern, deliveries are scanned for credentials, revoked tokens are never reused, tokens never go in chat. The AI data-mode guard keeps real learner data away from AI providers.

## 9. Security checks performed and their actual results

Latest verified run (2026-11-29, local, Google mocked): 271 unit/component tests, 141 database tests (including cross-user isolation, session lifecycle and the whole sign-in flow with failure cases), 134 real-server end-to-end checks (redirects, cookies, CSRF refusals, headers, forged cookies, log scan), production audit with 0 vulnerabilities. **22 of 22 security mutation checks were caught** (recorded in B1a and B2: ID-token rules, account linking, state handling, CSRF, cookie flags, redirects, rate limit, ownership scoping, page guard).

**Exist but not comprehensively audited:** everything in sections 2 to 8 (tested for the behaviour above, not reviewed adversarially end to end); the worker and queue authorization; the logging redaction beyond the tested patterns; the AI gateway's eligibility and fallback rules (tested with fakes only).

## 10. Remaining gaps and risks (known)

No Content-Security-Policy (KI-33); per-process rate limiting (KI-32); real Google sign-in and live key URL unverified (KI-35, KI-36); no account deletion or retention policy (KI-37, KI-38); no browser, penetration or accessibility testing; nothing verified on Aiven, Render or R2; CI inactive (KI-26); AI provider terms for under-18 users unresolved (DR-18); signed-in users still see demo content until B3 (KI-34); dependencies have 14 moderate findings in development tooling (production dependencies 0).

## 11. Deferred full-hardening checklist (Stage 2)

- [ ] Full authentication and session review (fixation, token handling, revocation, expiry)
- [ ] Authorization and access-control audit; cross-user isolation and IDOR testing
- [ ] API security testing; database security and data integrity
- [ ] File-upload security and document-processing risks (parsers, archives, resource use)
- [ ] AI security: prompt injection, data leakage, abuse; protection of minors and sensitive educational data
- [ ] CSRF, XSS, injection and other web vulnerabilities; security headers and a real CSP
- [ ] Rate limiting and abuse protection (shared store, uploads, AI, jobs)
- [ ] Secret management and infrastructure security; cloud storage permissions and signed URLs
- [ ] Dependency vulnerability analysis
- [ ] Privacy, data retention and deletion; logging and information-leakage review
- [ ] Background workers and job authorization
- [ ] Deployment and production configuration
- [ ] Penetration testing and security regression tests (including re-running the mutation checks)

## 12. Demonstrating the current security work (honestly)

Safe to show: sign-in redirect flow and the protected-route redirect; session cookie flags in the browser developer tools; `401` for an unauthenticated API call; a refused cross-origin state-changing call; the test and mutation results above. State alongside it: Google was mocked in tests, the audit is deferred, and the platform is not claimed production-secure.

## B3 additions (2026-11-29): uploads, libraries and ownership

**Built and tested:** ownership enforced in every repository and, independently, by composite `(id, user_id)` foreign keys; foreign ids behave exactly like unknown ids (404) on every B3 endpoint; uploads validated by extension, declared type, size, exact stream length and real magic bytes (text must be UTF-8 and not a known binary), then **validated again by the worker**; macro files refused; server-generated storage keys only (never from a filename); the local store refuses path traversal; originals are never served back; document text, filenames and emails are kept out of logs (checked by the end-to-end log scan); state-changing requests need the same Origin and client-header check; per-user rate limit on uploads and job creation (per process, KI-32); published curriculum cannot be altered even by a bug in application code (database triggers); a deleted subject or user leaves no rows or stored files.

**Mutation-checked (7):** see `TESTING_AND_VERIFICATION.md`. **Not audited:** parser behaviour on hostile files beyond the cases tested (KI-44: no per-file timeout or memory sandbox, zip-bomb check trusts declared sizes), orphaned files after a failed delete (KI-43), local-disk storage as a production store (KI-41), and everything in the Stage 2 checklist.

## B4 additions (2026-11-29): the knowledge graph and the AI gate

**Built and tested:** the learner's own material is never given to an extractor or provider, enforced three independent ways (service, worker at the moment of use, gateway) and tested with a provider spy that proves zero calls; only the server can mark material synthetic; every graph row is owner-scoped in repositories and by composite foreign keys, with another user's ids answering 404 on every endpoint; all writes need the Origin and client-header check; a removed source leaves no quote, offsets or ids anywhere (database CHECK, same transaction as the deletion, pending work scrubbed); a model cannot invent evidence (every quote is found in the stored text by the server, offsets computed by the server, and re-checked before writing and every time it is read); a model's output is schema-validated and a malformed answer fails the run without touching the graph; one run per subject (queue singleton plus a lock); extraction and graph logs hold no document text, concept wording or email (end-to-end log scan).

**Mutation-checked (18)** and listed in `TESTING_AND_VERIFICATION.md`. **Not audited:** how a real provider's output would be handled (it is untrusted text and is schema-validated and quote-verified, but no real provider has run), the free-form layout and canvas under hostile data volumes, and everything in the Stage 2 checklist.

## B5 additions (2026-12-03): the companion

**Built and tested:** every conversation, message and source belongs to one learner (composite keys, scoped queries, 404 for anything else), proven at the route, repository and database level; only confirmed concepts and the learner's own passages are context; the AI gate is structural (the running engine cannot reach a provider; the real-model engine is unreachable from the application and refused by the gateway in synthetic mode); quotes are erased with their material; replies pass a grounding gate; failures never leak internal messages; per-learner rate limit, size and cap limits; CSRF on writes. **Mutation-checked (16).** **Not audited:** prompt-injection behaviour of a real model (material text is passed as delimited data and the model is told to ignore instructions in it, but this is untested against a real model, KI-52); cost and abuse controls for a real provider (deferred 31); the interface in a browser (KI-53).
