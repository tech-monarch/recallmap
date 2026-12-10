# B6 Assessment Engine: Implementation Specification

Contract version **1.0.0**. Read first: `B6_B9_MASTER_INTEGRATION_PLAN.md` (shared rules), `docs/architecture/LEARNER_STATE_POLICY.md` (what B7 will do with your evidence), `docs/architecture/B5_COMPANION_DESIGN.md` (the pattern B6 copies for grounding, the AI gate and material deletion).

## 1. Phase purpose

B6 turns a learner's confirmed concepts and their own materials into **questions**, runs **assessments** (sittings), **grades** answers, gives honest **feedback**, and records each graded answer as one immutable piece of **evidence** that B7 and B9 consume. B6 never decides what evidence means.

## 2. Scope

Question model with versions and verified source grounding; a **rule-based question generator** (local, deterministic, not AI) for three formats; a shared deterministic **validation** pipeline; assessment composition from confirmed concepts; attempts (sittings) with draft saving, submit, abandon and retake; deterministic grading with partial credit; feedback with the source passage; scoring summary; assessment history; concept coverage; question flagging; evidence generation, provenance and the `evidence.recorded` / `evidence.exclusion_changed` events; the `EvidenceReader` and `AssessmentComposer` ports; material-deletion erasure; the practice screens; API, migration, tests.

## 3. Explicit exclusions

No learner states, no mastery or progress percentages, no "weak", "gap" or "strong" wording (B7). No recommendations (B8). No scheduling or review queue (B9; B9's review sessions *use* B6 through `AssessmentComposer`). No AI generation or grading wired (built behind the gateway, not wired; DR-18). No manual question authoring (deferred). No timed exams, no proctoring, no points, XP or streaks (DR-17). No multi-select, matching, ordering or numeric formats (extensible registry; deferred).

## 4. Existing functionality to reuse

| Need | Reuse | Path |
|---|---|---|
| Confirmed concepts and edges, merge resolution | `ConfirmedGraphReader` (port, real adapter) | `src/server/ports/graph-reader.ts` |
| Verified source sentences per concept | `graph_evidence` rows with state `verified` (read only; re-check with the same `strpos` test) | `src/server/db/schema/graph.ts`, `src/server/modules/companion/retrieval.ts` (`conceptEvidence`, `quotesExist` as the model) |
| Text helpers (normalise, stem, sentences) | `src/server/modules/companion/text.ts` (import, read only) | |
| Quote exists in the material | `material_texts` + `strpos` (never trust offsets alone) | `retrieval.ts` pattern |
| Material deletion transaction | `MaterialRemovalHook` via the phase runtime `materialHooks` | `src/server/modules/library/removal-hooks.ts`, `src/server/phases/b6.ts` |
| Events | `LearningEvents.emit(tx, ...)`, `drainAfterCommit` | `src/server/events/learning-events.ts` |
| HTTP handler pattern, limiter, errors | `createCompanionHandlers` as the model; `AppError` | `src/server/http/companion-handlers.ts`, `src/server/platform/errors.ts` |
| UI conventions | companion components and `components/recallmap/styles.ts`, `shared.tsx` | `components/recallmap/companion/` |
| Test harness | `buildStack`, `tests/server/db/companion.test.ts` | `tests/server/helpers/stack.ts` |
| AI gateway and tasks | `question_generation_from_material`, `short_answer_grading`, `feedback_generation` (not wired) | `src/server/providers/ai/` |

## 5. Architecture and module design

```
src/server/modules/assessment/
  text.ts              normalise(), tokens, damerauLevenshtein()
  question-types.ts    QuestionTypeHandler registry: multiple_choice, true_false, short_answer (shape check, serve, grade)
  validate.ts          validateCandidate(candidate, context) -> { ok, checks, rejectedBecause[] }
  generator.ts         QuestionCandidate type, QuestionGenerator interface
  rule-based-generator.ts   RuleBasedGenerator (wired)
  ai-generator.ts      GatewayQuestionGenerator (built, tested with a fake provider, NOT wired)
  graders.ts           AnswerGrader interface; DeterministicGrader (wired); RubricGrader (gateway, NOT wired)
  repository.ts        all SQL; every function takes userId
  question-service.ts  generate, list, detail, flag, coverage
  assessment-service.ts compose, retake, attempt DTOs, save answer, submit, abandon, history
  evidence-reader.ts   implements EvidenceReader (port provider)
  composer.ts          implements AssessmentComposer (port provider)
  material-hooks.ts    erasure on material deletion
src/contracts/assessment.ts            API request and response zod schemas
src/server/http/assessment-handlers.ts thin HTTP layer
src/server/db/schema/assessment.ts     8 tables
src/server/phases/b6.ts                createB6Runtime: services, handlers, hooks, provides {evidence, assessmentComposer}
components/recallmap/practice/         PracticeHome, CoverageList, HistoryList, AttemptRunner, QuestionCard, AttemptResults
app/dashboard/practice/page.tsx, app/dashboard/practice/attempt/[id]/page.tsx
lib/recallmap/assessment-api.ts
```

Type contracts the registry exposes: `QuestionTypeHandler { format; validateShape(version); serve(version, optionOrder): ServedQuestion; grade(version, response): GradeResult }`. Adding a format is one handler plus one enum value in `evidence.ts` (a contract change request).

**The AI gate.** `RuleBasedGenerator` and `DeterministicGrader` import nothing from `src/server/providers/`, contain no `fetch`, read no key (a structural test enforces this, as in B5). `GatewayQuestionGenerator` and `RubricGrader` go through `AiGateway` only and are not imported by `phases/b6.ts` (a structural test). In synthetic mode the gateway refuses learner content; `question_generation_from_material` accepts synthetic material only (the B4 extraction rule); `short_answer_grading` is learner content and is always refused in synthetic mode.

## 6. Database changes (migration `0006_assessment`, schema file `src/server/db/schema/assessment.ts`)

All tables: `id uuid pk default random`, `user_id uuid not null`, composite FK to `subjects(id, user_id)` or to the parent `(parent_id, user_id)` with `ON DELETE CASCADE`, `created_at timestamptz default now()`. Soft references have no FK.

**`assessment_questions`** (identity of a question). `subject_id`; `concept_id uuid` (soft); `concept_name text` (snapshot); `origin text` in (`rule_based`,`ai`,`manual`); `generator_version text`; `status text` in (`validated`,`retired`); `retired_reason text null` in (`quality_flag`,`invalid`,`source_removed`,`source_changed`,`concept_removed`,`superseded`); `retired_at`; `current_version_no int`; `dedupe_key text not null`; `updated_at`. Constraints: `UNIQUE (user_id, subject_id, dedupe_key)`; `UNIQUE (id, user_id)`; CHECK `status='retired'` iff `retired_reason is not null`. Indexes: `(user_id, subject_id, concept_id, status)`.

**`assessment_question_versions`** (immutable content). `question_id` (composite FK cascade); `version_no int`; `format text` in (`multiple_choice`,`true_false`,`short_answer`); `difficulty text` in (`easy`,`medium`,`hard`); `prompt text`; `options jsonb null` (`[{key,text}]`, 3 to 5 for multiple choice); `answer_key jsonb` (`{optionKey}` | `{value}` | `{accepted:string[], keywords?:{required:string[]}}`); `explanation text null`; `content_state text` in (`live`,`scrubbed`); `validation jsonb` (the checks that passed); `UNIQUE (question_id, version_no)`; `UNIQUE (id, user_id)`. CHECK: `content_state='scrubbed'` implies `prompt='' and options is null and answer_key='{}'::jsonb and explanation is null`. **Trigger** `assessment_question_versions_immutable`: an UPDATE may only change `content_state` from `live` to `scrubbed` together with clearing the content columns; anything else raises.

**`assessment_question_sources`** (what grounds a version; erased with the material). `version_id` (composite FK cascade); `role` in (`stem`,`answer_support`); `material_id uuid null` (soft); `chunk_id uuid null`; `material_title text`; `section_heading text null`; `page int null`; `quote text null`; `char_start int null`; `char_end int null`; `state text` in (`verified`,`unverifiable`,`source_removed`). CHECKs exactly as `message_sources`: verified requires quote, offsets and material; `source_removed` requires all of quote, offsets, material, chunk, heading null. Index `(user_id, material_id)`.

**`assessments`** (a fixed set of questions). `subject_id`; `kind text` in the four `ASSESSMENT_KINDS`; `origin_type text` in (`learner`,`recommendation`,`review_session`); `origin_id uuid null` (soft); `title text`; `size int` (1 to 20); `concepts jsonb` (`[{id,name}]` snapshot). Index `(user_id, subject_id, created_at desc)`.

**`assessment_items`**. `assessment_id` (composite FK cascade); `position int`; `question_id`, `question_version_id` (composite FKs to the B6 tables, no cascade needed); `concept_id` (soft snapshot). PK `(assessment_id, position)`.

**`assessment_attempts`** (a sitting). `assessment_id` (composite FK cascade); `subject_id`; `attempt_no int`; `status` in (`in_progress`,`graded`,`abandoned`); `seed int`; `started_at`; `submitted_at null`; `graded_at null`; `summary jsonb null`. `UNIQUE (assessment_id, attempt_no)`; **partial unique** index `(assessment_id) where status='in_progress'` (one open sitting per assessment). CHECK: `status='graded'` implies `summary is not null and graded_at is not null`.

**`assessment_answers`**. `attempt_id` (composite FK cascade); `position int`; `question_id`; `question_version_id`; `option_order jsonb null` (option keys in the order shown, fixed at attempt creation); `response jsonb null`; `status` in (`draft`,`skipped`,`graded`,`ungradable`); `grading_method text null`; `observation text null`; `score numeric(4,3) null`; `grading_confidence numeric(3,2) null`; `feedback jsonb null`; `presentation_number int null`; `answered_at null`; `graded_at null`. `UNIQUE (attempt_id, position)`; `UNIQUE (id, user_id)`. CHECK: `status='graded'` implies observation, score, grading_method not null and `score` consistent with `observation`.

**`assessment_evidence`** (the contract table). Columns map one to one to `AssessmentEvidence` (`src/contracts/learning/evidence.ts`): `seq bigint generated always as identity unique`; `subject_id`; `concept_id` (soft); `concept_name`; `attempt_id`, `assessment_id` (composite FK), `answer_id` (`UNIQUE`: one evidence row per answer), `question_id`, `question_version_id`; `observation`; `score numeric(4,3)`; `format`; `grading_method`; `grading_confidence numeric(3,2)`; `difficulty`; `presentation_number int`; `context` (the assessment kind); `response jsonb`; `origin`; `source_grounded boolean not null` (CHECK `= true`: evidence from an ungrounded question is never written, PD-3); `generator_version`; `observed_at`; `excluded_reason text null` in (`question_flagged`,`question_invalid`); `excluded_at null`. CHECKs: observation agrees with score; deterministic implies confidence 1; `excluded_reason` and `excluded_at` both null or both set. Indexes: `(user_id, subject_id, concept_id, seq)`, `(user_id, subject_id, seq)`, `(question_id)`. **Trigger** `assessment_evidence_immutable`: an UPDATE may only set `excluded_reason` and `excluded_at` from null to values; changing any other column, or clearing an exclusion, raises. There is no DELETE path except subject cascade.

## 7. TypeScript contracts

Cross-phase (frozen, already in the repo): `AssessmentEvidence`, `EvidenceListQuery`, `EvidenceCount`, `evidence.recorded` and `evidence.exclusion_changed` payloads, ports `EvidenceReader` and `AssessmentComposer` (`src/server/ports/ports.ts`).

B6's own API contracts (`src/contracts/assessment.ts`, owned by B6): `GenerateQuestionsRequest {conceptIds?: uuid[1..40], perConcept?: 1..6 (3)}` and response `{generated, validated, rejected, concepts:[{conceptId, name, validated, rejected, reasons:string[]}], generator: GeneratorInfo}`; `GeneratorInfo {kind:'rule_based', label, description, isAi:false}`; `QuestionSummaryDto {id, conceptId, conceptName, format, difficulty, status, retiredReason, origin, promptPreview, source:{materialTitle, state}|null, createdAt}`; `QuestionDetailDto` (summary plus `prompt`, `options` without keys, `source` with the verified quote and `href`, `checks`); `FlagQuestionRequest {reason:'incorrect'|'unclear'|'not_in_materials'|'other'}`; `CoverageDto {generator, proposedConcepts, concepts:[{conceptId, name, validated:{total, byFormat, byDifficulty}, answers:number, sittings:number}]}`; `ComposeRequest {kind:'practice'|'check'|'follow_up', conceptIds:uuid[1..40], size?:1..20 (8)}` (the HTTP API rejects `retention_check`); `ComposeResponse {assessment: AssessmentDto, attempt: AttemptDto, generated:number, skipped:[{conceptId, reason}]}`; `AssessmentDto {id, subjectId, kind, title, size, concepts, origin, createdAt, attempts: AttemptBriefDto[]}`; `AttemptBriefDto {id, attemptNo, status, startedAt, submittedAt, summary|null}`; `AttemptDto` = `{id, assessmentId, subjectId, kind, attemptNo, status, startedAt, submittedAt, summary|null, items: ServedItemDto[] | null, results: ResultItemDto[] | null}` (exactly one of `items` (in progress) or `results` (graded) is non-null; abandoned has neither); `ServedItemDto {position, questionId, concept:{id,name}, format, difficulty, prompt, options:[{key,text}]|null, response: ResponseDto|null, removed:boolean}` (never any key, feedback or quote); `ResultItemDto {position, questionId, concept, format, difficulty, prompt, options:[{key,text,isCorrect,wasChosen}]|null, yourResponse:ResponseDto|null, outcome:'correct'|'partial'|'incorrect'|'skipped'|'ungradable'|'removed', score:number|null, correctAnswer:string|null, feedback:{fuzzyMatch?:boolean, note?:string, source?:{materialTitle, sectionHeading, page, quote, state, href}|null}, canFlag:boolean}`; `AttemptSummary {total, answered, skipped, correct, partial, incorrect, ungraded, earned, possible}`; `ResponseDto` = the evidence `response` union; `SaveAnswerRequest {response: ResponseDto|null}`.

## 8. API specifications

All `/api/v1`, session auth, CSRF on writes, strict bodies, foreign ids 404, standard error body. Cursor pagination `limit` (default 20, max 50) and `cursor` (opaque), newest first.

| Method and route | Body | Success | Errors | Limit |
|---|---|---|---|---|
| `POST /subjects/{id}/questions/generate` | `GenerateQuestionsRequest` | 200 response above (idempotent: dedupe keys; a repeat generates 0 new) | 404 subject; 400 body | 10/min |
| `GET /subjects/{id}/questions?conceptId&status&limit&cursor` | | `{items:QuestionSummaryDto[], nextCursor}` | 404 | |
| `GET /questions/{id}` | | `QuestionDetailDto` | 404 | |
| `POST /questions/{id}/flag` | `FlagQuestionRequest` | `{questionId, status:'retired', excludedEvidence:n}`; idempotent (already retired returns the same with `excludedEvidence:0`) | 404 | 30/min |
| `GET /subjects/{id}/assessment-coverage` | | `CoverageDto` | 404 | |
| `POST /subjects/{id}/assessments` | `ComposeRequest` | 201 `ComposeResponse` (generates missing questions first, then selects) | 404 subject; 400 body; `validation_failed` + `reason:no_validated_questions` when nothing can be asked (and `skipped` lists why); `reason:concept_not_confirmed` when none of the requested concepts is confirmed | 20/min |
| `GET /subjects/{id}/assessments?limit&cursor` | | `{items:AssessmentDto[], nextCursor}` | 404 | |
| `GET /assessments/{id}` | | `AssessmentDto` | 404 | |
| `POST /assessments/{id}/attempts` | none | 201 `AttemptDto` (retake: same questions, new option order) | 404; 409 `reason:attempt_already_in_progress` with `details.attemptId` | 20/min |
| `GET /attempts/{id}` | | `AttemptDto` (`items` while in progress; `results` once graded) | 404 | |
| `PUT /attempts/{id}/answers/{position}` | `SaveAnswerRequest` | 200 `ServedItemDto` (saved draft; `response:null` clears) | 404; 409 `attempt_not_in_progress`; 400 `invalid_response` (option not offered, wrong type, text over 300) | 240/min |
| `POST /attempts/{id}/submit` | none | 200 `AttemptDto` with `results` (idempotent: a second call returns the same result, no second evidence) | 404; 409 if abandoned | 30/min |
| `POST /attempts/{id}/abandon` | none | 200 `AttemptDto` (no evidence is written) | 404; 409 if graded | 30/min |

Rules: the in-progress DTO never carries keys, feedback or quotes; results never include another learner's data; `retention_check` assessments are created only through the `AssessmentComposer` port by B9, but are visible in history and gradable through the same attempt endpoints.

## 9. Business logic

**9.1 Rule-based generation** (`RuleBasedGenerator`, `generatorVersion = "rule-1"`). Input: the subject's confirmed concepts (with aliases and topic) and, per concept, up to two verified evidence passages from `graph_evidence` re-checked with `strpos`. A passage is usable if 40 to 300 characters and it contains the concept name or an alias as a whole word (case-insensitive). Patterns, in this order, until `perConcept` is reached:
1. **cloze multiple choice** (`multiple_choice`): stem = passage with every occurrence of the name or alias replaced by `_____`; prompt `Which term completes this statement from your materials? <stem>`; options = the name plus three distractor names; difficulty `medium` if two or more distractors share the concept's topic, else `easy`.
2. **cloze short answer** (`short_answer`, difficulty `hard`): prompt `Fill in the blank: <stem>`; `accepted = [name, ...aliases]` (at most 4).
3. **true or false** (`true_false`, difficulty `easy`), one per concept, truth balanced by a hash of the concept id: the true form is the passage; the false form replaces the name by a distractor name D.
Distractors: other confirmed concept names, never an alias of the concept, never a name that contains or is contained in the concept name, preferring the same topic; for true or false, D must not be connected to the concept by any edge and must not already appear in the passage. Fewer than three eligible distractors means no multiple choice for that concept (not an error).
`dedupe_key = sha256(format + "|" + normalised stem + "|" + concept id)`. The generator never invents text: every prompt is the learner's own sentence with one term replaced or masked.

**9.2 Validation** (`validateCandidate`, shared by every generator, run before anything is stored). Rejects with a code: `prompt_length` (20 to 700); `shape` (multiple choice 3 to 5 distinct normalised non-empty options, exactly one key and it is an option; true or false boolean key; short answer 1 to 5 accepted answers each 1 to 80 characters); `answer_leak` (cloze stem still contains the name, an alias or an accepted answer as a whole word; a multiple choice correct option appears verbatim in the prompt); `distractor_conflict` (a distractor is a substring or superstring of the correct option, or an alias of it); `not_grounded` (no source whose quote exists in the material now, or the stem with its blank filled is not contained in the normalised quote; for a false statement, replacing D by the name must give the quote); `false_statement_found` (the false form occurs verbatim in the material, so it would be true); `concept_not_confirmed`; `duplicate` (dedupe key exists). Rejected candidates are not stored; the generate response returns counts and reason codes. Stored questions are `validated` with the list of passed checks in `validation`.

**9.3 Composition** (`compose`, in one request). (1) Resolve the requested concept ids through `ConfirmedGraphReader.resolveConcepts`; a concept that is not confirmed (or whose merge survivor is not) is skipped with `concept_not_confirmed`; if none remain, fail with that reason. (2) For each remaining concept with fewer than 3 live validated questions, run the generator for it (under an advisory lock per user and subject, so two requests do not race). (3) For each concept collect its `validated` questions (including those recorded under a concept id that now merges into it); verify their sources now; a question whose quote no longer exists is retired `source_changed` and not offered. (4) Select round robin across concepts until `size` or exhaustion: per concept prefer the lowest `seenCount` (graded answers by this learner to that question), then a format not yet used for that concept in this assessment, then the oldest `lastSeenAt`, then a stable hash of the seed. A concept that yields nothing is skipped `no_validated_questions`. (5) If nothing was selected: fail `no_validated_questions`. (6) Order the items by seeded shuffle with consecutive same-concept items separated where possible. Create the assessment, items, the first attempt (status `in_progress`, a random seed), and one `assessment_answers` row per item (`draft`, `option_order` shuffled by the seed for multiple choice). One transaction.

**9.4 Retake.** A new attempt on the same assessment: `attempt_no + 1`, new seed, new option order, same questions. A question retired since is shown as `removed` and will not be graded.

**9.5 Saving answers.** Validated against the served format: multiple choice `option` with a key from this answer's `option_order`; true or false `boolean`; short answer `text` trimmed, at most 300 characters; `null` clears. Whitespace-only text is stored as cleared. Only while `in_progress`.

**9.6 Grading** (`DeterministicGrader`, `gradingMethod = deterministic`, confidence 1).
- Multiple choice and true or false: correct (score 1) or incorrect (0).
- Short answer: `normalise(s)` = Unicode NFKC, lowercase, diacritics removed, punctuation turned to spaces (letters, digits and hyphens kept), whitespace collapsed, leading articles `a`, `an`, `the` removed. Exact normalised equality to any accepted answer is correct. Otherwise a **typing tolerance**: for an accepted answer of 5 or more characters, a Damerau-Levenshtein distance of at most 1 (at most 2 from 9 characters) is accepted as correct with `feedback.fuzzyMatch = true` ("accepted with a small spelling difference"). If the answer key carries `keywords.required`, the score is the fraction of required keywords present as whole words (exact match still scores 1): all present is 1, some present is **partial** (that fraction, strictly between 0 and 1), none is 0. No generator in v1 emits keyword keys; the grader supports them for later sources.
- Never graded: skipped, blank, or a response for a `removed` question (status `skipped` or `ungradable`, no evidence).
- `RubricGrader` (`ai_rubric`) is built and tested with a fake provider and not wired. If a question requires it and it is unavailable, the answer is `ungradable`, never incorrect.

**9.7 Submit** (`POST /attempts/{id}/submit`, one transaction). Lock the attempt row `FOR UPDATE`. If `graded`, return the stored result (idempotent). If `abandoned`, 409. For each answer: no response or blank means `skipped`; question retired for `quality_flag` or `invalid`, or version scrubbed means `ungradable` (reason `removed`); otherwise grade. For each graded answer insert one `assessment_evidence` row: `presentation_number = 1 + (count of evidence rows for this learner and question version)`, `context` = the assessment kind, `provenance.sourceGrounded = true` (guaranteed by validation), `observed_at = now()`. Compute the `summary`. Mark the attempt `graded`. If any evidence was written, `emit('evidence.recorded', dedupeKey 'attempt:<id>')` in the same transaction. After commit call `events.drainAfterCommit(userId)`. A failure anywhere rolls back everything; the attempt stays `in_progress`.

**9.8 Feedback.** For a graded answer: outcome, the correct answer as text, and the supporting source passage (verbatim quote, material title, section, page, link into the reader `links.studyMaterial`) only while that source is `verified` (re-checked on every read; otherwise the note says the passage is no longer available). Wording is neutral ("Correct", "Not quite", "Partly correct"); a wrong answer is never labelled a weakness. No AI explanation is generated.

**9.9 Scoring.** `earned = sum of scores of graded answers`, `possible = number of graded answers`. The screen says "7 of 9 answered correctly, 2 skipped". It never shows a percentage as knowledge, a level, a mastery or a grade.

**9.10 Flagging.** `POST /questions/{id}/flag`: in one transaction retire the question (`quality_flag`), set `excluded_reason = 'question_flagged'` and `excluded_at` on every evidence row for that question not already excluded, and emit `evidence.exclusion_changed` (evidence ids and concept ids). Idempotent.

**9.11 Material deletion** (`AssessmentMaterialHooks.onRemoved`, in the deletion transaction): mark every source of that material `source_removed` (erase quote, offsets, ids, heading); for each version whose only live sources are now gone, scrub it (`content_state = 'scrubbed'`, content cleared) and retire its question `source_removed`; **evidence stays and still counts** (PD-2). Attempts in progress show those items as `removed`; submit treats them as `ungradable`.

**9.12 Evidence reads** (`EvidenceReader`): scoped by `user_id` and `subject_id`; `listForConcepts` returns the newest `limit` rows oldest first; `listSince` pages by `seq`; excluded rows hidden unless asked; `countsBySubject` ignores excluded rows. Mapping to the contract is validated with the zod schema in tests.

**9.13 Concept coverage.** Per confirmed concept: validated question counts by format and difficulty, evidence count and sittings. A concept with no answers shows "No answers recorded yet" (not "weak", not "not assessed", which is B7's term).

## 10. User workflows

1. Learner opens **Practice**, picks a subject, sees which confirmed concepts have questions and which have answers recorded. 2. Picks concepts (or arrives from a recommendation with `?concepts=...&kind=...` pre-selected), kind (Practice or Check), size, and starts. Missing questions are generated first. 3. Answers one question at a time; can go back, skip, leave and resume (the hub shows "Continue"). 4. Reviews unanswered items and submits. 5. Sees the results: counts, each question with the correct answer and the source passage, a link to open it in the reader, and "Flag this question". 6. Retakes the same set, or starts another. 7. History lists sittings with their scores and a way to review. 8. Learner can delete the subject or a material at any time; deletion rules above apply.

## 11. UI and UX requirements

Pages: `/dashboard/practice` (hub: start form, concept coverage list, in-progress banner, history) and `/dashboard/practice/attempt/{id}` (runner, review step, results). Match the existing design language (`styles.ts`, cards, brand colours, `font-reading` for questions). One question per screen, progress dots, keyboard-operable radio groups, visible focus, `aria-live` for save and error messages, 44 px touch targets, reduced-motion respected, mobile first. Honest labels: a persistent line "Questions are built by rule from your confirmed concepts and your own materials. They are not written by AI." Empty states: no confirmed concepts (link to the Knowledge Map), no processed material (link to the library), no questions possible (say why per concept). Errors: plain words, retry, answers are never lost (drafts are saved on every change). Results never use "weak", "gap", "failed", percentages as mastery, streaks, XP, or confetti. Navigation: B6 adds the single **Practice** item to `lib/recallmap/nav.ts`.

## 12. Error handling

Standard error body; `details.reason` from `LEARNING_REASONS` (`concept_not_confirmed`, `no_validated_questions`, `attempt_not_in_progress`, `attempt_already_in_progress`, `question_retired`, `invalid_response`, `assessment_too_large`). No internal messages or SQL in responses. Submit is atomic and idempotent; a crashed submit leaves the attempt open. Engine problems: none on the deterministic path. Generation failures for one concept do not fail the others (reported per concept).

## 13. Security and authorization

Session auth on every route; identity only from the session; every repository function takes `userId` and filters by it; foreign ids are 404; composite owner keys in the database; CSRF on writes; strict bodies; per-learner rate limits; answer keys never sent before grading (tested at the DTO level); evidence immutable (trigger) and unreadable across learners (tested at port, repository and database level); a learner cannot create evidence by any route except submit; the composer port validates its input. Another learner's `assessment_id`, `attempt_id`, `question_id`, `conceptIds`, `materialId` are 404 or `skipped: concept_not_confirmed`, never data.

## 14. AI behaviour and limitations

None is used at runtime. Rule-based generation and deterministic grading are local and make no network call. The AI generator and rubric grader exist behind the gateway: **question generation** must return, for each question, the supporting quote, which the server verifies in the material; the answer text must occur in that quote (normalised containment) or the candidate is rejected; the same validator and the same grounding rule apply; a candidate without a verified quote is **rejected**, not stored as practice-only (PD-3). **Grading**: confidence below 0.75 is `ungradable`; AI never grades objective formats; AI cannot change a deterministic result. Neither is wired; enabling them is the DR-18 decision plus the cost and safety controls already listed as deferred.

## 15. Dependencies

Consumes: `confirmedGraph` port (real adapter). Provides: `evidence`, `assessmentComposer`. Uses: `LearningEvents` (kit). Reads baseline tables: `concepts` and `graph_evidence` (through the port and a read-only repository query), `materials`, `material_texts`, `chunks`. Depends on no other phase.

## 16. Mock interfaces for unavailable dependencies

None needed: B6 depends only on the baseline and the kit. Its own tests use the real graph through the database. (B7 and B9 use `MockEvidenceProvider` and `MockAssessmentComposer` in place of B6.)

## 17. Testing requirements

Unit (no DB): normalisation and typing tolerance; each grader outcome including keyword partial credit; every validation rule rejects what it should; generator output for fixed inputs (stem, options, accepted answers, deterministic with a seed); type handlers; structural AI gate (generator and grader import nothing from providers, `phases/b6.ts` imports no AI classes); composer input validation. Database (real PostgreSQL, real session path, sample subject): generation produces only grounded, valid questions and is idempotent; every stored source quote exists in its material; in-progress DTOs contain no key, feedback or quote; compose selection (round robin, fewest seen first, skipped reasons, no empty assessment); retake reshuffles options and keeps questions; save-answer validation; submit grading and exactly one evidence row per graded answer; skipped and blank create no evidence; submit twice yields one set of evidence and one event; concurrent submits yield one; presentation number increments on retake; evidence contract validity (every row parses with `assessmentEvidenceSchema`); `EvidenceReader` ordering, cursor, exclusion, counts; evidence immutable (trigger refuses updates; exclusion cannot be cleared); flagging excludes evidence and emits the event once; material deletion erases quotes and question text, retires, keeps evidence, in-progress attempt degrades to `removed`; merged concept still serves its questions; deleted concept retires; unconfirmed concept skipped; isolation (learner B gets 404 for A's question, assessment, attempt, flag, submit; port and repository reads return nothing; the database refuses cross-learner rows); rate limits; the event outbox rows exist in the same transaction (rollback test). Component tests (jsdom): runner keyboard operation, draft saving, review step, results rendering (correct, partial, incorrect, skipped, removed), flag, no forbidden words, honest generator label, empty states. Real server (e2e script section): auth, CSRF, compose, answer, submit, results, no key leak, cross-learner 404, deletion erasure. Mutation checks: unscoped evidence read, key leak in served DTO, evidence written for a skipped answer, source grounding skipped in validation, exclusion not applied on flag, material hook not erasing, immutability trigger removed.

## 18. Acceptance criteria

B6 is done when: all tests above pass; evidence written for every graded answer validates against `assessmentEvidenceSchema`; no evidence exists for skipped, blank, ungradable or ungrounded answers; deleting a material leaves no quote or question text from it anywhere in B6 tables; evidence is immutable and cross-learner reads return nothing; the practice screens work end to end on the sample subject and on a learner-owned subject through the rule-based generator; no UI text uses forbidden words; the AI gate tests pass; `migrations.test.ts` lists the eight new tables; docs, deferred items and the manifest are updated; `drizzle-kit generate` reports no schema changes.

## 19. Implementation sequence

(1) Schema and migration with triggers; (2) text helpers, type handlers, graders, validator (unit tests); (3) rule-based generator (unit tests); (4) repository and question service (DB tests); (5) assessment service: compose, attempts, answers, submit, evidence, events (DB tests); (6) evidence reader and composer ports; (7) material hook, flagging; (8) contracts, handlers, routes, phase runtime; (9) UI; (10) e2e script, mutation checks, docs, packaging.

## 20. Migration strategy

One additive migration `0006_assessment` (reserved), from `src/server/db/schema/assessment.ts` only, with hand-appended triggers after a `--> statement-breakpoint`. No existing table is altered. Update `tests/server/db/migrations.test.ts` (B6 does it for its own tables; the integration owner reconciles the four lists).

## 21. Integration instructions

Merge B6 first. Its runtime registers `evidence` and `assessmentComposer` ports and the `materialHooks`; B7 and B9 consume them with no change. Integration owner: copy `0006_assessment.sql` and its journal entry; add the Practice navigation line if not present; add the dashboard "Continue practice" widget if wanted (B6 provides `components/recallmap/practice/ContinuePractice.tsx`); run the conformance test `tests/server/assessment/evidence-conformance.test.ts` against `MockEvidenceProvider` to confirm the mock still matches the real reader.

## 22. Deferred work

Manual question authoring and editing; AI generation and AI-rubric grading (DR-18); more formats (multi-select, ordering, matching, numeric); questions from the concept summary and from prerequisite edges; timed checks; per-question feedback rating; question bank search and bulk retire; auto-abandon of stale attempts; archiving old evidence; export of a learner's evidence. All recorded in `docs/engineering/DEFERRED_ENGINEERING.md`.

## 23. Known risks and edge cases

Rule-based questions are only as good as the source sentences; some sentences give awkward blanks (mitigation: validation, flagging, honest label). A false true-or-false statement could still happen to be true in a way the checks cannot see (mitigation: the verbatim-absence check, balanced use, easy difficulty with the smallest weight). Material re-processing changes chunk ids but not text; quotes are re-checked by text, not by id. Very short subjects may yield few questions (reported, not hidden). Retaking the same questions inflates familiarity: the policy halves the weight of each repeat (`presentationNumber`). A concept merged after questions exist keeps serving them under the survivor. Skipping everything creates no evidence (correct, by PD-4). Two browser tabs on one attempt: the last saved draft wins; submit is idempotent.

## 24. Decisions recorded

**BLOCKED — PRODUCT DECISION REQUIRED (PD-2, PD-3, PD-4, PD-6):** work proceeds on the recommended defaults stated in the master plan (evidence survives deletion of its source material; only source-grounded questions yield evidence; skipped answers yield no evidence; rule-based generation on the learner's own material is allowed). Each is a single clearly marked place in the code. Additional B6 decisions (DR-43): one evidence row per answer for the question's primary concept only; review sessions reuse B6 assessments of kind `retention_check` (no second grading pipeline); stored question statuses are only `validated` and `retired`; evidence rows are immutable except a one-way exclusion; questions are per learner and per subject (never shared across learners).
