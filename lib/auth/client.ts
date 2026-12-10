/**
 * Browser helper for the same-origin API. It adds the custom header the server requires on state-changing requests
 * (CSRF defence) and turns error envelopes into readable messages. It never reads or stores any token: the session
 * lives in an HttpOnly cookie the browser sends by itself.
 */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export async function apiRequest<T = unknown>(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<T | null> {
  const headers: Record<string, string> = { "x-recallmap-client": "web" };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin", cache: "no-store" });
  if (res.status === 204) return null;
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    const e = (json as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiRequestError(e?.message ?? "Something went wrong. Please try again.", res.status, e?.code ?? "internal");
  }
  return json as T;
}

/** Revokes the current session on the server and clears the cookie. The caller navigates afterwards. */
export async function signOutRequest(): Promise<void> {
  await apiRequest("/api/v1/auth/signout", "POST");
}
