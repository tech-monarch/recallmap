import { AppError } from "../platform/errors";
import { CLIENT_HEADER } from "./csrf-constants";

export { CLIENT_HEADER };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for state-changing requests, on top of SameSite=Lax cookies:
 *  - the Origin header must be exactly our own origin (browsers always send it on cross-site and same-site POSTs), and
 *  - a custom header must be present, which a cross-site HTML form cannot add and a cross-origin fetch cannot add
 *    without a CORS preflight that we never approve.
 * Safe methods are never state-changing in this API and are not checked.
 */
export function assertSameOrigin(req: Request, appOrigin: string): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return;
  const origin = req.headers.get("origin");
  if (!origin || origin !== appOrigin) throw new AppError("forbidden", "This request was not allowed.");
  if (req.headers.get(CLIENT_HEADER) !== "web") throw new AppError("forbidden", "This request was not allowed.");
}
