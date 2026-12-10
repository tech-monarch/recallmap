import Link from "next/link";
import { btnSecondary } from "@/components/recallmap/styles";
import { paths } from "@/utils/paths";

/** Short, non-technical messages for the failure codes the sign-in callback can send back (?error=). */
const ERROR_MESSAGES: Record<string, string> = {
  denied: "Sign-in was cancelled. You can try again whenever you are ready.",
  invalid_state: "That sign-in link expired or was already used. Please start again.",
  expired_state: "That sign-in took too long. Please start again.",
  exchange_failed: "We could not complete sign-in with Google. Please try again.",
  invalid_token: "We could not verify your Google sign-in. Please try again.",
  email_unverified: "Your Google email address is not verified, so we cannot use it to sign you in.",
  account_conflict: "This email address is already linked to a different Google account. Please sign in with the original account, or contact support.",
  account_disabled: "This account is unavailable. Please contact support.",
  rate_limited: "Too many attempts. Please wait a minute and try again.",
  unavailable: "RecallMap is temporarily unavailable. Please try again shortly.",
  server_error: "Something went wrong on our side. Please try again.",
};
const GENERIC_ERROR = "We could not sign you in. Please try again.";

type Props = {
  /** Google sign-in is configured on this server. */
  googleEnabled: boolean;
  /** The public demo workspace is reachable (route protection is off). */
  demoAvailable: boolean;
  errorCode?: string;
  /** Same-site path to return to after sign-in (validated again on the server). */
  next?: string;
};

/** Sign-in with Google. Accounts are created on first sign-in, so there is no separate sign-up or password. */
export default function SignInScreen({ googleEnabled, demoAvailable, errorCode, next }: Props) {
  const message = errorCode ? (ERROR_MESSAGES[errorCode] ?? GENERIC_ERROR) : "";
  const href = `/api/v1/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div className="w-full max-w-md rounded-[28px] border border-line bg-card p-8 text-center shadow-[0_1px_2px_rgba(28,35,48,.06)] sm:p-10">
      <h1 className="font-ui text-[25px] font-bold tracking-[-0.02em] text-ink">Welcome to RecallMap</h1>
      <p className="mt-2 text-base text-ink-2">Understand more. Remember what matters.</p>
      {message && <p role="alert" className="mt-6 rounded-xl bg-amber-soft px-4 py-2.5 text-left text-sm text-amber-ink">{message}</p>}
      {googleEnabled ? (
        // A plain link: the whole sign-in is a server redirect flow, so it needs no client-side JavaScript.
        <a href={href} className={`${btnSecondary} mt-7 w-full py-3`}>Continue with Google</a>
      ) : (
        <p className="mt-7 rounded-xl bg-canvas px-4 py-3 text-sm text-ink-2">Sign-in is not set up on this server yet.</p>
      )}
      {demoAvailable && (
        <>
          <div className="my-6 h-px bg-line" />
          <Link href={paths.dashboard} className="font-ui text-[15px] font-semibold text-brand-text underline underline-offset-4 hover:no-underline">Explore the demo workspace</Link>
          <p className="mt-2 text-[13px] text-ink-3">Demo data is illustrative and not saved.</p>
        </>
      )}
    </div>
  );
}
