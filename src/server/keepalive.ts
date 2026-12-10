import { getConfig } from "./platform/config";
import { createLogger, type Logger } from "./platform/logger";

/**
 * Database keep-alive. A free-tier database (Aiven) is powered off after a period with no connections; an external scheduler (Vercel Cron,
 * Render, cron-job.org, UptimeRobot, anything that can send an HTTP GET) calls /api/v1/keepalive, which runs `select 1`.
 *
 * Deliberately small: it reuses the process-wide pool (getDbHandle("api")), so it never opens an extra pool or spends extra connections
 * from the database's budget, and it does not touch the composition root, the job queue or the embedded worker.
 */
export type KeepAliveResult = Readonly<{ status: "ok" | "error" | "not_configured"; ms: number; time: string; throttled?: true }>;

export type KeepAliveDeps = {
  /** The database URL, or undefined when none is configured. */
  databaseUrl?: () => string | undefined;
  /** Runs `select 1` on the shared pool. */
  ping?: () => Promise<{ ok: boolean; ms: number }>;
  logger?: Logger;
  now?: () => number;
};

/**
 * The endpoint is public (no secret by design), so a burst of calls must not become a burst of database work: a call that arrives within
 * this window of the last real ping answers from memory. The window is per server instance and far below any sensible schedule.
 */
export const MIN_PING_INTERVAL_MS = 30_000;
const PING_TIMEOUT_MS = 5_000;

let last: { at: number; result: KeepAliveResult } | undefined;
/** Test hook. */
export function resetKeepAliveForTests(): void {
  last = undefined;
}

let sharedLogger: Logger | undefined;
function defaultLogger(): Logger {
  if (!sharedLogger) {
    let level: "debug" | "info" | "warn" | "error" | "silent" = "info";
    try {
      level = getConfig().logLevel;
    } catch {
      /* an invalid configuration must not stop the ping from reporting */
    }
    sharedLogger = createLogger({ level }).child({ component: "keepalive" });
  }
  return sharedLogger;
}

export async function keepAlive(deps: KeepAliveDeps = {}): Promise<KeepAliveResult> {
  const now = deps.now ?? Date.now;
  const log = deps.logger ?? defaultLogger();
  const t = now();
  const time = new Date(t).toISOString();

  if (last && t - last.at < MIN_PING_INTERVAL_MS) return { ...last.result, throttled: true };

  let url: string | undefined;
  try {
    url = (deps.databaseUrl ?? (() => getConfig().database.url))();
  } catch {
    url = undefined;
  }
  if (!url) {
    log.warn("keep-alive skipped: no database is configured");
    return { status: "not_configured", ms: 0, time };
  }

  // Loaded only when a real ping happens, so importing this module costs nothing and tests never need the pg driver.
  const ping =
    deps.ping ??
    (async () => {
      const { getDbHandle, pingDatabase } = await import("./db/client");
      return pingDatabase(getDbHandle("api").pool, PING_TIMEOUT_MS);
    });
  let ok = false;
  let ms = 0;
  try {
    const r = await ping();
    ok = r.ok;
    ms = r.ms;
  } catch (err) {
    ok = false;
    log.error("keep-alive ping threw", { err });
  }

  const result: KeepAliveResult = { status: ok ? "ok" : "error", ms, time };
  if (ok) log.info("keep-alive ping succeeded", { ms });
  else log.error("keep-alive ping failed", { ms });
  last = { at: t, result };
  return result;
}
