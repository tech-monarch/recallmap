import { cookies } from "next/headers";
import Link from "next/link";
import OnboardingForm from "@/components/auth/OnboardingForm";
import RecallMark from "@/components/recallmap/RecallMark";
import { btnPrimary } from "@/components/recallmap/styles";
import { guardPage } from "@/lib/auth/server-guard";
import { getAuthRuntime } from "@/src/server/composition";
import { sessionCookieName } from "@/src/server/modules/auth/session-cookie";
import { paths } from "@/utils/paths";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const state = await guardPage("onboarding");
  if (state === "open") {
    // Sign-in is not configured here, so there is no account to onboard: keep the open demo behaviour.
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6">
        <RecallMark className="h-14 w-14" />
        <h1 className="mt-5 font-ui text-3xl font-bold tracking-[-0.02em] text-ink">Welcome to RecallMap</h1>
        <p className="mt-2 max-w-sm text-center text-base text-ink-2">Sign-in is not set up on this server, so there is nothing to personalise yet.</p>
        <Link href={paths.dashboard} className={`${btnPrimary} mt-7`}>Open workspace</Link>
      </main>
    );
  }
  // Greeting only: the name comes from the server-side profile of the verified session.
  let firstName: string | null = null;
  try {
    const rt = getAuthRuntime();
    const token = (await cookies()).get(sessionCookieName(rt.config.auth.secureCookies))?.value ?? null;
    const who = await rt.auth?.identify(token);
    if (who && rt.users) firstName = (await rt.users.getMe({ requestId: "onboarding", userId: who.userId })).name?.split(" ")[0] ?? null;
  } catch {
    /* the greeting is optional */
  }
  return <OnboardingForm firstName={firstName} />;
}
