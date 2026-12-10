# RecallMap: Environment Setup

Last updated 2026-11-04. **Current state:** `.env.example` holds frontend variables plus pre-directive placeholders. The variables below marked Planned do not exist in code yet. Never put real secrets in documentation, commits, or ZIPs.

## Today (frontend prototype)
```bash
npm ci
npm run dev          # http://localhost:3000
npx tsc --noEmit
npx vitest run       # 116 tests passed on 2026-11-04
npx eslint
npm run build
```
`npm run lint` works (ESLint 9) and `npm run build` needs no external network access (fonts are self-hosted). `.env.example` is now tracked in Git; it still lists the old pre-directive variables and will be rewritten in B1 to match the table below.

**Free-tier environments, per-environment values, Aiven/Render/R2 steps and the Aiven acceptance test:** `docs/deployment/SETUP_GUIDE.md` and `docs/deployment/FREE_TIER_INFRASTRUCTURE.md`. Variables implemented in B1a (see `.env.example`; validated at startup by `src/server/platform/config.ts`): `APP_ENV`, `WORKER_MODE` (`embedded|standalone|off`), `DATABASE_POOLED_URL`, `DB_POOL_MAX_API`, `DB_POOL_MAX_WORKER`, `PGBOSS_POOL_MAX`, `AI_DATA_MODE` (`synthetic` default), `AI_REAL_DATA_APPROVAL_REF`, `DEV_MAX_UPLOAD_MB`, `DEV_MAX_PAGES`, `WORKER_CONSUMERS`, `WORKER_SHUTDOWN_TIMEOUT_MS`, `DB_CONNECTION_BUDGET`, `TEST_DATABASE_URL`, `MIGRATION_DATABASE_URL`, `SESSION_ABSOLUTE_TTL_HOURS`, `SESSION_IDLE_TTL_HOURS`. **Node 24 LTS is the project runtime (DR-20 approved)**, pinned in `.nvmrc` and `package.json` `engines` (`>=24.0.0 <25`); Render supports it (see `docs/architecture/TECH_RESEARCH.md`).

## Planned variables (validated by Zod at startup)

| Variable | Purpose | Notes |
|---|---|---|
| `DATABASE_URL` | Aiven PostgreSQL connection | TLS required; pool sizes `DB_POOL_MAX_API`, `DB_POOL_MAX_WORKER` |
| `SESSION_SECRET` | server-side secret for cookie/CSRF material | long random value per environment |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` | Google sign-in | exact redirect URI registered per environment |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_UPLOADS`, `R2_BUCKET_BACKUPS` | private object storage | separate least-privilege tokens per bucket |
| `GEMINI_API_KEY_PRIMARY` | owner's Gemini key | server only |
| `GEMINI_API_KEY_SECONDARY` | third party's key | unset until gates G1-G6 pass |
| `GEMINI_PRIMARY_ENABLED` / `GEMINI_SECONDARY_ENABLED` | independent switches | secondary default `false` |
| `GEMINI_MODEL` | Gemini model id | default `gemini-2.5-flash`; check Google AI Studio for current names |
| `AI_LEARNER_CONTENT_ENABLED` | allow tutor/grading/personalization in production | default `false` until DR-02 resolved |
| `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL` | model names | verify current names at B1 |
| `QUEUE_CONCURRENCY_*`, `AI_BUDGET_*`, `RATE_LIMIT_*` | limits | see roadmap B1 |
| `BACKUP_ENCRYPTION_KEY_ID` | reference to the backup encryption key | key itself stored outside the backups |

Safe example formats (placeholders, not values): `DATABASE_URL=postgres://USER:PASSWORD@HOST:PORT/DB?sslmode=require`, `GEMINI_API_KEY_PRIMARY=<set in the host secret store>`.

Frontend-visible variables must start with `NEXT_PUBLIC_` and must **never** hold secrets. Keys and database credentials are server/worker only.

## GitHub access for the assistant
A fine-grained, repository-scoped token provided through a secure session mechanism. Never paste it in chat or commit it. Tokens expire (this one: 30 days); the assistant should warn before expiry.

## B2 variables (Google sign-in and sessions; implemented 2026-11-08)

| Variable | Default | Meaning |
|---|---|---|
| `APP_ORIGIN` | none | Public origin of the app (no path). Redirects are built from it, never from the request Host. `https` turns on `Secure` and `__Host-` cookies. Required with Google sign-in; must be https when `APP_ENV=production` |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | none | Google OAuth client. All-or-nothing: if either is set, `APP_ORIGIN`, `SESSION_SECRET` and `DATABASE_URL` are required too. Without them the app runs with sign-in off |
| `GOOGLE_OAUTH_REDIRECT_URI` | `<APP_ORIGIN>/api/v1/auth/google/callback` | Must be on `APP_ORIGIN`; must match the URI registered in Google Cloud |
| `GOOGLE_JWKS_URI` | `https://www.googleapis.com/oauth2/v3/certs` | Where Google's ID-token signing keys are fetched (https only) |
| `PROTECT_APP_ROUTES` | `true` | With sign-in on: `/dashboard/*` and `/onboarding` need a session. `false` keeps a public demo |
| `SESSION_ROTATE_AFTER_HOURS` | 12 | A session older than this gets a fresh token on the next API request (absolute expiry unchanged) |
| `OAUTH_STATE_TTL_MINUTES` | 10 | How long a started sign-in stays valid |
| `AUTH_RATE_LIMIT_PER_MINUTE` | 30 | Per client per route, in memory (per process) |
| `SESSION_SECRET` | none | At least 32 random characters. Seals the PKCE verifier at rest and keys the IP hash |
| `SESSION_ABSOLUTE_TTL_HOURS` / `SESSION_IDLE_TTL_HOURS` | 336 / 168 | Hard session limit and inactivity limit |

Setup steps and the first live sign-in checklist: `docs/deployment/SETUP_GUIDE.md` section 5.
