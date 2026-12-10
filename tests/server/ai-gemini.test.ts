// Pure tests (no network, no database): the Gemini adapter against a fake fetch, the real AiGateway on top of it, and the runtime factory.
// They prove the adapter honours its own contract; they do NOT prove Google's live API behaves as assumed (never called from here).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadConfig } from "../../src/server/platform/config";
import { AiGateway } from "../../src/server/providers/ai/gateway";
import { classifyHttpFailure, GeminiProvider, REASONING_HEADROOM_TOKENS } from "../../src/server/providers/ai/gemini";
import { createAiRuntime } from "../../src/server/providers/ai/runtime";
import { AiProviderError } from "../../src/server/providers/ai/types";

const KEY = "AIzaSyTESTKEY-not-a-real-key-0000000000000";
type Call = { url: string; init: { method: string; headers: Record<string, string>; body: string } };
function fakeFetch(responses: Array<{ status?: number; body: unknown; headers?: Record<string, string> } | Error>) {
  const calls: Call[] = [];
  const fn = async (url: string, init: Call["init"]) => {
    calls.push({ url, init });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    const h = r.headers ?? {};
    return { ok: status >= 200 && status < 300, status, headers: { get: (n: string) => h[n.toLowerCase()] ?? null }, text: async () => (typeof r.body === "string" ? r.body : JSON.stringify(r.body)) };
  };
  return { fn, calls };
}
const okBody = (text: string) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 }, modelVersion: "gemini-test-001" });
const provider = (f: ReturnType<typeof fakeFetch>) => new GeminiProvider({ apiKey: KEY, model: "gemini-test", fetchImpl: f.fn });
const req = { task: "concept_extraction" as const, dataSource: "learner" as const, system: "SYS", prompt: "PROMPT" };
/** Awaits a promise that must reject, and narrows the rejection to `ctor` (anything else, or resolving, fails the test). */
async function rejectionOf<E extends Error>(p: Promise<unknown>, ctor: new (...args: never[]) => E): Promise<E> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ctor) return e;
    throw e;
  }
  throw new Error("expected the promise to reject");
}

describe("Gemini adapter: request", () => {
  it("sends the key in a header, never in the URL, with the system prompt, the user prompt and JSON mode", async () => {
    const f = fakeFetch([{ body: okBody("{}") }]);
    await provider(f).generateText({ ...req, json: true, maxOutputTokens: 1200 });
    const c = f.calls[0];
    expect(c.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent");
    expect(c.url).not.toContain(KEY);
    expect(c.init.method).toBe("POST");
    expect(c.init.headers["x-goog-api-key"]).toBe(KEY);
    const b = JSON.parse(c.init.body);
    expect(b.systemInstruction.parts[0].text).toBe("SYS");
    expect(b.contents).toEqual([{ role: "user", parts: [{ text: "PROMPT" }] }]);
    expect(b.generationConfig.responseMimeType).toBe("application/json");
    expect(b.generationConfig.maxOutputTokens).toBe(1200 + REASONING_HEADROOM_TOKENS);
    expect(c.init.body).not.toContain(KEY);
  });
  it("omits optional fields when they are not asked for", async () => {
    const f = fakeFetch([{ body: okBody("hi") }]);
    await provider(f).generateText({ task: "tutor_reply", dataSource: "learner", prompt: "p" });
    const b = JSON.parse(f.calls[0].init.body);
    expect(b.systemInstruction).toBeUndefined();
    expect(b.generationConfig).toEqual({});
  });
  it("refuses to be built without a key", () => {
    expect(() => new GeminiProvider({ apiKey: "", model: "m" })).toThrow(/API key/);
  });
});

describe("Gemini adapter: response", () => {
  it("joins the text parts and reports tokens and the model that answered", async () => {
    const f = fakeFetch([{ body: { candidates: [{ content: { parts: [{ text: "Hello, " }, { text: "world" }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 }, modelVersion: "m-1" } }]);
    expect(await provider(f).generateText(req)).toEqual({ text: "Hello, world", model: "m-1", tokensIn: 3, tokensOut: 2 });
  });
  it("treats a blocked prompt, a safety stop and an empty reply as distinct, non-retryable failures", async () => {
    await expect(provider(fakeFetch([{ body: { promptFeedback: { blockReason: "SAFETY" } } }])).generateText(req)).rejects.toMatchObject({ kind: "safety" });
    await expect(provider(fakeFetch([{ body: { candidates: [{ finishReason: "SAFETY" }] } }])).generateText(req)).rejects.toMatchObject({ kind: "safety" });
    await expect(provider(fakeFetch([{ body: { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] } }])).generateText(req)).rejects.toMatchObject({ kind: "unknown" });
    await expect(provider(fakeFetch([{ body: "<html>not json</html>" }])).generateText(req)).rejects.toMatchObject({ kind: "unknown" });
  });
});

describe("Gemini adapter: failures map to vendor-neutral kinds", () => {
  const cases: Array<[number, string, string]> = [
    [429, JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "Too many requests per minute" } }), "rate_limit"],
    [429, JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "You exceeded your daily quota (per day)" } }), "quota_exhausted"],
    [400, JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } }), "auth"],
    [401, "{}", "auth"],
    [403, JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "denied" } }), "permission"],
    [404, JSON.stringify({ error: { message: "models/nope is not found" } }), "invalid_request"],
    [400, JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "bad field" } }), "invalid_request"],
    [500, "{}", "unavailable"],
    [503, JSON.stringify({ error: { status: "UNAVAILABLE", message: "overloaded" } }), "unavailable"],
    [504, "{}", "timeout"],
    [418, "{}", "unknown"],
  ];
  for (const [status, body, kind] of cases) {
    it(`HTTP ${status} ${kind}`, () => expect(classifyHttpFailure(status, body).kind).toBe(kind));
  }
  it("reads the retry delay Google suggests, and the Retry-After header", async () => {
    expect(classifyHttpFailure(429, JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "slow down", details: [{ retryDelay: "12s" }] } })).retryAfterMs).toBe(12000);
    const f = fakeFetch([{ status: 503, body: "{}", headers: { "retry-after": "7" } }]);
    await expect(provider(f).generateText(req)).rejects.toMatchObject({ kind: "unavailable", retryAfterMs: 7000 });
  });
  it("turns network errors and aborts into unavailable and timeout, and never leaks the key into an error", async () => {
    const net = provider(fakeFetch([new TypeError("fetch failed")]));
    const e1 = await rejectionOf(net.generateText(req), AiProviderError);
    expect(e1).toBeInstanceOf(AiProviderError);
    expect(e1.kind).toBe("unavailable");
    const abort = Object.assign(new Error("aborted"), { name: "TimeoutError" });
    expect((await rejectionOf(provider(fakeFetch([abort])).generateText(req), AiProviderError)).kind).toBe("timeout");
    const f = fakeFetch([{ status: 400, body: JSON.stringify({ error: { message: `echo ${KEY}` } }) }]);
    const e2 = await rejectionOf(provider(f).generateText(req), Error);
    expect(String(e2.message)).not.toContain("AIzaSy"); // even if the vendor echoes the key, it is redacted
    expect(String(e2.message)).not.toContain(KEY);
    expect(String(e2.message)).toContain("[redacted]");
  });
  it("has no embeddings", async () => {
    await expect(provider(fakeFetch([{ body: {} }])).embed({ task: "chunk_embedding", dataSource: "synthetic", inputs: ["a"], dimensions: 8 })).rejects.toMatchObject({ kind: "invalid_request" });
  });
});

describe("through the real AiGateway", () => {
  const schema = z.object({ concepts: z.array(z.object({ name: z.string() })) });
  it("returns validated structured output in real mode and refuses learner prompts in synthetic mode before any call", async () => {
    const f = fakeFetch([{ body: okBody(JSON.stringify({ concepts: [{ name: "Calvin cycle" }] })) }]);
    const real = new AiGateway({ primary: provider(f), dataMode: "real", secondaryEnabled: false });
    expect(await real.generateStructured({ ...req, schema })).toEqual({ concepts: [{ name: "Calvin cycle" }] });
    expect(f.calls).toHaveLength(1);

    const f2 = fakeFetch([{ body: okBody("{}") }]);
    const synthetic = new AiGateway({ primary: provider(f2), dataMode: "synthetic", secondaryEnabled: false });
    await expect(synthetic.generateStructured({ ...req, schema })).rejects.toThrow();
    expect(f2.calls).toHaveLength(0); // the guard fired before the provider was contacted
  });
  it("does not accept output that fails the schema", async () => {
    const f = fakeFetch([{ body: okBody(JSON.stringify({ concepts: "nope" })) }]);
    const g = new AiGateway({ primary: provider(f), dataMode: "real", secondaryEnabled: false, maxRetries: 0, sleep: async () => undefined });
    await expect(g.generateStructured({ ...req, schema })).rejects.toThrow();
  });
});

describe("createAiRuntime", () => {
  const silent = { debug() {}, info() {}, warn() {}, error() {}, child() { return silent; } } as never;
  it("is off by default and in synthetic mode, so nothing changes unless the owner turns it on", () => {
    expect(createAiRuntime(loadConfig({}), silent)).toBeUndefined();
    expect(createAiRuntime(loadConfig({ GEMINI_API_KEY_PRIMARY: KEY }), silent)).toBeUndefined(); // a key alone enables nothing
  });
  it("is on only with real mode, the owner's reference and a key; the secondary key stays unused", () => {
    const cfg = loadConfig({ AI_DATA_MODE: "real", AI_REAL_DATA_APPROVAL_REF: "owner-local-2026-12", GEMINI_API_KEY_PRIMARY: KEY, GEMINI_API_KEY_SECONDARY: "other", GEMINI_SECONDARY_ENABLED: "false", GEMINI_MODEL: "gemini-test" });
    const rt = createAiRuntime(cfg, silent);
    expect(rt?.providerName).toBe("gemini");
    expect(rt?.model).toBe("gemini-test");
    expect(rt?.learnerContent).toBe(true);
    expect(rt?.gateway.secondaryState).toBe("disabled");
  });
});
