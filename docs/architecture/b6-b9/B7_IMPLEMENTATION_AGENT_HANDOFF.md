# B7 Implementation Agent Handoff: B7 Learner Intelligence Engine

You are an independent AI coding agent. You will implement **B7** while two other agents implement the other phases in parallel and while B6 is being built by the architect. You have no access to those conversations. This document and the files it names are everything you need. Follow it exactly.

## 1. Project understanding

**RecallMap** is a general adaptive learning, understanding and knowledge-retention platform for secondary-school learners, university and polytechnic students, independent learners and professionals. It is not exam-prep only, and it is not Page.AI. Its cycle is: Materials, Knowledge graph, Learning, Assessment, Evidence, Learner state, Progress, Recommendations, Retention.

**Product rules that bind you:** concepts and relationships are separate from learner evidence; progress rests on assessment evidence, never on time, XP, streaks or activity counts; **not assessed is never a weakness**; AI never overwrites a deterministic state; confirmed concepts are distinct from proposed ones; recommendations are explainable; the companion is warm and honest; the platform separates established evidence from inference. Google OAuth only. No secrets, no `.env`, no real learner data in anything you deliver. **No AI provider is approved** (DR-18): do not activate Gemini or any provider, do not add API keys, do not send learner material anywhere. Mock AI is labelled and isolated. No paid infrastructure, no new services, no Redis, no microservices.

**Already built (the B5.5 baseline, which is your starting commit):**
- **B1 to B3:** Google sign-in and sessions, users and preferences; curriculum templates; subjects; the document library (uploads, pasted notes, processing into sections and chunks).
- **B4 knowledge graph:** `concepts`, `concept_edges` (`prerequisite` edges mean *from is a prerequisite of to*; `related`), `concept_aliases`, `graph_evidence` (verified source sentences), review states `proposed`, `confirmed`, `rejected`; merging (`merged_into_id`), learner edits, hard deletes.
- **B5 companion:** conversations, retrieval, grounded answers, the simulated companion (no AI model), the gateway engine (built, not wired), quote erasure on material deletion.
- **B5.5 shared kit (you must use it and must not edit it):** `src/contracts/learning/` (frozen contracts v1.0.0), `src/server/ports/` (ports, `PortRegistry`, real `ConfirmedGraphReader`), `src/server/events/` (transactional outbox, dispatcher, `PolicyStore`), `src/server/phases/bN.ts` (your wiring seam), `src/testing/learning/` (mocks and fixtures), reserved empty schema files, the reserved migration number.

**Read before you write any code, in this order:** (1) `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md`; (2) your specification; (3) `docs/architecture/LEARNER_STATE_POLICY.md`; (4) `docs/architecture/B5_COMPANION_DESIGN.md` (the pattern for grounding, the AI gate and material deletion); (5) `src/contracts/learning/*.ts`; (6) `src/server/ports/ports.ts`; (7) `src/server/events/learning-events.ts`; (8) `src/testing/learning/*.ts` and `tests/learning-kit/kit.test.ts`; (9) `src/server/phases/b7.ts` (your seam, empty); (10) the B5 companion module, handlers and tests as the model for your own (`src/server/modules/companion/`, `src/server/http/companion-handlers.ts`, `tests/server/db/companion.test.ts`, `tests/server/helpers/stack.ts`). The existing code is the source of truth; if a document contradicts the code, follow the code and report the contradiction in your delivery notes.

**Do not rewrite** B1 to B5, the kit, the AI gateway, authentication, the job queue, the design language, or another phase's files. Reuse, do not duplicate.

## 2. Exact implementation assignment

Specification to read and follow: `docs/architecture/b6-b9/B7_LEARNER_INTELLIGENCE_SPEC.md`. Branch name: `b7-learner-intelligence`. Migration reserved for you: `0007_learner_intelligence`.

Build **exactly** what `B7_LEARNER_INTELLIGENCE_SPEC.md` describes: the pure derivation engine with replay semantics and the draft v1 policy; explanations; observed misconception patterns; the three tables and one migration; the engine with recompute, reconcile and policy recompute; the `LearnerStateReader` provider (total over confirmed concepts); the event consumer for `evidence.recorded` and `evidence.exclusion_changed`; the five endpoints; the real-data Progress, Gaps and History screens for signed-in learners (the signed-out demo stays untouched); the dashboard `ProgressWidget` component.

**Do not build:** assessments, questions, grading, evidence writing (B6); recommendations (B8); schedules and due dates (B9); score decay over time; AI inference; any mastery percentage.

**Interfaces you consume:** `EvidenceReader` (B6), `RevisionStatusReader` (B9, optional, for the label), `ConfirmedGraphReader`. **Interfaces you own:** `LearnerStateReader`, the `learner_state.changed` event, the state contracts in `src/contracts/learning/learner-state.ts` (frozen), your API contracts.

## 3. Dependencies, mocks and files

You depend on **B6** (evidence) and, optionally, **B9** (revision status). Neither exists while you work. Use `MockEvidenceProvider` (feed it `policyScenarios()` and `EvidenceBuilder` output) and `MockRevisionStatusProvider`; for database tests use the real graph adapter and put the mock in a `createMockPortRegistry`. Your engine takes an `EvidenceReader`, so no B6 table is needed. Stay compatible with `assessmentEvidenceSchema` exactly: that is what B6 will emit.

**Files and modules you will create or edit** (and only these): `src/server/modules/learner-intelligence/`, `src/server/http/learner-state-handlers.ts`, `src/contracts/learner-intelligence.ts`, `src/server/db/schema/learner-intelligence.ts`, `src/server/phases/b7.ts`, `components/recallmap/progress/`, `components/recallmap/ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx`, `lib/recallmap/learner-state-api.ts`, the route directories `app/api/v1/subjects/[id]/learner-state/` and `app/api/v1/concepts/[id]/learner-state/`, and your tests.

## 4. Development instructions

**Isolation (mandatory).** You work in your **own copy of the repository**. Create it from the baseline commit and never share a working directory with another agent:
```
git clone <baseline-bundle> recallmap-b7      # or: git worktree add ../recallmap-b7 -b b7-learner-intelligence <baseline commit>
cd recallmap-b7 && git checkout -b b7-learner-intelligence
```
Never push to GitHub, never force-push, never rewrite history, never use credentials. Commit locally, in small commits with clear messages.

**Environment.** Node 24 (the project requires it), PostgreSQL 16 for the database tests. `npm ci`; `export TEST_DATABASE_URL=postgres://user:pw@localhost:5432/<a database whose name contains "test">`; checks: `npm run typecheck`, `npm run lint` (the baseline has exactly one warning), `npm run check:cycles`, `npx vitest run`, `npm run test:db`; the real-server script `scripts/e2e-server.sh` needs a production build. Run the baseline suites **before** you change anything and record the numbers; they must still pass at the end.

**Increment loop.** Inspect, implement one slice, test it (a failing test first where practical), run the whole suite, commit. Order is in your specification, section 19. After each stable slice, create a **recovery snapshot** (a ZIP of `git archive HEAD` plus a `git bundle`, named with the slice, never overwriting an earlier one). Snapshot before the migration.

**Rules of the road.**
- You edit only the paths your phase owns (section 3 below). Every other path, in particular `src/contracts/learning/`, `src/server/ports/`, `src/server/events/`, `src/server/composition.ts`, `src/server/phases/index.ts`, `src/server/db/schema/index.ts`, `drizzle/meta/`, `lib/recallmap/nav.ts`, `app/dashboard/page.tsx`, `src/server/jobs/`, `package.json`, the decision register: **do not edit**. The structural tests in `tests/learning-kit/kit.test.ts` will fail if you import another phase or the mocks from application code.
- **No new dependency** without writing it up in your delivery notes as a request (the integration owner owns `package.json`).
- A contract is wrong or insufficient: work around it inside your own files and write a **Contract Change Request** in your delivery notes (file, exact change, why, affected phases, backward compatible or not). Do not edit the contract.
- A genuine architectural problem with your specification: document it, propose the smallest correction, state whether it affects another phase, and keep going on the specification. Do not silently change an interface another agent uses.
- Decisions marked **BLOCKED — PRODUCT DECISION REQUIRED** are not yours to settle: implement the recommended default stated in the specification, make it a configuration value or one clearly marked place, and list it in your delivery notes.
- Record every assumption and every deviation in `docs/phases/B7_DELIVERY.md` (template in section 7).
- Keep the lean philosophy: real functionality, correctness, essential security, minimal engineering overhead. No speculative abstraction, no huge test matrices; every test protects behaviour. Security-critical rules get mutation checks (break the rule, confirm a test fails, restore).
- Defer consciously: add each deferral to `docs/engineering/DEFERRED_ENGINEERING.md` with current implementation, intended implementation, reason, risk, revisit trigger and upgrade path. (That file is shared: append only, in a block headed with your phase, and expect the integration owner to merge blocks.)

## 5. Acceptance

Your specification's section 18 is your acceptance list. Also: the baseline suites still pass; `npm run check:cycles`, typecheck and lint are clean (lint: the baseline's single warning only); the structural tests in `tests/learning-kit/` pass; you introduced no import of another phase; your own tests contain mutation checks for your security-critical rules; no UI text uses forbidden wording (mastery percentages, "weak" for not-assessed, streaks, XP).

## 6. Integration instructions (read carefully; the integration owner will rely on this)

**How your work is merged.** The integration owner (a later AI, see `INTEGRATION_OWNER_HANDOFF.md`) applies your patch series or merges your branch onto the baseline together with the other phases. Because ownership is disjoint, your files do not conflict with another phase's. They merge in this order: B6, B7, B9, B8.

**What you own** (registry `PHASE_REGISTRY.b7`): `src/server/modules/learner-intelligence/`, `src/server/http/learner-state-handlers.ts`, `src/contracts/learner-intelligence.ts`, `src/server/db/schema/learner-intelligence.ts`, `src/server/phases/b7.ts`, `components/recallmap/progress/`, `components/recallmap/ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx`, `lib/recallmap/learner-state-api.ts`, the route directories `app/api/v1/subjects/[id]/learner-state/` and `app/api/v1/concepts/[id]/learner-state/`, and your tests

**What you must not change** (integration owner only): `src/contracts/learning/`, `src/server/composition.ts`, `src/server/phases/index.ts`, `src/server/events/`, `src/server/ports/`, `src/server/db/schema/index.ts`, `src/server/db/schema/learning-kit.ts`, `drizzle/meta/`, `lib/recallmap/nav.ts`, `app/dashboard/page.tsx`, `src/server/jobs/`, `src/server/modules/library/materials-service.ts`, `package.json`, `package-lock.json`, the decision register. If you needed one of them, say exactly what and why in your delivery notes.

**Migrations.** You write one migration, `0007_learner_intelligence`, from `src/server/db/schema/learner-intelligence.ts` only. Generate it with `npx drizzle-kit generate --name learner_intelligence`; if drizzle numbers it differently from the reserved number because of your local journal, rename the SQL file and its journal entry to the reserved name. Add hand-written SQL (triggers) after a `--> statement-breakpoint` line and say so in the notes. Do not touch any other migration. Your own `drizzle/meta/` snapshot is delivered but advisory: the integration owner regenerates `meta/`. No cross-phase foreign keys, no alteration of existing tables. At integration, `drizzle-kit generate` against the merged schema must report **no schema changes**, so your SQL must match your schema file exactly.

**Mock replacement.** Your mocks are `MockEvidenceProvider` (B6) and `MockRevisionStatusProvider` (B9), and `MockConfirmedGraphReader` for pure unit tests. At integration the real providers are registered in the application's `PortRegistry` and your code is unchanged. You must therefore (a) only ever obtain other phases' data through `deps.ports.require(...)` and `deps.events`, (b) include a **conformance test** that runs your logic against the mock and checks the mock still satisfies the zod contract the real provider will satisfy (the evidence mock against `assessmentEvidenceSchema`, and your engine producing identical states from the mock and, after integration, from B6's real `EvidenceReader`), (c) never import a mock from application code.

**What the integration owner needs from you:** the delivery notes in section 7; the migration file and journal entry; the exact `createB7Runtime` you wrote in `src/server/phases/b7.ts`; the `ProgressWidget` component and where it belongs on the dashboard, and the screens' route and data-flow notes; the list of event consumers you register and the events you emit; every assumption you made; every default for a blocked product decision; a statement of which mocks your tests use.

**Integration problems that may arise (and what to do):** (1) B6's real evidence differs subtly from the mock (ordering, exclusion, `seq` gaps): your reconcile compares counts, so run the conformance test first. (2) The real `RevisionStatusReader` returns rows only for scheduled concepts; treat absence as `not_scheduled` (the mock does). (3) `components/recallmap/{ProgressView,GapsView,HistoryView}.tsx` are shared with the demo: if B6 or another phase changed `lib/recallmap/types.ts` (they must not), rebase your adapter. (4) State naming: contracts use `suspected_gap`, the demo UI uses `suspected-gap`; keep the mapping in your adapter only. (5) If the owner activates a policy version different from your draft, a recompute is required: provide the documented command.

**How your work is validated against the others:** the integration owner runs your suites unchanged, then the integrated end-to-end workflows of the master plan section 16 with your real provider or consumer in place of the mocks, then checks `PortRegistry.describe()` shows no `mock` in the running application.

## 7. Delivery requirements

Deliver, each verified before you say it is done:
1. **Complete standalone project ZIP** (`git archive` of your final commit with a top folder `RecallMap/`, plus a `MANIFEST.txt` inside), no `node_modules`, no `.next`, no `.env*` except `.env.example`, no secrets, no learner data.
2. **Full-history Git bundle** (`git bundle create ... --all`) that clones cleanly; its HEAD equals the manifest commit.
3. **The exact Git commit hash**, written in the manifest.
4. **`MANIFEST.txt`** stating: commit, phase, contract version implemented (1.0.0), tracked file count, manifest count, total files, directory entries, total archive entries (computed from the real archive, and verified), contents, verification results.
5. **README and handoff** (`docs/phases/B7_DELIVERY.md`) containing: what was built; how to restore and run; test results with numbers (baseline numbers before, final numbers after); the **list of files changed** (`git diff --stat <baseline>..HEAD` and a list of new files); **known limitations**; **deviations from the specification** (or "none"); **assumptions**; **Contract Change Requests**; **mock interfaces or adapters you created** (and which mocks you used); **integration instructions** (section 6); the product decisions you implemented by default.
6. **Migration records:** your single migration SQL file with its reserved name, your schema file, the journal entry text, how to apply it, and a statement that you altered no other migration or table.
7. **Test results:** the full output summary of typecheck, lint, cycles, unit, database and real-server runs, and the mutation-check list with caught or survived.
8. **A patch series** (`git format-patch <baseline>..HEAD`) so your commits can be applied onto the baseline.
Verification you must perform and report: the ZIP opens and contains your files; the bundle clones; ZIP and bundle reference the same commit; no secret scan hits (AIza, sk-, private key blocks, ghp_ tokens, real connection strings); no `.env`; the baseline commit is recoverable from your bundle; **nothing was pushed**. A phase is not delivered until these are verified.

**Template for `docs/phases/B7_DELIVERY.md`:** headings: Summary; Baseline and final test numbers; Files changed; New files; Migration record; Mocks and adapters used or created; Event consumers and events; Assumptions (the replay interpretation of hysteresis, the cap of 500 evidence rows per concept, your handling of a state row whose concept stops being confirmed, the draft banner wording, and any change to the adapter shape); Defaults for blocked product decisions; Deviations from the specification; Contract Change Requests; Known limitations; Deferred items (also in `DEFERRED_ENGINEERING.md`); Integration instructions; Verification of the delivery (ZIP, bundle, commit, secrets, nothing pushed).
