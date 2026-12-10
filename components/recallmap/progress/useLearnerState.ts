"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/lib/recallmap/api";

export type Loaded<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };
type Result<T> = { key: string; n: number; out: { ok: true; data: T } | { ok: false; message: string } };

/**
 * Loads once per key (and again on reload). A failure shows the server's safe message; nothing else is ever shown.
 * State is only set from the async callbacks, never synchronously in the effect: "loading" is derived from the key and the reload counter.
 */
export function useLoaded<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>): Loaded<T> & { reload: () => void } {
  const [res, setRes] = useState<Result<T> | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (key === null) return;
    const ctl = new AbortController();
    load(ctl.signal).then(
      (data) => setRes({ key, n, out: { ok: true, data } }),
      (err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setRes({ key, n, out: { ok: false, message: err instanceof ApiError ? err.message : "Something went wrong. Try again." } });
      },
    );
    return () => ctl.abort();
    // `load` is a fresh closure on every render by design; the key and the reload counter are what decide when to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  const cur = res && res.key === key && res.n === n ? res.out : null;
  if (!cur) return { status: "loading", reload };
  return cur.ok ? { status: "ready", data: cur.data, reload } : { status: "error", message: cur.message, reload };
}
