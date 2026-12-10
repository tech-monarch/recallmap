# RecallMap: Project Overview

Read this first if you do not know the product. It describes what RecallMap is **meant** to be and, in each section, what actually exists today. For the precise implementation state read `CURRENT_PROJECT_STATE.md`; for the rules you must not break read `PRODUCT_RULES_AND_NON_NEGOTIABLES.md`.

## 1. What RecallMap is

RecallMap is an adaptive learning and knowledge-retention platform. It helps a learner:

- see **what they actually understand** and what they have not yet shown they understand;
- organise a subject as a **map of concepts and prerequisites** instead of a pile of notes or chapters;
- learn from their **own materials** (uploaded documents and pasted notes) with an AI companion that explains, simplifies and quizzes;
- be assessed in small, honest steps, with the results recorded as **evidence**;
- know **what to study next**, and what is due for revision so that knowledge is retained.

The central loop, which every design decision serves:

**Learning materials -> Knowledge graph -> Learning -> Assessment -> Evidence -> Learner state -> Progress -> Recommendations -> Retention.**

RecallMap is **not** a chatbot, a document summariser, a flashcard app, a conventional learning management system, or a progress tracker based on time spent. Its differentiator is the connection between a structured knowledge graph and continuously updated, honestly labelled evidence about the individual learner.

## 2. The problem it solves

Learners read, highlight and re-read, and then feel they have learned. Typical tools cannot tell them which concepts they truly understand, which prerequisites they are missing, whether an apparent weakness is real or simply untested, or whether they will still remember something next month. Generic AI chatbots answer questions but have no model of the learner, no link to the learner's own materials, and a habit of sounding confident whether or not they are correct.

## 3. Target audiences

The audience is **owner-confirmed** (2026-11-05) and must not be narrowed:

- **school pupils** (for example JSS and SSS),
- **university, polytechnic and other tertiary learners**,
- **independent, self-directed learners** with no formal curriculum, of any age.

**Owner correction (2026-11-29, DR-32):** RecallMap is for students generally. It is **not** an examination-preparation platform and is not centred on WAEC, NECO, JAMB or any examination board; those may only ever be an optional alignment or use case.

It is explicitly **not** an adults-only product. It must support **multiple educational systems** (different countries, boards, grade levels, curricula, independent study) through configurable curriculum data, never through hardcoded assumptions about one country or examination board. The owner is based in Nigeria and the product is expected to serve Nigerian learners well, but nothing in the code or data model may assume one country.

Consequence to remember: because school-age learners are in scope, minors' privacy, safe AI behaviour and the terms of every AI provider are first-class concerns (see `INFRASTRUCTURE_AND_EXTERNAL_SERVICES.md`, section on Gemini, and decision DR-18, DR-15).

## 4. Product vision and long-term direction

- **Evidence-based learner model:** progress is derived from assessment evidence through deterministic, versioned, explainable rules. AI explains and personalises; it never decides a learner's state.
- **AI-generated, human-reviewed knowledge graphs:** documents become draft concept maps (topics, concepts, descriptions, prerequisites, source references). The learner reviews and corrects them. Uncertain relationships are never silently treated as fact; provenance (AI generated, manual, edited) is kept.
- **Grounded tutoring:** the tutor answers from the learner's own materials first and says clearly when it is using general knowledge or when it does not know. It never invents citations.
- **Assessment that respects the learner:** multiple choice, true/false and short answer to begin with (extensible); objective questions are graded deterministically so an AI outage never blocks grading.
- **Recommendations from evidence:** deterministic rules decide what is eligible (for example "a prerequisite lacks evidence", "this concept is due for revision"); AI may rank and explain only among eligible items.
- **Retention:** the data model is designed for revision scheduling from the start; the scheduling engine comes after assessment works.
- **Bootstrapped and incremental:** the owner is building on free tiers (see infrastructure doc) and wants a reliable, secure, explainable system rather than the appearance of progress.

## 5. Core product philosophy

1. **The graph is the subject; evidence is the learner.** They are separate things (domain rule A2 in the directive).
2. **Unknown is not weak.** A concept nobody has assessed is "not assessed", never a gap.
3. **Evidence over activity.** No XP, streaks, leaderboards or time-spent as proof of understanding.
4. **Observed facts and AI inferences stay distinguishable**, and an inference is never a confirmed misconception.
5. **Honesty over flattery.** The product tells learners the truth about what the evidence shows, kindly.
6. **The learner is in control** of their preferences and of their knowledge map.
7. **Explainable.** Every state, recommendation and citation can be traced to evidence or a source.

## 6. Main features and the intended user experience

Intended journey (the numbers match the approved workflow in the Master Directive):

1. The learner signs in with Google and answers two optional onboarding questions.
2. They create or choose a subject (optionally based on a shared curriculum template, as a personal copy).
3. They add materials: PDF, DOCX, PPTX, TXT, Markdown, images, XLSX where relevant, scanned PDFs (OCR), or pasted text.
4. The system extracts and processes the material and proposes a knowledge graph.
5. The learner reviews and edits the graph.
6. They study concepts with the AI companion, ask questions and get examples.
7. They answer generated questions; answers are graded and recorded as evidence.
8. Learner states update by deterministic rules; the map, progress and gaps views reflect them.
9. Recommendations suggest the most useful next activity; revision is scheduled for retention.

Screens that exist in the front end today (all running on **demo data**, see section 8): sign-in, onboarding, dashboard, library, knowledge map with concept details and a layout of prerequisite arrows, gaps, learning history, progress, study sessions with a tutor panel and practice questions, preferences, light and dark themes.

## 7. How RecallMap differs from conventional learning platforms

| Conventional platform | RecallMap |
|---|---|
| Content is a fixed course | Content is the learner's own material, turned into an editable concept map |
| Progress = chapters done, hours, streaks | Progress = demonstrated understanding from recorded assessment evidence |
| Weak = "has not done it yet" | Not assessed is a first-class, neutral state |
| Chatbot answers anything, confidently | Tutor separates grounded, general and unsupported statements and never fabricates sources |
| AI scores and recommends freely | Deterministic rules decide state and eligibility; AI only explains and personalises |
| One country, one syllabus | Curriculum templates are data, versioned, and separate from each learner's copy |
| Opaque | Every classification stores how it was derived and can be reproduced |

## 8. What exists today versus the vision (honest summary)

- **Built and tested locally:** the front-end prototype (on demo data), the backend foundation, Google sign-in (against a **mocked** Google), sessions, profile, preferences, onboarding, worker infrastructure, a vendor-neutral AI gateway (not yet wired to any feature), an object-store interface (fake only), health checks, and a large automated test suite.
- **Not built yet:** real subjects and materials, document processing, knowledge-graph generation, the tutor, question generation, the learner-state engine, recommendations, retention scheduling, account deletion, legal pages.
- **Not verified against real services:** Google sign-in, Aiven, Render, Cloudflare R2. Everything was tested against local stand-ins.
- **The workspace screens still show demo content**, even for a signed-in user, until B3 replaces them with the learner's own data.

## 9. The AI learning companion: how it must behave

This is an established product requirement (Master Directive C4); the tutor does not exist yet, so these are binding design requirements for whoever builds it.

**Personality:** friendly, warm, approachable, conversational, encouraging, intelligent and natural; closer to a helpful friend or "learning best friend" than a formal lecturer; emotionally aware without being patronising; humour when natural; consistent across tutoring, assessment feedback and recommendations.

**It must also be honest and reliable:**
- never sacrifice correctness for friendliness; never agree with a wrong answer to make someone feel good;
- explain mistakes without humiliating the learner; encourage without unnecessary praise;
- adapt to the learner's level and stated preferences using real context, not by inserting a name into generic text;
- do not pretend to be human; do not encourage emotional dependency; keep language age-appropriate (school-age learners are in scope);
- distinguish **grounded** statements (from the learner's materials, with verified source references), **general knowledge**, and **unsupported or uncertain** statements; never fabricate a citation;
- never decide learner state or override deterministic evidence rules; misconception guesses are stored as unconfirmed inferences.

Technical gates that apply before any real learner uses it: DR-18 (provider terms for under-18 use) and DR-02 remain open, so the tutor may only be developed with **synthetic data** for now.

## 10. Current priorities (owner, 2026-11-18)

RecallMap is being bootstrapped by one founder with limited time and a **SIWES defence** coming. The priority now is to **finish the complete functional product**, built to its original ambitious vision (polished, intelligent, well designed) with the engineering overhead kept lean (DR-28). The knowledge graph (B4) is a core differentiator and keeps full product quality (DR-30). Comprehensive security hardening and extra verification are deliberately scheduled **after** functional delivery (DR-29), while the existing security foundation stays intact and is documented honestly in `docs/security/SECURITY_STATUS.md`. Deferred engineering work is tracked in `docs/engineering/DEFERRED_ENGINEERING.md`.
