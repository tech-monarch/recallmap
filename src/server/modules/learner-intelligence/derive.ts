import type { KnowledgeState } from "../../../contracts/learning/common";
import type { AssessmentEvidence } from "../../../contracts/learning/evidence";
import type { StateDerivation } from "../../../contracts/learning/learner-state";
import { EPS, thresholdsHash, type PolicyConfig } from "./policy";

/**
 * PURE derivation of one concept's learner state from its evidence (LEARNER_STATE_POLICY.md sections 3 to 6, B7 spec 9.2 to 9.4).
 * No I/O, no clock, no randomness: the same evidence and the same policy give a byte-identical result (LS-20).
 *
 * REPLAY SEMANTICS. Hysteresis makes a state depend on the previous state. To keep a from-scratch recompute identical to incremental
 * updates, the function REPLAYS: it folds the concept's evidence one row at a time (oldest first by seq). After row i it takes the last
 * `window` rows up to i, computes W, S, n and sittings, and applies the rules with the state after row i-1 as the previous state.
 * The state after the last row is the result. Time never enters: a state is a claim about demonstrated evidence, not a prediction.
 */
export type DerivationRule = StateDerivation["rule"];
export type StateStep = { evidenceId: string; seq: number; from: KnowledgeState; to: KnowledgeState };
export type DerivedState = {
  state: KnowledgeState;
  derivation: StateDerivation;
  /** The last results alternate between high and low. A hint only: it changes no state. */
  conflicting: boolean;
  /** Evidence rows that fed the derivation (after exclusion and the AI confidence floor). */
  observedAnswers: number;
  lastEvidenceAt: string | null;
  /** Highest evidence seq used, 0 when there is none. */
  evidenceSeqThrough: number;
  /** Every change of state the replay went through (the first step starts from not_assessed). */
  steps: StateStep[];
};

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** weight = formatWeight x difficultyMultiplier x repeatDecay^(presentation - 1). Null when the row is held out (AI-graded below the confidence floor). */
export function evidenceWeight(e: AssessmentEvidence, p: PolicyConfig): number | null {
  const ai = e.gradingMethod === "ai_rubric";
  if (ai && e.gradingConfidence < p.aiConfidenceFloor - EPS) return null;
  const base = e.format === "multiple_choice" ? p.formatWeights.multiple_choice : e.format === "true_false" ? p.formatWeights.true_false : ai ? p.formatWeights.short_answer_ai : p.formatWeights.short_answer_deterministic;
  const confidence = ai ? e.gradingConfidence : 1;
  return base * confidence * p.difficultyMultipliers[e.difficulty] * Math.pow(p.repeatDecay, e.presentationNumber - 1);
}

type Row = { e: AssessmentEvidence; w: number };
type Window = { W: number; S: number | null; n: number; sittings: number };

function windowOf(rows: Row[]): Window {
  let W = 0;
  let SW = 0;
  for (const r of rows) {
    W += r.w;
    SW += r.w * r.e.score;
  }
  return { W, S: W > EPS ? SW / W : null, n: new Set(rows.map((r) => r.e.questionId)).size, sittings: new Set(rows.map((r) => r.e.attemptId)).size };
}

/** The rules, in the order of B7 spec 9.4. `prev` is the state after the previous row. */
function classify(w: Window, prev: KnowledgeState, p: PolicyConfig): { state: KnowledgeState; rule: DerivationRule } {
  if (w.n < p.nMin || w.W < p.wMin - EPS || w.S === null) return { state: p.belowMinimum, rule: "insufficient_evidence" };
  const S = w.S;
  if (prev === "demonstrated" && S >= p.holdDemonstratedAtOrAbove - EPS) return { state: "demonstrated", rule: "hold_demonstrated" };
  if (prev === "suspected_gap" && S < p.leaveGapAtOrAbove - EPS && w.sittings >= p.sessionsGap) return { state: "suspected_gap", rule: "hold_suspected_gap" };
  if (S >= p.sDemo - EPS && w.W >= p.wDemo - EPS && w.sittings >= p.sessionsDemo) return { state: "demonstrated", rule: "demonstrated" };
  if (S < p.sGapBelow - EPS && w.sittings >= p.sessionsGap) return { state: "suspected_gap", rule: "suspected_gap" };
  return { state: "partial", rule: "partial" };
}

/** Alternation: the last `lookback` scores each count as high or low and neighbours differ. Mid scores break the pattern. */
function isConflicting(rows: Row[], p: PolicyConfig): boolean {
  if (rows.length < p.conflictLookback) return false;
  const last = rows.slice(-p.conflictLookback).map((r) => (r.e.score >= p.conflictScoreHigh - EPS ? "high" : r.e.score <= p.conflictScoreLow + EPS ? "low" : "mid"));
  return !last.includes("mid") && last.every((v, i) => i === 0 || v !== last[i - 1]);
}

export function deriveConceptState(evidence: readonly AssessmentEvidence[], policy: PolicyConfig): DerivedState {
  const hash = thresholdsHash(policy);
  const rows: Row[] = [];
  let observed = 0;
  for (const e of [...evidence].filter((x) => !x.exclusion).sort((a, b) => a.seq - b.seq)) {
    observed++;
    const w = evidenceWeight(e, policy);
    if (w !== null) rows.push({ e, w });
  }
  const steps: StateStep[] = [];
  let state: KnowledgeState = "not_assessed";
  let last: { window: Window; rule: DerivationRule; rows: Row[] } = { window: { W: 0, S: null, n: 0, sittings: 0 }, rule: "insufficient_evidence", rows: [] };
  for (let i = 0; i < rows.length; i++) {
    const win = rows.slice(Math.max(0, i - policy.window + 1), i + 1);
    const w = windowOf(win);
    const next = classify(w, state, policy);
    if (next.state !== state) steps.push({ evidenceId: rows[i].e.id, seq: rows[i].e.seq, from: state, to: next.state });
    state = next.state;
    last = { window: w, rule: next.rule, rows: win };
  }
  const tail = rows[rows.length - 1]?.e;
  return {
    state,
    derivation: {
      rule: last.rule,
      items: last.rows.map((r) => ({ evidenceId: r.e.id, weight: r6(r.w) })),
      W: r6(last.window.W),
      S: last.window.S === null ? null : r6(last.window.S),
      n: last.window.n,
      sittings: last.window.sittings,
      thresholdsHash: hash,
    },
    conflicting: isConflicting(last.rows, policy),
    observedAnswers: observed,
    lastEvidenceAt: tail ? tail.observedAt : null,
    evidenceSeqThrough: tail ? tail.seq : 0,
    steps,
  };
}
