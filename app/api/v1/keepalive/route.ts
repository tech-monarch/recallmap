import { route } from "../../../../src/server/http/route";
import { keepAlive } from "../../../../src/server/keepalive";

export const dynamic = "force-dynamic";

/**
 * Public, shallow keep-alive for the database. Safe to call from any scheduler with a plain GET (HEAD works too).
 * 200 when the database answered `select 1` (or none is configured), 503 when it did not, so the scheduler shows a failure.
 * The body carries no host, version or error text.
 */
export const GET = route(async () => {
  const r = await keepAlive();
  return Response.json(
    { status: r.status, ms: r.ms, time: r.time },
    { status: r.status === "error" ? 503 : 200, headers: { "cache-control": "no-store" } },
  );
});
