/**
 * Only same-site relative paths may be used as a post-login destination (no open redirects).
 * Mirrors lib/auth/safe-redirect.ts for the browser; kept separate so server code imports no frontend module.
 */
export const DEFAULT_AFTER_LOGIN = "/dashboard";

export function safeNextPath(input: string | null | undefined): string | null {
  if (!input || input.length > 500) return null;
  if (!input.startsWith("/") || input.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(input)) return null;
  if (/^\/(auth|api)(\/|$)/.test(input)) return null; // never bounce back into the auth flow or the API
  try {
    const u = new URL(input, "http://placeholder.invalid");
    if (u.origin !== "http://placeholder.invalid") return null;
  } catch {
    return null;
  }
  return input;
}
