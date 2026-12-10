# Verification Report (integration)

Date 2026-12-08. Environment: **no registry access, Node 22.23.5 (the project targets Node 24), no PostgreSQL, no Next.js, no vitest, no drizzle, no jsdom.** Available: Git, Python, Chromium and Playwright, TypeScript 6.0.3 (without `@types/react` or `next`), `zod` 3.25.76 (which ships the Zod 4 API under `zod/v4`), `tsx`, Tailwind 4.3.3 (compile API only).

## 0. Headline

**The integrated application has NOT been built, typechecked, linted, migrated onto PostgreSQL, run, or tested with the project's own test runner.** Do not treat this delivery as having passed `npm run validate`, `test:db`, `test:e2e` or `npm run build`. What was verified is listed in sections 2 and 3; everything else is in section 5. Close the gaps with `docs/integration/OWNER_VERIFICATION_RUNBOOK.md` (one script, `scripts/integration-verify.sh`).

## 1. Results by check (as requested in the assignment)

| Check | Result | Status |
|---|---|---|
| Dependency installation (`npm ci`) | not possible, registry unreachable (HTTP 000) | **UNVERIFIED** |
| TypeScript typecheck | not run. Substitute: all 494 `.ts`/`.tsx` files **parse** with the TypeScript compiler with **0 syntax errors**, and all **1,763** relative and `@/` imports resolve to real files (0 unresolved). This does **not** check types | **UNVERIFIED** (syntax and import resolution only: PASS) |
| Lint | not run | **UNVERIFIED** |
| Unit tests (project runner) | not run. Substitute: 29 of 60 `*.test.ts` files executed under a **stand-in runner, not vitest**: **356 tests passed, 0 failed, 0 unsupported** (B6 45, B7 12, B8 66, B9 45, learning-kit 19, baseline 169). 31 files could not run (they import `drizzle-orm`, a database or other unavailable modules). The `*.test.tsx` component tests (including `tests/landing-page.test.tsx` and B9's 13) could not run at all (no jsdom, no React Testing Library) | **PARTIAL** (pure-logic layer only) |
| Component tests | not run | **UNVERIFIED** |
| Database tests (`test:db`) | not run, no PostgreSQL. The two new integration DB tests are **written, never executed**; B8's 15 and B9's 33 DB tests were never executed by anyone | **UNVERIFIED** |
| Migrations applied to PostgreSQL | not possible. Substitute (static): 4 new migrations create exactly 16 tables = the 16 the ownership registry assigns; **no** DROP, TRUNCATE, DELETE or destructive ALTER; column **names** in each `CREATE TABLE` agree with the Drizzle schema for all 16 tables (types and constraints not compared); journal `idx` 0 to 9 and `when` strictly increasing | **UNVERIFIED** (static checks PASS) |
| `drizzle-kit generate` (drift) | not run | **UNVERIFIED**, and likely to report differences (section 5, item 3) |
| `check:cycles` | **PASS**, no import cycles in 192 files (`src/` and `worker/` only; the baseline was 134) | **PASSED** |
| `check:docs` | **PASS**, all checks (after adding the B8 and B9 sections that B8 and B9 never wrote) | **PASSED** |
| Production build | not possible | **UNVERIFIED** |
| Real-server E2E | not possible. A new integration section was added to `scripts/e2e-server.sh` (`bash -n` syntax OK), **not executed** | **UNVERIFIED** |
| Mutation checks | the phases' own scripts were not re-run (they need the vitest/DB stack). Prior results are the phases' own claims: B8 17 of 17 caught, B9 5 caught, others per their reports | **UNVERIFIED** here |
| Real-provider conformance (B7 suite vs B6 real reader) | test written (`evidence-reader-b7-conformance.test.ts`), **not executed**. B6's own mock-versus-real conformance is a different suite and was likewise not run here | **UNVERIFIED** |
| Cross-learner isolation | covered in the new DB test and E2E section (404 on every endpoint); **not executed**. Per-phase isolation tests exist and were not run here | **UNVERIFIED** |
| Browser verification of the real application | not possible (Next.js cannot run) | **UNVERIFIED** |
| Landing page in a browser | **static preview only**, rebuilt from the integrated source: 1440, 820, 390, 1024 and 320 px, light and dark: no horizontal overflow, no console or hydration errors, 19 links all valid, mobile menu and skip link work, WCAG AA contrast 0 failures (light and dark). Screenshots in `docs/integration/screenshots/`. This is **not** the Next.js app | **PARTIAL** (static preview) |
| Package verification | see `RecallMap_..._PACKAGE_VERIFICATION.txt` next to the packages | see that file |

## 2. What the stand-in runner is and is not

`vitest-standin.js` implements `describe`, `it` (+ `skip`, `skipIf`, `each`), hooks and the matchers these tests use. It **fails loudly on any unsupported matcher** (reported as "unsupported", never as a pass); the final run had **0 unsupported**. It maps `zod` to `zod/v4` of version 3.25.76, not the project's pinned Zod. It cannot run database, React, or Next-dependent tests. It is evidence that the **pure rule engines** (B6 grading, validation, generation; B7 conformance and structure; B8 rules R0 to R5, ranking, explanations; B9 ladder and outcomes; the kit's documentation and structure tests; baseline pure modules) behave as their tests specify **when merged together**. It is not evidence that anything touching PostgreSQL, HTTP or React works. B8's 66 and B9's 45 match the numbers those agents reported, re-executed from the integrated tree.

## 3. Defects found by this integration that no individual phase could see

1. B8 and B9 hand-written migration timestamps would have caused migrations 0008 and 0009 to be **skipped on any database that had already applied 0006 or 0007**.
2. B8 and B9 never documented themselves in `CURRENT_PROJECT_STATE.md` (`check:docs` failed with 12 routes, 5 tables and 2 migrations missing).
3. The dashboard would have shown contradictory zeros beside real widgets for signed-in learners.
4. B8 had no page and B9's `GET /subjects/{id}/review` was not wired to the existing route file.
5. B7's conformance suite had never been run against B6's real reader; no test connected them.
6. A union merge split a Markdown table; found by a continuity check.

## 4. What each substitute cannot show

Syntax and import resolution cannot find type errors, missing exports, wrong prop types or runtime errors. The column-name comparison cannot find wrong types, nullability, defaults, constraints or indexes (and these were hand-written for B8 and B9). The stand-in suites cannot find any problem that appears only with a database, HTTP, React, Next.js or concurrency. The static landing preview cannot show `next/link` behaviour, the root layout, `proxy.ts`, or Next's metadata output.

## 5. Not verified, in the order to attempt them

1. `npm ci` (Node 24), then `npm run typecheck` and `npm run lint` (baseline: 0 errors, 1 warning).
2. `npm test`: expect to fix small things in the unexecuted tests (the landing test and B9's component tests).
3. A fresh PostgreSQL 16: apply all migrations (`npm run test:db` does), then `npx drizzle-kit generate`. **Expect a proposed migration**: the 0007 snapshot lacks B6's tables and 0008/0009 have no snapshots (INT-1). Do not accept a generated migration that re-creates existing tables; regenerate the snapshots instead.
4. `npm run test:db`, in particular B8's 15 and B9's 33 DB tests, the new conformance test (needs a role allowed to `set session_replication_role`) and the new learning-cycle test.
5. `npm run build`, then `npm run test:e2e` (the new section is at the end, before the AI-gate checks).
6. The real application in a browser (desktop, tablet, mobile): landing, sign-in, dashboard, Practice (runner and results), Progress, Gaps, History, Next Steps, Review.
7. Then, and only then, move landing labels from "Built · in testing" to "In the app today" for what is observed working, and re-record the real numbers here.

## 6. Test counts to expect (for comparison once the suites run)

Phase-reported baselines on the project's real stack: baseline 426 unit and 249 DB; B6 493 and 311; B7 500 and 307. No integrated total can be stated because B8 and B9 never ran on that stack.
