# RecallMap B5.5 (revision r1): Architecture and Documentation for B6 to B9

> **Revision r1.** Start B7, B8 and B9 from this package (`RecallMap_2026-12-05_B5_5_r1_Architecture`), not from the first B5.5 package: r1 fixes the phase-seam typing (see `docs/architecture/b6-b9/B5_5_COMPLETION_REPORT.md` section 13). Replace `RecallMap_2026-12-05_B5_5_Architecture` by the r1 name in the commands below.

**This package contains no implementation of B6, B7, B8 or B9.** It contains the complete design of those four phases, the implementation-agent handoffs, the integration plan, and a tested **shared kit** (frozen contracts, ports, event outbox, policy store, phase seams, labelled mocks and fixtures) so that B7, B8 and B9 can be built in parallel by three agents while B6 is built, and merged by a later integration owner.

## Start here

| You are               | Read                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Anyone                | `docs/architecture/b6-b9/B5_5_COMPLETION_REPORT.md`, then `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md`                    |
| The B6 implementer    | `B6_IMPLEMENTATION_HANDOFF.md`, `B6_ASSESSMENT_ENGINE_SPEC.md`                                                                          |
| A B7, B8 or B9 agent  | `B7_IMPLEMENTATION_AGENT_HANDOFF.md` (or B8, B9) and the matching specification; **start from this package's commit, in your own copy** |
| The integration owner | `INTEGRATION_OWNER_HANDOFF.md`                                                                                                          |

All files are in `docs/architecture/b6-b9/`.

## What is in the kit (code, tested)

`src/contracts/learning/` frozen contracts v1.0.0 and the ownership registry; `src/server/ports/` five ports, `PortRegistry` (refuses mocks outside tests) and the real `ConfirmedGraphReader`; `src/server/events/` transactional outbox, dispatcher (ordered, retried, dead-lettered, leased, no cron needed, database time) and `PolicyStore`; `src/server/phases/` one empty wiring seam per phase; `src/testing/learning/` mocks and fixtures; migration `0005_learning_kit`; empty reserved schema files for each phase.

## Verification (2026-12-05, Node 24.23, PostgreSQL 16.15)

Typecheck, cycles (134 files) and `check:docs` pass; lint 0 errors and 1 warning (as before); **424** unit and component tests (30 files); **249** database tests (12 files); **200** real-server end-to-end checks on the production build (the composition refactor regressed nothing); 39 of the unit tests are the structural and documentation-consistency tests of the kit. Not verified: any phase behaviour (none exists), a real browser, a real AI model.

## Restore and run

```powershell
Expand-Archive .\RecallMap_2026-12-05_B5_5_Architecture.zip -DestinationPath .
cd .\RecallMap
npm ci
$env:TEST_DATABASE_URL = "postgres://user:pw@localhost:5432/recallmap_test"
npm run validate; npm run test:db
```

`npm run check:docs` needs a Git checkout: run it in a clone of the bundle. From the bundle: `git clone RecallMap_2026-12-05_B5_5_Architecture.bundle`. The app itself needs `.env.local` (copy `.env.example`; never commit it).

## History

The Git history starts at the reconstructed B4 baseline (KI-55); B5 is 7 commits on it (baseline commit `6ff719e` is the B5 delivery); B5.5 is the commits after `6ff719e`. A patch series from `6ff719e` is delivered.

## Open product decisions

PD-1 to PD-8 (DR-44), each marked **BLOCKED — PRODUCT DECISION REQUIRED** with options and an implemented default. No AI provider is approved (); none is used.
