// WRITTEN 2026-12-09, NOT YET EXECUTED (no PostgreSQL or registry in the authoring environment). A rule-based stand-in plays the "model":
// no network, no key, no Google. It proves the gating and the data flow around a real provider, not what Gemini actually returns.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbHandle } from "../../../src/server/db/client";
import { createTestExtractorProvider } from "../../../src/server/modules/graph/extractor";
import { ExtractionService } from "../../../src/server/modules/graph/extraction-service";
import { AiGateway } from "../../../src/server/providers/ai/gateway";
import { makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { buildStack, type Stack } from "../helpers/stack";
import { hasDb, resetAndMigrate } from "./helpers";

const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as never;
const learnerText = "A transaction is a unit of work that must succeed or fail as a whole. Atomicity is the guarantee that nothing is left half done.";

describe.skipIf(!hasDb)("real AI switched on: the learner's own material is extracted through the gateway (real PostgreSQL, stand-in model)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let s: Stack;
  let a: { cookie: string; id: string };
  let b: { cookie: string; id: string };
  const ctx = (u: { id: string }) => ({ requestId: "req_test0001", userId: u.id }) as const;
  const one = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows[0];

  beforeAll(async () => { h = await resetAndMigrate(); keys = await makeKeys("ai-learner-key"); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => {
    await h.pool.query("truncate users cascade");
    s = await buildStack(h, keys);
    a = await s.signIn("ai-a", "ai-a@example.com");
    b = await s.signIn("ai-b", "ai-b@example.com");
  });

  async function learnerSubject(user = a): Promise<string> {
    const sub = await s.subjects.create(ctx(user), { title: "My notes" });
    await s.materials.addPastedText(ctx(user), sub.id, { title: "Mine", text: learnerText });
    for (const m of (await h.pool.query("select id from materials where subject_id=$1", [sub.id])).rows) await s.work(user.id, m.id as string);
    return sub.id;
  }
  const service = (mode: "real" | "synthetic", learnerContent: boolean, provider = createTestExtractorProvider()) =>
    ({ provider, svc: new ExtractionService({ repo: s.rt.repo, gateway: new AiGateway({ primary: provider, dataMode: mode, secondaryEnabled: false, logger: quiet }), providerName: provider.name, jobs: s.jobs, logger: quiet, learnerContent }) });

  it("the default service refuses; with real AI on, the learner's material is extracted and the run is recorded as learner data", async () => {
    const id = await learnerSubject();
    await expect(s.rt.extraction.start(ctx(a), id, {})).rejects.toMatchObject({ code: "forbidden" });

    const { provider, svc } = service("real", true);
    const run = await svc.start(ctx(a), id, {});
    expect(await svc.execute({ runId: run.id, userId: a.id })).toBe("done");
    expect(provider.calls.length).toBeGreaterThan(0); // the model was called with the learner's text
    expect(await one("select status, data_source from extraction_runs where id=$1", [run.id])).toEqual({ status: "succeeded", data_source: "learner" });
    // proposals are SUGGESTIONS: nothing is confirmed by the model
    expect(Number((await one("select count(*)::int n from concepts where subject_id=$1 and review_status='proposed'", [id])).n)).toBeGreaterThan(0);
    expect(Number((await one("select count(*)::int n from concepts where subject_id=$1 and review_status='confirmed'", [id])).n)).toBe(0);
    // every kept concept points at a verbatim passage of the learner's own material
    expect(Number((await one("select count(*)::int n from graph_evidence where subject_id=$1", [id])).n)).toBeGreaterThan(0);
  });

  it("the gateway still refuses independently: a wrongly raised flag cannot send learner text in synthetic mode", async () => {
    const id = await learnerSubject();
    const { provider, svc } = service("synthetic", true);
    const run = await svc.start(ctx(a), id, {});
    expect(await svc.execute({ runId: run.id, userId: a.id })).toBe("failed");
    expect(provider.calls).toHaveLength(0);
    expect((await one("select status, error_code from extraction_runs where id=$1", [run.id])).error_code).toBe("forbidden");
  });

  it("another learner cannot start extraction on this learner's subject", async () => {
    const id = await learnerSubject();
    const { provider, svc } = service("real", true);
    await expect(svc.start(ctx(b), id, {})).rejects.toMatchObject({ code: "not_found" });
    expect(provider.calls).toHaveLength(0);
  });
});
