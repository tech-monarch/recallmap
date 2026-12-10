# RecallMap integrated application: start here

One application, built from the B5.5 r1 architecture baseline (`c53fb40`) plus B6 Assessment, B7 Learner Intelligence, B9 Retention, B8 Recommendations and the landing page, merged in that order on branch `integrated-application` with every phase's history preserved.

**Read first:** `VERIFICATION_REPORT.md`. The integration is source-complete but **only partly verified**: the integration environment had no registry access, no PostgreSQL and no Next.js. The real build, typecheck, lint, vitest, database tests, E2E and browser verification have **not** been run.

| Document | What it is |
|---|---|
| `INPUT_INVENTORY_AND_AUDIT.md` | What was received, checksums, commits, ancestry, overlaps (done before any merge) |
| `INTEGRATION_REPORT.md` | Merge log, conflicts and resolutions, defects found, central edits, landing reconciliation |
| `VERIFICATION_REPORT.md` | Exactly what passed, what was substituted, what is unverified |
| `PRODUCT_DECISIONS.md` | Draft policies and unapproved decisions (PD-1 to PD-8, DR-18) and the integration owner's assumptions |
| `OWNER_VERIFICATION_RUNBOOK.md` and `scripts/integration-verify.sh` | How to close the gaps, with expected first failures |
| `../landing/CLAIMS_REGISTER.md` | What the public page claims and the evidence for each claim (v2) |
| `../handoff/CURRENT_PROJECT_STATE.md` | Project state, sections 7f to 7i cover B6 to B9 |
| `../engineering/DEFERRED_ENGINEERING.md`, `../KNOWN_ISSUES.md` | Deferrals (`INT-*`) and issues (`KI-INT-*`) |
| `screenshots/` | Static-preview screenshots of the landing page (not the Next.js app) |

Core loop (unchanged): Materials → Knowledge Graph → Learning → Assessment → Evidence → Learner State → Progress → Recommendations → Retention. Evidence is observation, learner state is interpretation, recommendations are advice, retention is time. **No AI model is connected anywhere.**
