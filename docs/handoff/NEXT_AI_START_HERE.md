# NEXT AI: START HERE

You are taking over **RecallMap**. This file tells you what it is, what exists, what to read, what is settled, what is blocked and how to work. **Do not treat this package as more authoritative than the repository itself.** Verify everything against the code (section 9) and correct documents that are wrong.

## 1. What RecallMap is

An adaptive learning and retention platform for **students generally** (school pupils, university and polytechnic learners, and independent learners; multi-curriculum, not country-specific, **not exam preparation**: DR-32). Learners turn their own materials into a concept map, study with a warm but honest AI companion, are assessed in small steps, and see progress built from **assessment evidence** (never time spent, XP or streaks). Central loop: **materials -> knowledge graph -> learning -> assessment -> evidence -> learner state -> progress -> recommendations -> retention.** Full explanation: `PROJECT_OVERVIEW.md`.

## 2. What has been built (honest summary)

- **Front end prototype** (Next.js 16, React 19, Tailwind 4): sign-in, onboarding, dashboard, library, knowledge map, gaps, history, progress, study sessions, preferences. All workspace screens run on **hardcoded demo data**.
- **Backend foundation (B1a):** validated configuration, structured redacting logging, error envelope, Drizzle schema and migrations, user-scoped repositories, session service, a vendor-neutral AI gateway with fakes (**not wired to any feature, no provider adapter**), an object-store interface with a fake (**no R2 adapter**), a pg-boss worker (embedded and standalone; only a test job), `GET /api/v1/health`.
- **Authentication and user management (B2):** Google OAuth (Arctic) with ID-token verification (`jose`), accounts, hashed sessions, profile, preferences, onboarding, session management, CSRF checks, route protection, security headers. **Tested only against a mocked Google; never run against real Google.**
- **Tests (2026-12-03):** 385 unit/component, 231 database, 200 real-server end-to-end checks, and 22 + 7 + 18 + 16 security mutation checks (earlier, B3, B4, B5), all passing (see `TESTING_AND_VERIFICATION.md`).
- **B3 first increment (2026-11-29):** curriculum outlines (versioned, immutable once published; generic, not exam-board based), subjects for school, tertiary and independent study, a persistent library, uploads and pasted text, a worker pipeline (TXT, Markdown, text-layer PDF, DOCX, PPTX) with honest statuses, and the Library and study screens connected to real data. Details: `CURRENT_PROJECT_STATE.md` section 7b, DR-32 to DR-34.
- **B5.5 (2026-12-05):** the architecture, specifications and handoffs for B6 to B9 and the shared kit are in `docs/architecture/b6-b9/` (start with `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md`); no phase beyond the kit is implemented yet. If you are implementing a phase, read your handoff file there first and follow it exactly.
- **B5 AI learning companion (2026-12-03):** conversations per subject answered from the learner's own passages and **confirmed** concepts, with verified quotes, honest "not found", a grounding gate, failed-reply retry and quote erasure on material deletion. **No AI model is connected:** the running engine is a local simulated companion, labelled as such; the real-model engine is built and tested with a fake provider but not wired (`docs/architecture/B5_COMPANION_DESIGN.md`, DR-39 to DR-41). The B4 Git history was not supplied (KI-55).
- **B4 knowledge graph (2026-11-29):** concepts, prerequisite and related connections, source-grounded evidence, review (accept, edit, reject, merge, restore), safe regeneration, a React Flow map with layered and free-form layouts, a sample subject. **Real learner material is never extracted** (the AI gate, DR-37): only synthetic sample material goes through a labelled rule-based test extractor until the owner approves a provider (DR-18). Design: `docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md`, DR-35 to DR-38, section 7c of `CURRENT_PROJECT_STATE.md`. **Later stages must read confirmed concepts only.**
- **Not built:** OCR and scanned-PDF or image reading, XLSX, embeddings, an R2 adapter, a real model behind the extraction gateway, tutor, assessments, evidence, learner-state engine, recommendations, retention, account deletion, legal pages, any live AI call.
- **Nothing is externally verified:** no real Google, Aiven, Render, R2 or AI provider has ever been used.

## 2b. Exact position at handoff (where work stopped) and how not to mix things up

**Position.** Branch `main`. B0, B1a and B2 are finished (locally verified). The newest commits are the handoff documentation on top of the B2 tip `b5c92c6`; the exact final hash is in `MANIFEST.txt` (inside the ZIP) and in the delivery message. GitHub `main` is still at `74856a1`: the B2 commits and the handoff commit are **not pushed**. **B3 was started on 2026-11-29: its first increment exists (see section 2).** The working tree was clean at handoff; nothing is half-done. Deliberately unfinished: the AI provider comparison (incomplete), DR-18, every external verification, active CI.

**What is authoritative.**
1. **The Git history** (from the bundle, or from GitHub `main` plus the bundle) is the source of truth for code and documents. The ZIP is the same tree without history (identical to `git archive` of that commit, plus `MANIFEST.txt`).
2. **The code wins over every document** (including this package). Run `node scripts/check-docs.mjs`; it proves names exist, not that prose is true.
3. **Dates:** trust `git log`, not dates typed inside older documents.

**How not to mix things up.**
- Use exactly one starting point: the single delivered **full-history bundle** (or the ZIP). Do **not** combine it with older ZIPs, the older `..._B2_commits.bundle`, the `..._CHECKPOINT_...` ZIP or the original pre-backend `RecallMap.zip` upload: they are older or partial snapshots of the same history.
- Confirm you are on the right state before editing: `git rev-parse HEAD` must equal the hash in the manifest; `git status` must be clean; `git log --oneline -n 3` must show the handoff commit on top of `b5c92c6`.
- Never unzip over an existing working copy that has uncommitted work. Work in a fresh clone or a clean folder.
- Work on `main` with small commits (the history is linear); do not rewrite or squash existing commits; do not force-push.
- Do not rebuild or "fix" B0 to B2 unless a real defect is found; do not restart the audit or the research that is already recorded in `docs/`.
- Do not add a second copy of anything that already exists (a second sign-in flow, a second config module, a second data layer): extend what is there.
- New documents go under `docs/`; update `docs/milestones/CURRENT_STATUS.md`, the decision register and `docs/engineering/DEFERRED_ENGINEERING.md` as you go. New decision ids continue after `DR-31`; new known-issue ids continue after the highest `KI-` in `docs/KNOWN_ISSUES.md`.
- Treat the owner's pending actions (section 7) as theirs: do not try to perform them (creating accounts, paying, pushing with a revoked token).

## 3. Reading order

1. `docs/handoff/NEXT_AI_START_HERE.md` (this file)
2. `docs/handoff/PROJECT_OVERVIEW.md`
3. `docs/handoff/PRODUCT_RULES_AND_NON_NEGOTIABLES.md` (**do not skip**)
4. `docs/handoff/CURRENT_PROJECT_STATE.md`
5. `docs/handoff/ARCHITECTURE_AND_TECHNICAL_DECISIONS.md`
6. `docs/handoff/INFRASTRUCTURE_AND_EXTERNAL_SERVICES.md`
7. `docs/handoff/TESTING_AND_VERIFICATION.md`
8. `docs/handoff/NEXT_PHASE_B3_IMPLEMENTATION_PLAN.md`
9. `docs/milestones/CURRENT_STATUS.md`, `docs/milestones/DECISION_REGISTER.md`, `docs/KNOWN_ISSUES.md`, `docs/engineering/DEFERRED_ENGINEERING.md`, `docs/security/SECURITY_STATUS.md`
10. As needed: `docs/architecture/` (system architecture, database schema, API documentation, AI and document pipeline, learner-state policy, security architecture, feasibility, research, AI provider comparison), `docs/deployment/` (free-tier plan, setup guide), `docs/compliance/`, `docs/testing/`.
11. Also read `AGENTS.md` (this Next.js version differs from what you may remember; consult `node_modules/next/dist/docs` before relying on memory).

Old root documents `HANDOFF.md` and `MILESTONE_STATUS.md` are history from the front-end era and carry correction notes; do not treat them as current.

## 4. Settled decisions (owner-approved; see the register for details)

Next.js API (thin) plus a separate worker option, extractable later (D1, D8); PostgreSQL + Drizzle + pgvector (D3, DR-03: Aiven free plan, pgvector owner-confirmed); pg-boss queue, no Redis (DR-21 embedded worker for development only); Zod validation (D9); Google OAuth only with Arctic + `jose` (DR-19); no email/password (DR-11); Node 24 LTS (DR-20); Cloudflare R2 free tier only with no payment method (DR-22); Render free tier (DR-05); Gemini Developer API for **synthetic-data development only** (DR-18); modular monolith, preserve the front end; graph and evidence separate; deterministic learner states; the five visible labels with revision stored separately; hybrid recommendations; owner-set delivery routine. Decisions DR-26 and DR-27 were made by the previous assistant inside B2 and are reversible by the owner.

## 5. Do NOT change without asking the owner

Anything in section 4; the product rules in `PRODUCT_RULES_AND_NON_NEGOTIABLES.md`; the audience (students generally, including school pupils; never narrowed to exam preparation); the learner-state thresholds (still **unapproved**, DR-04); who may use the secondary Gemini key and when (six gates); any spending; any new external service; the existing front-end design; the shape of approved API and schema documents (propose changes, do not silently drift). Do not ask the owner to reconfirm settled decisions; do ask before changing one.

## 5b. Development approach (binding owner decisions of 2026-11-18)

- **Lean, not cheap (DR-28):** build features and complete user flows first; keep the polished UI, the architecture and the security foundation; avoid overengineering and exhaustive verification; decide minor things yourself and flag only material decisions (architecture, security, cost, product, data integrity). Never fake functionality or hard-code results.
- **Lean testing:** a small high-value suite (auth, authorization and cross-user isolation, critical database operations, AI data boundaries, core learning logic, critical flows, security-sensitive features); lightweight tests elsewhere; per milestone typecheck, lint if fast, relevant tests, a build at checkpoints, a smoke test. Existing tests stay. Details: `TESTING_AND_VERIFICATION.md` section 11.
- **Security in two stages (DR-29):** keep every existing protection; test the security behaviour of each new feature; do **not** run huge suites or audits every milestone; a comprehensive hardening phase comes after functional delivery. Stop and fix critical vulnerabilities; flag major risks. Never call the app fully secure or production-ready.
- **B4 knowledge graph keeps full product quality (DR-30):** real concept and prerequisite graph, AI proposals never auto-accepted, full editing, cycle validation, **both** hierarchical and dynamic layouts, preserved context, saved preference, polished accessible UX, confirmed versus AI-suggested clearly distinguished. Lean applies only to the overhead around it.
- **Record every deferral** in `docs/engineering/DEFERRED_ENGINEERING.md`.
- **Why:** the owner is bootstrapping and has a SIWES defence coming. The reduction is temporary; the long-term standard stands.

## 6. Integrations that are unverified

Real Google sign-in (the owner's first live run is pending); Google's live discovery document (signing-key URL default not confirmed); Aiven (nothing created or contacted; migrations never applied there); Render (never deployed); Cloudflare R2 (never used; whether a card is required is unknown); any AI provider (no adapter, no live call; billing tier of the primary Gemini project unknown, DR-02); GitHub Actions (workflow not active); `docker-compose.yml` (never run); all browser, keyboard and accessibility behaviour. Never describe any of these as working because a mock or simulation passed.

## 7. What currently blocks development

- **Nothing blocks B3-core in code.** B3 is **authorized** (DR-31, owner message of 2026-11-18). It can be built against the local database and the in-memory object store while the items below are pending.
- The owner still has to: run the first live Google sign-in, create the Aiven database and apply migrations, decide the R2 question (no card), and provide a way to push (a new credential through a secure mechanism, or push the Git bundle personally). Until a push happens, the remote `main` is at `74856a1` and everything after it exists only in the bundle and ZIP.
- **DR-18 blocks any production AI use** and gates B3's embedding stage; the provider comparison is incomplete.
- Decisions that need an owner answer or a quick recommendation from you: DR-23 (extraction libraries), DR-07 (OCR), DR-06 (embeddings, gated), DR-09 (curriculum authoring), DR-12 (client data library). Under the lean approach, propose a sensible default and proceed unless it is a material decision.
- **No other B3 session exists** (owner confirmed 2026-11-29): the B3 work in this repository is the only B3 work.

## 8. Next milestone and what to do first

B3's first increment and B4 (the knowledge graph) are built (2026-11-29). **Next:** the owner's browser pass over Library and Map; the AI provider decision (DR-18), which is what lets real learner material be extracted; B5 (learning and assessment, reading confirmed concepts only); and the deferred items in `docs/engineering/DEFERRED_ENGINEERING.md` (rows 10, 19 to 26). A fresh session should do the following first:

1. Read the documents in the order above.
2. Inspect the repository (section 9) and run a quick verification (section 10): typecheck, lint, tests, `node scripts/check-docs.mjs`.
3. Send the owner a **short** report: what matches the documentation, what does not, real results, what you could not verify, and the one or two things you need.
4. **Then continue** with the open B3 items or B4 as the owner directs, in the lean approach, flagging only material decisions.

## 9. How to inspect the repository before editing anything

```bash
git status && git log --oneline --date=short --format='%h %ad %s' -n 30   # is the tree clean? what is the history?
git rev-parse HEAD; git ls-remote origin refs/heads/main                   # compare with the remote (read access needs no token)
cat package.json .nvmrc .env.example                                       # scripts, Node version, variables
sed -n 1,80p src/server/platform/config.ts                                 # every setting and its validation
cat src/server/db/schema/identity.ts && ls drizzle                         # real tables and migrations
find app -name page.tsx -o -name route.ts | sort                           # real routes
ls src/server/modules/* src/server/jobs src/server/providers/*             # real backend modules
ls tests tests/server tests/server/db                                      # real tests
node scripts/check-docs.mjs                                                # documents vs code consistency
```
Read the front end under `lib/recallmap` and `components/recallmap` before touching it. Compare what the documents claim with what you see. **If they disagree, the code is right; fix the document and tell the owner.** Dates inside older documents are unreliable; use `git log` dates.

## 10. How to run the project and tests

Use Node 24 (`nvm use`). `npm ci`. `npm run dev` runs with **no environment at all** (open demo workspace). To run authentication copy `.env.example` to `.env.local` and follow `docs/deployment/SETUP_GUIDE.md` section 5. Checks: `npm run typecheck`, `npm run lint`, `npm run check:cycles`, `npm test`, `npm run build`. Database tests and end-to-end tests need a **test PostgreSQL** whose database name contains "test" (it is emptied): `TEST_DATABASE_URL=... npm run test:db`, then `npm run build && TEST_DATABASE_URL=... npm run test:e2e`. Details and the latest results: `TESTING_AND_VERIFICATION.md`.

## 11. How to preserve existing functionality

Work in small, coherent stages. Run the full checks after each stage and fix failures before moving on. Do not refactor or restructure unrelated code; do not replace libraries without a justified reason; keep the front end's design and tokens; keep existing tests passing and add tests for new behaviour including cross-user attempts; after changing security-critical code, repeat the **mutation checks** (break the rule, confirm tests fail, restore). Keep demo data isolated from real data. Update documents in the same change.

## 12. How to commit, push, package and verify future changes

For every completed update: review the diff; run typecheck, lint, tests, database tests, build (and end-to-end when relevant); **scan for secrets** (tokens, keys, passwords, private keys, personal data); commit; push **only if valid repository write access exists** (never reuse revoked credentials, never ask for a token in chat, never force-push); build a fresh ZIP from `git archive HEAD` plus `MANIFEST.txt`; **verify** the archive (integrity test, file list against `git ls-files`, secret scan, identical to `git archive` apart from the manifest); the manifest must state tracked-file count, manifest file, total files, directory entries (include the root folder) and total entries; create and verify a Git bundle when pushing is impossible; update `docs/milestones/CURRENT_STATUS.md` and the decision register. Never say a push, test or ZIP succeeded unless you verified it in this session.

**Pitfalls the previous assistant hit (avoid them):**
- The sandbox can be **reset** (the working directory, Node and PostgreSQL vanished once). Package early; keep ZIP and bundle in the outputs folder.
- Shell tool runs `/bin/sh` (dash): use `bash script.sh` for `set -o pipefail`. With `pipefail`, `cmd | grep -q` can fail from SIGPIPE; read output into a variable first.
- A broken `&&` chain once followed by an unconditional `zip` produced an **empty ZIP**. Package with a fail-fast script that checks counts and key files **before** copying.
- Background processes (PostgreSQL, servers) do not survive between tool calls: start them in the same command; kill servers by process group.
- Dates drift: use `date` and `git log`, not assumed calendars.
- The first end-to-end runs were misleading because a stale server kept answering on the port.

## 13. Master prompt (give this to the next AI together with the ZIP)

```text
You are taking over an existing software project called RecallMap, an adaptive learning and
knowledge-retention platform for students generally (school pupils, university and polytechnic learners and independent learners; not exam preparation).
I am attaching the project ZIP (source plus documentation). It may be accompanied by a Git bundle.

PHASE 1: UNDERSTAND AND VERIFY (keep it short)
1. Unzip the project and read docs/handoff/NEXT_AI_START_HERE.md first, then follow its reading order
   (PROJECT_OVERVIEW, PRODUCT_RULES_AND_NON_NEGOTIABLES, CURRENT_PROJECT_STATE, ARCHITECTURE_AND_TECHNICAL_DECISIONS,
   INFRASTRUCTURE_AND_EXTERNAL_SERVICES, TESTING_AND_VERIFICATION, NEXT_PHASE_B3_IMPLEMENTATION_PLAN, then
   docs/milestones/CURRENT_STATUS.md, docs/milestones/DECISION_REGISTER.md, docs/KNOWN_ISSUES.md,
   docs/engineering/DEFERRED_ENGINEERING.md, docs/security/SECURITY_STATUS.md).
2. Inspect the ACTUAL repository (git history, package.json, configuration, schema and migrations, routes, modules, tests).
   The handoff documents are NOT more authoritative than the code. Where they disagree, the code wins: identify every
   discrepancy, fix the document, and tell me. node scripts/check-docs.mjs helps.
3. Verify the current state yourself with Node 24: typecheck, lint, the unit tests and the production build (database
   and end-to-end tests too if you can provide a test PostgreSQL whose database name contains "test"). Report real
   results only. Never claim a check passed unless you ran it.
4. Assume no external integration works. Google sign-in, Aiven, Render, Cloudflare R2 and every AI provider are
   UNVERIFIED unless a document shows a real run against the real service.
5. Send me a SHORT report: what matches, what does not, real results, what you could not verify, what you need from me.

PHASE 2: BUILD B3 (I have authorized it) IN THE LEAN APPROACH
6. Follow docs/handoff/NEXT_PHASE_B3_IMPLEMENTATION_PLAN.md section 0. Priorities: real product features, a complete working
   user flow, polished UX, the existing architecture, essential security and data integrity, maintainable code.
   This is NOT a cheap MVP and NOT permission to fake functionality or hard-code results. Make minor engineering decisions
   yourself; flag only material decisions (architecture, security, cost, product, data integrity). Do not overengineer.
7. Testing is lean: a small high-value suite (auth and sessions, authorization and cross-user isolation, critical database
   operations, AI data boundaries, core learning logic, critical flows, security-sensitive features); lightweight tests for
   ordinary UI and CRUD. Per milestone: typecheck, lint if fast, relevant tests, a build at checkpoints, a smoke test.
   Keep existing tests and protections. Do not run exhaustive security or mutation campaigns each milestone.
8. Security stays non-negotiable: keep authentication, sessions, authorization, ownership checks, data isolation, CSRF,
   validation, safe file handling and secret handling. Fix any critical vulnerability immediately; flag major risks.
   Comprehensive hardening is a later, separate phase (docs/security/SECURITY_STATUS.md). Never call the app
   fully secure or production-ready.
9. The knowledge graph (B4) is exempt from lean product quality: build it fully (real concept and prerequisite graph,
   AI proposals never auto-accepted, full editing, cycle validation, hierarchical AND dynamic layouts, preserved context,
   saved preference, polished accessible UX, confirmed vs AI-suggested clearly distinguished). Flag any trade-off that
   would hurt it.
10. Record every deferral or lighter-than-ideal implementation in docs/engineering/DEFERRED_ENGINEERING.md.
11. Always respect the product rules and settled decisions: graph and evidence separate; unassessed is never weak; progress
    from assessment evidence, not time; no XP, streaks or leaderboards; AI never overwrites deterministic learner states;
    demo data never confused with real records, no silent fallback to demo data; user data isolated on the server; do not
    redesign the front end; Gemini only for development with SYNTHETIC data (no real learner data to any AI provider).
12. Do not spend money: no paid upgrades, payment methods, subscriptions or resources that could incur charges without my
    explicit approval. Never ask me to paste a credential or token into chat; previously used GitHub tokens are revoked.
    Never force-push or rewrite history. If you cannot push, deliver a verified ZIP and Git bundle and say clearly that
    nothing was pushed.
13. Do not ask me to reconfirm settled decisions; ask before changing one.
14. For each completed stage: review, typecheck/lint/relevant tests, scan for secrets, commit, push only if valid access
    exists, build a fresh ZIP and Git bundle, verify them against the repository, include a manifest with accurate counts
    (tracked files, manifest, total files, directories, total entries), update docs/milestones/CURRENT_STATUS.md and the
    decision register. Keep documents truthful: label planned, implemented, tested, externally verified and unverified.
```
