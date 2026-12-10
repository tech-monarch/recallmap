import { createHash } from "node:crypto";
import { AppError } from "../platform/errors";

/**
 * Small in-memory fixed-window limiter for the auth endpoints. Limits: it is per process (resets on restart and is not
 * shared between instances), which is acceptable on the single free-tier instance and must be replaced by a shared
 * store before running several instances.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  /** Throws a rate_limited error (with retry hint) once the key exceeds its allowance in the current window. */
  check(key: string): void {
    const now = this.now();
    if (this.hits.size >= this.maxKeys) this.prune(now);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    entry.count += 1;
    if (entry.count > this.limit) {
      throw new AppError("rate_limited", "Too many attempts. Please wait a moment and try again.", { details: { retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) } });
    }
  }

  private prune(now: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    if (this.hits.size >= this.maxKeys) this.hits.clear(); // under a flood, forget everyone rather than grow without bound
  }
}

/** Key from client address and route; the raw address is hashed so it never sits in memory dumps or logs. */
export function clientKey(req: Request, routeName: string): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || req.headers.get("x-real-ip") || "unknown";
  return `${routeName}:${createHash("sha256").update(ip).digest("hex").slice(0, 24)}`;
}
