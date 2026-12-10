import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EVENT_TYPES, KIT_MIGRATION, KIT_TABLES, PHASE_REGISTRY, type Phase, type PortName } from "../../src/contracts/learning";
import { ASSESSMENT_KINDS, EVENT_NAMES } from "../../src/contracts/learning";

const dir = path.resolve(__dirname, "../../docs/architecture/b6-b9");
const read = (f: string) => readFileSync(path.join(dir, f), "utf8");
const SPEC: Record<Phase, string> = { b6: "B6_ASSESSMENT_ENGINE_SPEC.md", b7: "B7_LEARNER_INTELLIGENCE_SPEC.md", b8: "B8_ADAPTIVE_RECOMMENDATIONS_SPEC.md", b9: "B9_RETENTION_ENGINE_SPEC.md" };
const HANDOFF: Record<Phase, string> = { b6: "B6_IMPLEMENTATION_HANDOFF.md", b7: "B7_IMPLEMENTATION_AGENT_HANDOFF.md", b8: "B8_IMPLEMENTATION_AGENT_HANDOFF.md", b9: "B9_IMPLEMENTATION_AGENT_HANDOFF.md" };
const IFACE: Record<PortName, string> = { evidence: "EvidenceReader", assessmentComposer: "AssessmentComposer", learnerState: "LearnerStateReader", revisionStatus: "RevisionStatusReader", confirmedGraph: "ConfirmedGraphReader" };
const master = read("B6_B9_MASTER_INTEGRATION_PLAN.md");
const phases = Object.keys(PHASE_REGISTRY) as Phase[];

describe("the documents agree with the registry (documentation consistency review, automated)", () => {
  it("the master plan names every table, port, event, migration and phase in the registry", () => {
    for (const t of [...KIT_TABLES, ...phases.flatMap((p) => PHASE_REGISTRY[p].tables)]) expect(master, `table ${t}`).toContain(t);
    for (const i of Object.values(IFACE)) expect(master, i).toContain(i);
    for (const e of EVENT_NAMES) expect(master, e).toContain(e);
    for (const m of [KIT_MIGRATION, ...phases.map((p) => PHASE_REGISTRY[p].migration)]) expect(master, m).toContain(m);
    for (const p of phases) expect(master).toContain(PHASE_REGISTRY[p].runtimeFile);
  });

  it.each(phases)("%s: the specification has all 24 numbered sections, in order", (p) => {
    const heads = [...read(SPEC[p]).matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
    expect(heads).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
  });

  it.each(phases)("%s: the specification matches the registry (tables, migration, files, ports, events)", (p) => {
    const spec = read(SPEC[p]);
    const e = PHASE_REGISTRY[p];
    for (const t of e.tables) expect(spec, `${p} table ${t}`).toContain(t);
    expect(spec).toContain(e.migration);
    expect(spec).toContain(e.schemaFile.split("/").pop()!);
    expect(spec).toContain(e.runtimeFile.split("/").pop()!);
    for (const port of [...e.provides, ...e.consumes]) expect(spec, `${p} port ${IFACE[port]}`).toContain(IFACE[port]);
    for (const ev of e.emits) expect(spec, `${p} emits ${ev}`).toContain(ev);
    for (const [ev, def] of Object.entries(EVENT_TYPES)) if ((def.consumers as Phase[]).includes(p)) expect(spec, `${p} consumes ${ev}`).toContain(ev);
  });

  it.each(phases)("%s: the handoff names its specification, its migration and the rule not to push", (p) => {
    const h = read(HANDOFF[p]);
    expect(h).toContain(SPEC[p]);
    expect(h).toContain(PHASE_REGISTRY[p].migration);
    expect(h.toLowerCase()).toMatch(/never push|nothing was pushed|do not push/);
    expect(h).toMatch(/recovery snapshot|snapshots/i);
    expect(h).toMatch(/bundle/i);
    expect(h).toMatch(/manifest/i);
  });

  it("B7, B8 and B9 handoffs carry the full integration section and delivery list", () => {
    for (const p of ["b7", "b8", "b9"] as Phase[]) {
      const h = read(HANDOFF[p]);
      for (const needle of ["Integration instructions", "Mock replacement", "Migrations.", "What you must not change", "Delivery requirements", "Contract Change Request", "conformance test", "list of files changed", "Known limitations", "deviations"]) expect(h.toLowerCase(), `${p}: ${needle}`).toContain(needle.toLowerCase());
    }
  });

  it("every phase's dependencies are mocked as the specifications say, and every mock exists", () => {
    const mockOf: Record<PortName, string> = { evidence: "MockEvidenceProvider", assessmentComposer: "MockAssessmentComposer", learnerState: "MockLearnerStateProvider", revisionStatus: "MockRevisionStatusProvider", confirmedGraph: "MockConfirmedGraphReader" };
    const mocks = readFileSync(path.resolve(__dirname, "../../src/testing/learning/mocks.ts"), "utf8");
    for (const p of ["b7", "b8", "b9"] as Phase[]) {
      const spec = read(SPEC[p]);
      for (const port of PHASE_REGISTRY[p].consumes.filter((c) => c !== "confirmedGraph")) {
        expect(mocks).toContain(`class ${mockOf[port]}`);
        expect(spec, `${p} should name ${mockOf[port]}`).toContain(mockOf[port]);
      }
    }
  });

  it("the integration owner handoff covers all twenty-one required topics and the merge order", () => {
    const h = read("INTEGRATION_OWNER_HANDOFF.md");
    expect([...h.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]))).toEqual(Array.from({ length: 22 }, (_, i) => i)); // 0 = what you are integrating, then the 21 required topics
    expect(h).toMatch(/B6, B7, B9, B8/);
    expect(master).toMatch(/B6[\s\S]*first/);
    expect(master).toMatch(/B6, B7, B9, B8|Merge \*\*B6\*\* first/);
  });

  it("blocked product decisions use the exact marker in the master plan and in the specs that depend on them", () => {
    const marker = "BLOCKED — PRODUCT DECISION REQUIRED";
    expect(master).toContain(marker);
    for (const p of ["b6", "b7", "b8", "b9"] as Phase[]) expect(read(SPEC[p]), p).toContain(marker);
    for (const id of ["PD-1", "PD-2", "PD-3", "PD-4", "PD-5", "PD-6", "PD-7", "PD-8"]) expect(master).toContain(id);
  });

  it("facts that must agree across documents do (assessment kinds, ladder, thresholds, caps)", () => {
    for (const k of ASSESSMENT_KINDS) expect(master + read(SPEC.b6)).toContain(k);
    expect(read(SPEC.b9)).toContain("1, 3, 7, 14, 30, 60, 120");
    expect(master).toContain("1, 3, 7, 14, 30, 60, 120");
    expect(read(SPEC.b7)).toContain("holdDemonstratedAtOrAbove: 0.7");
    expect(read(SPEC.b8)).toContain("maxActive: 5");
    expect(master).toContain("At most 5 active");
    // B8's actions and B9's retention_check both rely on the practice and review routes that the registry reserves
    expect(PHASE_REGISTRY.b6.routes.join(" ")).toContain("app/dashboard/practice/");
    expect(PHASE_REGISTRY.b9.routes.join(" ")).toContain("app/dashboard/review/");
    // concept identifiers, ownership and learner scoping are stated in every spec
    for (const p of phases) { const s = read(SPEC[p]); expect(s).toMatch(/userId|user_id/); expect(s).toMatch(/404/); }
    // no phase document asks a phase to edit an integration-owner file other than the single, named B6 nav exception
    for (const p of ["b7", "b8", "b9"] as Phase[]) expect(read(SPEC[p])).not.toMatch(/edit `lib\/recallmap\/nav\.ts`/);
  });

  it("the three flagged cross-phase risks have a stated mitigation: port cycle, event timing, time source", () => {
    expect(master).toMatch(/cycle of ports, not of code/);
    expect(master).toMatch(/reconcile/i);
    expect(read(SPEC.b9)).toMatch(/event may arrive before your session row|tolerant of an unknown assessment id|reconcile/i);
  });
});
