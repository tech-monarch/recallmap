import type { Phase } from "./common";
import { EVENT_TYPES } from "./events";

/**
 * THE OWNERSHIP REGISTRY. OWNER: central. Machine-readable so tests/learning-kit/consistency.test.ts can check that the documents, the code
 * and the phases agree: one owner per table, one owner per path, every consumed port has a provider, every port has a mock, every event
 * name appears in the master plan, and no phase imports another phase.
 */
export type PortName = "evidence" | "assessmentComposer" | "learnerState" | "revisionStatus" | "confirmedGraph";

export type PhaseEntry = {
  title: string;
  /** Migration number and name reserved for the phase. Agents write exactly this file; the integration owner never renumbers it. */
  migration: string;
  schemaFile: string;
  tables: string[];
  /** Paths only this phase may create or edit. Directories end with "/". */
  owns: string[];
  /** Phase entry point: the only wiring file the phase edits. */
  runtimeFile: string;
  provides: PortName[];
  consumes: PortName[];
  emits: string[];
  /** Page and API route directories the phase creates (nobody else writes there). */
  routes: string[];
};

export const PHASE_REGISTRY: Record<Phase, PhaseEntry> = {
  b6: {
    title: "Assessment Engine",
    migration: "0006_assessment",
    schemaFile: "src/server/db/schema/assessment.ts",
    tables: ["assessment_questions", "assessment_question_versions", "assessment_question_sources", "assessments", "assessment_items", "assessment_attempts", "assessment_answers", "assessment_evidence"],
    owns: ["src/server/modules/assessment/", "src/server/http/assessment-handlers.ts", "src/contracts/assessment.ts", "components/recallmap/practice/", "lib/recallmap/assessment-api.ts", "tests/server/assessment/", "tests/server/db/assessment.test.ts", "tests/assessment-ui.test.tsx"],
    runtimeFile: "src/server/phases/b6.ts",
    provides: ["evidence", "assessmentComposer"],
    consumes: ["confirmedGraph"],
    emits: ["evidence.recorded", "evidence.exclusion_changed"],
    routes: ["app/dashboard/practice/", "app/api/v1/subjects/[id]/assessments/", "app/api/v1/subjects/[id]/questions/", "app/api/v1/subjects/[id]/assessment-coverage/", "app/api/v1/assessments/", "app/api/v1/attempts/", "app/api/v1/questions/"],
  },
  b7: {
    title: "Learner Intelligence Engine",
    migration: "0007_learner_intelligence",
    schemaFile: "src/server/db/schema/learner-intelligence.ts",
    tables: ["learner_concept_states", "learner_state_transitions", "misconception_patterns"],
    owns: ["src/server/modules/learner-intelligence/", "src/server/http/learner-state-handlers.ts", "src/contracts/learner-intelligence.ts", "components/recallmap/progress/", "components/recallmap/ProgressView.tsx", "components/recallmap/GapsView.tsx", "components/recallmap/HistoryView.tsx", "lib/recallmap/learner-state-api.ts", "tests/server/learner-intelligence/", "tests/server/db/learner-intelligence.test.ts", "tests/learner-intelligence-ui.test.tsx"],
    runtimeFile: "src/server/phases/b7.ts",
    provides: ["learnerState"],
    consumes: ["evidence", "confirmedGraph", "revisionStatus"],
    emits: ["learner_state.changed"],
    routes: ["app/api/v1/subjects/[id]/learner-state/", "app/api/v1/concepts/[id]/learner-state/"],
  },
  b8: {
    title: "Adaptive Recommendation Engine",
    migration: "0008_recommendations",
    schemaFile: "src/server/db/schema/recommendations.ts",
    tables: ["learning_goals", "recommendations"],
    owns: ["src/server/modules/recommendations/", "src/server/http/recommendation-handlers.ts", "src/contracts/recommendations-api.ts", "components/recallmap/recommendations/", "lib/recallmap/recommendations-api.ts", "tests/server/recommendations/", "tests/server/db/recommendations.test.ts", "tests/recommendations-ui.test.tsx"],
    runtimeFile: "src/server/phases/b8.ts",
    provides: [],
    consumes: ["learnerState", "confirmedGraph", "revisionStatus"],
    emits: [],
    routes: ["app/api/v1/subjects/[id]/recommendations/", "app/api/v1/subjects/[id]/goals/", "app/api/v1/subjects/[id]/learning-path/", "app/api/v1/recommendations/", "app/api/v1/goals/"],
  },
  b9: {
    title: "Retention Engine",
    migration: "0009_retention",
    schemaFile: "src/server/db/schema/retention.ts",
    tables: ["revision_status", "review_sessions", "review_outcomes"],
    owns: ["src/server/modules/retention/", "src/server/http/retention-handlers.ts", "src/contracts/retention-api.ts", "components/recallmap/review/", "lib/recallmap/retention-api.ts", "tests/server/retention/", "tests/server/db/retention.test.ts", "tests/retention-ui.test.tsx"],
    runtimeFile: "src/server/phases/b9.ts",
    provides: ["revisionStatus"],
    consumes: ["evidence", "assessmentComposer", "learnerState", "confirmedGraph"],
    emits: ["review.completed"],
    routes: ["app/dashboard/review/", "app/api/v1/subjects/[id]/review/", "app/api/v1/review-sessions/"],
  },
};

/** Provided by the baseline (B4/B5) or by the kit; nobody else implements them. */
export const BASELINE_PORTS: Record<PortName, { providedBy: Phase | "kit" }> = {
  evidence: { providedBy: "b6" },
  assessmentComposer: { providedBy: "b6" },
  learnerState: { providedBy: "b7" },
  revisionStatus: { providedBy: "b9" },
  confirmedGraph: { providedBy: "kit" },
};

export const KIT_TABLES = ["learning_events", "learning_event_deliveries", "policy_versions"] as const;
export const KIT_MIGRATION = "0005_learning_kit";

/** Files that ONLY the integration owner edits during and after the parallel work. A phase delivers what it needs in its handoff notes. */
export const INTEGRATION_OWNER_FILES = [
  "src/contracts/learning/",
  "src/server/composition.ts",
  "src/server/phases/index.ts",
  "src/server/events/",
  "src/server/ports/",
  "src/server/db/schema/index.ts",
  "src/server/db/schema/learning-kit.ts",
  "drizzle/meta/",
  "lib/recallmap/nav.ts",
  "app/dashboard/page.tsx",
  "src/server/jobs/",
  "src/server/modules/library/materials-service.ts",
  "package.json",
  "package-lock.json",
  "docs/milestones/DECISION_REGISTER.md",
] as const;

export const EVENT_CONSUMER_PHASES = (type: keyof typeof EVENT_TYPES) => EVENT_TYPES[type].consumers;
