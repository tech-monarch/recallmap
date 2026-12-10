// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RecommendationDto } from "@/src/contracts/learning/recommendations";
import type { RecommendationsResponse } from "@/src/contracts/recommendations-api";
import RecommendationCard from "@/components/recallmap/recommendations/RecommendationCard";
import GoalEditor from "@/components/recallmap/recommendations/GoalEditor";
import LearningPath from "@/components/recallmap/recommendations/LearningPath";
import { RecommendationListView } from "@/components/recallmap/recommendations/RecommendationList";
import { NextStepView } from "@/components/recallmap/recommendations/NextStepWidget";

afterEach(() => cleanup());

const U = "00000000-0000-4000-8000-0000000000";
const rec = (o: Partial<RecommendationDto> = {}): RecommendationDto => ({
  id: `${U}01`, subjectId: `${U}09`, conceptId: `${U}0a`, conceptName: "Join", ruleCode: "R5_ready_to_proceed", rank: 1, title: "See what you know about Join",
  explanation: { text: "You've demonstrated everything Join builds on, so you're ready to see what you know about it.", basis: "deterministic", facts: ["Demonstrated: Foreign key", "Join: Not assessed"] },
  action: { type: "take_assessment", label: "See what you know: Join", href: `/dashboard/practice?subject=${U}09&concepts=${U}0a&kind=check` }, status: "offered", createdAt: "2026-12-06T10:00:00.000Z", ...o,
});
const data = (o: Partial<RecommendationsResponse> = {}): RecommendationsResponse => ({ items: [rec()], basis: "states", message: null, policy: { version: 1, status: "draft" }, generatedAt: "2026-12-06T10:00:00.000Z", ...o });

describe("a recommendation card", () => {
  it("shows the action, the sentence of why, and keeps the facts behind 'Why this?'", async () => {
    render(<ul><RecommendationCard rec={rec()} onFollow={() => {}} onDismiss={() => {}} /></ul>);
    expect(screen.getByText("See what you know about Join")).toBeTruthy();
    expect(screen.getByText(/ready to see what you know about it/)).toBeTruthy();
    expect(screen.queryByText("Demonstrated: Foreign key")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Why this/ }));
    expect(screen.getByText("Demonstrated: Foreign key")).toBeTruthy();
    expect(screen.getByText(/No AI picked this/)).toBeTruthy();
  });
  it("the action is a real link to the server-built href, and following it reports the recommendation", async () => {
    const onFollow = vi.fn();
    render(<ul><RecommendationCard rec={rec()} onFollow={onFollow} onDismiss={() => {}} /></ul>);
    const link = screen.getByRole("link", { name: "See what you know: Join" });
    expect(link.getAttribute("href")).toBe(`/dashboard/practice?subject=${U}09&concepts=${U}0a&kind=check`);
    await userEvent.click(link);
    expect(onFollow).toHaveBeenCalledTimes(1);
  });
  it("offers the four reasons for not wanting a suggestion and reports the chosen one", async () => {
    const onDismiss = vi.fn();
    render(<ul><RecommendationCard rec={rec()} onFollow={() => {}} onDismiss={onDismiss} /></ul>);
    await userEvent.click(screen.getByRole("button", { name: "Not for me" }));
    for (const label of ["Not now", "Already know this", "Not relevant", "Too easy"]) expect(screen.getByRole("button", { name: label })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Already know this" }));
    expect(onDismiss).toHaveBeenCalledWith(expect.anything(), "already_know_this");
  });
  it("an accepted suggestion says Continue", () => {
    render(<ul><RecommendationCard rec={rec({ status: "accepted" })} onFollow={() => {}} onDismiss={() => {}} /></ul>);
    expect(screen.getByRole("link", { name: /Continue: See what you know/ })).toBeTruthy();
  });
});

describe("the list for each situation", () => {
  const noop = { busyId: null, onFollow: () => {}, onDismiss: () => {} };
  it("a new learner is told, calmly, where to start", () => {
    render(<RecommendationListView data={data({ basis: "no_evidence" })} {...noop} />);
    expect(screen.getByText(/You haven't answered anything in this subject yet/)).toBeTruthy();
  });
  it("no confirmed concepts points to the Knowledge Map", () => {
    render(<RecommendationListView data={data({ items: [], basis: "no_evidence", message: "Confirm some concepts in your Knowledge Map and suggestions will appear here." })} {...noop} />);
    expect(screen.getByRole("link", { name: "Knowledge Map" }).getAttribute("href")).toBe("/dashboard/map");
  });
  it("nothing needed says so; a stale notice is shown as a status", () => {
    render(<RecommendationListView data={data({ items: [], basis: "nothing_needed", message: "Nothing needs attention right now." })} {...noop} />);
    expect(screen.getByRole("status").textContent).toMatch(/Nothing needs attention/);
  });
  it("shows no scores, ranks or percentages", () => {
    const { container } = render(<RecommendationListView data={data({ items: [rec(), rec({ id: `${U}02`, rank: 2, title: "Review Index", ruleCode: "R4_revision_due" })] })} {...noop} />);
    expect(container.textContent).not.toMatch(/%|score|rank/i);
  });
});

describe("the next-step widget", () => {
  it("shows only the top suggestion, and a link to all of them when given one", () => {
    render(<NextStepView data={data({ items: [rec(), rec({ id: `${U}02`, title: "Another" })] })} onFollow={() => {}} moreHref="/dashboard/recommendations" />);
    expect(screen.getByText("See what you know about Join")).toBeTruthy();
    expect(screen.queryByText("Another")).toBeNull();
    expect(screen.getByRole("link", { name: "See all suggestions" }).getAttribute("href")).toBe("/dashboard/recommendations");
  });
});

describe("learning path", () => {
  const step = (n: number, o: Partial<{ state: "not_assessed" | "partial" | "demonstrated" | "suspected_gap"; isNext: boolean; inGoal: boolean; prerequisites: string[] }> = {}) => ({ conceptId: `${U}${String(n).padStart(2, "0")}`, name: `Concept ${n}`, state: "not_assessed" as const, prerequisites: [], isNext: false, inGoal: false, ...o });
  it("shows state as a word, marks Next and the goal, and names what each builds on", () => {
    render(<LearningPath steps={[step(1, { state: "demonstrated" }), step(2, { isNext: true, inGoal: true, prerequisites: [`${U}01`] })]} />);
    expect(screen.getByText("Demonstrated")).toBeTruthy();
    expect(screen.getByText("Not assessed")).toBeTruthy();
    expect(screen.getByText("Next")).toBeTruthy();
    expect(screen.getByText("In your goal")).toBeTruthy();
    expect(screen.getByText(/Builds on Concept 1/)).toBeTruthy();
  });
  it("says so when there is nothing to order", () => {
    render(<LearningPath steps={[]} />);
    expect(screen.getByText(/no confirmed concepts/)).toBeTruthy();
  });
});

describe("goal editor", () => {
  it("cannot be saved without a title and at least one concept", async () => {
    render(<GoalEditor subjectId={`${U}09`} concepts={[{ id: `${U}0a`, name: "Join" }]} onCreated={() => {}} />);
    const save = screen.getByRole("button", { name: "Save goal" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("Goal"), "Understand joins");
    expect(save.disabled).toBe(true);
    await userEvent.click(screen.getByLabelText("Join"));
    expect(save.disabled).toBe(false);
  });
  it("asks the learner to confirm concepts first when there are none", () => {
    render(<GoalEditor subjectId={`${U}09`} concepts={[]} onCreated={() => {}} />);
    expect(screen.getByText(/Confirm some concepts/)).toBeTruthy();
  });
});
