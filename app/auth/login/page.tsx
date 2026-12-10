import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import AuthShell from "@/components/auth/AuthShell";
import SignInScreen from "@/components/auth/SignInScreen";
import { getAuthRuntime } from "@/src/server/composition";
import { sessionCookieName } from "@/src/server/modules/auth/session-cookie";
import { paths } from "@/utils/paths";

export const metadata = { title: "Sign in · RecallMap" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const sp = await searchParams;
  let googleEnabled = false;
  let demoAvailable = false; // fail closed: a broken configuration must not open anything up
  let alreadySignedIn = false;
  try {
    const rt = getAuthRuntime();
    googleEnabled = rt.enabled;
    demoAvailable = !rt.config.auth.protectAppRoutes;
    if (rt.enabled && rt.auth) {
      const token = (await cookies()).get(sessionCookieName(rt.config.auth.secureCookies))?.value ?? null;
      alreadySignedIn = (await rt.auth.identify(token)) !== null;
    }
  } catch {
    /* invalid configuration or database unavailable: show the "not set up" state instead of failing the page */
  }
  if (alreadySignedIn) redirect(paths.dashboard);
  return (
    <AuthShell>
      <SignInScreen googleEnabled={googleEnabled} demoAvailable={demoAvailable} errorCode={sp.error} next={sp.next} />
    </AuthShell>
  );
}
