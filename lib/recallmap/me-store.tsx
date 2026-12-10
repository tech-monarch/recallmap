"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MeResponse } from "@/src/contracts/me";

/**
 * The signed-in user as reported by the server (GET /api/v1/me). This is a read-through cache, never a source of
 * truth: identity and authorization are decided on the server from the session cookie.
 * - "anonymous": no session, or sign-in is not configured (the demo workspace still renders)
 * - "error": the request itself failed; the UI shows nothing about the user rather than guessing
 */
export type MeState = { status: "loading" | "signed-in" | "anonymous" | "error"; me: MeResponse | null };

const MeContext = createContext<MeState | null>(null);

export function MeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<MeState>({ status: "loading", me: null });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/me", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) setState({ status: "signed-in", me: (await res.json()) as MeResponse });
        else if (res.status === 401 || res.status === 503) setState({ status: "anonymous", me: null });
        else setState({ status: "error", me: null });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", me: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const value = useMemo(() => state, [state]);
  return <MeContext.Provider value={value}>{children}</MeContext.Provider>;
}

export function useMe(): MeState {
  return useContext(MeContext) ?? { status: "anonymous", me: null };
}
