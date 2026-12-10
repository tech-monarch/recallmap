import { useMe } from "./me-store";

/**
 * The signed-in learner's display name from the server profile, or null (generic greeting) when nobody is signed in
 * or sign-in is not configured.
 */
export function useDisplayName(): string | null {
  const { me } = useMe();
  return me?.name ?? me?.email ?? null;
}

export function firstNameOf(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first || null;
}

export function welcomeBack(name: string | null | undefined): string {
  const first = firstNameOf(name);
  return first ? `Welcome back, ${first} 👋` : "Welcome back 👋";
}
