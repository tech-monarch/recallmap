import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getAuthRuntime } from "@/src/server/composition";
import { sessionCookieName } from "@/src/server/modules/auth/session-cookie";
import { paths } from "@/utils/paths";

/**
 * Server-side page guards. These do the REAL check (the session is looked up in the database); proxy.ts only does a
 * cheap cookie-presence redirect. They use `identify`, which never rotates: a server component cannot set cookies,
 * and rotating here would revoke the old token while the browser never receives the new one.
 *
 *  - "app": the demo workspace shell. Requires a session and finished onboarding, but only when route protection is on
 *    (otherwise the workspace stays an open demo, as before sign-in existed).
 *  - "onboarding": requires a session whenever sign-in is configured; finished users go on to the workspace.
 * An invalid configuration fails closed: the page errors instead of rendering unprotected.
 */
export async function guardPage(mode: "app" | "onboarding"): Promise<"open" | "ok"> {
  const rt = getAuthRuntime();
  const active = mode === "app" ? rt.config.auth.protectAppRoutes : rt.enabled;
  if (!active || !rt.auth || !rt.users) return "open";
  const token = (await cookies()).get(sessionCookieName(rt.config.auth.secureCookies))?.value ?? null;
  const who = await rt.auth.identify(token);
  if (!who) redirect(paths.login);
  const onboarded = await rt.users.isOnboarded({ requestId: "page-guard", userId: who.userId });
  if (mode === "app" && !onboarded) redirect(paths.onboarding);
  if (mode === "onboarding" && onboarded) redirect(paths.dashboard);
  return "ok";
}
