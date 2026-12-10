import { graphSchema, runSchema } from "../../../src/contracts/graph";
import type { DbHandle } from "../../../src/server/db/client";
import { createLibraryHandlers } from "../../../src/server/http/library-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import { CurriculumRepository } from "../../../src/server/modules/library/curriculum-repository";
import { MaterialsService } from "../../../src/server/modules/library/materials-service";
import { PreferencesRepository } from "../../../src/server/modules/preferences/repository";
import { PreferencesService } from "../../../src/server/modules/preferences/service";
import type { AppConfig } from "../../../src/server/platform/config";
import { createLogger } from "../../../src/server/platform/logger";
import { createPhaseRuntimes } from "../../../src/server/phases";
import { makeKeys } from "../helpers/fake-google";
import { buildStack, limits, type Stack } from "../helpers/stack";

const silent = createLogger({ level: "silent" });

/**
 * The B6 test stack: the real session path, the real graph pipeline, and the REAL phase runtime (createPhaseRuntimes), so a test exercises
 * the handlers, the ports and the material hook exactly as the application composes them. Nothing here is a mock of B6.
 */
export async function buildB6(h: DbHandle) {
  const s = await buildStack(h, await makeKeys("b6-stack"));
  const phases = createPhaseRuntimes({ db: h.db, logger: silent, config: {} as AppConfig, authed: s.auth.authed, graphRepo: s.rt.repo, prefs: new PreferencesService(new PreferencesRepository(h.db)), limiter: (n) => new RateLimiter(n, 60_000) });
  const b6 = phases.b6;
  const materials = new MaterialsService({ repo: s.materialsRepo, subjects: s.subjects, store: s.store, jobs: s.jobs, limits, workerAlive: async () => true, logger: silent, graph: s.rt.hooks, companion: s.crt.hooks, extraHooks: phases.materialHooks });
  const lib = createLibraryHandlers({ authed: s.auth.authed, subjects: s.subjects, materials, curriculum: new CurriculumRepository(h.db), limiter: new RateLimiter(10_000, 60_000), logger: silent });
  const hd = b6.handlers;
  const ports = phases.ports;

  const json = async <T = any>(res: Response): Promise<T> => (await res.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
  const as = (cookie: string) => ({
    get: (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, id?: Record<string, string>) => s.call(fn, path, { cookie }, id),
    send: (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, method: string, body?: unknown, id?: Record<string, string>) => s.call(fn, path, { method, cookie, json: body }, id),
  });

  /** A learner with the sample subject processed, extracted, and every concept and edge confirmed. */
  async function learnerWithConfirmedSample(sub: string, email: string) {
    const me = await s.signIn(sub, email);
    const created = await s.call(s.graph.createSample, "/s", { method: "POST", cookie: me.cookie });
    const subjectId = (await created.json()).id as string;
    const mids = (await h.pool.query("select id from materials where subject_id=$1", [subjectId])).rows.map((r) => r.id as string);
    for (const m of mids) await s.work(me.id, m);
    const run = runSchema.parse(await (await s.call(s.graph.startExtraction, "/x", { method: "POST", cookie: me.cookie, json: {} }, { id: subjectId })).json());
    await s.rt.extraction.execute({ runId: run.id, userId: me.id });
    const g = graphSchema.parse(await (await s.call(s.graph.getGraph, "/g", { cookie: me.cookie }, { id: subjectId })).json());
    await s.call(s.graph.bulkReview, "/b", { method: "POST", cookie: me.cookie, json: { action: "confirm", conceptIds: g.concepts.map((c) => c.id), edgeIds: [] } }, { id: subjectId });
    const conceptIds = g.concepts.map((c) => c.id);
    return { ...me, subjectId, materialIds: mids, conceptIds, names: new Map(g.concepts.map((c) => [c.id, c.name])), nameOf: (name: string) => g.concepts.find((c) => c.name === name)!.id };
  }

  const api = (cookie: string) => {
    const a = as(cookie);
    return {
      generate: (subjectId: string, body: unknown = {}) => a.send(hd.generateQuestions, "/g", "POST", body, { id: subjectId }),
      questions: (subjectId: string, qs = "") => a.get(hd.listQuestions, `/q${qs}`, { id: subjectId }),
      question: (id: string) => a.get(hd.getQuestion, "/q", { id }),
      flag: (id: string, body: unknown = { reason: "incorrect" }) => a.send(hd.flagQuestion, "/f", "POST", body, { id }),
      coverage: (subjectId: string) => a.get(hd.coverage, "/c", { id: subjectId }),
      compose: (subjectId: string, body: unknown) => a.send(hd.compose, "/a", "POST", body, { id: subjectId }),
      history: (subjectId: string, qs = "") => a.get(hd.listAssessments, `/a${qs}`, { id: subjectId }),
      assessment: (id: string) => a.get(hd.getAssessment, "/a", { id }),
      retake: (id: string) => a.send(hd.startAttempt, "/r", "POST", undefined, { id }),
      attempt: (id: string) => a.get(hd.getAttempt, "/t", { id }),
      answer: (id: string, position: number | string, response: unknown) => a.send(hd.saveAnswer, "/s", "PUT", { response }, { id, position: String(position) }),
      submit: (id: string) => a.send(hd.submit, "/s", "POST", undefined, { id }),
      abandon: (id: string) => a.send(hd.abandon, "/s", "POST", undefined, { id }),
    };
  };

  /** Answer every item of an in-progress attempt: correctly (using the stored answer key, read straight from the database) or not. */
  async function answerAll(cookie: string, attemptId: string, how: "right" | "wrong" | "skip" | ((pos: number) => "right" | "wrong" | "skip")) {
    const A = api(cookie);
    const att = await json(await A.attempt(attemptId));
    for (const it of att.items as Array<{ position: number; questionId: string; format: string; options: Array<{ key: string }> | null }>) {
      const mode = typeof how === "function" ? how(it.position) : how;
      if (mode === "skip") continue;
      const v = (await h.pool.query("select v.answer_key from assessment_question_versions v join assessment_questions q on q.id=v.question_id and v.version_no=q.current_version_no where q.id=$1", [it.questionId])).rows[0].answer_key;
      let response: unknown;
      if (it.format === "multiple_choice") response = { kind: "option", optionKey: mode === "right" ? v.optionKey : it.options!.find((o) => o.key !== v.optionKey)!.key };
      else if (it.format === "true_false") response = { kind: "boolean", value: mode === "right" ? v.value : !v.value };
      else response = { kind: "text", text: mode === "right" ? v.accepted[0] : "definitely wrong answer" };
      const res = await A.answer(attemptId, it.position, response);
      if (res.status !== 200) throw new Error(`save failed ${res.status} ${await res.text()}`);
    }
  }
  return { s, h, phases, b6, ports, lib, materials, hd, json, api, learnerWithConfirmedSample, answerAll };
}
export type B6Stack = Awaited<ReturnType<typeof buildB6>>;
export type { Stack };
