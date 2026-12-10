import { describe, expect, it } from "vitest";
import { KNOWLEDGE_STATES, type KnowledgeState } from "../../../src/contracts/learning/common";
import { recommendedActionSchema, recommendationSchema } from "../../../src/contracts/learning/recommendations";
import { FIXTURE_GRAPH, FX } from "../../../src/testing/learning";
import { buildAction } from "../../../src/server/modules/recommendations/actions";
import { eligible } from "../../../src/server/modules/recommendations/eligibility";
import { explain } from "../../../src/server/modules/recommendations/explain";
import type { Candidate } from "../../../src/server/modules/recommendations/types";
import { C, MATERIAL, mkInput, POLICY } from "./helpers";

/** Words that must never describe a concept that is not_assessed (or appear in a suggestion at all, apart from the approved state label). */
const FORBIDDEN = /\b(weak|weakness|weaknesses|struggl\w*|poor|poorly|fail\w*|behind|wrong|bad|worst|lagging)\b/i;
const ALARM = /(!|urgent|immediately|must|deadline|don't forget|streak|\d+\s?%)/i;

function everyCandidate(): Candidate[] {
  const ids = FIXTURE_GRAPH.concepts.map((c) => c.id);
  const out: Candidate[] = [];
  const total = KNOWLEDGE_STATES.length ** ids.length;
  for (let n = 0; n < total; n += 7) {
    const states: Record<string, KnowledgeState> = {};
    ids.forEach((id, i) => (states[id] = KNOWLEDGE_STATES[Math.floor(n / KNOWLEDGE_STATES.length ** i) % KNOWLEDGE_STATES.length]));
    for (const opts of [{}, { due: { [C.table]: 0, [C.primaryKey]: 12, [C.index]: 1 }, followUp: ids, sources: ids }, { preferCheck: ids, sources: ids }]) out.push(...eligible(mkInput(states, opts), POLICY));
  }
  out.push(...eligible(mkInput({}, { prefersReading: true, sources: ids }), POLICY));
  return out;
}

describe("wording: calm, factual, never a verdict on a not-assessed concept", () => {
  const all = everyCandidate();
  it("covers every rule, mode and a useful range of states", () => {
    expect(new Set(all.map((c) => c.rule)).size).toBe(6);
    expect(new Set(all.map((c) => c.mode))).toEqual(new Set(["check", "follow_up_check", "study", "companion", "review"]));
    expect(all.length).toBeGreaterThan(1000);
  });
  it("no forbidden word, no alarm, no percentage in any title, sentence or fact (apart from the approved state label 'Suspected gap')", () => {
    for (const c of all) {
      const e = explain(c);
      const text = [e.title, e.text, ...e.facts.map((f) => f.replace("Suspected gap", "Suspected"))].join(" | ");
      expect(text, `${c.rule} ${c.state}`).not.toMatch(FORBIDDEN);
      expect(text, `${c.rule} ${c.state}`).not.toMatch(ALARM);
    }
  });
  it("a not_assessed concept (and any concept named beside it) is never described with the word 'gap' at all", () => {
    for (const c of all.filter((x) => x.state === "not_assessed")) {
      const e = explain(c);
      expect([e.title, e.text, ...e.facts].join(" ")).not.toMatch(/gap/i);
    }
  });
  it("fits the frozen contract: title, text, facts and action are within bounds, even for the longest concept name", () => {
    const long = "N".repeat(200);
    for (const c of [...all.slice(0, 400), ...all.slice(0, 400).map((x) => ({ ...x, conceptName: long, becauseOf: x.becauseOf.map((b) => ({ ...b, name: long })), prerequisiteNames: x.prerequisiteNames.map(() => long) }))]) {
      const e = explain(c);
      const rec = { id: FX.subject, subjectId: FX.subject, conceptId: c.conceptId, conceptName: c.conceptName, ruleCode: c.rule, rank: 1, title: e.title, explanation: { text: e.text, basis: "deterministic", facts: e.facts }, action: buildAction(c, FX.subject), status: "offered", createdAt: "2026-12-06T10:00:00.000Z" };
      expect(recommendationSchema.safeParse(rec).success, `${c.rule}: ${JSON.stringify([e.title.length, e.text.length, e.facts.map((f) => f.length)])}`).toBe(true);
    }
  });
  it("the R0 sentence is the specified one; R5 uses the specified template", () => {
    const r0 = explain(eligible(mkInput(), POLICY)[0]);
    expect(r0.text).toBe("You haven't answered anything in this subject yet. Start by finding out what you already know.");
    const r5 = explain(eligible(mkInput({ [C.table]: "demonstrated", [C.primaryKey]: "demonstrated" }), POLICY).find((c) => c.conceptId === C.foreignKey && c.rule === "R5_ready_to_proceed")!);
    expect(r5.text).toBe("You've demonstrated everything Foreign key builds on, so you're ready to see what you know about it.");
  });
});

describe("actions: only server-built links into dashboard pages", () => {
  const base = { rule: "R5_ready_to_proceed", mode: "check", conceptId: C.join, conceptName: "Join", materialId: null } as const;
  it("every mode maps to the specified action type and a /dashboard/ link built from links.*", () => {
    expect(buildAction({ ...base }, FX.subject)).toMatchObject({ type: "take_assessment", href: `/dashboard/practice?subject=${FX.subject}&concepts=${C.join}&kind=check` });
    expect(buildAction({ ...base, mode: "follow_up_check" }, FX.subject).href).toContain("kind=follow_up");
    expect(buildAction({ ...base, mode: "review" }, FX.subject)).toMatchObject({ type: "retention_check", href: `/dashboard/review?subject=${FX.subject}&concept=${C.join}` });
    expect(buildAction({ ...base, rule: "R3_repeated_difficulty", mode: "companion" }, FX.subject)).toMatchObject({ type: "ask_companion", href: `/dashboard/sessions?subject=${FX.subject}&focus=${C.join}` });
    expect(buildAction({ ...base, rule: "R1_prerequisite", mode: "companion" }, FX.subject).type).toBe("review_prerequisite");
    expect(buildAction({ ...base, rule: "R0_get_started", mode: "study", materialId: MATERIAL }, FX.subject)).toMatchObject({ type: "study_material", href: `/dashboard/sessions?material=${MATERIAL}` });
    expect(buildAction({ ...base, rule: "R1_prerequisite", mode: "study", materialId: MATERIAL }, FX.subject).type).toBe("review_prerequisite");
    expect(buildAction({ ...base, mode: "study", materialId: null }, FX.subject).type).toBe("ask_companion"); // no material: fall back, never an empty link
  });
  it("every action produced for every candidate passes the frozen schema, and labels stay within 80 characters", () => {
    for (const c of everyCandidate().slice(0, 600)) {
      const a = buildAction({ ...c, conceptName: "Q".repeat(200) }, FX.subject);
      expect(recommendedActionSchema.safeParse(a).success).toBe(true);
      expect(a.href.startsWith("/dashboard/")).toBe(true);
    }
  });
  it("the action schema refuses a link that leaves the dashboard", () => {
    expect(recommendedActionSchema.safeParse({ type: "study_material", label: "x", href: "https://example.com/" }).success).toBe(false);
    expect(recommendedActionSchema.safeParse({ type: "study_material", label: "x", href: "//evil.example/dashboard/" }).success).toBe(false);
  });
});
