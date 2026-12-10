import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assessmentEvidenceSchema, displayLabel, links, ROUTES, EVENT_TYPES, PHASE_REGISTRY, KIT_TABLES, BASELINE_PORTS, INTEGRATION_OWNER_FILES, parseEventPayload, evidenceListQuerySchema, learnerConceptStateSchema } from "../../src/contracts/learning";
import { configHash, canonicalJson } from "../../src/server/events/policy-store";
import { PortRegistry, PortUnavailableError } from "../../src/server/ports/ports";
import { createMockPortRegistry, EvidenceBuilder, FIXTURE_GRAPH, FX, MockAssessmentComposer, MockConfirmedGraphReader, MockEvidenceProvider, MockLearnerStateProvider, MockRevisionStatusProvider, policyScenarios, retentionScenario, revisionRow, stateDto, uid } from "../../src/testing/learning";

const root = path.resolve(__dirname, "../..");

describe("shared contracts", () => {
  it("evidence must agree with itself: observation vs score, deterministic confidence", () => {
    const e = new EvidenceBuilder().one({ conceptId: FX.concept.table, sitting: 1, ok: true });
    expect(assessmentEvidenceSchema.safeParse(e).success).toBe(true);
    expect(assessmentEvidenceSchema.safeParse({ ...e, observation: "incorrect" }).success).toBe(false); // score 1 cannot be incorrect
    expect(assessmentEvidenceSchema.safeParse({ ...e, observation: "partial", score: 1 }).success).toBe(false);
    expect(assessmentEvidenceSchema.safeParse({ ...e, gradingConfidence: 0.8 }).success).toBe(false); // deterministic means 1
    expect(assessmentEvidenceSchema.safeParse({ ...e, difficulty: "extreme" }).success).toBe(false);
    expect(assessmentEvidenceSchema.safeParse({ ...e, extra: 1 }).success).toBe(true); // unknown keys are stripped, not trusted
    expect("extra" in assessmentEvidenceSchema.parse({ ...e, extra: 1 })).toBe(false);
  });
  it("displayLabel: needs review is a badge on demonstrated or partial, never a state, never on not_assessed", () => {
    expect(displayLabel("demonstrated", "due")).toEqual({ state: "demonstrated", needsReview: true, mixedResults: false });
    expect(displayLabel("partial", "due").needsReview).toBe(true);
    expect(displayLabel("suspected_gap", "due").needsReview).toBe(false);
    expect(displayLabel("not_assessed", "due").needsReview).toBe(false);
    expect(displayLabel("demonstrated", "scheduled").needsReview).toBe(false);
    expect(displayLabel("partial", null, true).mixedResults).toBe(true);
  });
  it("every event payload is validated, and events have exactly the producer and consumers the registry says", () => {
    expect(() => parseEventPayload("evidence.recorded", { attemptId: uid(1), assessmentId: uid(2), assessmentKind: "practice", evidenceIds: [], conceptIds: [uid(3)], maxSeq: 1 })).toThrow();
    expect(parseEventPayload("learner_state.changed", { touched: [], changed: [{ conceptId: uid(3), from: null, to: "partial" }], policyVersion: 1 }).changed).toHaveLength(1);
    for (const [, e] of Object.entries(EVENT_TYPES)) expect(e.consumers).not.toContain(e.owner);
  });
  it("deep links go only to dashboard pages and encode their parameters", () => {
    expect(links.takeAssessment(FX.subject, [FX.concept.join, FX.concept.index], "check")).toBe(`/dashboard/practice?subject=${FX.subject}&concepts=${FX.concept.join}%2C${FX.concept.index}&kind=check`);
    expect(links.askCompanion(FX.subject, FX.concept.join)).toContain("focus=");
    expect(links.studyMaterial(uid(9), "a b&c")).toBe(`/dashboard/sessions?material=${uid(9)}&highlight=a%20b%26c`);
    for (const r of Object.values(ROUTES)) expect(r.startsWith("/dashboard/")).toBe(true);
  });
  it("policy configuration hashes are stable under key order", () => {
    expect(configHash({ a: 1, b: { c: 2, d: 3 } })).toBe(configHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(configHash({ a: 1 })).not.toBe(configHash({ a: 2 }));
    expect(canonicalJson({ b: [1, { z: 1, a: 2 }], a: null })).toBe('{"a":null,"b":[1,{"a":2,"z":1}]}');
  });
});

/** A reference implementation of the v1 DRAFT policy, used ONLY to prove the fixture scenarios agree with the policy document. It is not B7's engine. */
function reference(es: ReturnType<EvidenceBuilder["run"]>, current: string = "not_assessed") {
  const fw = { multiple_choice: 0.6, true_false: 0.4, short_answer: 1 } as const;
  const dm = { easy: 0.8, medium: 1, hard: 1.2 } as const;
  const win = es.filter((e) => !e.exclusion).slice(-8);
  const items = win.map((e) => ({ e, w: fw[e.format] * dm[e.difficulty] * 0.5 ** (e.presentationNumber - 1) }));
  const W = items.reduce((a, i) => a + i.w, 0);
  const S = W ? items.reduce((a, i) => a + i.w * i.e.score, 0) / W : 0;
  const n = new Set(win.map((e) => e.questionId)).size;
  const sittings = new Set(win.map((e) => e.attemptId)).size;
  if (n < 3 || W < 1.5) return "not_assessed";
  if (S >= 0.8 && W >= 2.4 && sittings >= 2) return "demonstrated";
  if (S < 0.5 && sittings >= 2) return "suspected_gap";
  void current;
  return "partial";
}

describe("fixtures", () => {
  it("every policy scenario is valid evidence and agrees with the learner-state policy (reference check)", () => {
    const scenarios = policyScenarios();
    expect(scenarios.length).toBeGreaterThanOrEqual(12);
    for (const s of scenarios) expect(reference(s.evidence), `${s.id}: ${s.description}`).toBe(s.expectedState);
  });
  it("the graph fixture is acyclic and every edge end is a concept", () => {
    const ids = new Set(FIXTURE_GRAPH.concepts.map((c) => c.id));
    for (const e of FIXTURE_GRAPH.edges) expect(ids.has(e.fromConceptId) && ids.has(e.toConceptId)).toBe(true);
    const seen = new Set<string>();
    const visit = (id: string, stack: string[]) => {
      expect(stack.includes(id)).toBe(false);
      if (seen.has(id)) return;
      seen.add(id);
      for (const e of FIXTURE_GRAPH.edges.filter((x) => x.fromConceptId === id)) visit(e.toConceptId, [...stack, id]);
    };
    for (const c of FIXTURE_GRAPH.concepts) visit(c.id, []);
  });
  it("retention scenario is retention_check evidence", () => {
    const r = retentionScenario();
    expect(r.all.every((e) => e.context === "retention_check")).toBe(true);
    expect(r.recalled.every((e) => e.observation === "correct") && r.forgot.every((e) => e.observation === "incorrect")).toBe(true);
  });
});

describe("mock providers behave like the contract says the real ones must", () => {
  const b = new EvidenceBuilder();
  const mine = [...b.run(FX.concept.table, 1, 3), b.one({ conceptId: FX.concept.table, sitting: 2, ok: false, excluded: true }), ...b.run(FX.concept.join, 1, 2)];
  const other = new EvidenceBuilder({ userId: FX.userB }).run(FX.concept.table, 1, 2);
  const p = new MockEvidenceProvider([...mine, ...other]);

  it("evidence is scoped to the learner and subject, ordered by seq, with excluded evidence hidden unless asked", async () => {
    const r = await p.listForConcepts({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.table] });
    expect(r).toHaveLength(3);
    expect(r.every((e) => e.userId === FX.userA)).toBe(true);
    expect(r.map((e) => e.seq)).toEqual([...r.map((e) => e.seq)].sort((a, c) => a - c));
    expect(await p.listForConcepts({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.table], includeExcluded: true })).toHaveLength(4);
    expect(await p.listForConcepts({ userId: FX.userA, subjectId: FX.subjectB, conceptIds: [FX.concept.table] })).toEqual([]);
    expect(await p.listForConcepts({ userId: uid(99), subjectId: FX.subject, conceptIds: [FX.concept.table] })).toEqual([]);
    expect(() => evidenceListQuerySchema.parse({ userId: FX.userA, subjectId: FX.subject, conceptIds: [] })).toThrow();
  });
  it("incremental reads use a cursor and counts exclude excluded evidence", async () => {
    const first = await p.listSince({ userId: FX.userA, subjectId: FX.subject, afterSeq: 0, limit: 2 });
    expect(first.items).toHaveLength(2);
    const next = await p.listSince({ userId: FX.userA, subjectId: FX.subject, afterSeq: first.nextCursor!, limit: 50 });
    expect(next.items.length).toBe(3); // 5 visible (3 table + 2 join; the excluded one is hidden) minus the 2 already read
    expect((await p.listSince({ userId: FX.userA, subjectId: FX.subject, afterSeq: 9999, limit: 5 })).nextCursor).toBeNull();
    const counts = await p.countsBySubject({ userId: FX.userA, subjectId: FX.subject });
    expect(counts.find((c) => c.conceptId === FX.concept.table)).toMatchObject({ observed: 3, distinctQuestions: 3, sittings: 1 });
  });
  it("a mock refuses data that violates the contract", () => {
    const bad = { ...mine[0], score: 2 };
    expect(() => new MockEvidenceProvider([bad as never])).toThrow();
  });
  it("the learner-state mock is total over confirmed concepts: unassessed concepts are returned as not_assessed, never omitted", async () => {
    const m = new MockLearnerStateProvider({ states: { [FX.concept.primaryKey]: "demonstrated", [FX.concept.foreignKey]: "suspected_gap" } });
    const all = await m.getSubjectStates({ userId: FX.userA, subjectId: FX.subject });
    expect(all).toHaveLength(FIXTURE_GRAPH.concepts.length);
    expect(all.find((s) => s.conceptId === FX.concept.join)?.state).toBe("not_assessed");
    expect(all.every((s) => learnerConceptStateSchema.safeParse(s).success)).toBe(true);
    expect(await m.getSubjectStates({ userId: FX.userB, subjectId: FX.subject })).toEqual([]);
    expect(await m.getConceptState({ userId: FX.userB, conceptId: FX.concept.join })).toBeNull();
  });
  it("revision and composer and graph mocks", async () => {
    const r = new MockRevisionStatusProvider([revisionRow(FX.concept.join, "due", { overdueDays: 5 }), revisionRow(FX.concept.index, "due", { overdueDays: 9 }), revisionRow(FX.concept.table, "scheduled")]);
    expect((await r.getDue({ userId: FX.userA })).map((x) => x.conceptId)).toEqual([FX.concept.index, FX.concept.join]);
    expect(await r.getDue({ userId: FX.userB })).toEqual([]);
    const c = new MockAssessmentComposer({ uncovered: [FX.concept.join] });
    const res = await c.compose({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.join, FX.concept.index], kind: "retention_check" });
    expect(res.skipped).toEqual([{ conceptId: FX.concept.join, reason: "no_validated_questions" }]);
    await expect(c.compose({ userId: FX.userA, subjectId: FX.subject, conceptIds: [], kind: "check" })).rejects.toThrow();
    // CCR-B6-1: like the real composer, it fails (and stores nothing) when nothing at all can be asked
    await expect(c.compose({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.join], kind: "check" })).rejects.toMatchObject({ code: "validation_failed", details: { reason: "no_validated_questions", skipped: [{ conceptId: FX.concept.join, reason: "no_validated_questions" }] } });
    const none = new MockAssessmentComposer({ unconfirmed: [FX.concept.join] });
    await expect(none.compose({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.join], kind: "check" })).rejects.toMatchObject({ details: { reason: "concept_not_confirmed" } });
    const mixed = new MockAssessmentComposer({ unconfirmed: [FX.concept.join], uncovered: [FX.concept.index] });
    await expect(mixed.compose({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.join, FX.concept.index], kind: "check" })).rejects.toMatchObject({ details: { reason: "no_validated_questions" } });
    const g = new MockConfirmedGraphReader();
    const rs = await g.resolveConcepts({ userId: FX.userA, subjectId: FX.subject, conceptIds: [FX.concept.join, FX.mergedAway, FX.deleted] });
    expect(rs.map((x) => [x.status, x.resolvedId])).toEqual([["confirmed", FX.concept.join], ["merged", FX.concept.primaryKey], ["deleted", null]]);
    expect(stateDto(FX.concept.join, "demonstrated").state).toBe("demonstrated");
  });
});

describe("the port registry keeps mocks out of a running application", () => {
  it("refuses a mock without allowMocks, refuses a second provider, and says what is missing", () => {
    const prod = new PortRegistry();
    expect(() => prod.provide("evidence", new MockEvidenceProvider([]))).toThrow(/Refusing to register a mock/);
    const real = { listForConcepts: async () => [], listSince: async () => ({ items: [], nextCursor: null }), countsBySubject: async () => [] };
    prod.provide("evidence", real);
    expect(() => prod.provide("evidence", real)).toThrow(/already has a provider/);
    expect(() => prod.require("learnerState")).toThrow(PortUnavailableError);
    expect(prod.describe()).toMatchObject({ evidence: "real", learnerState: "missing" });
    expect(createMockPortRegistry().describe()).toEqual({ evidence: "mock", assessmentComposer: "mock", learnerState: "mock", revisionStatus: "mock", confirmedGraph: "mock" });
  });
});

describe("structure: ownership, imports and mocks", () => {
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const n of readdirSync(dir)) {
      if (n === "node_modules" || n === ".next" || n === ".git") continue;
      const f = path.join(dir, n);
      if (statSync(f).isDirectory()) walk(f, out);
      else if (/\.(ts|tsx|mts)$/.test(n)) out.push(path.relative(root, f));
    }
    return out;
  };
  const importsOf = (src: string) => [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
  const files = [...walk(path.join(root, "src")), ...walk(path.join(root, "app")), ...walk(path.join(root, "components")), ...walk(path.join(root, "lib"))];

  it("no application file imports the test mocks (only tests and src/testing may)", () => {
    const offenders = files.filter((f) => !f.startsWith("src/testing/") && importsOf(readFileSync(path.join(root, f), "utf8")).some((i) => /(^|\/)testing\/learning/.test(i)));
    expect(offenders).toEqual([]);
  });
  it("no phase imports another phase's modules (they meet only through contracts, ports and events)", () => {
    const phaseDirs: Record<string, string[]> = { b6: ["modules/assessment"], b7: ["modules/learner-intelligence"], b8: ["modules/recommendations"], b9: ["modules/retention"] };
    for (const [phase, dirs] of Object.entries(phaseDirs)) {
      const others = Object.entries(phaseDirs).filter(([p]) => p !== phase).flatMap(([, d]) => d);
      const mine = files.filter((f) => dirs.some((d) => f.startsWith(`src/server/${d}/`)) || f === `src/server/phases/${phase}.ts`);
      for (const f of mine) for (const i of importsOf(readFileSync(path.join(root, f), "utf8"))) for (const o of others) expect(i, `${f} imports ${i}`).not.toContain(o);
    }
  });
  it("tables have exactly one owner and the migrations are reserved in order", () => {
    const owner = new Map<string, string>();
    for (const t of KIT_TABLES) owner.set(t, "kit");
    for (const [phase, e] of Object.entries(PHASE_REGISTRY)) for (const t of e.tables) { expect(owner.has(t), `${t} owned twice`).toBe(false); owner.set(t, phase); }
    expect(Object.values(PHASE_REGISTRY).map((e) => e.migration)).toEqual(["0006_assessment", "0007_learner_intelligence", "0008_recommendations", "0009_retention"]);
    const sql = readdirSync(path.join(root, "drizzle")).filter((n) => n.endsWith(".sql"));
    expect(sql).toContain("0005_learning_kit.sql");
  });
  it("no path is owned by two phases, and no phase owns an integration-owner file", () => {
    const overlaps = (x: string, y: string) => x === y || (y.endsWith("/") && x.startsWith(y)) || (x.endsWith("/") && y.startsWith(x));
    const all = Object.entries(PHASE_REGISTRY).flatMap(([phase, e]) => [...e.owns, e.runtimeFile, e.schemaFile, ...e.routes].map((p) => ({ phase, p })));
    for (const a of all) for (const b of all) if (a.phase !== b.phase) expect(overlaps(a.p, b.p), `${a.phase}:${a.p} overlaps ${b.phase}:${b.p}`).toBe(false);
    for (const a of all) for (const f of INTEGRATION_OWNER_FILES) expect(overlaps(a.p, f), `${a.phase} owns ${a.p} which overlaps the integration-owner path ${f}`).toBe(false);
  });
  it("every port has a provider, every consumed port is provided, every provided port has a mock, and events name real phases", () => {
    const mocks = createMockPortRegistry().describe();
    for (const [port, { providedBy }] of Object.entries(BASELINE_PORTS)) {
      expect(mocks[port as keyof typeof mocks]).toBe("mock");
      if (providedBy !== "kit") expect(PHASE_REGISTRY[providedBy].provides).toContain(port);
    }
    for (const e of Object.values(PHASE_REGISTRY)) for (const c of e.consumes) expect(BASELINE_PORTS[c]).toBeDefined();
    for (const [phase, e] of Object.entries(PHASE_REGISTRY)) for (const ev of e.emits) expect(EVENT_TYPES[ev as keyof typeof EVENT_TYPES].owner).toBe(phase);
    for (const e of Object.values(EVENT_TYPES)) for (const c of e.consumers) expect(Object.keys(PHASE_REGISTRY)).toContain(c);
  });
  it("the integration-owner files all exist", () => {
    for (const f of INTEGRATION_OWNER_FILES) expect(() => statSync(path.join(root, f)), f).not.toThrow();
  });
});
