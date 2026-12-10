import { CLIENT_HEADER } from "@/src/server/http/csrf-constants";
import type { ErrorCode } from "@/src/contracts/errors";

/** A failed API call. The message comes from the server and is safe to show to the learner. */
export class ApiError extends Error {
  readonly code: ErrorCode | "network";
  readonly status: number;
  constructor(code: ErrorCode | "network", message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

type Options = { method?: string; json?: unknown; raw?: Blob; signal?: AbortSignal };

/** Same-origin call to our own API. The client header is what lets the server reject cross-site form posts. */
export async function apiFetch<T>(path: string, o: Options = {}): Promise<T> {
  const method = o.method ?? "GET";
  const headers: Record<string, string> = {};
  if (method !== "GET") headers[CLIENT_HEADER] = "web";
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(o.json);
  } else if (o.raw) {
    headers["content-type"] = "application/octet-stream";
    body = o.raw;
  }
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: "same-origin", cache: "no-store", signal: o.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("network", "Could not reach the server. Check your connection and try again.", 0);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data as { error?: { code?: ErrorCode; message?: string } } | null)?.error;
    throw new ApiError(e?.code ?? "internal", e?.message ?? "Something went wrong. Please try again.", res.status);
  }
  return data as T;
}
