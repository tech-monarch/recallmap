import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName } from "./src/server/modules/auth/session-cookie";
import { loadConfig } from "./src/server/platform/config";

/**
 * Cheap first gate for the app pages: if route protection is on and there is no session cookie at all, redirect to
 * sign-in. This is only a convenience. It does NOT validate the session; the page guard and every API route do that
 * on the server. (Next.js 16 renamed middleware to proxy.)
 */
export function proxy(request: NextRequest) {
  let protect = false;
  let secure = false;
  try {
    const c = loadConfig();
    protect = c.auth.protectAppRoutes;
    secure = c.auth.secureCookies;
  } catch {
    return NextResponse.next(); // invalid configuration: the page guard fails closed
  }
  if (!protect || request.cookies.get(sessionCookieName(secure))?.value) return NextResponse.next();
  const url = request.nextUrl.clone();
  const here = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/auth/login";
  url.search = `?next=${encodeURIComponent(here)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/dashboard/:path*", "/onboarding"] };
