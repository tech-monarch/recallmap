// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EngineInfoDto, MessageDto } from "@/src/contracts/companion";
import CompanionChat from "@/components/recallmap/companion/CompanionChat";
import { CompanionBubble } from "@/components/recallmap/companion/MessageView";
import { SIMULATED_INFO } from "@/src/server/modules/companion/simulated-engine";
import { AI_INFO } from "@/src/server/modules/companion/ai-engine";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never; });

const U = "00000000-0000-4000-8000-0000000000";
const msg = (o: Partial<MessageDto> = {}): MessageDto => ({
  id: `${U}01`, ordinal: 2, role: "companion", intent: "ask", status: "ok", errorCode: null, text: "", segments: [], grounding: "source",
  engine: { kind: "simulated", name: "simulated-companion", model: null }, usedConcepts: [], sources: [], createdAt: "2026-12-03T10:00:00Z", ...o,
});
const source = (label: number, o: object = {}) => ({ label, state: "verified" as const, quote: `Passage number ${label} from the notes.`, materialId: `${U}0${label + 1}`, materialTitle: "Week 3 notes", sectionHeading: "Locks", page: 4, charStart: 0, charEnd: 10, ...o });

describe("a companion reply", () => {
  const noop = () => {};
  it("shows quotes with their source and a link that opens the passage in the material; says plainly it is simulated", () => {
    render(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ sources: [source(1)], segments: [{ kind: "text", basis: "note", text: "Here is what your materials say:", cite: [] }, { kind: "quote", basis: "source", cite: [1] }] })} />);
    expect(screen.getByText("Based on your materials")).toBeTruthy();
    expect(screen.getByText("Passage number 1 from the notes.")).toBeTruthy();
    expect(screen.getByText(/Week 3 notes, Locks, page 4/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /Open in your material/ });
    expect(link.getAttribute("href")).toBe(`/dashboard/sessions?material=${U}02&highlight=${encodeURIComponent("Passage number 1 from the notes.")}`);
    expect(screen.getByText(/Simulated companion.*Not an AI model/)).toBeTruthy();
  });
  it("marks general knowledge as NOT from the materials and never gives it a citation", () => {
    render(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ grounding: "general", engine: { kind: "ai", name: "fake", model: null }, segments: [{ kind: "text", basis: "general", text: "Keys are often indexed.", cite: [] }] })} />);
    expect(screen.getAllByText(/General knowledge, not from your materials/).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/^Source/)).toBeNull();
  });
  it("lists sources that are cited in prose, and makes citation chips point at them", () => {
    render(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ engine: { kind: "ai", name: "fake", model: "m" }, sources: [source(1)], segments: [{ kind: "text", basis: "source", text: "A lock stops others.", cite: [1] }] })} />);
    const chip = screen.getByLabelText("Source 1");
    expect(chip.getAttribute("href")).toBe(`#src-${U}01-1`);
    expect(document.getElementById(`src-${U}01-1`)).not.toBeNull();
    expect(screen.getByText(/AI companion \(fake\)/)).toBeTruthy();
  });
  it("is honest when a source changed or was deleted", () => {
    const { rerender } = render(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ sources: [source(1, { state: "unverifiable", charStart: null })], segments: [{ kind: "quote", basis: "source", cite: [1] }] })} />);
    expect(screen.getByText(/may no longer be there/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open in your material/ })).toBeNull();
    rerender(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ sources: [source(1, { state: "source_removed", quote: null, materialId: null })], segments: [{ kind: "quote", basis: "source", cite: [1] }] })} />);
    expect(screen.getByText(/which you have deleted/)).toBeTruthy();
    expect(screen.queryByText(/Passage number/)).toBeNull();
  });
  it("a concept comes from the live map, and one that is gone says so", () => {
    const { rerender } = render(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ grounding: "map_only", segments: [{ kind: "concept", basis: "note", cite: [], conceptId: `${U}05`, concept: { name: "Deadlock", summary: "Transactions wait on each other." } }] })} />);
    expect(screen.getByText("Deadlock")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View on map/ }).getAttribute("href")).toBe(`/dashboard/map?subject=${U}09&concept=${U}05`);
    expect(screen.getByText(/From your concept map only/)).toBeTruthy();
    rerender(<CompanionBubble subjectId={`${U}09`} onRetry={noop} retrying={false} msg={msg({ segments: [{ kind: "concept", basis: "note", cite: [], conceptId: `${U}05`, concept: null }] })} />);
    expect(screen.getByText(/no longer in your map/)).toBeTruthy();
  });
  it("a failed reply says the question is saved, never shows a technical message, and offers Try again", async () => {
    const onRetry = vi.fn();
    render(<CompanionBubble subjectId={`${U}09`} onRetry={onRetry} retrying={false} msg={msg({ status: "failed", errorCode: "ai_unavailable", segments: null, grounding: null, engine: null })} />);
    expect(screen.getByRole("alert").textContent).toMatch(/Your question is saved/);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(onRetry).toHaveBeenCalledWith(`${U}01`);
  });
});

describe("the conversation", () => {
  const conv = { id: `${U}0c`, subjectId: `${U}09`, title: "What is a lock?", focusConcept: null, messageCount: 2, createdAt: "2026-12-03T10:00:00Z", lastMessageAt: "2026-12-03T10:00:00Z" };
  const learner = (text: string, id = `${U}0a`): MessageDto => msg({ id, role: "learner", ordinal: 1, text, segments: null, grounding: null, engine: null });
  const props = (engine: EngineInfoDto, extra: object = {}) => ({
    subjectId: `${U}09`, subjectName: "Databases", conversationId: null, engine, readiness: { readyMaterials: 2, confirmedConcepts: 1, proposedConcepts: 0 },
    concepts: [{ id: `${U}05`, name: "Lock" }], onConversationCreated: vi.fn(), ...extra,
  });
  const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

  it("with no processed material it says so and points to the library, instead of offering a pointless box", () => {
    render(<CompanionChat {...props(SIMULATED_INFO, { readiness: { readyMaterials: 0, confirmedConcepts: 0, proposedConcepts: 0 } })} />);
    expect(screen.getByText("Nothing to look through yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to My Library" })).toBeTruthy();
  });
  it("tells the learner that unreviewed suggestions are not used as knowledge", () => {
    render(<CompanionChat {...props(SIMULATED_INFO, { readiness: { readyMaterials: 1, confirmedConcepts: 0, proposedConcepts: 7 }, concepts: [] })} />);
    expect(screen.getByText(/7 suggested concepts are waiting/)).toBeTruthy();
    expect(screen.getByText(/only uses concepts you have confirmed/)).toBeTruthy();
  });
  it("creates the conversation on the first question, shows the reply, and keeps working after the parent adopts the new id", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/companion")) return json(201, conv);
      if (url.endsWith("/messages")) return json(200, { conversation: conv, messages: [learner("What is a lock?"), msg({ sources: [source(1)], segments: [{ kind: "quote", basis: "source", cite: [1] }] })] });
      return json(500, {});
    }));
    const p = props(SIMULATED_INFO);
    const { rerender } = render(<CompanionChat {...p} />);
    await userEvent.setup().type(screen.getByLabelText("Ask the companion"), "What is a lock?{Enter}");
    await screen.findByText("Passage number 1 from the notes.");
    expect(p.onConversationCreated).toHaveBeenCalledWith(conv);
    rerender(<CompanionChat {...p} conversationId={conv.id} />); // the parent adopts the id: no reload, nothing lost
    expect(screen.getByText("Passage number 1 from the notes.")).toBeTruthy();
    expect(calls).toEqual([`POST /api/v1/subjects/${U}09/companion`, `POST /api/v1/conversations/${U}0c/messages`]);
    expect((screen.getByLabelText("Ask the companion") as HTMLTextAreaElement).value).toBe("");
  });
  it("offers only the follow-ups the engine can really do", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { conversation: conv, messages: [learner("Q"), msg()] })));
    const view = render(<CompanionChat {...props(SIMULATED_INFO, { conversationId: conv.id })} />);
    const group = await screen.findByRole("group", { name: "Follow-up actions" });
    const names = within(group).getAllByRole("button").map((b) => b.textContent);
    expect(names).toContain("Explain more simply");
    expect(names).not.toContain("Use an analogy");
    expect(names).not.toContain("Step by step");
    view.unmount();
    render(<CompanionChat {...props(AI_INFO, { conversationId: conv.id })} />);
    const g2 = await screen.findByRole("group", { name: "Follow-up actions" });
    expect(within(g2).getAllByRole("button").map((b) => b.textContent)).toEqual(expect.arrayContaining(["Use an analogy", "Step by step"]));
  });
  it("when sending is refused, shows the server's message and puts the learner's words back", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.endsWith("/companion") ? json(201, conv) : json(429, { error: { code: "rate_limited", message: "You are going too fast. Wait a moment.", requestId: "r" } }))));
    render(<CompanionChat {...props(SIMULATED_INFO)} />);
    await userEvent.setup().type(screen.getByLabelText("Ask the companion"), "hello there{Enter}");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/too fast/));
    expect((screen.getByLabelText("Ask the companion") as HTMLTextAreaElement).value).toBe("hello there");
  });
  it("a conversation that cannot be loaded says so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: { code: "not_found", message: "Conversation not found.", requestId: "r" } })));
    render(<CompanionChat {...props(SIMULATED_INFO, { conversationId: conv.id })} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/not found/i);
  });
  it("refuses a question that is too long before sending", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    render(<CompanionChat {...props(SIMULATED_INFO)} />);
    const box = screen.getByLabelText("Ask the companion");
    await userEvent.setup().click(box);
    await userEvent.setup().paste("x".repeat(2001));
    expect(screen.getByRole("alert").textContent).toMatch(/up to 2000/);
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
});
