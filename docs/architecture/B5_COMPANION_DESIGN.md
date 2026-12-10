# B5: AI Learning Companion (design as built, 2026-12-03)

**What B5 is.** A subject-aware conversation experience that answers from the learner's own materials and their **confirmed** concept map, shows where every answer comes from, and says plainly when the materials do not contain an answer. **What it is not (yet):** an AI. No model is connected. The only engine in the running application is a local, deterministic **simulated companion** that arranges what the materials already contain. Everything around it (retrieval, citation checking, persistence, isolation, deletion, interface) is real, and is what a real model will plug into.

## The turn
1. The learner's message is stored first (never lost, even if the reply fails).
2. Context is built from the learner's data only: confirmed concepts (named in the question, or carried over from the previous turn or the conversation's focus), their confirmed prerequisites, dependents and related concepts (confirmed connections between confirmed concepts only), the graph's verified evidence for those concepts, and Postgres full-text search over the subject's processed materials. A passage must match enough of the question: every term of a short question, at least 60% of a longer one. One common word never makes a source.
3. The engine returns pieces: its own words, quotes (by label only), concept references (by id only).
4. `groundDraft` validates the reply **whatever the engine is**: invented citations are removed; a "source" claim left without a real citation is relabelled "general knowledge"; general and note pieces carry no citations; a quote without a real source is dropped; a concept is shown only if it is a confirmed concept that was in the context. Grounding (`source`, `map_only`, `general`, `none`) is computed from what survived.
5. The reply and its sources are stored. If the engine fails or times out (45 s), a `failed` reply is stored and the screen offers **Try again**, which answers in place.

## Data (migration `0004_companion`)
`conversations` (per subject), `conversation_messages`, `message_sources`. Composite `(id, user_id)` keys make a cross-learner row impossible in the database. Message text **never contains a quote from a material**: quotes live only in `message_sources`, and concept pieces store only the concept id (the summary is read live), so deleting a material erases its quotes in the same transaction (database CHECK, like graph evidence) and no second copy of a concept summary exists. Sources are re-checked against the current text on every read (`verified`, `unverifiable`, `source_removed`). Deleting a subject or a conversation removes everything beneath it. `chunks_fts_idx` (GIN full-text) speeds retrieval.

## The AI gate (DR-18, DR-37 unchanged)
- `composition` → `createCompanionRuntime` builds the **simulated engine**. It imports nothing from the AI gateway, contains no `fetch`, and reads no key; `tests/server/companion-unit.test.ts` enforces that structurally, and that nothing in the application imports `ai-engine.ts`.
- `GatewayCompanionEngine` (`ai-engine.ts`) is built and tested against a fake provider. It reaches a model only through `AiGateway`, where `tutor_reply` is learner content: in synthetic mode the gateway refuses it before any provider is contacted (tested: provider call count 0). The gateway was **not** modified.
- **To enable a real model** (only after the owner approves a provider, DR-18): configure the provider adapter and `AI_DATA_MODE=real` as the gateway requires, then change the one `engine` line in `modules/companion/runtime.ts` to `new GatewayCompanionEngine(gateway, { name, model })`. Run the real-model evaluation first (deferred row 33).
- **Decision to confirm (DR-39):** the simulated engine runs on the learner's **own** material, because it is local and non-generative (nothing leaves the process). B4 refused the learner's own material even for its local test extractor. To restore that stricter stance for the companion, restrict retrieval to `materials.data_source = 'synthetic'` in `CompanionRetrieval` (two queries).

## What the simulated companion honestly does
Ask: concept card from the map, up to two passages (one or three by the learner's saved depth preference), what it builds on. Simpler: says it cannot reword, shows the shortest passage and the ideas it builds on. Deeper: further passages, what builds on it, related ideas. Example: example passages if the materials have them, otherwise says so. Prerequisites and related: confirmed connections. Analogy and step-by-step are not offered (the screen shows only what the engine's `info.intents` lists) and free-text requests for them are answered with a plain statement of the limit.

## Integration points kept for later milestones
Messages record intent, engine, grounding and used concepts, so later assessment and learner-intelligence work can read them. B5 computes **no** mastery, grading, recommendation or schedule.
