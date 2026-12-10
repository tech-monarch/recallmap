import { STATE_LABEL } from "../../../contracts/learning/learner-state";
import type { Candidate } from "./types";

/**
 * EXPLANATIONS (pure templates). basis is always "deterministic"; `facts` lists the numbers and states used, so the learner can see exactly why.
 * WORDING RULE (tested over every template and every state): nothing here says weak, weakness, gap (outside the approved state label), struggle,
 * poor, fail, behind or wrong. A not_assessed concept is never described as a problem. No alarm, no guilt, no urgency.
 */
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const joinNames = (ns: string[]) => (ns.length <= 1 ? (ns[0] ?? "") : ns.length === 2 ? `${ns[0]} and ${ns[1]}` : `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);

export type Explained = { title: string; text: string; facts: string[] };

export function explain(c: Candidate): Explained {
  const n = clip(c.conceptName);
  const answers = `${plural(c.observedAnswers, "answer", "answers")} recorded`;
  switch (c.rule) {
    case "R4_revision_due": {
      const due = c.overdueDays <= 0 ? "due for review today" : `due for review (${plural(c.overdueDays, "day", "days")} overdue)`;
      const what = c.state === "demonstrated" ? "was demonstrated and is" : "is partly there and is";
      return { title: `Review ${n}`, text: `${n} ${what} ${due}.`, facts: [`State: ${STATE_LABEL[c.state]}`, c.overdueDays <= 0 ? "Review is due today" : `Review is ${plural(c.overdueDays, "day", "days")} overdue`] };
    }
    case "R3_repeated_difficulty":
      if (c.mode === "follow_up_check")
        return { title: `Check ${n} again`, text: `You have had a chance to talk through ${n}. A short check will show where it stands now.`, facts: [`State: ${STATE_LABEL[c.state]}`, answers] };
      return { title: `Talk through ${n}`, text: `Your answers on ${n} have stayed mixed over more than one sitting. Talking it through can help.`, facts: [`State: ${STATE_LABEL[c.state]}`, answers, "Mixed results across more than one sitting"] };
    case "R1_prerequisite": {
      const names = c.becauseOf.map((b) => clip(b.name));
      const lead = names.length <= 1 ? `Your answers on ${names[0] ?? "a related concept"} have been` : `Your answers on ${names[0]} and ${plural(names.length - 1, "other concept", "other concepts")} have been`;
      const verb = names.length <= 1 ? "it builds on" : "they build on";
      return {
        title: `Build up ${n} first`,
        text: `${lead} mixed, and ${n}, which ${verb}, hasn't been demonstrated yet.`,
        facts: [...c.becauseOf.slice(0, 4).map((b) => `${clip(b.name)}: mixed results`), `${n}: ${STATE_LABEL[c.state]}`],
      };
    }
    case "R2_partial":
      return { title: `Strengthen ${n}`, text: `${n} is partly there: ${plural(c.observedAnswers, "answer", "answers")} so far.`, facts: [`State: ${STATE_LABEL[c.state]}`, answers] };
    case "R5_ready_to_proceed":
      return c.prerequisiteNames.length
        ? { title: `See what you know about ${n}`, text: `You've demonstrated everything ${n} builds on, so you're ready to see what you know about it.`, facts: [`Demonstrated: ${joinNames(c.prerequisiteNames.map((p) => clip(p)))}`, `${n}: ${STATE_LABEL[c.state]}`] }
        : { title: `See what you know about ${n}`, text: `${n} doesn't build on anything else, so it is a good place to see what you know.`, facts: ["No prerequisites to cover first", `${n}: ${STATE_LABEL[c.state]}`] };
    case "R0_get_started":
      return { title: `Find out what you already know about ${n}`, text: "You haven't answered anything in this subject yet. Start by finding out what you already know.", facts: ["No answers recorded in this subject yet"] };
  }
}
