// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LibraryView from "@/components/recallmap/LibraryView";
import { LibraryProvider } from "@/lib/recallmap/library-store";
import { MeProvider } from "@/lib/recallmap/me-store";

vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));

type Handler = (init: RequestInit & { url: string }) => { status?: number; body?: unknown };
let calls: Array<{ method: string; url: string; headers: Record<string, string>; body?: unknown }>;
let routes: Record<string, Handler>;

const me = { id: "11111111-1111-4111-8111-111111111111", email: "a@x.com", emailVerified: true, name: "Ada", avatarUrl: null, onboarded: true, appPreferences: { theme: "system", mapLayout: "hierarchical", accessibility: {} }, learningPreferences: {} };
const sid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const subject = (o = {}) => ({ id: sid, title: "Database Systems", description: "", context: "tertiary", levelLabel: "300 Level", periodLabel: "First semester", curriculumNodeId: null, curriculumTemplateTitle: null, status: "active", materialCount: 1, createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", ...o });
const material = (o = {}) => ({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", subjectId: sid, kind: "file", title: "Chapter 1", originalFilename: "c1.pdf", format: "pdf", sizeBytes: 1000, status: "ready", stage: null, errorCode: null, errorMessage: null, pageCount: 12, charCount: 34567, createdAt: "2026-11-01T00:00:00Z", processedAt: "2026-11-01T00:01:00Z", ...o });
let snapshot: { subjects: unknown[]; materials: unknown[]; workerAlive: boolean };

beforeEach(() => {
  calls = [];
  snapshot = { subjects: [subject()], materials: [material()], workerAlive: true };
  routes = {
    "GET /api/v1/me": () => ({ body: me }),
    "GET /api/v1/library": () => ({ body: snapshot }),
    "GET /api/v1/curriculum/templates": () => ({ body: { templates: [{ id: "t1", slug: "tertiary-cs", title: "Undergraduate Computer Science (generic outline)", description: "", audience: "tertiary", region: null, sourceNote: "A generic illustration, not any institution's programme.", version: 1 }] } }),
    "GET /api/v1/curriculum/templates/tertiary-cs": () => ({
      body: {
        template: { id: "t1", slug: "tertiary-cs", title: "UG CS", description: "", audience: "tertiary", region: null, sourceNote: "A generic illustration, not any institution's programme.", version: 1 },
        nodes: [
          { id: "n-level", parentId: null, kind: "level", code: null, title: "300 Level", description: "", levelLabel: "300 Level", periodLabel: null, position: 0 },
          { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", parentId: "n-level", kind: "course", code: "CSC 301", title: "Database Systems", description: "", levelLabel: "300 Level", periodLabel: "First semester", position: 0 },
        ],
      },
    }),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>));
    let body: unknown;
    if (typeof init.body === "string") body = JSON.parse(init.body);
    else if (init.body) body = init.body;
    calls.push({ method, url, headers, body });
    const h = routes[`${method} ${url.split("?")[0]}`];
    if (!h) return new Response(JSON.stringify({ error: { code: "not_found", message: "No such route in the test.", requestId: "r" } }), { status: 404 });
    const r = h({ ...init, url });
    return r.status === 204 ? new Response(null, { status: 204 }) : new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const renderView = () => render(<MeProvider><LibraryProvider><LibraryView /></LibraryProvider></MeProvider>);
const err = (code: string, message: string, status: number): Handler => () => ({ status, body: { error: { code, message, requestId: "r" } } });

describe("Library: which data is shown", () => {
  it("a signed-in learner sees only their real subjects, never demonstration data, and no demo badge", async () => {
    renderView();
    expect(screen.getByRole("status")).toHaveTextContent(/loading your library/i);
    expect(await screen.findByRole("heading", { name: "Database Systems" })).toBeInTheDocument();
    expect(screen.queryByText(/demonstration/i)).toBeNull();
    expect(screen.queryByText("Programming")).toBeNull();
    expect(screen.getByText(/University or college · 300 Level · First semester/)).toBeInTheDocument();
  });
  it("signed out: the labelled demonstration workspace, with no library request", async () => {
    routes["GET /api/v1/me"] = err("unauthenticated", "Sign in", 401);
    renderView();
    expect(await screen.findByText(/showing demonstration subjects/i)).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/api/v1/library")).toBe(false);
  });
  it("if we cannot tell who is signed in, nothing is shown (demo data never stands in for a real library)", async () => {
    routes["GET /api/v1/me"] = err("internal", "boom", 500);
    renderView();
    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText("Programming")).toBeNull();
    expect(screen.queryByText(/demonstration/i)).toBeNull();
  });
  it("a library that fails to load shows the problem and a retry, not an empty library", async () => {
    routes["GET /api/v1/library"] = err("database_unavailable", "The database is temporarily unavailable.", 503);
    renderView();
    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    routes["GET /api/v1/library"] = () => ({ body: snapshot });
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("heading", { name: "Database Systems" })).toBeInTheDocument();
  });
  it("a signed-in learner with nothing yet gets an honest empty state without a demo option", async () => {
    snapshot = { subjects: [], materials: [], workerAlive: true };
    renderView();
    expect(await screen.findByText("Your library is empty")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /load demonstration data/i })).toBeNull();
  });
});

describe("Library: what each status says", () => {
  const setM = async (o: object, workerAlive = true) => {
    snapshot = { subjects: [subject()], materials: [material(o)], workerAlive };
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
  };
  it("queued with no worker says nothing has been processed; with a worker it says it is waiting its turn", async () => {
    await setM({ status: "queued", pageCount: null, charCount: null }, false);
    expect(screen.getByText(/waiting for the background worker/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing has been processed yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/ready/i)).toBeNull();
  });
  it("queued with a worker", async () => {
    await setM({ status: "queued" });
    expect(screen.getByText(/waiting its turn/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
  it("processing names the stage; ready shows size and offers reading", async () => {
    await setM({ status: "processing", stage: "extracting" });
    expect(screen.getByText(/reading the file/i)).toBeInTheDocument();
    cleanup();
    await setM({ status: "ready" });
    expect(screen.getByText(/Ready, 12 pages, 34,567 characters/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /read and study/i })).toHaveAttribute("href", expect.stringContaining("/dashboard/sessions?material="));
  });
  it("failed shows the server's reason and a working retry", async () => {
    await setM({ status: "failed", stage: "extracting", errorCode: "unsupported_file", errorMessage: "This PDF has no selectable text (it may be scanned)." });
    expect(screen.getByText(/no selectable text/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /read and study/i })).toBeNull();
    routes["POST /api/v1/materials/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/retry"] = () => ({ body: material({ status: "queued" }) });
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/retry"))).toBe(true));
  });
  it("an upload that never finished says so and can be deleted", async () => {
    await setM({ status: "awaiting_upload" });
    expect(screen.getByText(/upload did not finish/i)).toBeInTheDocument();
  });
});

describe("Library: actions", () => {
  it("uploads a file: declare, then PUT the bytes, both with the client header; then shows the refreshed library", async () => {
    routes["POST /api/v1/subjects/" + sid + "/materials/uploads"] = () => ({ status: 201, body: { material: material({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", status: "awaiting_upload" }), upload: { method: "PUT", url: "/api/v1/materials/dddddddd-dddd-4ddd-8ddd-dddddddddddd/content", headers: {} } } });
    routes["PUT /api/v1/materials/dddddddd-dddd-4ddd-8ddd-dddddddddddd/content"] = () => ({ body: material({ status: "queued" }) });
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /add material/i, hidden: false }));
    const file = new File(["%PDF-1.4 hello"], "lecture.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("File"), file);
    await userEvent.click(within(screen.getByLabelText("Add material")).getByRole("button", { name: "Add material" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const post = calls.find((c) => c.method === "POST")!;
    const put = calls.find((c) => c.method === "PUT")!;
    expect(post.body).toMatchObject({ filename: "lecture.pdf", contentType: "application/pdf", size: file.size });
    expect(post.headers["x-recallmap-client"]).toBe("web");
    expect(put.headers["x-recallmap-client"]).toBe("web");
    expect(put.body).toBe(file);
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/v1/library").length).toBeGreaterThanOrEqual(2));
  });
  it("refuses an unsupported file type in the browser without sending anything", async () => {
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /add material/i }));
    await userEvent.upload(screen.getByLabelText("File"), new File(["x"], "photo.png", { type: "image/png" }), { applyAccept: false });
    await userEvent.click(within(screen.getByLabelText("Add material")).getByRole("button", { name: "Add material" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/not supported yet/i);
    expect(calls.some((c) => c.method !== "GET")).toBe(false);
  });
  it("pastes text, and shows the server's reason when it is a duplicate", async () => {
    routes["POST /api/v1/subjects/" + sid + "/materials"] = err("conflict", "That material is already in this subject.", 409);
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /add material/i }));
    await userEvent.click(screen.getByRole("button", { name: /paste text/i }));
    await userEvent.type(screen.getByLabelText("Material title"), "Notes");
    await userEvent.type(screen.getByLabelText("Material text"), "Normalisation removes redundancy from tables.");
    await userEvent.click(within(screen.getByLabelText("Add material")).getByRole("button", { name: "Add material" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already in this subject");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ title: "Notes", text: "Normalisation removes redundancy from tables." });
  });
  it("deleting a subject needs a confirmation that says what is lost, then sends the explicit confirm", async () => {
    routes["DELETE /api/v1/subjects/" + sid] = () => ({ status: 204 });
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /delete subject database systems/i }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/permanently deletes.*1 material.*cannot be undone/i);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    snapshot = { subjects: [], materials: [], workerAlive: true };
    await userEvent.click(screen.getByRole("button", { name: /yes, delete everything/i }));
    await waitFor(() => expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`/api/v1/subjects/${sid}?confirm=yes`));
    expect(await screen.findByText("Your library is empty")).toBeInTheDocument();
  });
  it("keeping a subject sends nothing", async () => {
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /delete subject/i }));
    await userEvent.click(screen.getByRole("button", { name: /keep it/i }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});

describe("Library: creating subjects for every kind of learner", () => {
  it("an independent subject needs no level, semester or outline", async () => {
    routes["POST /api/v1/subjects"] = () => ({ status: 201, body: subject({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", title: "Learning Rust", context: "independent", levelLabel: null, periodLabel: null }) });
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /new subject/i }));
    const panel = screen.getByLabelText("Create subject");
    expect(within(panel).queryByLabelText("Level")).toBeNull(); // independent is the default and has no level fields
    await userEvent.type(within(panel).getByLabelText("Subject name"), "Learning Rust");
    await userEvent.click(within(panel).getByRole("button", { name: "Create subject" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeTruthy());
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ title: "Learning Rust", description: "", context: "independent", levelLabel: null, periodLabel: null, curriculumNodeId: null });
  });
  it("starting from an outline prefills name, level, semester and context, and sends the outline item", async () => {
    routes["POST /api/v1/subjects"] = () => ({ status: 201, body: subject({ id: "ffffffff-ffff-4fff-8fff-ffffffffffff", title: "Other" }) });
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /new subject/i }));
    const panel = screen.getByLabelText("Create subject");
    await userEvent.selectOptions(await within(panel).findByLabelText(/start from an outline/i), "tertiary-cs");
    await userEvent.selectOptions(await within(panel).findByLabelText(/choose from the outline/i), "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(within(panel).getByLabelText("Subject name")).toHaveValue("Database Systems");
    expect(within(panel).getByLabelText("Level")).toHaveValue("300 Level");
    expect(within(panel).getByLabelText("Term or semester")).toHaveValue("First semester");
    expect(within(panel).getByText(/not any institution's programme/i)).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole("button", { name: "Create subject" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeTruthy());
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ context: "tertiary", levelLabel: "300 Level", periodLabel: "First semester", curriculumNodeId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
  });
  it("shows the server's message when a subject already exists", async () => {
    routes["POST /api/v1/subjects"] = err("conflict", "That item already exists.", 409);
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    await userEvent.click(screen.getByRole("button", { name: /new subject/i }));
    await userEvent.type(screen.getByLabelText("Subject name"), "Database Systems");
    await userEvent.click(within(screen.getByLabelText("Create subject")).getByRole("button", { name: "Create subject" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  });
});

describe("Library: progress without hammering the server", () => {
  it("polls while something is processing, shows the result when it finishes, then stops polling", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    snapshot = { subjects: [subject()], materials: [material({ status: "processing", stage: "extracting", pageCount: null, charCount: null })], workerAlive: true };
    renderView();
    await screen.findByText(/reading the file/i);
    const n = () => calls.filter((c) => c.url === "/api/v1/library").length;
    const before = n();
    snapshot = { subjects: [subject()], materials: [material({ status: "ready" })], workerAlive: true };
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText(/Ready, 12 pages/)).toBeInTheDocument();
    expect(n()).toBe(before + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(n()).toBe(before + 1); // nothing active any more: no more requests
  });
  it("does not poll when nothing is processing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderView();
    await screen.findByRole("heading", { name: "Database Systems" });
    const n = () => calls.filter((c) => c.url === "/api/v1/library").length;
    const before = n();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(n()).toBe(before);
  });
});
