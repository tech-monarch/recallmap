# RecallMap: Infrastructure and External Services

> **Hard rule:** no paid upgrade, payment method, payment authorization, subscription or resource that could incur charges may be added, enabled or provisioned **without the owner's explicit approval**. Everything here uses free tiers. If a free tier blocks a requirement, document it and recommend the cheapest option; the owner decides. This document contains **no credentials**; never add any.

Verified facts below come from official documentation read on the dates given in `docs/architecture/FEASIBILITY_VERIFICATION.md` and `docs/deployment/FREE_TIER_INFRASTRUCTURE.md`. Provider pages change; re-check anything before relying on it for a purchase decision.

## 1. Summary

| Service | Decision | What exists in the repo | Actually tested | Externally verified |
|---|---|---|---|---|
| Aiven PostgreSQL (free) + pgvector | DR-03: start on the free plan; **owner confirms it supports pgvector**, proceed on that basis | Drizzle schema and two migrations; `npm run verify:infra` diagnostic | Against a **local** PostgreSQL 16 limited to 20 connections | **No** (no Aiven service has been created or contacted) |
| Render (free web service) | DR-05: free tier initially | Build and start scripts; embedded worker mode; `NODE_VERSION` guidance | `next build` and `next start` locally | **No** |
| Cloudflare R2 (free tier) | DR-22: free tier only, **no payment method** | `ObjectStore` interface and in-memory fake | The fake only | **No**; whether R2 demands a card is unverified |
| Google OAuth | Approved (D2, DR-19) | Full flow with Arctic + `jose` | Against a **mocked** Google | **No** (never run against real Google) |
| Gemini Developer API | DR-18: development with **synthetic data only** | `AiProvider` interface, fake, gateway; **no adapter** | Fakes only | **No**; terms block production use for under-18 audiences |
| Background workers (pg-boss) | Approved (DR-21) | Embedded and standalone modes | Local PostgreSQL | **No** |

## 2. Aiven PostgreSQL and pgvector

**Free-plan facts (official docs):** one node, 1 CPU, 1 GB RAM, **1 GB disk**, **20 connections, no connection pooling**, no static IPs or VPC, **may be powered off when inactive** (power it back on in the console), backups included (retention and point-in-time recovery not documented in what was read). PostgreSQL versions up to 17 are listed; pgvector 0.8.1 is listed for 14 to 17. The Developer tier (about $5 a month) lifts storage and the power-off behaviour but keeps 20 connections and no pooling; a plan with PgBouncer pooling is a later, separately approved purchase.

**pgvector:** the owner states the free plan supports it and the project proceeds on that basis. The current schema needs **no extension**; the first extension use will be embeddings in B3, enabled with `CREATE EXTENSION vector` by the admin user. The assistant never tested this on Aiven.

**Dashboard steps (owner):** create an Aiven account (no card for the free plan), create a PostgreSQL service on the **Free** plan, copy the service URI into your environment as `DATABASE_URL` (never into chat or Git), create databases (for example `recallmap_dev`) and optionally a dedicated application role, then run `npm run db:migrate`. Full steps: `docs/deployment/SETUP_GUIDE.md` section 2.

**Connection budget (enforced at startup):** about 17 of the 20 connections are usable. Defaults: API pool 5, worker pool 2, pg-boss 3, leaving headroom. One free service per account, so `dev` and `staging` must be separate **databases** in it; automated tests use a separate local database.

**Optional diagnostic:** `DATABASE_URL=<admin url> npm run verify:infra` reports version, connection limits, extension availability, schema privileges, a pg-boss round trip and the observed connection cap; `-- --watch-reconnect` measures restart behaviour while you restart the service; `-- --migrate` applies the migrations. It never prints the URL.

**Unverified on Aiven:** the real PostgreSQL version and build, reserved connection count, how `sslmode=require` in the URI behaves with the `pg` library, behaviour after a power-off, restart and reconnection, pg-boss on the real service, latency from Render.

## 3. Render free hosting

**Facts (official docs):** free web services **spin down after 15 minutes without inbound traffic** and take about a minute to wake; 750 free instance hours per workspace per month; **free instances are not available for Background Workers or Cron Jobs**. Node 24 is supported: Render reads `NODE_VERSION`, `.node-version`, `.nvmrc` or `package.json` `engines` (the repository pins Node 24 in `.nvmrc` and `engines`).

**Setup (owner):** create a free **Web Service** from the GitHub repository, build `npm ci && npm run build`, start `npm run start`, set `NODE_VERSION=24` and the environment variables from section 8 (secrets only in Render's settings), use manual deploys until CI is active. The deployed URL becomes `APP_ORIGIN` and the Google redirect URI host.

**Consequences for design:** the embedded worker only runs while the service is awake and is **development-only**; scheduled jobs are not reliable; the free instance's memory is small (about 512 MB, **unverified**) so document processing must stay capped in development. First paid step if needed (needs approval): Render Starter web service (about $7 a month, third-party figure), then a separate paid Background Worker.

**Never used:** nothing has been deployed to Render; its networking, resource limits and cold-start behaviour for this app are untested.

## 4. Cloudflare R2 (free tier only)

**Facts:** free allowance per month: 10 GB-month of Standard storage, 1 million Class A operations, 10 million Class B operations; egress is free; overage is billed. Presigned URLs support **GET, HEAD, PUT and DELETE only** (no POST policies, so no length-range rule), work only on the S3 API domain and need a CORS rule for browser uploads. The design signs the content type and exact length and verifies size with a HEAD request.

**Payment method: unverified.** Cloudflare's own pages disagree on whether activating R2 needs a card. **Do not add one.** Steps for the owner: open R2 in the dashboard; if you can click Create bucket directly, no card is needed; if it asks for a payment method or shows Purchase R2, **stop and tell the assistant**; options then are to decline and keep using the fake store, or to decide deliberately. The owner has decided free tier only, no payment method, no upgrade.

**Implemented:** only the `ObjectStore` interface and the in-memory fake. No R2 adapter, bucket or upload exists.

## 5. Google OAuth

Create a Google Cloud project (no billing needed), configure the OAuth consent screen (External, **Testing** mode, named test users), create an OAuth client of type **Web application** and register redirect URIs exactly `<APP_ORIGIN>/api/v1/auth/google/callback` for localhost and the Render URL. Set `APP_ORIGIN`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `SESSION_SECRET` (32+ random characters) and `DATABASE_URL`. Confirm Google's signing-key URL once with `curl -s https://accounts.google.com/.well-known/openid-configuration | grep jwks_uri` (the default `GOOGLE_JWKS_URI` is the documented value, not read from the live document). Then run the **first live sign-in checklist** and the error-code troubleshooting table in `docs/deployment/SETUP_GUIDE.md` section 5.

**Status:** implemented and tested against a mocked Google only. **Real Google sign-in has never been run.** Whether offering Google sign-in to under-18 users raises policy questions is part of the open legal review (DR-15, DR-16).

## 6. Gemini Developer API and its restrictions

- **Owner decision (DR-18, 2026-11-05):** keep using the Gemini Developer API for **development, experimentation and testing with synthetic data only**. No real learner information, identifiable student data or minors' educational content while the contractual and privacy issues are unresolved. Keep the AI integration provider-independent. **DR-18 stays a production compliance blocker.**
- **What Google's terms say** (Gemini API Additional Terms effective 2026-03-23, read 2026-11-05): you must be 18 or older **and** must not use the Services in an application directed towards or likely to be accessed by under-18s; the API is for professional or business use, not consumer use; only paid services may be used for users in the EEA, Switzerland and the UK. Unpaid-tier content may be used to improve Google products and reviewed by humans; paid-tier content is not. Archived Google Cloud generative-AI preview terms carry the same under-18 prohibition; the **current** Cloud terms were not read. **Do not assume** that billing, another key, or Vertex AI resolves it.
- **Billing tier of the owner's primary project:** unverified; the owner will check (DR-02).
- **Two keys:** `GEMINI_API_KEY_PRIMARY` is the owner's; `GEMINI_API_KEY_SECONDARY` belongs to **another person**. Quotas are per project, not per key. The secondary is a conditional fallback, **disabled** until six gates pass (ownership and written authorization; project separation; tier, billing and quota; data terms; permitted use and supported key type; revocation procedure), only for non-personal tasks, only after eligible transient failures. See `docs/compliance/THIRD_PARTY_PROCESSORS.md`.
- **Technical guard:** `AI_DATA_MODE` defaults to `synthetic`; `real` is rejected unless the app is in `local` or `production` (never `cloud-dev`) and an approval reference and a primary key exist (owner instruction DR-45, 2026-12-09). A Gemini adapter exists (REST over `fetch`, no SDK, never called against the live API); by default nothing calls any provider.
- **Alternatives:** the comparison is **in progress and incomplete** (`docs/architecture/AI_PROVIDER_COMPARISON.md`). Verified so far: Anthropic's and OpenAI's official guidance both permit minor-facing API products with safeguards (AI disclosure, public compliance statement, moderation and similar). "Permits" is not "compliant"; retention and training terms, DPA and zero-data-retention eligibility, pricing, payments from Nigeria, embeddings and quality are all still open. **That document was written by Claude, made by Anthropic, one of the compared providers: weigh it accordingly.**

## 6a. Background workers

`WORKER_MODE=off` (default), `embedded` (inside the web process; development only), `standalone` (`npm run worker`). pg-boss runs in the same PostgreSQL on the **direct** connection (pooled connections and LISTEN/NOTIFY are not used on the free plan). Requires Node 22.12+ (the project uses 24), PostgreSQL 13+ and the ability to create the `pgboss` schema. A free Render service cannot host a dedicated worker; heavy processing can run as a local standalone worker against the same database.

## 7. Dashboard setup checklist for the owner (in order)

1. Aiven: create the free PostgreSQL service; set `DATABASE_URL` locally; `npm run db:migrate`; optionally `npm run verify:infra`.
2. Google Cloud: OAuth consent screen and client; redirect URIs; set the five variables; confirm `jwks_uri`.
3. Run locally with `npm run dev` and perform the **first live sign-in checklist** (SETUP_GUIDE section 5); report each step's result.
4. Render: create the free web service with the variables and `NODE_VERSION=24` (after step 3 works locally).
5. R2: check the payment-method question (section 4); create a free bucket only if no card is needed.
6. Verify whether the primary Gemini project has billing enabled (DR-02).
7. If pushes are wanted: give a **new** GitHub credential through a secure mechanism, or push the Git bundle yourself (`README.md` in this folder). To activate CI, copy `docs/deployment/ci.yml.example` to `.github/workflows/ci.yml` in GitHub's web editor.

## 8. Environment variable reference (*generated and checked against `src/server/platform/config.ts`*)

Empty values count as unset. Secrets belong only in untracked local files (`.env.local`) or the host's secret store.

| Variable | Default | Read by code today? | Meaning |
|---|---|---|---|
| `APP_ENV` | `local` | Yes | `local`, `cloud-dev` or `production`; production adds stricter rules |
| `NODE_ENV` | `development` | Yes | standard Node mode |
| `LOG_LEVEL` | `info` | Yes | `debug`, `info`, `warn`, `error`, `silent` |
| `DATABASE_URL` | none | Yes | direct PostgreSQL connection string; required for sign-in, workers and production |
| `DATABASE_POOLED_URL` | none | Yes | optional pooled URL used by the API when a plan offers pooling (the free plan does not) |
| `DB_CONNECTION_BUDGET` | `17` | Yes | usable connections; pool sizes are validated against it at startup |
| `DB_POOL_MAX_API` | `5` | Yes | API pool size |
| `DB_POOL_MAX_WORKER` | `2` | Yes | worker application pool size |
| `PGBOSS_POOL_MAX` | `3` | Yes | pg-boss pool size |
| `WORKER_MODE` | `off` | Yes | `off`, `embedded` (development only) or `standalone` |
| `WORKER_CONSUMERS` | `2` | Yes | consumers per queue (minimum 2 is enforced in code) |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | `25000` | Yes | bounded drain on shutdown |
| `AI_DATA_MODE` | `synthetic` | **Used** (`providers/ai/runtime.ts`) | `synthetic` or `real`. `real` sends learner text to Gemini for graph extraction and the companion; needs `APP_ENV` local or production, an approval reference and a primary key |
| `AI_REAL_DATA_APPROVAL_REF` | none | Validated, logged at start-up | the owner's own written record that real-data AI use is permitted; required when `AI_DATA_MODE=real`; its content is not judged |
| `GEMINI_API_KEY_PRIMARY` | none | **Used only in real mode** | owner's key; sent in a request header, never in a URL; redacted from error text |
| `GEMINI_MODEL` | `gemini-2.5-flash` | **Used only in real mode** | Gemini model id; check Google AI Studio for current names; an unknown id answers 404 |
| `GEMINI_API_KEY_SECONDARY` | none | **Not used yet** | another person's key; stays unset and disabled until six gates pass |
| `GEMINI_PRIMARY_ENABLED` | `true` | **Used only in real mode** | switch for the primary slot; real mode with it `false` leaves AI off |
| `GEMINI_SECONDARY_ENABLED` | `false` | Validated only | requires both keys when true; nothing consumes it yet |
| `APP_ORIGIN` | none | Yes | public origin, no path; redirects and the CSRF origin check use it; https enables Secure and `__Host-` cookies |
| `GOOGLE_OAUTH_CLIENT_ID` | none | Yes | Google OAuth client id; with the secret it switches sign-in on |
| `GOOGLE_OAUTH_CLIENT_SECRET` | none | Yes | Google OAuth client secret |
| `GOOGLE_OAUTH_REDIRECT_URI` | none | Yes | defaults to `<APP_ORIGIN>/api/v1/auth/google/callback`; must be on `APP_ORIGIN` |
| `GOOGLE_JWKS_URI` | `https://www.googleapis.com/oauth2/v3/certs` | Yes | where Google's signing keys are fetched (https only); default not confirmed against the live discovery document |
| `SESSION_ROTATE_AFTER_HOURS` | `12` | Yes | a session older than this is rotated on the next API request |
| `OAUTH_STATE_TTL_MINUTES` | `10` | Yes | validity of a started sign-in |
| `AUTH_RATE_LIMIT_PER_MINUTE` | `30` | Yes | per client per sign-in route, in memory |
| `PROTECT_APP_ROUTES` | `true` | Yes | with sign-in configured, `/dashboard/*` and `/onboarding` need a session |
| `SESSION_SECRET` | none | Yes | at least 32 characters; seals the PKCE verifier and keys the IP hash; required in production and with Google sign-in |
| `SESSION_ABSOLUTE_TTL_HOURS` | `336` | Yes | hard session limit (14 days) |
| `SESSION_IDLE_TTL_HOURS` | `168` | Yes | inactivity limit (7 days) |
| `DEV_MAX_UPLOAD_MB` | `5` | **Used (B3)** | upload size cap, enforced at declaration, on the byte stream and in the worker; 1 to 100 |
| `STORAGE_DRIVER` | `local` | **Used (B3)** | `local` keeps uploaded originals on this machine's disk (development only); `memory` is for tests. There is no R2 driver yet |
| `STORAGE_LOCAL_DIR` | `.data/objects` | **Used (B3)** | folder for the `local` driver (git-ignored). The web server and a standalone worker must use the same value |
| `DEV_MAX_PAGES` | `20` | **Used (B3)** | page (PDF) or slide (PPTX) cap per document, enforced by the worker |

Read outside `config.ts`: `TEST_DATABASE_URL` (database and end-to-end tests; the database name must contain "test"), `MIGRATION_DATABASE_URL` (optional admin URL for `npm run db:migrate`), `MIGRATE_CONFIRM` (`yes` required to migrate when `APP_ENV=production`), `E2E_PORT` (end-to-end port, default 3200), `NODE_VERSION` (set on Render to `24`). Legacy front-end variables used only by the parked email/password client: `NEXT_PUBLIC_API_BASE_URL` and the `NEXT_PUBLIC_AUTH_*_PATH` overrides; they never hold secrets. Secrets are never `NEXT_PUBLIC_`.

## 9. Migration and deployment commands

```bash
nvm use                        # Node 24 (see .nvmrc)
npm ci
npm run dev                    # development server (WORKER_MODE=off by default)
npm run worker                 # standalone worker (needs DATABASE_URL)
npm run db:generate            # create a migration after editing src/server/db/schema/*
npm run db:migrate             # apply migrations to DATABASE_URL (MIGRATION_DATABASE_URL if set); never at app boot
npm run build && npm run start # production build and server
npm run verify:infra           # Aiven diagnostic (admin DATABASE_URL), owner-run
```

Procedure for a database change: branch, edit the schema, `npm run db:generate`, review the generated SQL, run `npm run test:db` against a throwaway test database, take a manual `pg_dump` of any shared database, apply with `npm run db:migrate`, deploy, smoke-test. Roll back with a **forward** migration; restore from the dump only for data loss. `APP_ENV=production` additionally requires `MIGRATE_CONFIRM=yes`.

## 10. Environments

`local` (local PostgreSQL, free, unlimited connections, where automated tests run; `docker-compose.yml` is provided but **untested**), `cloud-dev` (Render free + Aiven free, synthetic data only), `production` (**does not exist yet**; created only after DR-18, privacy and backup requirements are met and the owner approves paid plans).

## 11. What has and has not been tested

**Tested locally:** the whole application against local PostgreSQL 16 with a non-superuser owner and a 20-connection limit (database tests, worker behaviour, a real production server driven over HTTP), Google sign-in against a mocked Google, a simulation of Drizzle, pgvector and pg-boss under Aiven-like limits, Node 24 (24.22.x) and the production build.
**Unverified:** every real service in section 1, the free Render instance's memory and sleep behaviour with this app, R2 activation and uploads, Google's live discovery document and consent screen, any real AI provider, GitHub Actions, `docker-compose.yml`.
