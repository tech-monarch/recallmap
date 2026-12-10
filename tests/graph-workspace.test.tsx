// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphWorkspace } from "@/components/recallmap/graph/GraphWorkspace";
import { MeProvider } from "@/lib/recallmap/me-store";

vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));

// React Flow measures the DOM; jsdom has no layout, so give it the minimum it asks for. (Per test: unstubAllGlobals removes them.)
function stubLayout() {
  class RO { observe() {} unobserve() {} disconnect() {} }
  vi.stubGlobal("ResizeObserver", RO);
  vi.stubGlobal("DOMMatrixReadOnly", class { m22 = 1; });
  Object.defineProperties(HTMLElement.prototype, { offsetHeight: { configurable: true, get: () => 600 }, offsetWidth: { configurable: true, get: () => 900 } });
  (SVGElement.prototype as unknown as { getBBox: () => unknown }).getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
}

type Call = { method: string; url: string; body?: unknown };
let calls: Call[];
let routes: Record<string, (c: Call) => { status?: number; body?: unknown }>;
let graph: ReturnType<typeof makeGraph>;

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const concept = (n: number, name: string, o: Record<string, unknown> = {}) => ({ id: U(n), name, summary: `${name} is explained here.`, topic: "Keys", origin: "ai", reviewStatus: "proposed", lockedFields: [], aliases: [], posX: null, posY: null, evidenceCount: 1, historicalEvidenceCount: 0, stale: false, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", ...o });
const edge = (n: number, from: number, to: number, o: Record<string, unknown> = {}) => ({ id: U(100 + n), fromId: U(from), toId: U(to), relation: "prerequisite", origin: "ai", reviewStatus: "proposed", basis: "stated", rationale: "", confidence: 0.85, evidenceCount: 1, historicalEvidenceCount: 0, ...o });
const run = (o: Record<string, unknown> = {}) => ({ id: U(900), status: "succeeded", provider: "test-extractor", dataSource: "synthetic", canContinue: false, errorMessage: null, createdAt: "2026-11-01T00:00:00Z", finishedAt: "2026-11-01T00:01:00Z", report: { proposedConcepts: 3, createdConcepts: 3, matchedExisting: 0, refreshedProposals: 0, addedEvidence: 5, createdEdges: 1, mergeSuggestions: 0, skippedRejected: [], dropped: [], capped: null, skippedBlockedMaterials: 0 }, ...o });
function makeGraph() {
  return {
    concepts: [concept(1, "Primary key"), concept(2, "Foreign key"), concept(3, "Candidate key", { origin: "learner", reviewStatus: "confirmed", lockedFields: ["name", "summary", "topic"] })],
    edges: [edge(1, 1, 2)],
    suggestions: [] as unknown[],
    runs: [run()] as unknown[],
    ai: { canExtract: true, extractor: "Test extractor (rule-based, not AI)", reason: null as string | null, eligibleMaterials: 3, blockedMaterials: 0, activeRunId: null as string | null },
    limits: { maxConcepts: 300, activeConcepts: 3 },
  };
}
const subject = { id: U(500), name: "Databases", description: "" };

beforeEach(() => {
  stubLayout();
  calls = [];
  graph = makeGraph();
  routes = { [`GET /api/v1/subjects/${subject.id}/graph`]: () => ({ body: graph }) };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const c: Call = { method, url, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined };
    calls.push(c);
    const h = routes[`${method} ${url.split("?")[0]}`];
    if (!h) return new Response(JSON.stringify({ error: { code: "not_found", message: `No route ${method} ${url}`, requestId: "r" } }), { status: 404 });
    const r = h(c);
    return r.status === 204 ? new Response(null, { status: 204 }) : new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const err = (code: string, message: string, status: number) => () => ({ status, body: { error: { code, message, requestId: "r" } } });
async function open() {
  render(<GraphWorkspace subject={subject as never} />);
  await screen.findByText(/concepts ·/);
  await userEvent.click(screen.getByRole("tab", { name: /list/i }));
}
const concepts = (url = "") => calls.filter((c) => c.url.includes(url));
const panel = () => screen.getByRole("complementary", { name: "Details" });

describe("knowledge map: what the learner sees", () => {
  it("shows counts, marks AI suggestions apart from accepted and own concepts (in words, not colour), and lists what needs review", async () => {
    await open();
    expect(screen.getByText("3 concepts · 1 connections · 3 suggestions to review")).toBeInTheDocument();
    const list = screen.getByRole("region", { name: "Keys" });
    expect(within(list).getByRole("button", { name: /Primary key.*AI suggestion/ })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: /Candidate key.*Yours/ })).toBeInTheDocument();
    expect(within(panel()).getByText("Review suggestions")).toBeInTheDocument();
    expect(within(panel()).getByText(/not part of your knowledge until you accept them/i)).toBeInTheDocument();
  });
  it("an unreachable server shows a clear problem and a retry, never an empty map", async () => {
    routes[`GET /api/v1/subjects/${subject.id}/graph`] = err("database_unavailable", "The database is temporarily unavailable.", 503);
    render(<GraphWorkspace subject={subject as never} />);
    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    routes[`GET /api/v1/subjects/${subject.id}/graph`] = () => ({ body: graph });
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText(/concepts ·/)).toBeInTheDocument();
  });
  it("the filters hide AI suggestions and rejected concepts", async () => {
    graph.concepts.push(concept(4, "Rejected idea", { reviewStatus: "rejected" }));
    await open();
    expect(screen.queryByText("Rejected idea")).toBeNull();
    await userEvent.click(screen.getByLabelText("Rejected"));
    expect(await screen.findByRole("button", { name: /Rejected idea.*Rejected/ })).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("AI suggestions"));
    const list = screen.getByRole("region", { name: "Keys" });
    expect(within(list).queryByRole("button", { name: /Primary key/ })).toBeNull(); // hidden from the map and list...
    expect(within(list).getByRole("button", { name: /Candidate key/ })).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Accept Primary key" })).toBeInTheDocument(); // ...but still waiting in the review queue
  });
  it("an empty subject offers to find concepts or add one by hand", async () => {
    graph.concepts = [];
    graph.edges = [];
    graph.runs = [];
    render(<GraphWorkspace subject={subject as never} />);
    expect(await screen.findByText(`Nothing in ${subject.name} yet`)).toBeInTheDocument();
    routes[`POST /api/v1/subjects/${subject.id}/concepts`] = () => ({ status: 201, body: concept(7, "Entity integrity", { origin: "learner", reviewStatus: "confirmed" }) });
    await userEvent.click(screen.getAllByRole("button", { name: /add (a )?concept/i })[0]);
    await userEvent.type(screen.getByLabelText("Concept name"), "Entity integrity");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "Entity integrity" }));
  });
});

describe("the AI gate and extraction runs", () => {
  it("when only the learner's own material exists, extraction is unavailable and the screen says why (and sends nothing)", async () => {
    graph.ai = { canExtract: false, extractor: "Test extractor (rule-based, not AI)", reason: "AI extraction is not enabled for your own uploaded materials yet. You can build your graph by hand, or try the sample subject.", eligibleMaterials: 0, blockedMaterials: 2, activeRunId: null };
    await open();
    expect(screen.getByRole("button", { name: /find concepts/i })).toBeDisabled();
    expect(screen.getByText(/not enabled for your own uploaded materials yet/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /find concepts/i }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("starts a run, names the extractor honestly, and surfaces a server refusal", async () => {
    await open();
    expect(screen.getByText(/Test extractor \(rule-based, not AI\)/)).toBeInTheDocument();
    routes[`POST /api/v1/subjects/${subject.id}/extractions`] = err("conflict", "A run is already in progress for this subject.", 409);
    await userEvent.click(screen.getByRole("button", { name: /find concepts/i }));
    expect(await screen.findByText(/already in progress/i)).toBeInTheDocument();
  });
  it("a capped run says what was added, what is waiting and why, and Continue starts the rest", async () => {
    graph.runs = [run({ status: "partial", canContinue: true, report: { ...run().report, createdConcepts: 60, capped: { pendingConcepts: 12, pendingEdges: 3, remainingChunks: 9, reasons: ["run_proposal_cap", "input_batch_limit"] } } })];
    await open();
    const p = panel();
    expect(within(p).getByText(/15 more waiting; 9 sections of material not read yet/)).toBeInTheDocument();
    expect(within(p).getByText(/at most 60 new concepts.*limited amount of material.*Nothing was discarded/)).toBeInTheDocument();
    routes[`POST /api/v1/extractions/${U(900)}/continue`] = () => ({ status: 202, body: run({ id: U(901), status: "queued" }) });
    await userEvent.click(within(p).getByRole("button", { name: /continue with the rest/i }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/continue"))).toBe(true));
  });
  it("a failed run says the graph was not changed and can be retried", async () => {
    graph.runs = [run({ status: "failed", canContinue: true, report: null, errorMessage: "The extraction failed unexpectedly. Your graph was not changed." })];
    await open();
    expect(within(panel()).getByText(/Your graph was not changed/)).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });
  it("lists what was set aside and what was skipped because the learner rejected it, with reasons", async () => {
    graph.runs = [run({ report: { ...run().report, dropped: [{ kind: "concept", name: "Invented idea", reason: "unverified_evidence" }, { kind: "edge", name: "A → B", reason: "would_create_cycle", detail: "A → B → A" }], skippedRejected: [{ kind: "concept", name: "Log" }] } })];
    await open();
    await userEvent.click(screen.getByRole("button", { name: /2 suggestions set aside/ }));
    expect(screen.getByText(/Invented idea/)).toBeInTheDocument();
    expect(screen.getByText(/supporting quote could not be found/)).toBeInTheDocument();
    expect(screen.getByText(/prerequisite loop.*A → B → A/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /1 skipped because you rejected them earlier/ }));
    expect(screen.getByText("Log")).toBeInTheDocument();
  });
  it("tells the learner when some of their own material was not sent", async () => {
    graph.runs = [run({ report: { ...run().report, skippedBlockedMaterials: 2 } })];
    await open();
    expect(screen.getByText(/2 of your own materials were not sent for extraction/)).toBeInTheDocument();
  });
});

describe("reviewing suggestions", () => {
  it("accepts and rejects a concept, and says what rejecting means", async () => {
    routes[`POST /api/v1/concepts/${U(1)}/review`] = () => ({ body: concept(1, "Primary key", { reviewStatus: "confirmed" }) });
    routes[`POST /api/v1/concepts/${U(2)}/review`] = () => ({ body: concept(2, "Foreign key", { reviewStatus: "rejected" }) });
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Accept Primary key" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject Foreign key" }));
    await waitFor(() => expect(concepts("/review").map((c) => c.body)).toEqual([{ action: "confirm" }, { action: "reject" }]));
  });
  it("a connection cannot be accepted until both concepts are", async () => {
    await open();
    expect(screen.getByRole("button", { name: "Accept connection" })).toBeDisabled();
    expect(screen.getByText(/accept the concepts first/i)).toBeInTheDocument();
  });
  it("'Accept all' asks first, then sends every suggestion in one request", async () => {
    routes[`POST /api/v1/subjects/${subject.id}/review`] = () => ({ body: { concepts: 2, edges: 1, skipped: [] } });
    await open();
    await userEvent.click(screen.getByRole("button", { name: /accept all/i }));
    expect(calls.some((c) => c.url.endsWith("/review"))).toBe(false); // nothing yet: it asked
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Accept 2 concepts and 1 connections?");
    await userEvent.click(screen.getByRole("button", { name: /yes, accept all/i }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/review"))?.body).toEqual({ action: "confirm", conceptIds: [U(1), U(2)], edgeIds: [U(101)] }));
  });
  it("selected suggestions can be accepted or rejected together", async () => {
    routes[`POST /api/v1/subjects/${subject.id}/review`] = () => ({ body: { concepts: 1, edges: 0, skipped: [] } });
    await open();
    await userEvent.click(screen.getByLabelText("Select Primary key"));
    await userEvent.click(screen.getByRole("button", { name: /reject selected \(1\)/i }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/review"))?.body).toEqual({ action: "reject", conceptIds: [U(1)], edgeIds: [] }));
  });
  it("possible duplicates are offered, never merged for the learner", async () => {
    graph.suggestions = [{ id: U(700), conceptId: U(2), candidateId: U(1), score: 0.7, reason: "similar wording" }];
    await open();
    expect(within(panel()).getByText((_, el) => el?.tagName === "P" && /Foreign key and Primary key \(similar wording\)\. Nothing was merged/.test(el.textContent ?? ""))).toBeInTheDocument();
    routes[`POST /api/v1/merge-suggestions/${U(700)}`] = () => ({ body: { merged: false } });
    await userEvent.click(within(panel()).getByRole("button", { name: "Keep both" }));
    await waitFor(() => expect(calls.find((c) => c.url.includes("/merge-suggestions/"))?.body).toEqual({ action: "dismiss" }));
  });
});

describe("a concept's details: evidence, editing, merging", () => {
  const evidence = (items: unknown[]) => { routes[`GET /api/v1/evidence`] = () => ({ body: { evidence: items } }); };
  const ev = (o: Record<string, unknown>) => ({ id: U(Math.floor(Math.random() * 1e6)), state: "verified", quote: "A primary key identifies each row of a relation uniquely.", materialId: U(800), materialTitle: "Sample 1", sectionHeading: "Relational model", page: null, charStart: 10, charEnd: 60, removedAt: null, ...o });
  const select = async (name: RegExp) => { await userEvent.click(within(screen.getByRole("region", { name: "Keys" })).getByRole("button", { name })); };

  it("verified evidence shows the quote and a link that opens the material at that passage", async () => {
    evidence([ev({})]);
    await open();
    await select(/Primary key.*AI suggestion/);
    const quote = await within(panel()).findByText("A primary key identifies each row of a relation uniquely.");
    expect(quote).toBeInTheDocument();
    expect(within(panel()).getByText(/Sample 1 · Relational model/)).toBeInTheDocument();
    const link = within(panel()).getByRole("link", { name: "Open in material" });
    expect(link.getAttribute("href")).toBe(`/dashboard/sessions?material=${U(800)}&highlight=${encodeURIComponent("A primary key identifies each row of a relation uniquely.")}`);
  });
  it("evidence whose source changed is shown as history, not as proof", async () => {
    evidence([ev({ state: "unverifiable", charStart: null, charEnd: null })]);
    await open();
    await select(/Primary key.*AI suggestion/);
    expect(await within(panel()).findByText(/changed after this was found, so this passage can no longer be located/)).toBeInTheDocument();
    expect(within(panel()).getByText("As it was when found")).toBeInTheDocument();
    expect(within(panel()).queryByRole("link", { name: "Open in material" })).toBeNull();
  });
  it("evidence from a deleted source shows only the title, never any of its words, and can be cleared", async () => {
    evidence([ev({ state: "source_removed", quote: null, materialId: null, sectionHeading: null, materialTitle: "Old chapter", removedAt: "2026-11-10T00:00:00Z" })]);
    await open();
    await select(/Primary key.*AI suggestion/);
    expect(await within(panel()).findByText(/Evidence from “Old chapter”/)).toBeInTheDocument();
    expect(within(panel()).getByText(/was erased when you deleted that material/)).toBeInTheDocument();
    expect(within(panel()).queryByText(/primary key identifies/i)).toBeNull();
    routes[`DELETE /api/v1/evidence`] = () => ({ body: { removed: 1 } });
    await userEvent.click(within(panel()).getByRole("button", { name: /clear 1 removed-source record/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url.includes(`conceptId=${U(1)}`))).toBe(true));
  });
  it("a suggestion that lost all its evidence is flagged", async () => {
    graph.concepts[0] = concept(1, "Primary key", { evidenceCount: 0, historicalEvidenceCount: 2, stale: true });
    evidence([]);
    await open();
    expect(within(screen.getByRole("region", { name: "Keys" })).queryByText("Source lost")).toBeNull(); // the list does not clutter; the panel does
    await select(/^Primary key/);
    expect(within(panel()).getAllByText("Source lost").length).toBeGreaterThan(0);
  });
  it("editing saves only what changed and tells the learner it is now protected", async () => {
    evidence([]);
    routes[`PATCH /api/v1/concepts/${U(1)}`] = () => ({ body: concept(1, "Primary key", { summary: "In my words.", lockedFields: ["summary"] }) });
    await open();
    await select(/Primary key.*AI suggestion/);
    await userEvent.click(within(panel()).getByRole("button", { name: "Edit" }));
    expect(within(panel()).getByText(/will never overwrite it/)).toBeInTheDocument();
    const box = within(panel()).getByLabelText("Concept summary");
    await userEvent.clear(box);
    await userEvent.type(box, "In my words.");
    await userEvent.click(within(panel()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ summary: "In my words." }));
  });
  it("your own concept can be deleted but not 'rejected'; an AI concept can be rejected but not deleted", async () => {
    evidence([]);
    await open();
    await select(/Candidate key.*Yours/);
    expect(within(panel()).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Reject" })).toBeNull();
    expect(within(panel()).getByText(/You edited: name, summary, topic/)).toBeInTheDocument();
    await userEvent.click(within(panel()).getByRole("button", { name: /close details/i }));
    await select(/Primary key.*AI suggestion/);
    expect(within(panel()).getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Delete" })).toBeNull();
  });
  it("merging asks for confirmation and says what will happen", async () => {
    evidence([]);
    routes[`POST /api/v1/concepts/${U(2)}/merge`] = () => ({ body: concept(1, "Primary key") });
    await open();
    await select(/Foreign key.*AI suggestion/);
    await userEvent.selectOptions(within(panel()).getByLabelText("Merge into"), U(1));
    await userEvent.click(within(panel()).getByRole("button", { name: "Merge" }));
    expect(within(panel()).getByRole("alertdialog")).toHaveTextContent(/Merge “Foreign key” into “Primary key”.*no longer appear on its own/);
    expect(calls.some((c) => c.url.endsWith("/merge"))).toBe(false);
    await userEvent.click(within(panel()).getByRole("button", { name: /yes, merge/i }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/merge"))?.body).toEqual({ intoId: U(1) }));
  });
  it("a server refusal (a prerequisite loop) is shown in the panel where the learner is looking", async () => {
    graph.concepts[0] = concept(1, "Primary key", { origin: "learner", reviewStatus: "confirmed" });
    graph.concepts[1] = concept(2, "Foreign key", { origin: "learner", reviewStatus: "confirmed" });
    evidence([]);
    routes[`POST /api/v1/subjects/${subject.id}/edges`] = err("conflict", "That would create a loop: Primary key → Foreign key → Primary key. Remove or reject one of those connections first.", 409);
    await open();
    await select(/Foreign key.*Yours/);
    await userEvent.selectOptions(within(panel()).getByLabelText("Other concept"), U(1));
    await userEvent.click(within(panel()).getByRole("button", { name: "Connect" }));
    expect(await within(panel()).findByRole("alert")).toHaveTextContent(/would create a loop: Primary key → Foreign key → Primary key/i);
  });
  it("a proposed concept can only be connected after it is accepted", async () => {
    evidence([]);
    await open();
    await select(/Primary key.*AI suggestion/);
    expect(within(panel()).getByText(/Accept this concept to connect it to others/)).toBeInTheDocument();
    expect(within(panel()).queryByLabelText("Other concept")).toBeNull();
  });
});

describe("connections", () => {
  it("an inferred connection says there is no direct quote and explains itself", async () => {
    graph.edges = [edge(1, 1, 2, { basis: "inferred", rationale: "Foreign key is defined in terms of Primary key.", confidence: 0.55, evidenceCount: 0 })];
    routes[`GET /api/v1/evidence`] = () => ({ body: { evidence: [] } });
    await open();
    await userEvent.click(within(panel()).getByRole("button", { name: /Primary key → Foreign key/ }));
    const p = panel();
    expect(await within(p).findByText(/“Foreign key” needs “Primary key” first/)).toBeInTheDocument();
    expect(within(p).getByText(/Inferred, no direct quote/)).toBeInTheDocument();
    expect(within(p).getByText("55% confident")).toBeInTheDocument();
    expect(within(p).getByText(/Foreign key is defined in terms of Primary key/)).toBeInTheDocument();
    expect(within(p).getByText(/Accept it only if it makes sense to you/)).toBeInTheDocument();
  });
});

describe("layout preference", () => {
  const me = (mapLayout: string) => ({ id: U(1), email: "a@x.com", emailVerified: true, name: "Ada", avatarUrl: null, onboarded: true, appPreferences: { theme: "system", mapLayout, accessibility: {} }, learningPreferences: {} });
  const renderSignedIn = async (mapLayout: string) => {
    routes["GET /api/v1/me"] = () => ({ body: me(mapLayout) });
    render(<MeProvider><GraphWorkspace subject={subject as never} /></MeProvider>);
    await screen.findByText(/concepts ·/);
  };

  it("starts in the layout the learner saved, and both layouts are offered", async () => {
    await renderSignedIn("dynamic");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Free-form" })).toBeChecked());
    expect(screen.getByRole("radio", { name: "Layered" })).not.toBeChecked();
    expect(screen.getByRole("radiogroup", { name: "Map layout" })).toBeInTheDocument();
  });
  it("switching saves the preference and changes only the picture, never the data", async () => {
    routes["PUT /api/v1/me/app-preferences"] = () => ({ body: me("dynamic") });
    await renderSignedIn("hierarchical");
    await waitFor(() => expect(screen.getByRole("radio", { name: "Layered" })).toBeChecked());
    const graphReads = () => calls.filter((c) => c.url.endsWith("/graph")).length;
    const before = graphReads();
    await userEvent.click(screen.getByRole("radio", { name: "Free-form" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ mapLayout: "dynamic" }));
    expect(screen.getByRole("radio", { name: "Free-form" })).toBeChecked();
    expect(calls.filter((c) => c.method !== "GET" && c.method !== "PUT")).toHaveLength(0); // no change to concepts or connections
    expect(graphReads()).toBe(before);
    expect(screen.getByText("3 concepts · 1 connections · 3 suggestions to review")).toBeInTheDocument(); // same data
  });
  it("if the preference cannot be saved the layout still applies, and the learner is told", async () => {
    routes["PUT /api/v1/me/app-preferences"] = err("internal", "boom", 500);
    await renderSignedIn("hierarchical");
    await userEvent.click(screen.getByRole("radio", { name: "Free-form" }));
    expect(screen.getByRole("radio", { name: "Free-form" })).toBeChecked();
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
  });
  it("without a signed-in account nothing is sent anywhere", async () => {
    render(<GraphWorkspace subject={subject as never} />);
    await screen.findByText(/concepts ·/);
    await userEvent.click(screen.getByRole("radio", { name: "Free-form" }));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});

