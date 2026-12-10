# Owner Verification Runbook

Purpose: close the verification gaps listed in `VERIFICATION_REPORT.md`. The integration was built in an environment with no registry access, no PostgreSQL and no Next.js. **Nothing in this runbook has been executed yet.**

## 1. Prerequisites

Node 24, npm registry access, a local PostgreSQL 16 with an empty database whose name contains `test`, and a Git checkout (clone the bundle; `check:docs` needs `.git`). No paid service, no API key and no AI provider is needed or used.

```
git clone RecallMap_..._Integrated_Application_r1.bundle RecallMap && cd RecallMap && git checkout integrated-application
cp .env.example .env.local        # never commit it; sign-in can stay unconfigured for the tests
TEST_DATABASE_URL=postgres://user:pw@localhost:5432/recallmap_test bash scripts/integration-verify.sh
```

The script runs every step, keeps going after a failure, and prints a PASS/FAIL summary and `integration-verify.log`. Steps: `npm ci`, typecheck, lint, unit and component tests, cycles, docs, database tests, a drizzle drift probe, production build, real-server E2E.

## 2. Expected first failures, and what each means

| Symptom | Likely cause | Action |
|---|---|---|
| `drizzle-kit` proposes a migration | The 0007 snapshot lacks B6's tables and 0008 and 0009 have no snapshots (INT-1). `drizzle-kit generate` compares against the latest snapshot | **Do not keep a generated migration that re-creates existing tables.** Regenerate the snapshots (see section 3) and confirm "no schema changes" |
| A B8 or B9 DB test fails | Their migrations and 48 DB tests were never executed by anyone | Fix the SQL so the schema file is the truth (integration handoff section 12), not the reverse |
| `evidence-reader-b7-conformance` fails to seed | The role cannot `set session_replication_role` | Use a superuser role for the test database, or rewrite seeding with the `chain()` approach in `tests/server/assessment/b6-stack.ts` |
| `integration-learning-cycle` fails on an assertion | Written blind: possibly a response field name or the number of sittings the draft policy needs | Adjust to the real response shape; the assertions deliberately avoid draft thresholds |
| `tests/landing-page.test.tsx` fails | Never executed: `next/link` under jsdom or a missing jest-dom matcher registration | Fix the test, not the page, unless the page is wrong |
| `npm run lint` shows more than 1 warning | New files from the integration or Phase A | Fix; the baseline is 0 errors and 1 warning |
| `check:docs` fails | A route, table or migration was added without being documented | Add it to `docs/handoff/CURRENT_PROJECT_STATE.md` |

## 3. Regenerating drizzle snapshots (INT-1), only if the drift probe reports changes

Applying the migrations is unaffected (the runtime reads `_journal.json` and the SQL files only). To bring snapshots in line: on a scratch clone, run `drizzle-kit generate` against the finished schema, keep only the regenerated `meta/*_snapshot.json` files and discard the generated `.sql`, make the snapshot chain linear (`prevId` of each equals the previous `id`), then run `drizzle-kit generate` again and confirm it prints no changes.

## 4. Then the browser pass

`npm run build && npm start` (or `npm run dev`), signed in with the test setup. Check at desktop, tablet and mobile widths: `/` (landing), `/auth/login`, `/dashboard`, `/dashboard/practice` (runner and results), `/dashboard/progress`, `/dashboard/gaps`, `/dashboard/history`, `/dashboard/recommendations`, `/dashboard/review`. Look at the console for errors and hydration warnings, overflow, and keyboard focus. Compare the landing page with `docs/landing/screenshots/` and `docs/integration/screenshots/` (static-preview references).

## 5. Then update the product claims

For each landing capability observed working end to end, move its label from "Built · in testing" to "In the app today" in `components/landing/content.ts`, update `docs/landing/CLAIMS_REGISTER.md`, and record the real results in `VERIFICATION_REPORT.md`. Leave "AI-assisted explanations" as "In development": no provider is approved.

## 6. Recovery

The ZIP is a complete source snapshot (no `.git`); the bundle is the full history (`git clone`, then `git checkout integrated-application`); the patch series applies to a clone of the original baseline (`git clone RecallMap_2026-12-05_B5_5_r1_Architecture.bundle; git checkout -b restored c53fb40; git am RecallMap_..._patches.mbox`) and reproduces the integrated tree (commit hashes differ after `git am`; the tree hash is the proof). Earlier recovery points are in `integration_recovery/`. The original phase packages are kept untouched.
