# Landing Page Claims Register (integrated, v2)

Every significant statement on the public page (`app/page.tsx`, `components/landing/`) mapped to its support. **v2, 2026-12-08, reconciled with the integrated application** (B6 to B9 merged). v1 (Phase A, 2026-12-07) is preserved in Git history (`5128a4f`).

Page statuses (`components/landing/content.ts`): **live** = In the app today; **early** = Early version; **testing** = **Built · in testing** (new in v2: built into the app, merged, *not yet observed working end to end*); **preview** = Preview, sample data (no longer used); **building** = In development.

"Verified how": **code read** (I read the implementation); **docs** (a project document states it); **grep** (a repository search I ran); **stand-in tests** (pure-logic tests executed under a stand-in runner, not vitest); **tests exist** (written, **not executed here**). **Nothing in this register has been observed running in the integrated application**: no Next.js build, database or browser was available (see `docs/integration/VERIFICATION_REPORT.md`). The project itself records that nothing is verified against real Google, a real AI provider, real storage or a production database host.

**Rule applied:** a label moves from "Built · in testing" to "In the app today" only when the behaviour is observed working end to end in the integrated build. That has not happened for any capability below.

## A. Claims stated as available or partly available

| # | Claim on the page | Where | Label | Supported by | Verified how | Caveat |
|---|---|---|---|---|---|---|
| A1 | Sign in with Google | nav, hero note, CTAs | n/a | `app/auth/login/page.tsx`, `src/server/modules/auth/`, `docs/FEATURES.md` | code read, docs, tests exist (`tests/server/db/auth-flow.test.ts`) | Real Google has never been run (FEATURES.md). The page says "try what exists today" and only links to the real sign-in route. |
| A2 | Create a subject and add materials | how it works 1, library showcase, feature 1 | live | `app/api/v1/subjects/`, `src/server/modules/library/`, `components/recallmap/LibraryView.tsx` | code read, tests exist (`tests/server/db/library.test.ts`) | Signed-in learners only. |
| A3 | Upload TXT, Markdown, PDF (with selectable text), Word or PowerPoint files, or paste notes | library showcase | live | `src/server/modules/ingestion/formats.ts` (`FORMAT_IDS`, `SUPPORTED_EXTENSIONS_TEXT`) | code read | Scanned PDFs, images and spreadsheets are **not** supported (stated in `formats.ts`); the page does not claim them. |
| A4 | Materials are processed into sections you can open and cite | library showcase, feature 1 | live | `src/server/modules/ingestion/`, `src/server/modules/library/`, `docs/architecture/AI_AND_DOCUMENT_PIPELINE.md` | code read, docs | Processing runs in a free-tier, non-persistent worker (B5.5 completion report). |
| A5 | Sample library card shows "Ready" | library illustration | live | `components/recallmap/LibraryView.tsx` (status label `Ready…`) | code read | Illustration with sample materials, captioned "Not a screenshot". |
| A6 | Remove a material and its quoted text goes with it | library showcase | live | `src/server/modules/library/removal-hooks.ts`, `src/server/modules/companion/material-hooks.ts`, `docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md` (evidence `source_removed`) | code read, docs, tests exist (`tests/server/db/companion.test.ts`, `graph-review.test.ts`) | Evidence rows of future phases (B6) are specified to survive deletion (PD-2); that is not claimed on the page. |
| A7 | Concepts and the links between them form an interactive map; prerequisite and related links | how it works 2, graph showcase, feature 2 | live | `components/recallmap/graph/`, `src/server/modules/graph/`, `docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md` | code read, docs, tests exist (`tests/graph-workspace.test.tsx`, `tests/server/db/graph-review.test.ts`) | |
| A8 | You decide what is confirmed; suggestions are never counted until you accept them | how it works 2, graph showcase, feature 2 | live | B4 design: `review_status` `proposed`/`confirmed`/`rejected`, "Later stages must read confirmed data only" | docs, code read (`src/server/modules/graph/`) | **AI suggestions on real learner material are gated off**: the only extractor is a rule-based test extractor for synthetic sample material (B4 design, "The AI gate"; DR-37). The page therefore says "Build it yourself and review every suggested concept or link", and never says RecallMap extracts concepts from your uploads with AI. |
| A9 | A concept records where it came from (a source passage) | graph showcase | live | `graph_evidence` (B4: verified source sentences) in `docs/architecture/B4_KNOWLEDGE_GRAPH_DESIGN.md` | docs | Provenance rows are created for suggested concepts; learner-made concepts may have none. The card is an illustration with a sample quote. |
| A10 | Your own concepts and links are always yours | graph showcase | live | B4 design: the extractor never changes a confirmed or learner-made concept | docs | |
| A11 | Needs first / Leads to (prerequisites) | graph illustration | live | B4 design: `prerequisite` edges, acyclic | docs | |
| A12 | Ask questions about your own materials and see the passage each answer came from | how it works 3, companion showcase, feature 3 | early | `src/server/modules/companion/`, `docs/architecture/B5_COMPANION_DESIGN.md` | docs, code read, tests exist (`tests/server/db/companion.test.ts`, `tests/companion-ui.test.tsx`) | The engine is a **simulated, deterministic, extractive** companion; it cannot write new wording (KI-58). |
| A13 | It tells you when your materials do not cover a question | companion showcase, feature 3 | early | B5 design ("says plainly when the materials do not contain an answer") | docs | Illustrated reply is sample content. |
| A14 | The current companion is simple and extractive; no AI model is connected yet | companion showcase, feature 3, features note | early | B5 design: "What it is not (yet): an AI. No model is connected."; DR-18 (no provider approved) | docs | This is a deliberate honesty statement. |
| A15 | Today, your materials are not sent to any AI model | features note | n/a | B4 design "The AI gate" (three independent enforcement points); B5.5 handoffs ("No AI provider is approved (DR-18)") | docs, code read | True of the repository at `c53fb40`. **Must be re-checked in Phase B and before any provider is approved.** |
| A16 | Progress, Gaps and History: real learner state for signed-in learners, labelled sample data when signed out | feature 6, features note | **testing** (was preview in Phase A) | `components/recallmap/ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx` (each split by B7 into a real and a demo variant), `lib/recallmap/demo-data.ts` (`DEMO_LABEL`), `docs/FEATURES.md` | code read | B7's real views were never run in the integrated build. The demo variant still serves signed-out visitors. |
| A17 | Understanding states: Demonstrated, Partial, Suspected gap, Not yet assessed, with the app's definitions | evidence section | testing | `lib/recallmap/state.ts` (`STATE_META` labels and descriptions; the four texts in `Evidence.tsx` are **copied verbatim, not imported**, so they can drift: re-compare if `STATE_META` changes), `docs/architecture/LEARNER_STATE_POLICY.md` | code read | The state list is the app's real vocabulary. The thresholds behind it are an uncalibrated draft (KI-60); the page does not state any threshold. |
| A18 | Hatched = not yet assessed, "not a mark against you" | evidence illustration | testing | `LEARNER_STATE_POLICY.md` ("not assessed is never a weakness"); `STATE_META["not-assessed"].description` | docs, code read | |


## B. Claims at "Built · in testing"

All five exist in the merged code. None has been observed running in the integrated build; B6 and B7 were reported working on their own stacks by their authors, **B8 and B9 were never executed beyond pure logic by anyone**.

| # | Claim on the page | Where | Supported by | Verified how | Caveat |
|---|---|---|---|---|---|
| B1 | Questions are built by rule from passages in your own materials; **no AI model writes them** | feature 5, loop step 4 | `src/server/modules/assessment/generator.ts`, `docs/handoff/CURRENT_PROJECT_STATE.md` 7f, PD-6 | code read, **grep: B6's two AI modules (`ai-generator.ts`, `rubric-grader.ts`) are imported by nothing and constructed nowhere**; no B6 to B9 code imports a provider, calls `fetch`, or reads a key | Rule-based questions are modest (KI-B6). The unwired AI modules are an ownership choice recorded in DR-18 |
| B2 | Graded with partial credit and feedback; free-text grading is exact or near-exact plus keywords | feature 5, loop step 4 | `src/server/modules/assessment/graders.ts` ("DeterministicGrader is the only grader that is wired") | code read, stand-in tests (B6 grading suites, 45 tests pass) | An answer worded differently from the key may be marked wrong (KI-B6-3) |
| B3 | Skipping a question is never counted against you | feature 5, evidence section | PD-4 default A; B6 handoff ("a skipped answer has no evidence") | docs, tests exist (DB) | Product decision unapproved |
| B4 | You can flag a question that looks wrong | feature 5 | B6 delivery notes (question flagging excludes its evidence) | docs | Not exercised here |
| B5 | Each graded answer becomes evidence, kept apart from the knowledge map | loop step 5, evidence section | `assessment_evidence` (migration 0006, immutability trigger), master plan ("evidence is observation") | code read, docs, tests exist (DB) | Immutability trigger never executed here |
| B6 | Evidence is interpreted into states; anything you were not asked about stays "not yet assessed" | loop step 6, features 6, evidence section | `src/server/modules/learner-intelligence/`, `LEARNER_STATE_POLICY.md`, `lib/recallmap/state.ts` | code read, stand-in tests (B7 conformance and structure) | **The rules that turn answers into states are an unapproved draft (PD-1, KI-60); the page says so.** No threshold is stated |
| B7 | Progress, Gaps and History describe your own answers once you have given some; sample data only when signed out | feature 6, features note | `components/recallmap/ProgressView.tsx`, `GapsView.tsx`, `HistoryView.tsx` (real and demo variants), dashboard `ProgressWidget` | code read | Never rendered in the integrated build |
| B8 | Suggested next steps, each with the reason; accept or dismiss; goals; fixed explainable rules, no AI model | loop step 7, feature 7 | `src/server/modules/recommendations/`, `docs/phases/B8_DELIVERY.md`, `/dashboard/recommendations` | code read, **stand-in tests (66 pass)**; grep: no provider | **Never run against a database, compiled, or rendered by anyone.** Draft policy PD-8 |
| B9 | Concepts you have demonstrated come back for a short review; same questions-and-evidence pipeline as assessment; waiting times follow draft settings | loop step 8, feature 8, retention section | `src/server/modules/retention/`, `docs/phases/B9_DELIVERY.md`, `/dashboard/review`, PD-5, PD-7 | code read, **stand-in tests (45 pass)** | **Never run against a database, compiled, or rendered by anyone.** No interval or schedule is stated on the page |
| B10 | "Needs review" appears as a state | evidence section | B9 `RevisionStatusReader` consumed by B7 (labels) | docs, code read | Illustrated in the sample bar; shown as a dashed chip |

## C. Claims at "In development"

| # | Claim | Supported by | Notes |
|---|---|---|---|
| C1 | Fresh explanations in your preferred style once an AI model is approved and connected | DR-18 (no provider approved), `AI_AND_DOCUMENT_PIPELINE.md` | The only feature left at this status. "AI will not be treated as infallible" |

## D. Principle statements

| # | Statement | Source |
|---|---|---|
| D1 | Hours, streaks, points and note counts are not used as proof of progress | `PRODUCT_RULES_AND_NON_NEGOTIABLES.md`; B6 handoff |
| D2 | Unassessed is not a failure | same, and `STATE_META` |
| D3 | For secondary, university and polytechnic, independent and professional learners, with no exam or country restriction | B6 handoff section 1 |
| D4 | Today, your materials are not sent to any AI model, and no AI model writes or grades your questions | grep and code read, above (B1); B4 design "The AI gate"; DR-18 |

## E. What the page deliberately does not say

User counts, testimonials, logos, partnerships, awards, certifications, uptime or security claims, pricing, dates, integrations, named AI models, any review interval, any learner-state threshold, "AI-powered" as a present capability, concept extraction from your uploads by AI, exam-board or country names. `tests/landing-page.test.tsx` asserts several of these (not yet executed); the same patterns passed against the rendered preview text in Phase A and the changed copy was re-inspected in the static preview (no overflow, no console errors, contrast 0 failures).

## F. Open Graph and metadata

Absolute title, description, Open Graph and Twitter **text** metadata. **No Open Graph image and no `metadataBase` exist**, so none is declared; link previews will be text only (deferral L2, KI-L3). Rendered metadata has not been inspected in Next.js.

## G. Reconciliation duty (next)

When the integrated build can be run, change a label to "In the app today" only for behaviour observed working end to end, and re-check D4 and rows B1 and B6 first: they are the claims most damaging if wrong.
