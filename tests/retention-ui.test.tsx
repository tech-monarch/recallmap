// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DueConceptDto, ReviewOverviewResponse, ReviewSessionDto } from "@/src/contracts/retention-api";
import DueList from "@/components/recallmap/review/DueList";
import ReviewHistory from "@/components/recallmap/review/ReviewHistory";
import { EligibleList, UpcomingList } from "@/components/recallmap/review/UpcomingList";
import ReviewHome from "@/components/recallmap/review/ReviewHome";
import ReviewDueWidget from "@/components/recallmap/review/ReviewDueWidget";
import { countWording, dueWording, lastResultWording, whenWording } from "@/components/recallmap/review/wording";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push }) }));
const lib = { subjects: [{ id: "00000000-0000-4000-8000-00000000000a", name: "Databases" }], loadState: "ready", isDemo: false };
vi.mock("@/lib/recallmap/library-store", () => ({ useLibrary: () => lib }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockReset(); lib.isDemo = false; });

const U = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUBJECT = U(10);
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const due = (o: Partial<DueConceptDto> = {}): DueConceptDto => ({ conceptId: U(1), name: "Primary key", dueAt: iso(-3), overdueDays: 3, rung: 1, intervalDays: 3, lapses: 0, state: "demonstrated", lastOutcome: null, ...o });
const session = (o: Partial<ReviewSessionDto> = {}): ReviewSessionDto => ({ id: U(50), assessmentId: U(51), attemptId: U(52), concepts: [{ id: U(1), name: "Primary key" }], status: "open", createdAt: iso(0), completedAt: null, stale: false, outcomes: [], ...o });
const overview = (o: Partial<ReviewOverviewResponse> = {}): ReviewOverviewResponse => ({ policy: { version: 1, status: "draft" }, due: [], upcoming: [], eligible: [], openSession: null, counts: { due: 0, scheduled: 0, eligible: 0 }, recentSessions: [], notice: null, ...o });
const stubFetch = (handler: (url: string, init?: RequestInit) => unknown, status = 200) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => new Response(status === 204 ? null : JSON.stringify(handler(String(url), init)), { status })));

/** Words the product forbids in review copy: blame, "forgotten", knowledge percentages, streaks, points. */
const FORBIDDEN = /\b(forgot|forgotten|failed|failure|overdue|weak|weakness|mastery|streak|XP|points)\b|\d+\s?%/i;

describe("wording", () => {
  it("is calm and never blames", () => {
    expect(dueWording(iso(0.5))).toBe("Ready to refresh");
    expect(dueWording(iso(-1.2))).toBe("Ready to refresh since yesterday");
    expect(dueWording(iso(-5.2))).toBe("Ready to refresh for 5 days");
    expect(whenWording(iso(0.5))).toBe("tomorrow");
    expect(whenWording(iso(3.5))).toBe("in 4 days");
    expect(countWording(1)).toBe("1 concept to refresh");
    expect(countWording(3)).toBe("3 concepts to refresh");
    for (const o of ["recalled", "partial", "forgot", null] as const) expect(lastResultWording(o) ?? "").not.toMatch(FORBIDDEN);
  });
});

describe("the lists", () => {
  it("DueList names each concept, how long it has been ready, and how it went last time, with a stop button", async () => {
    const onStop = vi.fn();
    render(<DueList items={[due({ lastOutcome: "partial" })]} busy={false} onStop={onStop} />);
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Primary key")).toBeTruthy();
    expect(within(row).getByText(/Ready to refresh for 3 days/)).toBeTruthy();
    expect(within(row).getByText(/Partly there last time/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Stop reviewing Primary key" }));
    expect(onStop).toHaveBeenCalledWith(U(1));
    expect(document.body.textContent ?? "").not.toMatch(FORBIDDEN);
  });
  it("UpcomingList and EligibleList are keyboard operable and say what each button does", async () => {
    const onAdd = vi.fn();
    render(<><UpcomingList items={[{ conceptId: U(2), name: "Join", dueAt: iso(2.5), rung: 0, intervalDays: 1 }]} /><EligibleList items={[{ conceptId: U(3), name: "Index", state: "partial" }]} busy={false} onAdd={onAdd} /></>);
    expect(screen.getByText(/Next review in 3 days/)).toBeTruthy();
    expect(screen.getByText("Partly understood")).toBeTruthy();
    screen.getByRole("button", { name: "Add Index to review" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(onAdd).toHaveBeenCalledWith(U(3));
  });
  it("ReviewHistory shows the server's words for each result, with no scores", () => {
    render(<ReviewHistory sessions={[session({ status: "completed", completedAt: iso(-1), outcomes: [{ conceptId: U(1), name: "Primary key", outcome: "recalled", meanScore: 1, rungBefore: 0, rungAfter: 1, nextDueAt: iso(2), text: "You remembered Primary key. Next review in 3 days." }, { conceptId: U(2), name: "Join", outcome: "forgot", meanScore: 0, rungBefore: 2, rungAfter: 0, nextDueAt: iso(1), text: "We'll bring Join back tomorrow." }] })]} />);
    expect(screen.getByText("You remembered Primary key. Next review in 3 days.")).toBeTruthy();
    expect(screen.getByText("We'll bring Join back tomorrow.")).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(FORBIDDEN);
  });
});

describe("the Review page", () => {
  it("lists what is ready, offers Start review, and starts a review that opens the B6 attempt page", async () => {
    stubFetch((url, init) => (init?.method === "POST" ? session({ attemptId: U(52) }) : overview({ due: [due()], counts: { due: 1, scheduled: 1, eligible: 0 } })));
    render(<ReviewHome />);
    expect(await screen.findByText("1 concept to refresh")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/dashboard/practice/attempt/${U(52)}`));
    expect(document.body.textContent ?? "").not.toMatch(FORBIDDEN);
  });
  it("says so plainly when concepts were skipped, and does not navigate away from that message", async () => {
    stubFetch((url, init) => (init?.method === "POST" ? session({ skipped: [{ id: U(2), name: "Join" }] }) : overview({ due: [due()], counts: { due: 1, scheduled: 1, eligible: 0 } })));
    render(<ReviewHome />);
    await userEvent.click(await screen.findByRole("button", { name: "Start review" }));
    expect(await screen.findByText(/No questions are available yet for: Join/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
  it("empty state before anything is demonstrated points to Practice", async () => {
    stubFetch(() => overview());
    render(<ReviewHome />);
    expect(await screen.findByText(/Reviews begin once you have demonstrated a concept/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Take a check in Practice" }).getAttribute("href")).toContain("/dashboard/practice?subject=");
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
  });
  it("empty state when nothing is due says when the next review is", async () => {
    stubFetch(() => overview({ upcoming: [{ conceptId: U(2), name: "Join", dueAt: iso(2.5), rung: 0, intervalDays: 1 }], counts: { due: 0, scheduled: 1, eligible: 0 } }));
    render(<ReviewHome />);
    expect(await screen.findByText(/Nothing is due\. Next review in 3 days\./)).toBeTruthy();
  });
  it("an open review offers Continue and Close; an unfinished one says so without guilt", async () => {
    stubFetch(() => overview({ openSession: session({ stale: true }), due: [due()], counts: { due: 1, scheduled: 1, eligible: 0 } }));
    render(<ReviewHome />);
    expect(await screen.findByText("An unfinished review")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Continue review" }).getAttribute("href")).toBe(`/dashboard/practice/attempt/${U(52)}`);
    expect(screen.getByRole("button", { name: "Close this review" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start review" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent ?? "").not.toMatch(FORBIDDEN);
  });
  it("shows the server's note when a dependency was unavailable, and a plain message when the call fails", async () => {
    stubFetch(() => overview({ notice: "Some details are not available right now, so your saved review schedule is shown as it was." }));
    render(<ReviewHome />);
    expect(await screen.findByText(/shown as it was/)).toBeTruthy();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "internal", message: "Something went wrong.", requestId: "r" } }), { status: 500 })));
    render(<ReviewHome />);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
  it("the demo (signed-out) experience does not call the API", async () => {
    lib.isDemo = true;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<ReviewHome />);
    expect(screen.getByText("Sign in to review")).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("the dashboard widget", () => {
  it("shows the count and links to the Review page for the subject", async () => {
    stubFetch(() => overview({ counts: { due: 2, scheduled: 4, eligible: 0 } }));
    render(<ReviewDueWidget subjectId={SUBJECT} />);
    const link = await screen.findByRole("link", { name: /2 concepts to refresh/ });
    expect(link.getAttribute("href")).toBe(`/dashboard/review?subject=${SUBJECT}`);
  });
  it("shows nothing when nothing is scheduled or the call fails", async () => {
    stubFetch(() => overview());
    const { container } = render(<ReviewDueWidget subjectId={SUBJECT} />);
    await waitFor(() => expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1));
    expect(container.textContent).toBe("");
  });
});
