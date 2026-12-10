import { AiProviderError, type AiFailureKind, type AiProvider, type EmbedRequest, type EmbedResult, type GenerateRequest, type GenerateResult } from "./types";

/**
 * Gemini Developer API adapter (REST, Node's built-in fetch: no SDK and no new dependency). The ONLY file that knows the vendor.
 *
 * NOT VERIFIED AGAINST THE LIVE API: written without network access. The request and response shapes follow Google's published
 * generateContent REST contract; the first real call may need small adjustments (model name, response fields). Everything it does
 * is reached only through AiGateway, so the data-mode guard (DR-18), retries, circuit breaker and structured-output validation apply.
 *
 * Content sent here is the learner's own text. Under Google's terms (checked 2026-11-05) unpaid-quota content may be used to improve
 * Google's products and read by reviewers; billing-enabled projects are not used that way. See docs/milestones/DECISION_REGISTER.md DR-18.
 */
export const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_TIMEOUT_MS = 60_000;
/** Models that reason internally spend output tokens on it; this headroom keeps the visible JSON from being cut off. */
export const REASONING_HEADROOM_TOKENS = 4096;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export type GeminiOptions = { apiKey: string; model: string; fetchImpl?: FetchLike; timeoutMs?: number; endpoint?: string };

/** Maps an HTTP failure to the vendor-neutral failure kinds the gateway's fallback rules use. Exported for tests. */
export function classifyHttpFailure(status: number, body: string): { kind: AiFailureKind; message: string; retryAfterMs?: number } {
  let msg = "";
  let apiStatus = "";
  let retryDelay: string | undefined;
  try {
    const j = JSON.parse(body) as { error?: { message?: string; status?: string; details?: Array<{ retryDelay?: string }> } };
    msg = j.error?.message ?? "";
    apiStatus = j.error?.status ?? "";
    retryDelay = j.error?.details?.find((d) => d.retryDelay)?.retryDelay;
  } catch {
    msg = body.slice(0, 200);
  }
  const retryAfterMs = retryDelay && /^\d+(\.\d+)?s$/.test(retryDelay) ? Math.ceil(parseFloat(retryDelay) * 1000) : undefined;
  const safe = `Gemini returned HTTP ${status}${apiStatus ? ` ${apiStatus}` : ""}${msg ? `: ${msg.slice(0, 200)}` : ""}`;
  if (status === 429 || apiStatus === "RESOURCE_EXHAUSTED") return { kind: /per day|daily|billing|spending/i.test(msg) ? "quota_exhausted" : "rate_limit", message: safe, retryAfterMs };
  if (status === 401 || /API key not valid|API_KEY_INVALID/i.test(msg)) return { kind: "auth", message: safe };
  if (status === 403) return { kind: "permission", message: safe };
  if (status === 408 || status === 504) return { kind: "timeout", message: safe };
  if (status === 500 || status === 502 || status === 503) return { kind: "unavailable", message: safe, retryAfterMs };
  if (status === 400 || status === 404) return { kind: "invalid_request", message: safe };
  return { kind: "unknown", message: safe };
}

export class GeminiProvider implements AiProvider {
  readonly name = "gemini";
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly endpoint: string;

  constructor(o: GeminiOptions) {
    if (!o.apiKey) throw new Error("GeminiProvider needs an API key");
    this.apiKey = o.apiKey;
    this.model = o.model;
    this.fetchImpl = o.fetchImpl ?? (fetch as unknown as FetchLike);
    this.timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.endpoint = o.endpoint ?? GEMINI_ENDPOINT;
  }

  async generateText(req: GenerateRequest): Promise<GenerateResult> {
    const body = {
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      contents: [{ role: "user", parts: [{ text: req.prompt }] }],
      generationConfig: {
        ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens + REASONING_HEADROOM_TOKENS } : {}),
        ...(req.json ? { responseMimeType: "application/json" } : {}),
      },
    };
    const raw = await this.call(`${this.endpoint}/models/${encodeURIComponent(this.model)}:generateContent`, body, req.signal);
    let j: GenerateContentResponse;
    try {
      j = JSON.parse(raw) as GenerateContentResponse;
    } catch (cause) {
      throw new AiProviderError("unknown", "Gemini returned a response that is not JSON", { cause });
    }
    if (j.promptFeedback?.blockReason) throw new AiProviderError("safety", `Gemini blocked the request (${j.promptFeedback.blockReason})`);
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    if (cand?.finishReason === "SAFETY" || cand?.finishReason === "PROHIBITED_CONTENT" || cand?.finishReason === "RECITATION") throw new AiProviderError("safety", `Gemini stopped the reply (${cand.finishReason})`);
    if (!text) throw new AiProviderError("unknown", `Gemini returned no text${cand?.finishReason ? ` (finish reason ${cand.finishReason})` : ""}`);
    return { text, model: j.modelVersion ?? this.model, tokensIn: j.usageMetadata?.promptTokenCount, tokensOut: j.usageMetadata?.candidatesTokenCount };
  }

  /** Nothing in the application uses embeddings yet (retrieval is lexical). Failing loudly beats a silently wrong vector. */
  async embed(_req: EmbedRequest): Promise<EmbedResult> {
    throw new AiProviderError("invalid_request", "Embeddings are not implemented in the Gemini adapter");
  }

  /** An error body is vendor text. It must never carry the key into a log line, even if the vendor echoes it. */
  private redact(t: string): string {
    return t.split(this.apiKey).join("[redacted]").replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]");
  }

  private async call(url: string, body: unknown, outer?: AbortSignal): Promise<string> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    let res;
    try {
      // The key travels in a header, never in the URL, so it cannot end up in a log line that prints the URL.
      res = await this.fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey }, body: JSON.stringify(body), signal });
    } catch (cause) {
      const aborted = (cause as { name?: string })?.name === "AbortError" || (cause as { name?: string })?.name === "TimeoutError";
      throw new AiProviderError(aborted ? "timeout" : "unavailable", aborted ? "Gemini did not answer in time" : "Gemini could not be reached", { cause });
    }
    const text = await res.text();
    if (!res.ok) {
      const f = classifyHttpFailure(res.status, this.redact(text));
      const header = res.headers.get("retry-after");
      const fromHeader = header && /^\d+$/.test(header) ? parseInt(header, 10) * 1000 : undefined;
      throw new AiProviderError(f.kind, f.message, { retryAfterMs: f.retryAfterMs ?? fromHeader });
    }
    return text;
  }
}

type GenerateContentResponse = {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
};
