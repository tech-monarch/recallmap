# Product Decision Register (integration view, 2026-12-08)

Every decision below is **unapproved by the product owner** unless stated. The integration preserved each phase's documented default and its **draft** label; **nothing was silently approved or activated.** Sources: `docs/architecture/b6-b9/B6_B9_MASTER_INTEGRATION_PLAN.md` section 18, each phase's delivery notes, and the policy modules named below. "Approval" means an explicit act by the owner (recorded in `docs/milestones/DECISION_REGISTER.md`), after which the policy is activated through `PolicyStore` (versioned, immutable, replayable).

| ID | Question | Current implementation | Status | Where | Consequence of the default | Open questions | Approval needed |
|---|---|---|---|---|---|---|---|
| PD-1 (= DR-04) | Learner-state thresholds, window, weights; Choices A, B, C | **Choice A**: evidence below the minimum leaves a concept **not assessed**; `sessionsDemo = 2`; draft v1 | **DRAFT, uncalibrated** (KI-60) | `src/server/modules/learner-intelligence/policy.ts` (header says "BLOCKED: PRODUCT DECISION REQUIRED") | A single weak first sitting cannot demote a concept; a concept needs two sittings to be demonstrated. Drives what B8 recommends and what B9 admits to review | Are the numbers right for real learners? Choice B (partial) or C? | Owner. Needs real evidence from real learners to calibrate |
| PD-2 | Does evidence survive deletion of its source material? | **Yes** (A): the question text is erased, the answer record stays and counts | Default, unapproved | B6 deletion hook | Progress is not lost when a learner deletes a file | Retention period for minors' data (DR-15, DR-27, open) | Owner |
| PD-3 | Do questions not grounded in a verified source passage count as evidence? | **No** (A): only source-grounded questions yield evidence | Default, unapproved | B6 generator and validator | Fewer, but defensible, evidence rows | Should free practice ever count? | Owner |
| PD-4 | Skipped or "I don't know" answers | **No evidence** (A): never a wrong answer | Default, unapproved | B6 grading | Honours "not assessed is not a weakness" | none raised | Owner |
| PD-5 | Which concepts enter review | **A**: only `demonstrated`; a learner may add others manually | Default, unapproved | `src/server/modules/retention/` (eligibility read from B7, never recomputed) | Review begins only after demonstration | B (demonstrated + partial) or C (all assessed)? | Owner |
| PD-6 | Rule-based question generation on the learner's own material | **Allowed** (A): local rules, no AI | Default, unapproved | B6 generator | Questions are modest but fully local and explainable | Wording quality at scale | Owner |
| PD-7 | Review ladder and outcome thresholds | 1, 3, 7, 14, 30, 60, 120 days; recalled at average score ≥ 0.8; forgot below 0.5; policy `retention` v1 | **DRAFT** | B9 policy | Fixed intervals, no per-learner adaptation | Are the intervals and cut-offs right? | Owner |
| PD-8 | Recommendation limits and cooldowns | At most 5 active, one per concept, 7-day dismissal cooldown; policy `recommendation` v1, rules R0 to R5 | **DRAFT**; `policy.ts` states nothing activates a policy implicitly | `src/server/modules/recommendations/policy.ts` | The learner sees at most five suggestions | Right limit? Rule order and wording? | Owner |
| DR-18 | AI provider | **None approved; none connected.** The gateway is in synthetic mode, AI paths are unwired and fail closed | Unapproved | `src/server/providers/`, gateway | No model writes, grades, extracts or explains anything. The landing page says so | Which provider, cost, privacy terms | Owner |
| DR-15, DR-27 | Minors' data retention and privacy policy | Open | Open | `docs/milestones/DECISION_REGISTER.md` | No retention limit for minors' data exists; the landing page links to no privacy policy because none exists | Policy text, ages, retention periods | Owner and legal advice |

## Assumptions made by the integration owner (not product decisions, but the owner should know)

| ID | Assumption | Why | Reversible by |
|---|---|---|---|
| INT-D1 | Added the availability label **"Built · in testing"** to the landing page and used it for assessment, evidence-based progress, recommendations and retention | None of them has been observed running in the integrated build; "In development" would understate and "In the app today" would overclaim | Moving a label to "In the app today" in `components/landing/content.ts` once verified |
| INT-D2 | The signed-in dashboard shows the phase widgets for the learner's **first** subject | No active-subject concept exists in the library store; the dedicated pages (Review, Next Steps, Practice, Progress) all have their own subject selection | Adding a subject selector (deferral INT-2) |
| INT-D3 | The Next Steps page is at `/dashboard/recommendations` and is not in the frozen `ROUTES` contract | Avoids changing a frozen file; B8 reserved no page | Adding the key to `ROUTES` as a deliberate, versioned contract change |
| INT-D4 | `/` stays public (and static) even when signed in | Avoids making the landing page dynamic; the login page already redirects signed-in visitors | A redirect in `app/page.tsx` if preferred |

No decision above blocks integration. Defaults were preserved and execution continued, as instructed.
