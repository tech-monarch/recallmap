# B4 knowledge graph: design (approved by the owner on 2026-11-29)

Status: **implemented**. This records the decisions that would be expensive to change later, as approved, with the owner's five refinements folded in. Where the code is the authority, it is named. The decision ids are DR-35 to DR-38.

## What a concept is, and how it keeps its identity (DR-35)
- A concept's UUID never changes and is never reused. Edits, merges and regeneration all keep it. Learners can merge; the losing row stays with `merged_into_id` so later references (questions, progress) still resolve.
- **Automatic matching is exact only:** the same normalised name (case, accents, punctuation, a leading article), or a name the learner retired by renaming or merging (a strong alias). Ambiguity (a retired name pointing at several concepts) never auto-matches.
- **Similar names never merge.** Similarity produces a *merge suggestion* for the learner. Names differing only by a number or ordinal ("first normal form" and "second normal form") are never even suggested. The extractor's own claim that something is an existing concept is only a hint for a suggestion. A dismissed suggestion is never re-offered.
- Extractor-supplied aliases are weak: they are stored but never used to match.

## Source grounding (DR-35, DR-36)
- Every AI concept and every quoted connection carries evidence rows: material, absolute character offsets into the stored text, and the quote itself. The extractor returns verbatim quotes; the server finds them in the chunk they cite and computes the offsets itself. A concept with no verifiable quote is dropped and listed in the run report.
- A connection with no direct quote is allowed (prerequisites are often implied) but is stored as `basis = inferred`, needs a one-sentence rationale, and is shown as "inferred". A connection that *claims* a quote that cannot be verified is dropped, never silently downgraded to inferred.
- **Evidence provenance (owner refinement 2).** Three states, enforced by the database: `verified` (the quote is found in the current text; the study view can open the material at that passage), `unverifiable` (the material still exists but re-processing changed its text so the quote cannot be located; shown as history, never as proof), `source_removed` (the material was deleted). Reading evidence always re-checks it against the current text. On deletion the quote, offsets and ids are **erased in the same transaction** (a CHECK constraint refuses anything less); only a title snapshot stays, and the learner can clear those records. Pending proposals and unread input that came from a deleted material are scrubbed too. When deleting, the learner may also remove AI concepts that came only from that material; concepts they accepted, edited or connected are always kept and counted.

## Learner work and regeneration (DR-35)
- `review_status` is the single switch: `proposed`, `confirmed`, `rejected`. Learner-made concepts are confirmed at once. Later stages must read **confirmed data only**.
- Rejecting an AI concept or connection leaves a **tombstone**: regeneration skips it (and lists it in the report) and never proposes it again; the learner can restore it. Rejecting a concept rejects its connections with it and remembers them, so restoring brings them back.
- The extractor never changes a confirmed or learner-made concept (it may only add evidence), never overwrites a field the learner edited (those are locked), and refreshes only untouched proposals. A renamed concept keeps its old name as an alias so the old name cannot come back as a new concept. Nothing is ever deleted by regeneration.
- **Atomic regeneration (owner refinement 4).** Stage 1 reads and calls the model and writes nothing to the graph. Stage 2 runs in one transaction under a per-subject lock: it re-reads the graph as it is *now*, re-checks every quote against the current text, reconciles, and writes. If anything fails, nothing is written. Learner actions take the same lock, so an edit made while the model was working is already committed when stage 2 reads, and is respected. Only one run per subject at a time; a run that never finished is expired, not blocking forever.
- **Caps never discard output (owner refinement 3).** At most 60 new concepts per run, 300 per subject, 4 related connections per concept added at once, and a limit on how much material a run reads. Valid output over a cap is kept as pending work in the run (and unread input in a cursor), the report says what was added, what is waiting and why, and **Continue** (or **Try again** after a failure) processes the rest. Invalid output (unverified quote, loop, unknown concept, low confidence) is dropped *with a reason*, never resumed.

## Relationships (DR-35)
- `prerequisite` (from must be understood before to) and `related` (stored once per pair). The prerequisite graph is kept acyclic over everything not rejected: an AI connection that would close a loop is dropped with the loop named, a learner connection that would is refused with the loop shown, and a merge that would is refused and changes nothing. No self-connections; both ends in the same subject (composite foreign keys).
- A confirmed connection needs both concepts confirmed. Drawing a connection the AI proposed (or you rejected) makes it yours and confirmed.

## The AI gate (owner refinement 5, DR-37)
Real learner material is never sent to any extractor or provider. Enforced three independent ways: the service refuses to start a run on learner material (and says why), the worker re-checks at the moment of use and fails before any provider call, and the AI gateway itself refuses learner-derived prompts in synthetic mode. The only extractor is a rule-based test extractor (clearly labelled "not AI") that reads synthetic sample material. Enabling a real provider is a deliberate, owner-approved change to `createGraphRuntime` and `AI_DATA_MODE`. The learner can still build a graph by hand on their own material.

## Graph experience (DR-38)
React Flow (v12, MIT) for the interactive canvas and dagre (MIT) for automatic layered layout; nothing hand-built. Prerequisites sit above what needs them. AI suggestions are dashed with an "AI suggestion" badge, accepted ones solid, the learner's own marked "Yours"; nothing relies on colour alone. A list view carries the same information for keyboard, screen-reader and phone use. Learners drag concepts (positions are kept), draw prerequisites by dragging between concepts, accept, edit, reject, merge and restore, and review all suggestions (with the evidence for each) in one panel.

## Not in B4
Splitting a concept, a concept hierarchy, embeddings, and using understanding states (assessment is B5).
