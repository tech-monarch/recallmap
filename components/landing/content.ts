import { paths } from "@/utils/paths";

/**
 * Single source of truth for what the public site says about availability.
 * Statuses follow the product-truth rule: only "live" is stated without a caveat.
 *  live      built and running in the app today
 *  early     built, deliberately simple (see the note on each item)
 *  preview   screen exists, shown with sample data only
 *  testing   built and merged into the app, not yet verified end to end in the integrated build (Phase B reconciliation)
 *  building  designed, not available yet
 * Reconcile this file with the real application before every release (see docs/landing/LANDING_PAGE_HANDOFF.md).
 */
export type Availability = "live" | "early" | "preview" | "testing" | "building";

export const AVAILABILITY: Record<Availability, { label: string; chip: string; note: string }> = {
  live: { label: "In the app today", chip: "border-ok-line bg-ok-soft text-ok-ink", note: "Built and running in the app." },
  early: { label: "Early version", chip: "border-brand-line bg-brand-soft text-brand-text", note: "Works today in a deliberately simple form." },
  preview: { label: "Preview · sample data", chip: "border-amber-line bg-amber-soft text-amber-ink", note: "The screen exists; it shows sample data, not your results." },
  testing: { label: "Built · in testing", chip: "border-brand-line bg-card text-brand-text", note: "Built into the app, still being tested. Behaviour may change." },
  building: { label: "In development", chip: "border-dashed border-line-strong bg-card text-ink-2", note: "Designed and on the way. Not available yet." },
};

export const NAV_LINKS = [
  { label: "How it works", href: "#how-it-works" },
  { label: "Product", href: "#product" },
  { label: "Features", href: "#features" },
  { label: "Who it’s for", href: "#who-its-for" },
] as const;

/** Real application entry points only (utils/paths.ts). Sign-up and sign-in are the same Google flow. */
export const ENTRY = { start: paths.login, signIn: paths.login, workspace: paths.dashboard } as const;

export type LoopStep = { n: number; title: string; body: string; status: Availability };
export const LOOP_STEPS: readonly LoopStep[] = [
  { n: 1, title: "Add your materials", body: "Create a subject, then upload documents or paste notes. They are split into sections you can navigate.", status: "live" },
  { n: 2, title: "Organise knowledge", body: "Concepts and the links between them form a map of the subject. You decide what is confirmed.", status: "live" },
  { n: 3, title: "Learn", body: "Ask questions about your own materials and see the passage each answer comes from.", status: "early" },
  { n: 4, title: "Assess understanding", body: "Answer questions built from passages in your own materials, graded with partial credit.", status: "testing" },
  { n: 5, title: "Build evidence", body: "Each graded answer becomes a record of what you actually showed, kept apart from the map itself.", status: "testing" },
  { n: 6, title: "See what needs attention", body: "Evidence is interpreted into states. Anything you haven’t been asked about stays “not yet assessed”.", status: "testing" },
  { n: 7, title: "Get relevant suggestions", body: "Next steps that explain themselves, based on your evidence rather than on activity.", status: "testing" },
  { n: 8, title: "Revisit what matters", body: "Concepts you have demonstrated return for a short review after a while, so they last.", status: "testing" },
];

export type Feature = { title: string; body: string; status: Availability; icon: "upload" | "graph" | "chat" | "spark" | "check" | "evidence" | "compass" | "repeat" };
export const FEATURES: readonly Feature[] = [
  { title: "Material organisation", icon: "upload", status: "live", body: "Keep each subject’s documents and notes together. Everything is processed into sections, so answers and concepts can point back to the exact passage." },
  { title: "Connected knowledge graphs", icon: "graph", status: "live", body: "See concepts and how they depend on each other in an interactive map. Build it yourself and review every suggested concept or link before it counts." },
  { title: "Grounded learning conversations", icon: "chat", status: "early", body: "Ask about your own materials and your confirmed concepts. Answers show their sources, and say so plainly when your materials don’t cover the question. The current companion rearranges what your materials contain; no language model is connected yet." },
  { title: "AI-assisted explanations", icon: "spark", status: "building", body: "Fresh explanations in the style you prefer, such as steps, examples or analogies, once an AI model is approved and connected. AI will not be treated as infallible." },
  { title: "Knowledge assessments", icon: "check", status: "testing", body: "Questions are built by rule from passages in your own materials (no AI model writes them), then graded with partial credit and feedback. Skipping a question is never counted against you, and you can flag a question that looks wrong." },
  { title: "Evidence-based progress", icon: "evidence", status: "testing", body: "Progress, Gaps and History show what your own answers have demonstrated. The rules that turn answers into states are a draft, still being calibrated. Signed-out visitors see clearly labelled sample data." },
  { title: "Personalised recommendations", icon: "compass", status: "testing", body: "Suggested next steps, each with the reason behind it, drawn from what your evidence shows. You can accept or dismiss them and set goals. The rules are fixed and explainable; no AI model is involved." },
  { title: "Long-term retention", icon: "repeat", status: "testing", body: "Concepts you have demonstrated come back for a short review, using the same questions-and-evidence pipeline as assessment. How long they wait between reviews follows draft settings that have not been approved yet." },
];

export type Audience = { title: string; body: string; icon: "school" | "cap" | "compass" | "briefcase" };
export const AUDIENCES: readonly Audience[] = [
  { title: "Secondary school learners", icon: "school", body: "Turn class notes and textbook chapters into a clear map of each subject, and find out what you really understand before it matters." },
  { title: "University and polytechnic students", icon: "cap", body: "Keep lecture slides, readings and notes together. See how ideas across a course connect and which ones you have not yet been asked about." },
  { title: "Independent learners", icon: "compass", body: "Bring your own books, articles and notes. You set the subject and the pace; the map and the evidence follow what you study." },
  { title: "Professionals and lifelong learners", icon: "briefcase", body: "Build knowledge you can rely on later: what you demonstrated, what is still uncertain, and what is worth revisiting." },
];

export const FOOTER_PRODUCT = [
  { label: "How it works", href: "#how-it-works" },
  { label: "Features", href: "#features" },
  { label: "Who it’s for", href: "#who-its-for" },
  { label: "Evidence and progress", href: "#evidence" },
  { label: "Retention", href: "#retention" },
] as const;
