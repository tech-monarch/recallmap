# RecallMap: Proposed Database Schema

**Status: PROPOSED. No migrations exist and none have been generated.** Drizzle ORM on PostgreSQL (Aiven) with pgvector. Last updated 2026-11-04.

## 1. Conventions

- UUID primary keys (`uuid`, generated in the application, UUIDv7 if available for index locality; confirm in B1). `timestamptz` everywhere. `created_at`/`updated_at` on mutable tables.
- Every learner-owned row carries `user_id` (denormalized where it avoids a join on the hot path) and every repository function requires it.
- Enums as Postgres enums or `text` + `CHECK` (decide in B1; `text` + `CHECK` is easier to migrate).
- Soft delete (`deleted_at`) only where history references the row (concepts, materials). User-requested deletion ends in a hard delete job (see section 6).
- Forward-only Drizzle migrations, expand/contract for breaking changes, each migration applied in CI against a throwaway database. `CREATE EXTENSION IF NOT EXISTS vector` is its own migration and needs a privileged role on Aiven (verify, DR-03).

## 2. Shared curriculum templates versus learner subject instances

**Rule: a learner can never mutate a template.** Templates are reusable and versioned; a learner's subject is a separate row that *references* a pinned template version and copies nothing back.

| Table | Key columns | Notes |
|---|---|---|
| `curriculum_templates` | id, slug (unique), title, education_system, board, level, status (draft/published/retired), created_by, created_at | `education_system` is data, not code: no country is hardcoded |
| `curriculum_versions` | id, template_id FK, version int, status, published_at, notes; unique (template_id, version) | **immutable once published**; changes make a new version |
| `curriculum_nodes` | id, version_id FK, parent_id self-FK, kind (subject/topic/objective), code, title, description, position | one tree per version; holds subjects and learning objectives |
| `subject_instances` (the learner "subject") | id, user_id FK, title, description, curriculum_version_id FK null, status (active/archived/deleting), created_at | null version = independent / self-directed learning |

A concept may reference `curriculum_node_id` (nullable) to align with an objective. A learner can move to a newer template version only through an explicit action that records what changed (no silent migration). `subject_curriculum_links` is **not** created: the pinned version plus `concepts.curriculum_node_id` covers the need (decision DR-09 confirms who authors templates).

## 3. Tables by module

### Identity

| Table | Columns (important) | Keys / indexes |
|---|---|---|
| `users` | id, email, email_verified, name, avatar_url, status, onboarded_at, deletion_requested_at, created_at | unique(email) |
| `auth_identities` | id, user_id FK, provider ('google'), provider_subject, created_at | unique(provider, provider_subject). Separate from `users` so account linking is explicit and future providers need no user-table change |
| `sessions` | id_hash (pk), user_id FK, created_at, last_seen_at, expires_at, revoked_at, user_agent | index(user_id), index(expires_at). Only the hash of the opaque token is stored |
| `oauth_states` | state_hash (pk), code_verifier_enc, redirect_to, expires_at | short-lived (minutes); deleted on use |
| `app_preferences` | user_id (pk FK), theme, map_layout ('hierarchical'/'dynamic'), accessibility jsonb, updated_at | application preferences |
| `learning_preferences` | user_id (pk FK), goals, education_level, curriculum_template_id null, explanation_style[], explanation_depth, question_difficulty, pace, revision_preferences jsonb, updated_at | learner-controlled; AI may *suggest* changes, never write here |

### Materials and documents

| Table | Columns | Keys / indexes |
|---|---|---|
| `materials` | id, user_id, subject_id FK, kind (file/pasted_text), original_filename, declared_mime, detected_mime, size_bytes, sha256, storage_key, status, failed_stage, error_code, page_count, extraction_method (text_layer/ocr/native), uploaded_at, processed_at, deleted_at | index(subject_id), index(user_id, status); unique(user_id, subject_id, sha256) to catch duplicate uploads |
| `processing_runs` | id, material_id FK, user_id, stage, status, attempt, pipeline_version, job_id, error_code, started_at, finished_at | index(material_id, stage); supports retries and audit |
| `material_sections` | id, material_id FK, ordinal, heading, page_start, page_end | unique(material_id, ordinal) |
| `chunks` | id, material_id FK, section_id FK, user_id, subject_id, ordinal, text, token_count, char_start, char_end, page, embedding vector(N), embedding_model, embedding_dim | `N` fixed per model (DR-06). Vector index see 5. char offsets and page make citations verifiable |

Status model (Proposed): `uploaded -> queued -> processing -> extracting -> embedding -> generating_concepts -> awaiting_review -> ready`, plus `failed` (with `failed_stage`, `error_code`). `ready` is set only when every required stage succeeded and the learner has confirmed the graph; a material that fails is never shown as processed.

### Knowledge graph (subject structure, learner independent)

| Table | Columns | Notes |
|---|---|---|
| `concepts` | id, user_id, subject_id FK, parent_id self-FK null, kind (topic/subtopic/concept), name, description, curriculum_node_id null, provenance (ai_generated/manual/edited), review_status (proposed/confirmed/rejected), generated_by_run_id null, created_at, updated_at, deleted_at | unique(subject_id, lower(name)) among non-deleted; index(subject_id, parent_id) |
| `concept_prerequisites` | concept_id FK, prerequisite_id FK, relation_type (prerequisite/related), provenance, review_status, confidence (AI only), rationale, created_at | pk (concept_id, prerequisite_id, relation_type); CHECK concept_id <> prerequisite_id; acyclicity for `prerequisite` edges validated in the service on every write |
| `concept_sources` | id, concept_id FK or edge ref, chunk_id FK, quote_start, quote_end, verified bool, verified_at | AI-claimed sources are checked against the stored chunk text; unverified claims are rejected, never shown as citations |
| `concept_revisions` | id, concept_id, user_id, actor (user/ai), change jsonb (before/after), at | edit history and provenance trail |

`relation_type = 'related'` is optional for the dynamic layout; MVP may ship prerequisite-only (DR-10).

### Assessment and evidence (learner specific)

| Table | Columns | Notes |
|---|---|---|
| `questions` | id, user_id, subject_id, concept_id FK, current_version_id | stable identity across edits |
| `question_versions` | id, question_id FK, version, type (multiple_choice/true_false/short_answer; extensible), prompt, options jsonb, answer_key jsonb, rubric jsonb, explanation, difficulty (easy/medium/hard), origin (ai/manual), prompt_version, model, status (draft/validated/retired), quality_flag, created_at | **immutable**; edits create a new version, so past attempts always point at exactly what the learner saw (this replaces separate attempt snapshots) |
| `assessments` | id, user_id, subject_id, kind (practice/check/follow_up/retention_check), title, created_at | assessment definition |
| `assessment_items` | assessment_id FK, question_version_id FK, position | pk (assessment_id, position) |
| `attempts` | id, user_id, assessment_id FK, activity_id FK null, started_at, completed_at, status | index(user_id, completed_at) |
| `answers` | id, attempt_id FK, question_version_id FK, response jsonb, grading_method (deterministic/ai_rubric), score numeric(3,2), is_correct, grading_confidence, grading_status (graded/pending), feedback_text, answered_at, graded_at | separates **evaluation** (score) from **feedback** (text); feedback can be regenerated without touching the score |
| `evidence` | id, user_id, concept_id FK, answer_id FK null, kind (observed_correct/observed_incorrect/observed_partial/inferred_misconception), is_inferred bool, weight_inputs jsonb (format, difficulty, repeat_n), summary, confidence (inferred only), created_at | observed evidence is derived from graded answers; **inferred rows are never used by the state engine** |
| `policy_versions` | version (pk), config jsonb, effective_from, notes | immutable snapshot of thresholds |
| `learner_concept_states` | (user_id, concept_id) pk, state (not_assessed/partial/demonstrated/suspected_gap), policy_version FK, derivation jsonb, last_evidence_at, computed_at | **derived cache** |
| `learner_state_transitions` | id, user_id, concept_id, from_state, to_state, policy_version, derivation jsonb, reason (new_evidence/policy_recompute), at | append-only state history |
| `revision_status` | (user_id, concept_id) pk, status (not_scheduled/scheduled/due), due_at, last_reviewed_at, interval_days, schedule_version | **separate from knowledge state**. "Needs review" is a display label computed from state + revision, never a stored state. Table exists from B6/B7 design; scheduler engine is built later (C12) |

### Activities, history, recommendations

| Table | Columns | Notes |
|---|---|---|
| `activities` | id, user_id, subject_id, type (study_session/assessment/upload/revision/tutor), status (completed), title, summary, intervention jsonb null, follows_activity_id null, material_id/concept_id/attempt_id/conversation_id (nullable refs), started_at, completed_at | append-only record of real events; mirrors `LearningActivity` in `lib/recallmap/types.ts`. History is never reconstructed by AI |
| `recommendations` | id, user_id, subject_id, concept_id, rule_code, eligibility_inputs jsonb, rank, ai_explanation, status (offered/accepted/dismissed/completed/expired), policy_version, created_at, acted_at, resulting_activity_id null | separate from `activities`; rule_code proves it passed deterministic eligibility |

### Tutor and AI

| Table | Columns | Notes |
|---|---|---|
| `conversations` | id, user_id, subject_id, material_id null, concept_id null, created_at, deleted_at | user can delete |
| `messages` | id, conversation_id FK, role, mode, content, grounding jsonb ([{segment, basis: grounded/general/unsupported, chunk_ids[], verified}]), model, prompt_version, token_in, token_out, created_at | citations are stored only if verified |
| `ai_usage` | id, user_id null, feature, task (see pipeline doc), model, key_slot ('primary'/'secondary'), attempt, fallback bool, outcome, latency_ms, tokens_in, tokens_out, est_cost, created_at | **never stores a key**; used for budgets, alerts, cost per feature/user |

### Operations and compliance

| Table | Purpose |
|---|---|
| `deletion_requests` | id, user_id, scope (material/subject/conversation/account), target_id, status (pending/executing/done/failed), requested_at, completed_at; user-visible data is hidden immediately and removed by a job |
| `audit_events` | id, user_id null, action (sign_in, sign_out, session_revoked, deletion_requested, secondary_ai_enabled...), request_id, ip_hash, at. Security events only, no learner content |
| `backup_runs` | id, kind, object_key, sha256, size_bytes, status, verified_at, created_at |
| `pgboss.*` | owned by pg-boss (own schema) |

Evaluated and **not** added: assessment-attempt snapshots (immutable `question_versions` already serve), `subject_curriculum_links` (covered by pinned version), a separate `embeddings` table (stored on `chunks`; split only if models multiply).

## 4. Entity relationships

```mermaid
erDiagram
  users ||--o{ auth_identities : has
  users ||--o{ sessions : has
  users ||--|| app_preferences : has
  users ||--|| learning_preferences : has
  curriculum_templates ||--o{ curriculum_versions : versions
  curriculum_versions ||--o{ curriculum_nodes : contains
  users ||--o{ subject_instances : owns
  curriculum_versions ||--o{ subject_instances : "pinned by"
  subject_instances ||--o{ materials : has
  materials ||--o{ material_sections : has
  material_sections ||--o{ chunks : has
  subject_instances ||--o{ concepts : has
  concepts ||--o{ concept_prerequisites : "from"
  concepts ||--o{ concept_sources : cites
  chunks ||--o{ concept_sources : "cited by"
  concepts ||--o{ questions : has
  questions ||--o{ question_versions : versions
  assessments ||--o{ assessment_items : has
  question_versions ||--o{ assessment_items : used_in
  assessments ||--o{ attempts : taken_as
  attempts ||--o{ answers : has
  answers ||--o{ evidence : yields
  concepts ||--o{ evidence : about
  concepts ||--o{ learner_concept_states : "derived state"
  concepts ||--o{ revision_status : schedule
  subject_instances ||--o{ activities : records
  subject_instances ||--o{ recommendations : gets
  subject_instances ||--o{ conversations : has
  conversations ||--o{ messages : has
```

## 5. Indexing and vector search

- B-tree: all FK columns; `(user_id, ...)` composites on hot reads: `attempts(user_id, completed_at desc)`, `activities(user_id, subject_id, completed_at desc)` for cursor pagination, `evidence(user_id, concept_id, created_at desc)`, `answers(attempt_id)`.
- Vector: per-subject corpora are small, so start with **exact** cosine search filtered by `subject_id`/`user_id` (no ANN index). Add HNSW (`vector_cosine_ops`) only when measured latency requires it. Reason: HNSW combined with a selective `WHERE` can return fewer rows than requested unless iterative scans are available (pgvector version dependent; verify on Aiven).
- Candidate model `gemini-embedding-2` (or `-001`), output dimension 768 or 1536 (recommended sizes; vector spaces of the two models are incompatible, so a model change means re-embedding). `vector` indexes have a dimension limit (verify at B1); this is another reason to start without an index. Embedding model and dimension are not yet chosen (DR-06); `embedding_model`/`embedding_dim` are stored so models can change by re-embedding.

## 6. Authoritative versus derived data

| Authoritative (source of truth) | Derived (rebuildable) |
|---|---|
| answers, evidence (observed), question_versions, attempts, activities, materials + R2 objects, concepts/prerequisites (with provenance), messages, preferences, sessions | learner_concept_states (recomputable from evidence + policy_version), progress and trend read models, recommendations' *eligibility* (the stored row is a record of what was offered), chunk embeddings (re-embeddable), `revision_status.due` (recomputed by the scan job from schedule rules) |

`learner_state_transitions` is append-only history, not a cache. A policy change recomputes `learner_concept_states` from evidence and appends transitions with `reason = policy_recompute`; evidence is never rewritten.

## 7. Deletion and retention

- Material delete: soft-delete row, enqueue job: delete R2 object, chunks, embeddings; concepts sourced only from it keep their data but lose `concept_sources` (flagged "source removed").
- Subject delete: cascade through materials, concepts, questions, attempts, evidence, states, activities, recommendations, conversations.
- Account delete: sessions revoked immediately, data hidden, then a deletion job removes DB rows, R2 objects, and derived artifacts; backups age out under the retention policy (documented in `docs/compliance/DATA_RETENTION_POLICY.md` when drafted).
- FKs use `ON DELETE CASCADE` only inside a learner's own subtree; template tables never cascade from learner deletes.

## 8. Migration strategy

Drizzle Kit generates SQL migrations committed to the repo; applied by a controlled deploy step, never at app boot in production. Rules: additive first, backfill in the worker, then remove old columns in a later release; each destructive migration requires a verified restore point. The schema tests run all migrations on an empty database in CI and assert the pgvector extension and key constraints.

## 9. Implemented in B1a (2026-11-07)

Migration `drizzle/0000_identity_foundation.sql` (generated by Drizzle Kit, applied and tested on a local PostgreSQL 16 only; **not yet applied to Aiven**). Schema source: `src/server/db/schema/identity.ts`. It creates **no extension** (pgvector is deliberately deferred until the Aiven acceptance test passes).

| Table | Notes versus the proposal above |
|---|---|
| `users` | as proposed; unique index on `lower(email)`; `status` check (`active`, `suspended`, `deleting`) |
| `auth_identities` | as proposed; unique (`provider`, `provider_subject`); provider check currently allows only `google` |
| `sessions` | `id_hash` primary key (token hash only), `expires_at`, `last_seen_at`, `revoked_at`, `replaced_by_id_hash`, `user_agent`, `ip_hash` (keyed hash, never a raw IP) |
| `oauth_states` | as proposed (`code_verifier_enc` is filled by the auth module in B2) |
| `app_preferences`, `learning_preferences` | as proposed, with check constraints (theme, layout, goals length 300); `curriculum_template_id` is **not** present yet (added in B3 with its foreign key) |
| `worker_heartbeats` | **new, operational**: lets the app tell a running worker from a sleeping service; no learner data |

Everything else in this document remains **Proposed** and unimplemented. Verified by tests: constraints, cascades, idempotent re-run of migrations, ownership scoping (`tests/server/db/*.test.ts`).

### Added in B2 (2026-11-08)
Migration `drizzle/0001_oauth_nonce.sql`: `oauth_states.nonce_hash text NOT NULL DEFAULT ''` (SHA-256 of the nonce bound to a sign-in; the ID token's nonce must hash to it). No other schema change. `oauth_states.code_verifier_enc` now holds the PKCE verifier sealed with AES-256-GCM (key derived from `SESSION_SECRET`); rows are deleted on first use and expired rows are removed when a new sign-in starts. Applied and tested on local PostgreSQL 16 only (not on Aiven).

## B3 as built (2026-11-29)

This document describes the original plan. What B3 actually built is smaller and differs in places; the authoritative description is `docs/handoff/CURRENT_PROJECT_STATE.md` section 7b and `src/server/db/schema/library.ts`, migration `drizzle/0002_library_foundation.sql`. Differences: curriculum is generic (`audience`, free-text level and period labels, immutable published versions, DR-32); `subjects` carry `context` (school, tertiary, independent); `materials` hold status, stage, error code and message, SHA-256 and attempts directly; `material_texts`, `material_sections` and `chunks` store text with character offsets; ownership uses composite `(id, user_id)` foreign keys; **not built:** `processing_runs`, deletion-request records, embeddings columns, concepts and every table after B3.

## B4 as built (2026-11-29)

Authoritative: `src/server/db/schema/graph.ts`, migration `drizzle/0003_knowledge_graph.sql`, and `docs/handoff/CURRENT_PROJECT_STATE.md` section 7c. Differences from the plan above: concepts carry `origin` and `review_status` (proposed, confirmed, rejected; rejected rows are tombstones), `locked_fields` and `merged_into_id`; `concept_aliases` separates weak AI aliases from names the learner retired; connections are `concept_edges` with `basis` (stated, inferred, learner); evidence is `graph_evidence` with three states and a CHECK that a removed source leaves no content; plus `merge_suggestions`, `extraction_runs` (with pending proposals and an input cursor) and `graph_revisions`. **Not built:** embeddings columns, concept hierarchy, and every table after B4.

## B5 additions (2026-12-03): migration `0004_companion`

`conversations(id, user_id, subject_id, title, focus_concept_id, message_count, created_at, updated_at, last_message_at)` with `UNIQUE (id, user_id)` and a composite foreign key `(subject_id, user_id)` to `subjects` (cascade). `conversation_messages(id, conversation_id, user_id, ordinal, role, intent, status, error_code, text, segments, grounding, engine_kind, engine_name, model, used_concepts, search_terms, created_at)` with a composite foreign key `(conversation_id, user_id)` (cascade), `UNIQUE (conversation_id, ordinal)` and CHECKs on role, intent, status, engine, grounding, and that a learner message has no segments or engine. `message_sources(id, message_id, user_id, label, material_id, chunk_id, material_title, section_heading, page, quote, char_start, char_end, state, state_changed_at)` with a composite foreign key `(message_id, user_id)` (cascade); `material_id` and `chunk_id` deliberately have no foreign key (the deletion path rewrites these rows); CHECKs: a verified source has quote, offsets and material; a `source_removed` source has none of quote, offsets, ids or heading. `chunks_fts_idx`: GIN on `to_tsvector('english', text)`. No extension required. Retention: deleting a subject, a conversation or a user removes everything beneath; deleting a material erases the quotes its replies showed.


## B5.5 note (2026-12-04): names that supersede this plan
The tables planned earlier in this document as `concept_prerequisites`, `concept_sources`, `conversations` with `messages`, `questions`, `question_versions`, `attempts`, `answers`, `evidence`, `activities` and a per-phase `policy_versions` were **superseded** by the tables actually built (`concept_edges`, `graph_evidence`, `conversations`, `conversation_messages`, `message_sources`) and by the reserved B6 to B9 tables (`assessment_questions`, `assessment_question_versions`, `assessment_question_sources`, `assessments`, `assessment_items`, `assessment_attempts`, `assessment_answers`, `assessment_evidence`, `learner_concept_states`, `learner_state_transitions`, `misconception_patterns`, `learning_goals`, `recommendations`, `revision_status`, `review_sessions`, `review_outcomes`) plus the shared kit tables. See `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md` section 4 and section 22.
