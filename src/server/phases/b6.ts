import { AssessmentService } from "../modules/assessment/assessment-service";
import { AssessmentComposerProvider } from "../modules/assessment/composer";
import { AssessmentEvidenceReader } from "../modules/assessment/evidence-reader";
import { DeterministicGrader } from "../modules/assessment/graders";
import { AssessmentMaterialHook } from "../modules/assessment/material-hooks";
import { QuestionService } from "../modules/assessment/question-service";
import { RuleBasedGenerator } from "../modules/assessment/rule-based-generator";
import { AssessmentRepository } from "../modules/assessment/repository";
import { createAssessmentHandlers, type AssessmentHandlers } from "../http/assessment-handlers";
import { type PhaseDeps, type PhaseRuntime } from "./types";

/**
 * B6 (Assessment) entry point: the ONLY wiring file the phase edits. It builds the engine from `deps` and returns its HTTP handlers, its
 * material deletion hook and the two ports it provides (evidence, assessmentComposer). B6 has no event consumers.
 *
 * Only the RULE-BASED generator and the DETERMINISTIC grader are wired. The AI generator and the rubric grader exist in the module but are
 * never imported here (DR-18: no AI provider is approved); a structural test enforces that.
 */
export type B6Runtime = Omit<PhaseRuntime, "handlers"> & { handlers: AssessmentHandlers; services: { questions: QuestionService; assessments: AssessmentService } };

export function createB6Runtime(deps: PhaseDeps): B6Runtime {
  const repo = new AssessmentRepository(deps.db);
  const graph = () => deps.ports.require("confirmedGraph");
  const questions = new QuestionService({ repo, db: deps.db, graph, generator: new RuleBasedGenerator(), events: deps.events, logger: deps.logger });
  const assessments = new AssessmentService({ repo, db: deps.db, graph, questions, grader: new DeterministicGrader(), events: deps.events, logger: deps.logger });
  const handlers = createAssessmentHandlers({
    authed: deps.authed,
    questions,
    assessments,
    limiters: { generate: deps.limiter(10), compose: deps.limiter(20), attempt: deps.limiter(20), answer: deps.limiter(240), submit: deps.limiter(30), flag: deps.limiter(30) },
  });
  return {
    handlers,
    consumers: [],
    materialHooks: [new AssessmentMaterialHook(repo)],
    provides: { evidence: new AssessmentEvidenceReader(deps.db), assessmentComposer: new AssessmentComposerProvider(assessments) },
    services: { questions, assessments },
  };
}
