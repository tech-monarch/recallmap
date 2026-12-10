import type { DerivedState } from "./derive";
import type { PolicyConfig } from "./policy";

/**
 * PURE plain-language explanation of a derivation: deterministic templates, at most 5 lines (B7 spec 9.10).
 * Rules for the wording: never a percentage, grade, level or "mastery"; never call a not-assessed concept weak (or any synonym);
 * a suspected gap is always called a suspicion. The template text is the source of truth even if an AI later rephrases it.
 */
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const two = (x: number) => x.toFixed(2);

export function explainDerivation(d: DerivedState, p: PolicyConfig): string[] {
  const { derivation: v } = d;
  const lines: string[] = [];
  const answers = v.items.length;

  if (d.state === "not_assessed" || v.rule === "insufficient_evidence") {
    if (d.observedAnswers === 0) return ["No answers are recorded for this concept yet. Not assessed means nothing has been checked yet."];
    lines.push(`Early evidence: ${plural(d.observedAnswers, "answer", "answers")} recorded; not enough to classify yet.`);
    if (v.n < p.nMin) lines.push(`Needs at least ${p.nMin} different questions; you have ${v.n}.`);
    else if (v.W < p.wMin) lines.push("The answers so far carry too little weight to classify; a few more answered questions will help.");
    if (d.state === "partial") lines.push("Shown as partial only because the early-evidence rule is set to cap at partial.");
    return lines.slice(0, 5);
  }

  lines.push(`Based on ${plural(answers, "answer", "answers")} to ${plural(v.n, "different question", "different questions")} in ${plural(v.sittings, "sitting", "sittings")}.`);
  if (v.S !== null) lines.push(`Weighted result ${two(v.S)} out of 1.`);
  switch (v.rule) {
    case "demonstrated":
      lines.push(`Strong results across at least ${plural(p.sessionsDemo, "sitting", "sittings")}.`);
      break;
    case "hold_demonstrated":
      lines.push(`Stays Demonstrated until the recent result falls below ${two(p.holdDemonstratedAtOrAbove)}.`);
      break;
    case "suspected_gap":
      lines.push(`Most recent answers were mostly incorrect across at least ${plural(p.sessionsGap, "sitting", "sittings")}. This is a suspicion, not a conclusion.`);
      break;
    case "hold_suspected_gap":
      lines.push(`Stays a suspected gap until the recent result reaches ${two(p.leaveGapAtOrAbove)}. This is a suspicion, not a conclusion.`);
      break;
    default: {
      const needs: string[] = [];
      if (v.S !== null && v.S >= p.sDemo) {
        if (v.W < p.wDemo) needs.push("more answered questions");
        if (v.sittings < p.sessionsDemo) needs.push(`${p.sessionsDemo} separate sittings`);
        lines.push(needs.length ? `Results are strong; Demonstrated needs ${needs.join(" and ")}.` : "Results are strong but not yet consistent enough.");
      } else lines.push("Some answers are right, but the results do not yet show a consistent picture.");
    }
  }
  if (d.conflicting) lines.push("Recent answers were mixed.");
  return lines.slice(0, 5);
}
