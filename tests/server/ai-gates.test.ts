// Pure tests of the extraction gate and the label. The database-level behaviour (a real run on learner material) is covered only
// by tests that need PostgreSQL and a fake provider; none was executed when this was written.
import { describe, expect, it } from "vitest";
import { EXTRACTOR_LABEL, extractionAllowed, extractorLabel } from "../../src/server/modules/graph/policy";

describe("extraction gate (DR-18) with and without real AI", () => {
  it("defaults to synthetic material only, exactly as before", () => {
    expect(extractionAllowed("synthetic")).toBe(true);
    expect(extractionAllowed("learner")).toBe(false);
    expect(extractionAllowed("synthetic", false)).toBe(true);
    expect(extractionAllowed("learner", false)).toBe(false);
  });
  it("lets the learner's own material through only when real AI was switched on", () => {
    expect(extractionAllowed("learner", true)).toBe(true);
    expect(extractionAllowed("synthetic", true)).toBe(true);
  });
});

describe("what the learner is told produced the suggestions", () => {
  it("says plainly when it is not AI, and names the model when it is", () => {
    expect(extractorLabel()).toBe(EXTRACTOR_LABEL);
    expect(extractorLabel()).toMatch(/not AI/);
    expect(extractorLabel({ providerName: "gemini", model: "gemini-test" })).toBe("AI model (gemini, gemini-test)");
  });
});
