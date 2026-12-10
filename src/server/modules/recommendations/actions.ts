import { links } from "../../../contracts/learning/routes";
import { recommendedActionSchema } from "../../../contracts/learning/recommendations";
import type { Candidate, RecommendedAction } from "./types";

/**
 * ACTIONS (pure). The ONLY place an href is made, and only from the central `links.*` builders, so B8 imports no other phase and a page
 * can move without breaking a recommendation. The client can never supply an action. The result is validated against the frozen contract:
 * an href that does not start with /dashboard/ cannot be produced.
 */
export function buildAction(c: Pick<Candidate, "rule" | "mode" | "conceptId" | "conceptName" | "materialId">, subjectId: string): RecommendedAction {
  const name = c.conceptName.length > 40 ? `${c.conceptName.slice(0, 39)}…` : c.conceptName;
  let a: RecommendedAction;
  switch (c.mode) {
    case "review":
      a = { type: "retention_check", label: `Review ${name}`, href: links.review(subjectId, c.conceptId) };
      break;
    case "follow_up_check":
      a = { type: "take_assessment", label: `Check ${name}`, href: links.takeAssessment(subjectId, [c.conceptId], "follow_up") };
      break;
    case "check":
      a = { type: "take_assessment", label: `See what you know: ${name}`, href: links.takeAssessment(subjectId, [c.conceptId], "check") };
      break;
    case "study":
      a = c.materialId
        ? { type: c.rule === "R1_prerequisite" ? "review_prerequisite" : "study_material", label: `Open your notes on ${name}`, href: links.studyMaterial(c.materialId) }
        : { type: c.rule === "R1_prerequisite" ? "review_prerequisite" : "ask_companion", label: `Talk through ${name}`, href: links.askCompanion(subjectId, c.conceptId) };
      break;
    case "companion":
      a = { type: c.rule === "R1_prerequisite" ? "review_prerequisite" : "ask_companion", label: `Talk through ${name}`, href: links.askCompanion(subjectId, c.conceptId) };
      break;
  }
  return recommendedActionSchema.parse(a);
}
