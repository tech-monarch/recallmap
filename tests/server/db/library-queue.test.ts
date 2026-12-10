import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { PgBoss } from "pg-boss";
import type { MaterialDto } from "../../../src/contracts/library";
import type { DbHandle } from "../../../src/server/db/client";
import { createDocumentHandler } from "../../../src/server/jobs/document-handler";
import { QUEUES } from "../../../src/server/jobs/queues";
import { ensureQueues, startQueueClient, startWorker, type WorkerRuntime } from "../../../src/server/jobs/runtime";
import type { DocumentJobProducer } from "../../../src/server/jobs/types";
import type { JobHandler } from "../../../src/server/jobs/handlers";
import { CurriculumRepository } from "../../../src/server/modules/library/curriculum-repository";
import { MaterialsRepository } from "../../../src/server/modules/library/materials-repository";
import { MaterialsService } from "../../../src/server/modules/library/materials-service";
import { SubjectsRepository } from "../../../src/server/modules/library/subjects-repository";
import { SubjectsService } from "../../../src/server/modules/library/subjects-service";
import { loadConfig } from "../../../src/server/platform/config";
import { createLogger } from "../../../src/server/platform/logger";
import { InMemoryObjectStore } from "../../../src/server/providers/storage";
import { LOREM, makePdf } from "../helpers/fixtures";
import { TEST_URL, hasDb, resetAndMigrate } from "./helpers";

const silent = createLogger({ level: "silent" });
const SCHEMA = "pgboss_test";
const limits = { maxBytes: 5 * 1024 * 1024, maxPages: 20 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => Promise<boolean>, timeoutMs = 25_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(200);
  }
  throw new Error("condition not met in time");
}

describe.skipIf(!hasDb)("document processing through the real queue and worker (real PostgreSQL + pg-boss)", () => {
  let h: DbHandle;
  let client: PgBoss;
  let worker: WorkerRuntime | undefined;
  let store: InMemoryObjectStore;
  let svc: MaterialsService;
  let subjects: SubjectsService;
  let userId: string;
  const config = () => loadConfig({ DATABASE_URL: TEST_URL, WORKER_MODE: "standalone", PGBOSS_POOL_MAX: "3", DB_POOL_MAX_WORKER: "2" });

  beforeAll(async () => {
    h = await resetAndMigrate();
    client = await startQueueClient(config(), silent, SCHEMA);
    await ensureQueues(client);
    userId = (await h.pool.query("insert into users (email) values ('q@example.com') returning id")).rows[0].id;
    store = new InMemoryObjectStore();
    // The same shape as the real producer: singleton key = material id.
    const jobs: DocumentJobProducer = {
      async enqueueDocument(p) {
        const id = await client.send(QUEUES.documentProcess, p, { singletonKey: p.materialId });
        if (!id) throw new Error("not queued");
        return id;
      },
    };
    subjects = new SubjectsService(new SubjectsRepository(h.db), new CurriculumRepository(h.db), store, silent);
    svc = new MaterialsService({ repo: new MaterialsRepository(h.db), subjects, store, jobs, limits, workerAlive: async () => !!worker, logger: silent });
  });
  afterEach(async () => {
    await worker?.stop().catch(() => undefined);
    worker = undefined;
  });
  afterAll(async () => {
    await client?.stop({ graceful: false, timeout: 2000 }).catch(() => undefined);
    await h?.close();
  });

  const ctx = () => ({ requestId: "req_test0001", userId }) as const;
  const startTestWorker = (handlers: Record<string, JobHandler<unknown>>) =>
    startWorker({ config: config(), logger: silent, workerDb: h, mode: "standalone", handlers, schema: SCHEMA, pollingIntervalSeconds: 0.5, heartbeatIntervalMs: 500 });
  const status = async (id: string) => (await h.pool.query("select status, error_code, attempts from materials where id=$1", [id])).rows[0];

  it("stays honestly 'queued' with no worker, then finishes once a worker starts; different materials do not block each other", async () => {
    const s = await subjects.create(ctx(), { title: "Queue test" });
    const texts = [1, 2, 3].map((n) => ({ title: `Note ${n}`, text: `Note number ${n}. ${LOREM.repeat(n)}` }));
    const mats: MaterialDto[] = [];
    for (const t of texts) mats.push(await svc.addPastedText(ctx(), s.id, t));
    const pdf = await (async () => {
      const bytes = makePdf([`pdf ${LOREM}`]);
      const intent = await svc.declareUpload(ctx(), s.id, { filename: "q.pdf", contentType: "application/pdf", size: bytes.byteLength });
      return svc.receiveUpload(ctx(), intent.material.id, new Response(bytes as unknown as BodyInit).body, bytes.byteLength);
    })();
    mats.push(pdf);

    await sleep(1500); // nobody is working: nothing may move or claim completion
    for (const m of mats) expect((await status(m.id)).status).toBe("queued");
    expect((await svc.list(ctx(), s.id)).workerAlive).toBe(false);

    worker = await startTestWorker({ [QUEUES.documentProcess]: createDocumentHandler({ db: h.db, store, limits }) as JobHandler<unknown> });
    await until(async () => (await Promise.all(mats.map((m) => status(m.id)))).every((r) => r.status === "ready"));
    expect((await svc.list(ctx(), s.id)).workerAlive).toBe(true);
    expect((await h.pool.query("select count(*)::int n from chunks")).rows[0].n).toBeGreaterThanOrEqual(4);
  });

  it("a permanent failure reaches the learner as 'failed' with a reason and is not retried by the queue", async () => {
    const s = await subjects.create(ctx(), { title: "Failure test" });
    const m = await svc.addPastedText(ctx(), s.id, { title: "Will vanish", text: `Soon to lose its file. ${LOREM}` });
    await store.delete(`u/${userId}/m/${m.id}/original`);
    worker = await startTestWorker({ [QUEUES.documentProcess]: createDocumentHandler({ db: h.db, store, limits }) as JobHandler<unknown> });
    await until(async () => (await status(m.id)).status === "failed");
    const r = await status(m.id);
    expect([r.error_code, r.attempts]).toEqual(["processing_failed", 1]);
    await sleep(1500);
    expect((await status(m.id)).attempts).toBe(1); // no silent retry of a permanent failure
  });

  it("an unexpected error is retried by the queue and succeeds on a later attempt", async () => {
    // Jobs copy the queue's retry settings when they are sent, so shorten the delay only for this test and restore it after.
    await client.updateQueue(QUEUES.documentProcess, { retryDelay: 1, retryBackoff: false });
    const s = await subjects.create(ctx(), { title: "Retry test" });
    const m = await svc.addPastedText(ctx(), s.id, { title: "Flaky", text: `Flaky storage read. ${LOREM}` });
    await client.updateQueue(QUEUES.documentProcess, { retryDelay: 30, retryBackoff: true });
    const flaky = new Proxy(store, {
      get(t, p, r) {
        if (p === "get") {
          let first = true;
          return async (k: string) => {
            if (first && (flaky as unknown as { armed: boolean }).armed) {
              first = false;
              (flaky as unknown as { armed: boolean }).armed = false;
              throw new Error("transient storage error");
            }
            return t.get(k);
          };
        }
        return Reflect.get(t, p, r);
      },
    }) as InMemoryObjectStore & { armed: boolean };
    (flaky as unknown as { armed: boolean }).armed = true;
    worker = await startTestWorker({ [QUEUES.documentProcess]: createDocumentHandler({ db: h.db, store: flaky, limits }) as JobHandler<unknown> });
    await until(async () => (await status(m.id)).status === "ready", 30_000);
    expect((await status(m.id)).attempts).toBeGreaterThanOrEqual(2);
  }, 45_000);
});
