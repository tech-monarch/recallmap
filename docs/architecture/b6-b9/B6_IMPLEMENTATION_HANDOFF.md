# B6 Implementation Handoff: Assessment Engine

Written for the architect's own implementation of B6 after B5.5 (and for any AI that must continue it). Treat it as instructions.

## 1. Project understanding

**RecallMap** is a general adaptive learning, understanding and knowledge-retention platform for secondary-school learners, university and polytechnic students, independent learners and professionals. It is not exam-prep only, and it is not Page.AI. Its cycle is: Materials, Knowledge graph, Learning, Assessment, Evidence, Learner state, Progress, Recommendations, Retention.

**Product rules that bind you:** concepts and relationships are separate from learner evidence; progress rests on assessment evidence, never on time, XP, streaks or activity counts; **not assessed is never a weakness**; AI never overwrites a deterministic state; confirmed concepts are distinct from proposed ones; recommendations are explainable; the companion is warm and honest; the platform separates established evidence from inference. Google OAuth only. No secrets, no `.env`, no real learner data in anything you deliver. **No AI provider is approved** (DR-18): do not activate Gemini or any provider, do not add API keys, do not send learner material anywhere. Mock AI is labelled and isolated. No paid infrastructure, no new services, no Redis, no microservices.

**Already built (the B5.5 baseline, which is your starting commit):**
- **B1 to B3:** Google sign-in and sessions, users and preferences; curriculum templates; subjects; the document library (uploads, pasted notes, processing into sections and chunks).
- **B4 knowledge graph:** `concepts`, `concept_edges` (`prerequisite` edges mean *from is a prerequisite of to*; `related`), `concept_aliases`, `graph_evidence` (verified source sentences), review states `proposed`, `confirmed`, `rejected`; merging (`merged_into_id`), learner edits, hard deletes.
- **B5 companion:** conversations, retrieval, grounded answers, the simulated companion (no AI model), the gateway engine (built, not wired), quote erasure on material deletion.
- **B5.5 shared kit (you must use it and must not edit it):** `src/contracts/learning/` (frozen contracts v1.0.0), `src/server/ports/` (ports, `PortRegistry`, real `ConfirmedGraphReader`), `src/server/events/` (transactional outbox, dispatcher, `PolicyStore`), `src/server/phases/bN.ts` (your wiring seam), `src/testing/learning/` (mocks and fixtures), reserved empty schema files, the reserved migration number.

**Read before you write any code, in this order:** (1) `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md`; (2) your specification; (3) `docs/architecture/LEARNER_STATE_POLICY.md`; (4) `docs/architecture/B5_COMPANION_DESIGN.md` (the pattern for grounding, the AI gate and material deletion); (5) `src/contracts/learning/*.ts`; (6) `src/server/ports/ports.ts`; (7) `src/server/events/learning-events.ts`; (8) `src/testing/learning/*.ts` and `tests/learning-kit/kit.test.ts`; (9) `src/server/phases/b6.ts` (your seam, empty); (10) the B5 companion module, handlers and tests as the model for your own (`src/server/modules/companion/`, `src/server/http/companion-handlers.ts`, `tests/server/db/companion.test.ts`, `tests/server/helpers/stack.ts`). The existing code is the source of truth; if a document contradicts the code, follow the code and report the contradiction in your delivery notes.

**Do not rewrite** B1 to B5, the kit, the AI gateway, authentication, the job queue, the design language, or another phase's files. Reuse, do not duplicate.

## 2. Exact implementation assignment

Specification: `docs/architecture/b6-b9/B6_ASSESSMENT_ENGINE_SPEC.md`. Branch: `b6-assessment` (on top of `b5.5`). Migration reserved: `0006_assessment`.

Build the complete engine the specification describes: the eight tables and one migration (with the immutability triggers); the pure type handlers, graders and validator; the rule-based generator (local, not AI); composition, attempts, answer saving, submit with atomic idempotent grading and evidence writing, abandon, retake, history; question flagging with evidence exclusion; the material-deletion hook; the `EvidenceReader` and `AssessmentComposer` providers; the endpoints; the Practice screens; the e2e section; mutation checks; docs.

**Do not build:** states, progress, recommendations, scheduling, AI generation or grading wiring, manual authoring. **Do not independently redesign** the agreed architecture. If implementation reveals a genuine architectural problem: document it, explain why the specification cannot be followed, propose the smallest correction, check whether it affects B7, B8 or B9, update **all** affected specifications and the shared contracts in the same commit, and state the contract version implemented. Never silently change an interface the other agents use. B7 and B9 are being built against `AssessmentEvidence` and the ports exactly as they are in `src/contracts/learning/` at the B5.5 commit: any change is a contract change.

## 3. Dependencies

None on B7, B8 or B9. Consumes the real `ConfirmedGraphReader`; uses `LearningEvents`. Provides `evidence` and `assessmentComposer`, which B7 and B9 consume.

## 4. Development instructions

Work on branch `b6-assessment`. Never push to GitHub, never force-push, never rewrite history, never use credentials; commit locally. Snapshots after each stable increment and **before the migration**. Follow the sequence in the specification section 19. Run the whole suite after every slice. B6 may add exactly one navigation line (Practice) to `lib/recallmap/nav.ts` and nothing else outside its own paths, plus `drizzle/` files for its migration and the `migrations.test.ts` table list. Keep the lean philosophy; defer consciously and record in `docs/engineering/DEFERRED_ENGINEERING.md`.

## 5. Integration instructions

B6 merges first. Provide to the integration owner: the migration SQL and journal entry; the `createB6Runtime` in `src/server/phases/b6.ts`; the evidence conformance test; the single nav line; `ContinuePractice.tsx` for the dashboard; the list of events emitted (`evidence.recorded`, `evidence.exclusion_changed`); the assumptions and defaults (PD-2, PD-3, PD-4, PD-6); any contract change with its version. Verify that `MockEvidenceProvider` and the real reader agree on the same data (the conformance test) so B7 and B9 integrate with no change.

## 6. Delivery requirements

As for every phase: ZIP, full-history bundle, manifest with exact counts, commit hash, README and handoff, migration records, test results (baseline and final), list of changed files, known limitations, integration instructions, deviations; verified before reporting; nothing pushed. Recovery snapshots are kept and never overwritten.
