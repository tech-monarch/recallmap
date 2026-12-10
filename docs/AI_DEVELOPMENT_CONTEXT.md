# RecallMap: AI Development Context (handover for a new Claude session)

Last updated 2026-11-04. Do not trust this file over the code: verify against the repository first.

## Start-of-session checklist
1. Read `PROJECT_CONTEXT.md`, `docs/milestones/CURRENT_STATUS.md`, `docs/milestones/DEVELOPMENT_ROADMAP.md`, `docs/milestones/DECISION_REGISTER.md`.
2. `git status`, `git log --oneline -n 10`; inspect the files the next task touches.
3. Confirm what is actually done; do not assume a planned task was completed.

## Facts
- Repository: `github.com/tech-monarch/recallmap` (public), default branch `main`. Pushing needs a fine-grained, repo-scoped token supplied through a secure session mechanism. **Never ask for it in chat, never print or commit it.** If the owner pastes one into chat, treat it as exposed and ask them to revoke it.
- Stack today: Next.js 16.4.5, React 19.2.8, TypeScript, Tailwind 4, shadcn/base-ui, ESLint 9.39.5, Vitest (116 tests). No backend. Commands that pass: `npx tsc --noEmit`, `npx vitest run`, `npx eslint`, `npx next build`. Dependencies: `zod` is installed but not yet used; `@google/genai` was removed and is re-added in B1.
- Frontend map: `app/` routes; `components/recallmap/*` views; `lib/recallmap/*` domain types and pure helpers (`types.ts`, `progress.ts`, `history.ts`, `knowledge.ts`, `demo-*.ts`); `lib/auth/api.ts` auth client for a non-existent backend; `tests/` Vitest.
- Known frontend traps: map positions are hardcoded per demo concept id (`DEMO_MAP_LAYOUT`); `knowledge.ts` reads demo constants directly while Progress/History use `LearnerData` + `isDemo`; the Drawer has no focus trap; `reset-password/page.tsx` uses legacy hardcoded colours. Fonts are self-hosted in `app/fonts/`. `shadcn` is a devDependency imported by `app/globals.css`; do not remove it. `cn` is the official shadcn-ui helper package.

## Infrastructure facts (2026-11-05)
Phase 0: Aiven free (1 GB, 20 connections, no pooling, may power off), Render free (sleeps after 15 min, no free worker), R2 free allowance. Never create a pool per request; budget connections; worker modes via `WORKER_MODE`. Synthetic data only; `AI_DATA_MODE` guard. No paid service or provisioning without explicit owner approval. Spike and scripts: `docs/testing/INFRA_COMPATIBILITY_SPIKE.md`.

## B1a code map and rules (2026-11-07)
Read `docs/architecture/SYSTEM_ARCHITECTURE.md` section 10 first. Rules enforced by lint and tests: server code must not import React, Next.js or frontend modules; modules do not import each other's repositories; every user-owned repository function takes a `UserContext` and filters by it (never add an unscoped read or write of user data); handlers honour `job.signal` and are idempotent; the AI gateway is the only AI entry point; synthetic mode refuses learner-derived prompts. Commands: `npm run validate`, `npm run test:db` (needs `TEST_DATABASE_URL` with "test" in the database name), `npm run verify:infra` (owner, against Aiven). Runtime: **Node 24** (the audit sandbox default is Node 22; install `node@24` under a temp prefix and put it first on PATH for verification). Gotchas found: `process.exit` is held during embedded drain only after a shutdown signal; pg-boss v12 `stop()` has no `wait` option and `PgBoss` is a named export; `singletonKey` deduplicates only on `exclusive`/`short`/`stately` queues; config treats empty env values as unset. The provider comparison is unfinished: do not claim any provider is compliant.

## B2 notes (2026-11-08)
Auth code lives in `src/server/modules/auth` and `src/server/http`; routes are thin files under `app/api/v1` calling `getAuthRuntime().handlers.*` (composition root). Rules: identity only from the session cookie on the server; page guards use `identify` (**never rotate** in server components); state-changing endpoints need the Origin and `x-recallmap-client` check; never link accounts by email; redirects use `APP_ORIGIN`. Tests: `npm test`, `npm run test:db` (needs a test database), `npm run test:e2e` (needs a production build and a test database; it empties tables, so the helper refuses names without "test"). The sandbox's PostgreSQL stops between tool calls: start it in the same command that uses it. Google has never been called for real: do not claim live sign-in works.

## Approved decisions to respect
See `PROJECT_CONTEXT.md` principles and `docs/architecture/SYSTEM_ARCHITECTURE.md` section 1. Do not silently change them. Unapproved: learner-state thresholds, hosting, embedding model, OCR approach, graph layout libraries (see the decision register).

## Rules of engagement
- Planning stage: no backend code, migrations, auth implementation, or frontend rewrites before the owner approves the blueprint.
- Never claim a test passed, a push happened, or a ZIP exists unless verified in this session.
- Gemini: keys are server-only; primary first; secondary only for eligible tasks and transient errors, and only after gates G1-G6; never log key material.
- After every completed update: check, review for secrets, commit, push (if credential exists), create and verify a ZIP (exclude `node_modules`, `.next`, `.git`, `.env*` except `.env.example`, caches, nested ZIPs), record commit and ZIP in `CURRENT_STATUS.md`.
- Docs must say Planned/Proposed/Implemented truthfully; no invented endpoints, tables, or results.
