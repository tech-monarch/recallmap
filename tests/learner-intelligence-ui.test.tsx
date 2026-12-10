// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SubjectStateResponse } from "@/src/contracts/learner-intelligence";
import { buildProgressSummary } from "@/src/server/modules/learner-intelligence/progress";
import { FX, revisionRow, stateDto } from "@/src/testing/learning";
import { adaptConcepts, answersText, countsOf, toUiState } from "@/components/recallmap/progress/adapter";
import DraftPolicyBanner from "@/components/recallmap/progress/DraftPolicyBanner";
import ProgressWidget from "@/components/recallmap/progress/ProgressWidget";
import RealGaps from "@/components/recallmap/progress/RealGaps";
import RealHistory from "@/components/recallmap/progress/RealHistory";
import RealProgress from "@/components/recallmap/progress/RealProgress";
import StateBadge from "@/components/recallmap/progress/StateBadge";
import WhyThisState from "@/components/recallmap/progress/WhyThisState";
import ProgressView from "@/components/recallmap/ProgressView";
import GapsView from "@/components/recallmap/GapsView";
import HistoryView from "@/components/recallmap/HistoryView";
import { LibraryProvider } from "@/lib/recallmap/library-store";

const lib = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("@/lib/recallmap/library-store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/recallmap/library-store")>("@/lib/recallmap/library-store");
  return { ...actual, useLibrary: () => lib.current ?? actual.useLibrary() };
});

const C = FX.concept;
const FORBIDDEN = /weak|%|percent|mastery|streak|\bxp\b|\blevel\b|grade/i;
const account = (subjects = [{ id: FX.subject, name: "Databases" }]) => { lib.current = { source: "account", loadState: "ready", subjects, materials: [], isDemo: false }; };
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
const stateResponse = (o: Partial<SubjectStateResponse> = {}, states = [stateDto(C.primaryKey, "demonstrated", { observed: 4 }), stateDto(C.foreignKey, "partial", { observed: 3 }), stateDto(C.join, "not_assessed", { observed: 2 }), stateDto(C.index, "suspected_gap", { observed: 3 }), stateDto(C.table, "not_assessed", { observed: 0 })]): SubjectStateResponse => ({
  policy: { version: 1, status: "draft", thresholdsHash: "abcdefgh1234" }, summary: buildProgressSummary(states), concepts: states, stale: false, generatedAt: "2026-12-05T10:00:00.000Z", ...o,
});
const transition = (n: number, from: string | null, to: string, reason = "new_evidence") => ({ id: `00000000-0000-4000-8000-0000000a${n.toString(16).padStart(4, "0")}`, subjectId: FX.subject, conceptId: C.primaryKey, conceptName: "Primary key", from, to, policyVersion: 1, reason, at: "2026-12-04T10:00:00.000Z" });
function serve(routes: Record<string, unknown | (() => unknown)>) {
  const f = vi.fn(async (url: string) => {
    const hit = Object.keys(routes).find((k) => url.includes(k));
    if (!hit) return { ok: false, status: 404, json: async () => ({ error: { code: "not_found", message: "Not found.", requestId: "r" } }) };
    const v = routes[hit];
    return ok(typeof v === "function" ? (v as () => unknown)() : v);
  });
  vi.stubGlobal("fetch", f);
  return f;
}
beforeEach(() => account());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); lib.current = null; });

describe("adapter", () => {
  it("maps server states to the UI's hyphenated types and words the answers", () => {
    expect([toUiState("suspected_gap"), toUiState("not_assessed"), toUiState("partial"), toUiState("demonstrated")]).toEqual(["suspected-gap", "not-assessed", "partial", "demonstrated"]);
    expect([answersText(0), answersText(1), answersText(5)]).toEqual(["No answers recorded", "1 answer", "5 answers"]);
  });
  it("carries needs review (revision due), mixed results and early evidence, and counts without percentages", () => {
    const rows = adaptConcepts([stateDto(C.primaryKey, "demonstrated", { revision: { status: "due", dueAt: null, overdueDays: 1 } }), stateDto(C.join, "not_assessed", { observed: 2 }), stateDto(C.index, "partial", { conflicting: true })]);
    expect(rows.map((r) => [r.needsReview, r.early, r.mixed])).toEqual([[true, false, false], [false, true, false], [false, false, true]]);
    expect(countsOf(buildProgressSummary([stateDto(C.primaryKey, "demonstrated"), stateDto(C.join, "not_assessed")]))).toEqual({ demonstrated: 1, partial: 0, "suspected-gap": 0, "not-assessed": 1 });
  });
  it("revisionRow fixtures are accepted (a due concept is labelled, not re-stated)", () => {
    expect(revisionRow(C.primaryKey, "due").status).toBe("due");
  });
});

describe("badges and panels", () => {
  it("every state is text, not colour alone; hints are separate badges", () => {
    render(<div><StateBadge state="demonstrated" needsReview mixed /><StateBadge state="suspected_gap" /><StateBadge state="not_assessed" earlyAnswers={2} /></div>);
    for (const t of ["Demonstrated", "Needs review", "Mixed results", "Suspected gap", "Not assessed", "Early evidence"]) expect(screen.getByText(t)).toBeTruthy();
  });
  it("'Why this state?' is a button that opens and closes with the keyboard", async () => {
    const u = userEvent.setup();
    render(<WhyThisState lines={["Based on 4 answers to 4 different questions in 2 sittings."]} evidence={[{ id: C.table, observation: "correct", score: 1, format: "multiple_choice", difficulty: "medium", presentationNumber: 2, context: "practice", observedAt: "2026-12-01T10:00:00.000Z", weight: 0.3 }]} />);
    const b = screen.getByRole("button", { name: "Why this state?" });
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Based on 4 answers/)).toBeNull();
    b.focus();
    await u.keyboard("{Enter}");
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Based on 4 answers/)).toBeTruthy();
    expect(screen.getByText(/Correct/)).toBeTruthy();
    expect(screen.getByText(/seen 2 times/)).toBeTruthy();
    await u.keyboard(" ");
    expect(screen.queryByText(/Based on 4 answers/)).toBeNull();
  });
  it("the banner names draft rules and stale results, and is absent otherwise", () => {
    const { container, rerender } = render(<DraftPolicyBanner draft stale />);
    expect(screen.getByText(/Draft rules/)).toBeTruthy();
    expect(screen.getByText(/may be out of date/)).toBeTruthy();
    rerender(<DraftPolicyBanner draft={false} />);
    expect(container.textContent).toBe("");
  });
});

describe("Progress (signed in)", () => {
  it("lists every confirmed concept, says Not assessed explicitly, shows early evidence and the draft note, and uses no forbidden wording", async () => {
    serve({ "/learner-state": stateResponse() });
    const { container } = render(<RealProgress />);
    await screen.findByRole("heading", { name: "My Progress" });
    const list = await screen.findByRole("list", { name: "Concepts" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(within(list).getAllByText("Not assessed")).toHaveLength(2);
    expect(within(list).getByText("Early evidence")).toBeTruthy();
    expect(within(list).getByText("Suspected gap")).toBeTruthy();
    expect(screen.getByText(/Draft rules/)).toBeTruthy();
    expect(screen.getByText(/1 not-assessed concept has early evidence/)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN);
    expect(screen.getByRole("img", { name: /Concepts: 1 demonstrated, 1 partial, 1 suspected gap, 2 not yet assessed/ })).toBeTruthy();
  });
  it("filters by state from the summary buttons", async () => {
    serve({ "/learner-state": stateResponse() });
    render(<RealProgress />);
    const list = await screen.findByRole("list", { name: "Concepts" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Partial: 1" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  });
  it("with nothing answered it says so and points to Practice, never calling anything weak", async () => {
    const states = [stateDto(C.table, "not_assessed"), stateDto(C.join, "not_assessed")];
    serve({ "/learner-state": stateResponse({}, states) });
    const { container } = render(<RealProgress />);
    expect(await screen.findByText(/No answers recorded yet: take a check in/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Practice" }).getAttribute("href")).toContain("/dashboard/practice");
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN);
  });
  it("shows the empty state when no concept is confirmed, and the stale note when the evidence could not be read", async () => {
    serve({ "/learner-state": stateResponse({}, []) });
    render(<RealProgress />);
    expect(await screen.findByText("No confirmed concepts yet")).toBeTruthy();
    cleanup();
    serve({ "/learner-state": stateResponse({ stale: true }) });
    render(<RealProgress />);
    expect(await screen.findByText(/may be out of date/)).toBeTruthy();
  });
  it("shows a safe message and a retry when the server fails", async () => {
    const f = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: { code: "database_unavailable", message: "The service is unavailable.", requestId: "r" } }) }));
    vi.stubGlobal("fetch", f);
    render(<RealProgress />);
    expect((await screen.findByRole("alert")).textContent).toContain("The service is unavailable.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("opens a concept and shows why, the answers behind it, patterns and its history", async () => {
    const st = stateDto(C.primaryKey, "demonstrated", { observed: 4 });
    serve({
      [`/concepts/${C.primaryKey}/learner-state`]: { state: { ...st, explanation: ["Based on 4 answers to 4 different questions in 2 sittings.", "Weighted result 1.00 out of 1."] }, transitions: [transition(1, null, "demonstrated")], evidence: [{ id: C.table, observation: "incorrect", score: 0, format: "true_false", difficulty: "easy", presentationNumber: 1, context: "check", observedAt: "2026-12-01T10:00:00.000Z", weight: 0.32 }], patterns: [{ id: C.join, kind: "confused_with", conceptId: C.primaryKey, conceptName: "Primary key", relatedConceptId: C.foreignKey, relatedConceptName: "Foreign key", occurrences: 2, sittings: 2, firstSeenAt: "2026-12-01T10:00:00.000Z", lastSeenAt: "2026-12-02T10:00:00.000Z", status: "active", text: "In 2 sittings you chose Foreign key where Primary key was the answer." }], policy: { version: 1, status: "draft", thresholdsHash: "abcdefgh1234" } },
      "/learner-state": stateResponse(),
    });
    render(<RealProgress />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: /Primary key/ }));
    const dlg = await screen.findByRole("dialog", { name: "Primary key" });
    expect(await within(dlg).findByText(/Based on 4 answers to 4 different questions/)).toBeTruthy();
    expect(within(dlg).getByText(/Incorrect/)).toBeTruthy();
    expect(within(dlg).getByText(/In 2 sittings you chose Foreign key/)).toBeTruthy();
    expect(within(dlg).getByText(/does not change your state/)).toBeTruthy();
    expect(within(dlg).getByText(/First recorded to Demonstrated. After new answers/)).toBeTruthy();
    expect(within(dlg).getByRole("link", { name: "Take a check" }).getAttribute("href")).toContain("/dashboard/practice?subject=");
    expect(dlg.textContent ?? "").not.toMatch(FORBIDDEN);
  });
});

describe("Gaps (signed in)", () => {
  it("lists suspected gaps and partial concepts, never not-assessed ones, and says how many are not counted", async () => {
    serve({ "/learner-state": stateResponse() });
    const { container } = render(<RealGaps />);
    const gaps = await screen.findByRole("region", { name: "Suspected gaps" });
    expect(within(gaps).getByText("Index")).toBeTruthy();
    const partial = screen.getByRole("region", { name: "Partial understanding" });
    expect(within(partial).getByText("Foreign key")).toBeTruthy();
    expect(screen.queryByText("Join")).toBeNull();
    expect(screen.getByText(/2 concepts are not yet assessed and not counted as gaps/)).toBeTruthy();
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN);
  });
  it("is calm when there is nothing to show", async () => {
    serve({ "/learner-state": stateResponse({}, [stateDto(C.table, "not_assessed"), stateDto(C.primaryKey, "demonstrated")]) });
    render(<RealGaps />);
    expect(await screen.findByText("No suspected gaps")).toBeTruthy();
    expect(screen.getByText(/never counted as gaps/)).toBeTruthy();
  });
});

describe("History (signed in)", () => {
  it("lists changes with their reasons and pages older ones", async () => {
    let call = 0;
    serve({ "/learner-state/history": () => (call++ === 0 ? { items: [transition(1, null, "partial"), transition(2, "partial", "demonstrated", "policy_recompute")], nextCursor: "abc" } : { items: [transition(3, "demonstrated", "partial", "question_retired")], nextCursor: null }) });
    render(<RealHistory />);
    const list = await screen.findByRole("list", { name: "State changes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText(/After the rules were updated/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show older changes" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "State changes" })).getAllByRole("listitem")).toHaveLength(3));
    expect(screen.getByText(/A question was retired/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show older changes" })).toBeNull();
  });
  it("explains an empty history", async () => {
    serve({ "/learner-state/history": { items: [], nextCursor: null } });
    render(<RealHistory />);
    expect(await screen.findByText("No changes yet")).toBeTruthy();
  });
});

describe("dashboard widget", () => {
  it("shows the four counts and a link, and nothing when there is nothing to show or the call fails", async () => {
    serve({ "/learner-state": stateResponse() });
    const { container } = render(<ProgressWidget subjectId={FX.subject} subjectName="Databases" />);
    expect(await screen.findByText("Progress: Databases")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See your progress" }).getAttribute("href")).toBe(`/dashboard/progress?subject=${FX.subject}`);
    expect(container.textContent ?? "").not.toMatch(FORBIDDEN);
    cleanup();
    serve({ "/learner-state": stateResponse({}, []) });
    const empty = render(<ProgressWidget subjectId={FX.subject} />);
    await waitFor(() => expect(empty.container.textContent).toBe(""));
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const failed = render(<ProgressWidget subjectId={FX.subject} />);
    await waitFor(() => expect(failed.container.textContent).toBe(""));
  });
});

describe("demo mode is unchanged", () => {
  it("signed-out Progress, Gaps and History show the labelled demonstration and never call the learner-state API", async () => {
    lib.current = null;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    for (const View of [ProgressView, GapsView, HistoryView]) {
      const { unmount } = render(<LibraryProvider><View /></LibraryProvider>);
      expect(screen.getAllByText(/Demonstration data/).length).toBeGreaterThan(0);
      unmount();
    }
    expect(f.mock.calls.filter(([u]) => String(u).includes("learner-state"))).toEqual([]);
  });
});
