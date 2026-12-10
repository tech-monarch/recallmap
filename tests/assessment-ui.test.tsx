// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttemptDto, CoverageDto, AssessmentDto } from "../src/contracts/assessment";
import { summaryText } from "../lib/recallmap/assessment-api";

const push = vi.fn();
let search = new URLSearchParams();
let lib: { subjects: Array<{ id: string; name: string }>; isDemo: boolean } = { subjects: [{ id: "s1", name: "Databases" }], isDemo: false };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: push }), useSearchParams: () => search }));
vi.mock("@/lib/recallmap/library-store", () => ({ useLibrary: () => lib }));

import PracticeHome from "../components/recallmap/practice/PracticeHome";
import AttemptRunner from "../components/recallmap/practice/AttemptRunner";
import ContinuePractice from "../components/recallmap/practice/ContinuePractice";
import AttemptPage from "../components/recallmap/practice/AttemptPage";

const U = "00000000-0000-4000-8000-0000000000";
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
const cov = (over: Partial<CoverageDto> = {}): CoverageDto => ({ generator: { kind: "rule_based", label: "Built by rule from your materials", description: "Questions are built by rule from your confirmed concepts and your own materials. They are not written by AI.", isAi: false }, proposedConcepts: 0, readyMaterials: 1, concepts: [{ conceptId: `${U}01`, name: "Lock", validated: { total: 3, byFormat: {}, byDifficulty: {} }, answers: 0, sittings: 0 }, { conceptId: `${U}02`, name: "Log", validated: { total: 3, byFormat: {}, byDifficulty: {} }, answers: 4, sittings: 2 }], ...over });
const summary = { total: 3, answered: 2, skipped: 1, correct: 1, partial: 0, incorrect: 1, ungraded: 0, earned: 1, possible: 2 };
const head = { assessmentId: `${U}0a`, subjectId: "s1", kind: "check" as const, title: "Check: Lock, Log", attemptNo: 1, startedAt: "2026-12-05T10:00:00Z", submittedAt: null };
const inProgress = (): AttemptDto => ({ ...head, id: `${U}0b`, status: "in_progress", summary: null, results: null, items: [
  { position: 1, questionId: `${U}11`, concept: { id: `${U}01`, name: "Lock" }, format: "multiple_choice", difficulty: "easy", prompt: "Which term completes this statement from your materials? _____ is a marker.", options: [{ key: "a", text: "Lock" }, { key: "b", text: "Log" }, { key: "c", text: "Index" }], response: null, removed: false },
  { position: 2, questionId: `${U}12`, concept: { id: `${U}02`, name: "Log" }, format: "short_answer", difficulty: "hard", prompt: "Fill in the blank: _____ is a record.", options: null, response: null, removed: false },
  { position: 3, questionId: `${U}13`, concept: { id: `${U}02`, name: "Log" }, format: "true_false", difficulty: "easy", prompt: "True or false, according to your materials: a log is a record.", options: null, response: null, removed: false },
] });
const graded = (): AttemptDto => ({ ...head, id: `${U}0b`, status: "graded", submittedAt: "2026-12-05T10:05:00Z", summary, items: null, results: [
  { position: 1, questionId: `${U}11`, concept: { id: `${U}01`, name: "Lock" }, format: "multiple_choice", difficulty: "easy", prompt: "Which term completes this statement from your materials? _____ is a marker.", options: [{ key: "a", text: "Lock", isCorrect: true, wasChosen: false }, { key: "b", text: "Log", isCorrect: false, wasChosen: true }], yourResponse: { kind: "option", optionKey: "b", optionText: "Log" }, outcome: "incorrect", score: 0, correctAnswer: "Lock", feedback: { note: "Not quite.", source: { materialTitle: "Notes", sectionHeading: null, page: null, quote: "A lock is a marker.", state: "verified", href: "/dashboard/sessions?material=m1" } }, canFlag: true },
  { position: 2, questionId: `${U}12`, concept: { id: `${U}02`, name: "Log" }, format: "short_answer", difficulty: "hard", prompt: "Fill in the blank: _____ is a record.", options: null, yourResponse: { kind: "text", text: "log" }, outcome: "correct", score: 1, correctAnswer: "Log", feedback: { note: "Correct.", source: null }, canFlag: true },
  { position: 3, questionId: `${U}13`, concept: { id: `${U}02`, name: "Log" }, format: "true_false", difficulty: "easy", prompt: "True or false: a log is a record.", options: null, yourResponse: null, outcome: "skipped", score: null, correctAnswer: "True", feedback: { note: "Skipped. A skipped question is not counted either way." }, canFlag: true },
] });

beforeEach(() => { search = new URLSearchParams(); lib = { subjects: [{ id: "s1", name: "Databases" }], isDemo: false }; push.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("summaryText", () => {
  it("states what was answered and never counts a skipped question as wrong", () => {
    expect(summaryText(summary)).toBe("1 of 2 answered correctly, 1 skipped");
    expect(summaryText({ answered: 0, correct: 0, partial: 0, skipped: 4, ungraded: 0 })).toBe("No questions answered, 4 skipped. Nothing was recorded.");
    expect(summaryText({ answered: 5, correct: 3, partial: 1, skipped: 0, ungraded: 1 })).toBe("3 of 5 answered correctly, 1 partly correct, 1 not counted");
  });
});

describe("PracticeHome", () => {
  it("a signed-out visitor is told to sign in, not shown fake practice", () => {
    lib = { subjects: [], isDemo: true };
    render(<PracticeHome />);
    expect(screen.getByText("Sign in to practise")).toBeTruthy();
    expect(screen.getByText(/demo/i)).toBeTruthy();
  });
  it("lists confirmed concepts with 'not asked yet' (never a weakness), says the questions are not AI-written, and starts an attempt", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/assessment-coverage")) return json(200, cov());
      if (url.includes("/assessments?")) return json(200, { items: [], nextCursor: null });
      if (url.endsWith("/assessments") && init?.method === "POST") return json(201, { assessment: {}, attempt: inProgress(), generated: 3, skipped: [] });
      return json(500, {});
    }));
    render(<PracticeHome />);
    await screen.findByText("Choose what to practise");
    expect(screen.getByText(/not written by AI/)).toBeTruthy();
    expect(screen.getByText("not asked yet")).toBeTruthy();
    expect(screen.getByText("4 answered")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/weak|gap/i);
    const start = screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    await userEvent.setup().click(screen.getByLabelText(/^Lock/));
    expect(start.disabled).toBe(false);
    await userEvent.setup().click(start);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/dashboard/practice/attempt/${U}0b`));
    const post = vi.mocked(fetch).mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ kind: "check", conceptIds: [`${U}01`], size: 8 });
    expect(calls[0]).toMatch(/GET \/api\/v1\/subjects\/s1\/assessment-coverage/);
  });
  it("preselects the concepts of a deep link", async () => {
    search = new URLSearchParams(`subject=s1&concepts=${U}02&kind=follow_up`);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/assessment-coverage") ? json(200, cov()) : json(200, { items: [], nextCursor: null }))));
    render(<PracticeHome />);
    await screen.findByText("Choose what to practise");
    expect((screen.getByLabelText(/^Log/) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/^Lock/) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Kind") as HTMLSelectElement).value).toBe("follow_up");
  });
  it("explains that suggested concepts are not used until confirmed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/assessment-coverage") ? json(200, cov({ concepts: [], proposedConcepts: 7 })) : json(200, { items: [], nextCursor: null }))));
    render(<PracticeHome />);
    expect(await screen.findByText(/7 suggested concepts are waiting/)).toBeTruthy();
    expect(screen.getByText(/only uses concepts you have confirmed/)).toBeTruthy();
  });
  it("shows a server failure plainly and offers continue for an unfinished attempt and review for a graded one", async () => {
    const a: AssessmentDto = { id: `${U}0a`, subjectId: "s1", kind: "check", title: "Check: Lock, Log", size: 3, concepts: [], origin: { type: "learner", id: null }, createdAt: "2026-12-05T10:00:00Z", attempts: [{ id: `${U}0b`, attemptNo: 1, status: "graded", startedAt: "x", submittedAt: "x", summary }, { id: `${U}0c`, attemptNo: 2, status: "in_progress", startedAt: "x", submittedAt: null, summary: null }] };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/assessment-coverage") ? json(200, cov()) : json(200, { items: [a], nextCursor: null }))));
    render(<PracticeHome />);
    expect(await screen.findByText(/unfinished attempt/)).toBeTruthy();
    expect(screen.getByText("Attempt 1: 1 of 2 answered correctly, 1 skipped")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Continue" })[0].getAttribute("href")).toBe(`/dashboard/practice/attempt/${U}0c`);
    expect(screen.getByRole("link", { name: "Review" }).getAttribute("href")).toBe(`/dashboard/practice/attempt/${U}0b`);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(); // one attempt is already open
  });
  it("shows the server's message when practice cannot start", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/assessment-coverage")) return json(200, cov());
      if (url.includes("/assessments?")) return json(200, { items: [], nextCursor: null });
      if (init?.method === "POST") return json(400, { error: { code: "validation_failed", message: "No validated questions are available for these concepts yet." } });
      return json(500, {});
    }));
    render(<PracticeHome />);
    await screen.findByText("Choose what to practise");
    await userEvent.setup().click(screen.getByLabelText(/^Lock/));
    await userEvent.setup().click(screen.getByRole("button", { name: "Start" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/No validated questions/);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("AttemptRunner", () => {
  it("shows no answer and no feedback while answering, saves as you go, and says blank questions are not wrong", async () => {
    const puts: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(init.body as string);
        puts.push({ url, body });
        const base = inProgress().items!.find((i) => url.endsWith(`/answers/${i.position}`))!;
        return json(200, { ...base, response: body.response });
      }
      return json(200, inProgress());
    }));
    render(<AttemptRunner attemptId={`${U}0b`} backHref="/dashboard/practice?subject=s1" />);
    await screen.findByText(/Which term completes this statement/);
    expect(document.body.textContent).not.toMatch(/correct answer|Correct\.|Not quite/);
    const u = userEvent.setup();
    await u.click(screen.getByLabelText("Log"));
    await waitFor(() => expect(puts[0]).toEqual({ url: `/api/v1/attempts/${U}0b/answers/1`, body: { response: { kind: "option", optionKey: "b" } } }));
    expect((await screen.findAllByText("Saved")).length).toBe(1);
    await u.click(screen.getByLabelText("True"));
    await waitFor(() => expect(puts[1].body).toEqual({ response: { kind: "boolean", value: true } }));
    await u.type(screen.getByLabelText("Answer to question 2"), "log");
    await u.tab();
    await waitFor(() => expect(puts[2].body).toEqual({ response: { kind: "text", text: "log" } }));
    expect(screen.queryByText(/questions? (is|are) blank/)).toBeNull(); // all three are answered now
  });
  it("submits and shows results with the correct answer, the source, and a way to remove a bad question", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/submit")) return json(200, graded());
      if (url.includes("/flag")) return json(200, { questionId: `${U}11`, status: "retired", excludedEvidence: 1 });
      if (url.includes("/attempts/")) return json(200, calls.some((c) => c.endsWith("/submit")) ? graded() : inProgress());
      return json(500, {});
    }));
    render(<AttemptRunner attemptId={`${U}0b`} backHref="/dashboard/practice?subject=s1" />);
    await screen.findByText(/Which term completes this statement/);
    expect(screen.getByText(/2 questions are blank|3 questions are blank/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Submit answers/ }));
    expect((await screen.findByRole("status")).textContent).toBe("1 of 2 answered correctly, 1 skipped");
    expect(screen.getByText(/It is evidence, not a verdict/)).toBeTruthy();
    expect(screen.getByText("Lock (correct answer)")).toBeTruthy();
    expect(screen.getByText("Log (your answer)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "read the passage" }).getAttribute("href")).toBe("/dashboard/sessions?material=m1");
    expect(screen.getByText("Skipped. A skipped question is not counted either way.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/weak|gap/i);
    await userEvent.setup().click(screen.getAllByRole("button", { name: /wrong or unclear/ })[0]);
    await userEvent.setup().selectOptions(screen.getByLabelText("What is wrong with it?"), "unclear");
    await userEvent.setup().click(screen.getByRole("button", { name: "Remove this question" }));
    await waitFor(() => expect(calls.some((c) => c === `POST /api/v1/questions/${U}11/flag`)).toBe(true));
    const flag = vi.mocked(fetch).mock.calls.find((c) => String(c[0]).includes("/flag"))!;
    expect(JSON.parse((flag[1] as RequestInit).body as string)).toEqual({ reason: "unclear" });
  });
  it("shows a removed question as removed and says it will not be counted", async () => {
    const a = inProgress();
    a.items![0] = { ...a.items![0], removed: true, prompt: "This question is no longer available.", options: null };
    vi.stubGlobal("fetch", vi.fn(async () => json(200, a)));
    render(<AttemptRunner attemptId={`${U}0b`} backHref="/x" />);
    expect(await screen.findByText(/no longer available\. It will not be counted/)).toBeTruthy();
  });
  it("an abandoned attempt says nothing was recorded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { ...head, id: `${U}0b`, status: "abandoned", summary: null, items: null, results: null })));
    render(<AttemptRunner attemptId={`${U}0b`} backHref="/x" />);
    expect(await screen.findByText("Nothing was recorded from it.")).toBeTruthy();
  });
  it("a failed load says why instead of an empty screen", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: { code: "not_found", message: "Attempt not found." } })));
    render(<AttemptRunner attemptId={`${U}0b`} backHref="/x" />);
    expect((await screen.findByRole("alert")).textContent).toBe("Attempt not found.");
  });
});

describe("the attempt page (/dashboard/practice/attempt/{id}, where B9 sends a review session)", () => {
  it("loads the attempt by id and finds its own way back to the subject's Practice hub", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return json(200, { ...head, id: `${U}0b`, status: "abandoned", summary: null, items: null, results: null }); }));
    render(<AttemptPage id={`${U}0b`} />);
    expect(await screen.findByText("Nothing was recorded from it.")).toBeTruthy();
    expect(calls).toEqual([`/api/v1/attempts/${U}0b`]);
    expect(screen.getByRole("link", { name: "Back to Practice" }).getAttribute("href")).toBe("/dashboard/practice?subject=s1");
  });
  it("answering needs no query string: the page works from the id alone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, inProgress())));
    render(<AttemptPage id={`${U}0b`} />);
    expect(await screen.findByText(/Which term completes this statement/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Continue later" }).getAttribute("href")).toBe("/dashboard/practice?subject=s1");
  });
});

describe("ContinuePractice widget", () => {
  const hist = (status: "in_progress" | "graded") => ({ items: [{ id: `${U}0a`, subjectId: "s1", kind: "check", title: "Check: Lock", size: 3, concepts: [], origin: { type: "learner", id: null }, createdAt: "x", attempts: [{ id: `${U}0b`, attemptNo: 1, status, startedAt: "x", submittedAt: null, summary: null }] }], nextCursor: null });
  it("offers the unfinished attempt", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, hist("in_progress"))));
    render(<ContinuePractice subjectId="s1" />);
    const region = await screen.findByRole("region", { name: "Continue practice" });
    expect(within(region).getByRole("link", { name: "Continue" }).getAttribute("href")).toBe(`/dashboard/practice/attempt/${U}0b`);
  });
  it("renders nothing when there is nothing to continue or the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, hist("graded"))));
    const { container, rerender } = render(<ContinuePractice subjectId="s1" />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.textContent).toBe("");
    vi.stubGlobal("fetch", vi.fn(async () => json(500, {})));
    rerender(<ContinuePractice subjectId="s2" />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
