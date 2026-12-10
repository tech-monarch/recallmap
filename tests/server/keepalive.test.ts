import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../src/server/platform/logger";
import { keepAlive, MIN_PING_INTERVAL_MS, resetKeepAliveForTests } from "../../src/server/keepalive";

function capture() {
  const lines: Array<Record<string, unknown>> = [];
  const logger = createLogger({ level: "debug", sink: (l) => lines.push(JSON.parse(l)) });
  return { logger, lines };
}
const url = () => "postgres://u:secret@db.example.com:5432/x?sslmode=require";

beforeEach(() => resetKeepAliveForTests());

describe("keep-alive ping", () => {
  it("runs the ping, logs the success and reports ok", async () => {
    const { logger, lines } = capture();
    let calls = 0;
    const r = await keepAlive({ databaseUrl: url, logger, now: () => 1_000_000, ping: async () => (calls++, { ok: true, ms: 7 }) });
    expect(calls).toBe(1);
    expect(r).toMatchObject({ status: "ok", ms: 7 });
    expect(lines.some((l) => l.level === "info" && /succeeded/.test(String(l.msg)))).toBe(true);
  });

  it("reports an unreachable database as an error and logs it, without leaking the connection string", async () => {
    const { logger, lines } = capture();
    const r = await keepAlive({ databaseUrl: url, logger, now: () => 1_000_000, ping: async () => ({ ok: false, ms: 2000 }) });
    expect(r.status).toBe("error");
    expect(lines.some((l) => l.level === "error" && /failed/.test(String(l.msg)))).toBe(true);
    expect(JSON.stringify(lines)).not.toContain("secret");
  });

  it("never throws: a ping that throws is an error result, and the message stays out of the result", async () => {
    const { logger, lines } = capture();
    const r = await keepAlive({ databaseUrl: url, logger, now: () => 1_000_000, ping: async () => { throw new Error("connect ECONNREFUSED postgres://u:secret@db.example.com:5432/x"); } });
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(JSON.stringify(lines)).not.toContain("secret"); // the logger redacts connection strings
    expect(lines.some((l) => l.level === "error")).toBe(true);
  });

  it("does nothing (and does not ping) when no database is configured", async () => {
    const { logger, lines } = capture();
    let calls = 0;
    const r = await keepAlive({ databaseUrl: () => undefined, logger, ping: async () => (calls++, { ok: true, ms: 1 }) });
    expect(r.status).toBe("not_configured");
    expect(calls).toBe(0);
    expect(lines.some((l) => l.level === "warn")).toBe(true);
  });

  it("treats an unreadable configuration as not configured instead of crashing", async () => {
    const { logger } = capture();
    const r = await keepAlive({ databaseUrl: () => { throw new Error("invalid config"); }, logger });
    expect(r.status).toBe("not_configured");
  });
});

describe("a public endpoint must not turn a burst of requests into a burst of database work", () => {
  it("answers repeat calls inside the window from memory, and pings again after it", async () => {
    const { logger } = capture();
    let t = 5_000_000;
    let calls = 0;
    const deps = { databaseUrl: url, logger, now: () => t, ping: async () => (calls++, { ok: true, ms: 3 }) };
    await keepAlive(deps);
    for (let i = 0; i < 20; i++) { t += 100; expect((await keepAlive(deps)).throttled).toBe(true); }
    expect(calls).toBe(1);
    t += MIN_PING_INTERVAL_MS;
    const again = await keepAlive(deps);
    expect(again.throttled).toBeUndefined();
    expect(calls).toBe(2);
  });
  it("a failed ping is also remembered for the window, so an outage is not hammered", async () => {
    const { logger } = capture();
    let t = 9_000_000;
    let calls = 0;
    const deps = { databaseUrl: url, logger, now: () => t, ping: async () => (calls++, { ok: false, ms: 5000 }) };
    await keepAlive(deps);
    t += 1000;
    expect((await keepAlive(deps)).status).toBe("error");
    expect(calls).toBe(1);
  });
});

describe("scope: it stays lightweight (read from the source)", () => {
  // Comments explain what the code avoids, so only the code itself is inspected.
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const src = code("src/server/keepalive.ts") + code("app/api/v1/keepalive/route.ts");
  it("reuses the shared pool and never starts the worker, the queue or the composition root", () => {
    expect(src).toContain('getDbHandle("api")');
    expect(src).not.toMatch(/composition|getAuthRuntime|embedded-worker|jobs\/|pg-boss|createDb\(|new (pg\.)?Pool\(|setInterval/);
  });
  it("needs no secret and adds no configuration setting", () => {
    expect(src).not.toMatch(/CRON_SECRET|authorization|bearer/i);
    expect(readFileSync("src/server/platform/config.ts", "utf8")).not.toMatch(/KEEPALIVE|KEEP_ALIVE/);
  });
  it("is scheduled by a once-a-day Vercel cron on the public route (the Hobby plan allows no more)", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    expect(v.crons).toContainEqual({ path: "/api/v1/keepalive", schedule: "0 6 * * *" });
  });
});
