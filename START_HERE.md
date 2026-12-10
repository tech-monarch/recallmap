# START HERE

RecallMap is an adaptive learning and retention platform (for students generally: school pupils, university and polytechnic learners and independent learners; not exam preparation). This repository contains a front-end prototype, a tested backend foundation, Google sign-in (tested against a mock only) and, since 2026-11-29, a working subject and document library (curriculum outlines, uploads, processing, reading). The knowledge graph (concepts, prerequisites, evidence, review, merge) is built, but only sample material goes through the rule-based test extractor: your own material is never extracted until a provider is approved. The tutor, assessment and progress features are **not built yet** and show demonstration data only when signed out.

**If you are an AI agent or a new developer, read `docs/handoff/NEXT_AI_START_HERE.md` first**, then follow its reading order. The handoff package is in `docs/handoff/`. Do not trust documents over the code: verify, then correct the documents.

First commands (Node 24, see `.nvmrc`):

```bash
npm ci
npm run validate          # typecheck, lint, tests, import-cycle check
node scripts/check-docs.mjs   # do the handoff documents match the code?
```

Do not start a new milestone without the owner's explicit authorization. No paid services, no credentials in chat or Git, no real learner data to AI providers.

**B5 (2026-12-03):** the AI learning companion is built with a **simulated** engine (no AI model, no provider; `docs/architecture/B5_COMPANION_DESIGN.md`). B4's original Git history was not supplied (KI-55).

**B5.5 (2026-12-05):** the plan for B6 to B9 (master integration plan, four specifications, four implementation handoffs, integration owner handoff) is in `docs/architecture/b6-b9/`. Only the shared kit is implemented; B6 is next. Implementers: read `docs/architecture/b6-b9/B*_IMPLEMENTATION*_HANDOFF.md` for your phase.
