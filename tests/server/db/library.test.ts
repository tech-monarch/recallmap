import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { errorBodySchema } from "../../../src/contracts/errors";
import { librarySnapshotSchema, materialListSchema, materialSchema, materialTextSchema, subjectSchema, uploadIntentSchema, curriculumTreeSchema } from "../../../src/contracts/library";
import type { DbHandle } from "../../../src/server/db/client";
import { createAuthHandlers, type AuthHandlers } from "../../../src/server/http/auth-handlers";
import { createLibraryHandlers, type LibraryHandlers } from "../../../src/server/http/library-handlers";
import { RateLimiter } from "../../../src/server/http/rate-limiter";
import type { DocumentProcessPayload } from "../../../src/server/jobs/payloads";
import type { DocumentJobProducer } from "../../../src/server/jobs/types";
import { AccountService } from "../../../src/server/modules/auth/account-service";
import { AuthService } from "../../../src/server/modules/auth/auth-service";
import { createGoogleIdTokenVerifier } from "../../../src/server/modules/auth/google-id-token";
import { OAuthStateRepository } from "../../../src/server/modules/auth/oauth-state-repository";
import { SessionRepository } from "../../../src/server/modules/auth/session-repository";
import { SessionService } from "../../../src/server/modules/auth/session-service";
import { CurriculumRepository } from "../../../src/server/modules/library/curriculum-repository";
import { seedCurriculum } from "../../../src/server/modules/library/curriculum-seed";
import { SEED_TEMPLATES, type SeedTemplate } from "../../../src/server/modules/library/curriculum-seed-data";
import { MaterialsRepository } from "../../../src/server/modules/library/materials-repository";
import { MaterialsService } from "../../../src/server/modules/library/materials-service";
import { PIPELINE_VERSION, processMaterial } from "../../../src/server/modules/library/process-material";
import { SubjectsRepository } from "../../../src/server/modules/library/subjects-repository";
import { SubjectsService } from "../../../src/server/modules/library/subjects-service";
import { PreferencesRepository } from "../../../src/server/modules/preferences/repository";
import { PreferencesService } from "../../../src/server/modules/preferences/service";
import { UsersRepository } from "../../../src/server/modules/users/repository";
import { UsersService } from "../../../src/server/modules/users/service";
import { createLogger } from "../../../src/server/platform/logger";
import { InMemoryObjectStore } from "../../../src/server/providers/storage";
import { CLIENT_ID, FakeGoogle, makeKeys, type KeyMaterial } from "../helpers/fake-google";
import { LOREM, makeBlankPdf, makeDocx, makePdf, makePptx, utf8 } from "../helpers/fixtures";
import { hasDb, resetAndMigrate } from "./helpers";

const SECRET = "s".repeat(40);
const ORIGIN = "http://localhost:3000";
const limits = { maxBytes: 5 * 1024 * 1024, maxPages: 20 };
const silent = createLogger({ level: "silent" });

describe.skipIf(!hasDb)("library: subjects, materials, curriculum (real PostgreSQL, real session path)", () => {
  let h: DbHandle;
  let keys: KeyMaterial;
  let google: FakeGoogle;
  let auth: AuthHandlers;
  let lib: LibraryHandlers;
  let store: InMemoryObjectStore;
  let queued: DocumentProcessPayload[];
  let queueDown: boolean;
  let materialsRepo: MaterialsRepository;
  let a: string; // cookies
  let b: string;
  let aId: string;

  beforeAll(async () => {
    h = await resetAndMigrate();
    keys = await makeKeys("lib-key");
    await seedCurriculum(h.db);
  });
  afterAll(async () => void (await h?.close()));

  beforeEach(async () => {
    await h.pool.query("truncate users cascade"); // cascades to subjects, materials, chunks
    store = new InMemoryObjectStore();
    queued = [];
    queueDown = false;
    google = new FakeGoogle(keys);
    const sessions = new SessionService(new SessionRepository(h.db), { absoluteTtlHours: 24, idleTtlHours: 12, secret: SECRET });
    const authSvc = new AuthService({
      oauth: google,
      verifier: createGoogleIdTokenVerifier({ clientId: CLIENT_ID, getKey: keys.getKey }),
      states: new OAuthStateRepository(h.db),
      accounts: new AccountService(h.db),
      sessions,
      secret: SECRET,
      stateTtlMinutes: 10,
      rotateAfterHours: 6,
    });
    const prefs = new PreferencesService(new PreferencesRepository(h.db));
    auth = createAuthHandlers({ auth: authSvc, users: new UsersService(new UsersRepository(h.db), prefs), prefs, sessions, appOrigin: ORIGIN, secureCookies: false, limiter: new RateLimiter(1000, 60_000), logger: silent });
    const curriculum = new CurriculumRepository(h.db);
    const subjects = new SubjectsService(new SubjectsRepository(h.db), curriculum, store, silent);
    materialsRepo = new MaterialsRepository(h.db);
    const jobs: DocumentJobProducer = {
      async enqueueDocument(p) {
        if (queueDown) throw new Error("queue unreachable");
        queued.push(p);
        return `job-${queued.length}`;
      },
    };
    const materials = new MaterialsService({ repo: materialsRepo, subjects, store, jobs, limits, workerAlive: async () => false, logger: silent });
    lib = createLibraryHandlers({ authed: auth.authed, subjects, materials, curriculum, limiter: new RateLimiter(1000, 60_000), logger: silent });
    a = (await signIn("g-a", "a@example.com")).cookie;
    b = (await signIn("g-b", "b@example.com")).cookie;
    aId = (await (await auth.me(req("/api/v1/me", { cookie: a }))).json()).id;
  });

  type Opts = { method?: string; cookie?: string; json?: unknown; raw?: Uint8Array; csrf?: boolean; noLength?: boolean; headers?: Record<string, string> };
  function req(path: string, o: Opts = {}): Request {
    const method = o.method ?? "GET";
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.cookie) headers.cookie = o.cookie;
    if (method !== "GET") {
      headers.origin = ORIGIN;
      if (o.csrf !== false) headers["x-recallmap-client"] = "web";
    }
    let body: BodyInit | undefined;
    if (o.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(o.json);
    } else if (o.raw) {
      if (!o.noLength) headers["content-length"] = String(o.raw.byteLength);
      // A stream body has no Content-Length, like a chunked upload that could lie about its size.
      body = o.noLength ? (new Blob([o.raw as unknown as BlobPart]).stream() as unknown as BodyInit) : (o.raw as unknown as BodyInit);
    }
    return new Request(`${ORIGIN}${path}`, { method, headers, body, ...(o.noLength && o.raw ? { duplex: "half" } : {}) } as RequestInit);
  }
  async function signIn(sub: string, email: string) {
    const start = await auth.start(req("/api/v1/auth/google/start"));
    const stateCookie = start.headers.getSetCookie().find((c) => c.startsWith("rm_oauth="))!.split(";")[0];
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const cb = await auth.callback(req(`/api/v1/auth/google/callback?code=${google.issueCode({ sub, email, name: sub })}&state=${state}`, { cookie: stateCookie }));
    return { cookie: cb.headers.getSetCookie().find((c) => c.startsWith("rm_session="))!.split(";")[0] };
  }
  const call = async (fn: (r: Request, c?: unknown) => Promise<Response>, path: string, o: Opts = {}, id?: Record<string, string>) => fn(req(path, o), id ? { params: Promise.resolve(id) } : undefined);
  const code = async (res: Response) => errorBodySchema.parse(await res.json()).error.code;

  const mkSubject = async (cookie: string, title: string, extra: object = {}) => {
    const res = await call(lib.createSubject, "/api/v1/subjects", { method: "POST", cookie, json: { title, ...extra } });
    expect(res.status).toBe(201);
    return subjectSchema.parse(await res.json());
  };
  const pasted = async (cookie: string, subjectId: string, title = "Notes", text = `Cells. ${LOREM}`) =>
    call(lib.addPastedText, `/api/v1/subjects/${subjectId}/materials`, { method: "POST", cookie, json: { title, text } }, { id: subjectId });
  async function upload(cookie: string, subjectId: string, filename: string, contentType: string, bytes: Uint8Array, opts: { declaredSize?: number } = {}) {
    const intent = await call(lib.declareUpload, `/api/v1/subjects/${subjectId}/materials/uploads`, { method: "POST", cookie, json: { filename, contentType, size: opts.declaredSize ?? bytes.byteLength } }, { id: subjectId });
    if (intent.status !== 201) return { intent, put: null as Response | null };
    const { material } = uploadIntentSchema.parse(await intent.json());
    const put = await call(lib.uploadContent, `/api/v1/materials/${material.id}/content`, { method: "PUT", cookie, raw: bytes }, { id: material.id });
    return { intent, put, id: material.id };
  }
  const work = (userId: string, materialId: string) => processMaterial({ repo: materialsRepo, store, limits, logger: silent }, { materialId, userId }, "req_test0001");
  const one = async (sql: string, p: unknown[] = []) => (await h.pool.query(sql, p)).rows[0];

  describe("curriculum templates", () => {
    it("seeds generic starter outlines for school and tertiary, is idempotent, and learners cannot change them", async () => {
      expect((await seedCurriculum(h.db)).created).toEqual([]);
      const list = await (await call(lib.listCurriculumTemplates, "/api/v1/curriculum/templates", { cookie: a })).json();
      expect(list.templates.filter((t: { slug: string }) => SEED_TEMPLATES.some((s) => s.slug === t.slug)).map((t: { audience: string }) => t.audience).sort()).toEqual(["school", "school", "tertiary"]);
      const tertiary = curriculumTreeSchema.parse(await (await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "tertiary-computer-science-generic" })).json());
      expect(tertiary.nodes.some((n) => n.kind === "course" && n.periodLabel === "Second semester")).toBe(true);
      expect(tertiary.template.sourceNote).toMatch(/not any institution/i);
      // Nothing in the starter data is tied to an examination board.
      expect(JSON.stringify(SEED_TEMPLATES)).not.toMatch(/WAEC|NECO|JAMB/i);
      // Published versions are immutable at the database level.
      await expect(h.pool.query("update curriculum_nodes set title='x'")).rejects.toThrow(/immutable/);
      await expect(h.pool.query("delete from curriculum_nodes")).rejects.toThrow(/immutable/);
      await expect(h.pool.query("update curriculum_versions set version=9")).rejects.toThrow(/immutable/);
      expect((await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "nope" })).status).toBe(404);
    });
    it("a new revision of a template is a new version, leaving the old one untouched", async () => {
      const v1: SeedTemplate = { ...SEED_TEMPLATES[0], slug: "revision-test", title: "Revision test", version: 1 };
      const v2: SeedTemplate = { ...v1, version: 2, nodes: [{ kind: "subject", title: "Added later" }] };
      expect((await seedCurriculum(h.db, [v1])).created).toEqual(["revision-test@1"]);
      expect((await seedCurriculum(h.db, [v1, v2])).created).toEqual(["revision-test@2"]);
      const tree = curriculumTreeSchema.parse(await (await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "revision-test" })).json());
      expect([tree.template.version, tree.nodes.map((n) => n.title)]).toEqual([2, ["Added later"]]);
      const old = await one("select count(*)::int n from curriculum_nodes n join curriculum_versions v on v.id=n.version_id join curriculum_templates t on t.id=v.template_id where t.slug='revision-test' and v.version=1");
      expect(old.n).toBeGreaterThan(10);
      await h.pool.query("delete from curriculum_templates where slug='revision-test'").catch(() => undefined); // published versions refuse deletion; the template row stays
    });
  });

  describe("subjects: school, tertiary and independent", () => {
    it("an independent subject needs no template, level or institution", async () => {
      const s = await mkSubject(a, "Learning Rust");
      expect([s.context, s.levelLabel, s.periodLabel, s.curriculumNodeId, s.materialCount]).toEqual(["independent", null, null, null, 0]);
    });
    it("a tertiary course started from a template inherits context, level and semester", async () => {
      const tree = curriculumTreeSchema.parse(await (await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "tertiary-computer-science-generic" })).json());
      const db = tree.nodes.find((n) => n.title === "Database Systems")!;
      const s = await mkSubject(a, "Database Systems", { curriculumNodeId: db.id });
      expect([s.context, s.levelLabel, s.periodLabel, s.curriculumTemplateTitle]).toEqual(["tertiary", "300 Level", "First semester", "Undergraduate Computer Science (generic outline)"]);
    });
    it("a school subject from a template, with the learner's own level override", async () => {
      const tree = curriculumTreeSchema.parse(await (await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "nigeria-senior-secondary" })).json());
      const phys = tree.nodes.find((n) => n.title === "Physics" && n.levelLabel === "SS 2")!;
      const s = await mkSubject(a, "Physics", { curriculumNodeId: phys.id });
      expect([s.context, s.levelLabel]).toEqual(["school", "SS 2"]);
      const s2 = await mkSubject(a, "Chemistry", { curriculumNodeId: tree.nodes.find((n) => n.title === "Chemistry")!.id, levelLabel: "Year 12" });
      expect(s2.levelLabel).toBe("Year 12");
    });
    it("rejects bad input: duplicate title, a level node as a subject, unknown node, extra fields, no session", async () => {
      await mkSubject(a, "Biology");
      expect(await code(await call(lib.createSubject, "/s", { method: "POST", cookie: a, json: { title: "  biology " } }))).toBe("conflict");
      const tree = curriculumTreeSchema.parse(await (await call(lib.getCurriculumTemplate, "/x", { cookie: a }, { slug: "nigeria-junior-secondary" })).json());
      expect(await code(await call(lib.createSubject, "/s", { method: "POST", cookie: a, json: { title: "JSS 1", curriculumNodeId: tree.nodes.find((n) => n.kind === "level")!.id } }))).toBe("validation_failed");
      expect(await code(await call(lib.createSubject, "/s", { method: "POST", cookie: a, json: { title: "X", curriculumNodeId: crypto.randomUUID() } }))).toBe("validation_failed");
      expect(await code(await call(lib.createSubject, "/s", { method: "POST", cookie: a, json: { title: "Y", userId: crypto.randomUUID() } }))).toBe("validation_failed");
      expect((await call(lib.listSubjects, "/s")).status).toBe(401);
    });
    it("updates and archives; deleting needs explicit confirmation", async () => {
      const s = await mkSubject(a, "Algebra");
      const up = subjectSchema.parse(await (await call(lib.updateSubject, `/s/${s.id}`, { method: "PATCH", cookie: a, json: { description: "Equations", status: "archived" } }, { id: s.id })).json());
      expect([up.description, up.status]).toEqual(["Equations", "archived"]);
      expect(await code(await call(lib.updateSubject, "/s", { method: "PATCH", cookie: a, json: {} }, { id: s.id }))).toBe("validation_failed");
      expect(await code(await call(lib.deleteSubject, `/s/${s.id}`, { method: "DELETE", cookie: a }, { id: s.id }))).toBe("validation_failed");
      expect((await call(lib.deleteSubject, `/s/${s.id}?confirm=yes`, { method: "DELETE", cookie: a }, { id: s.id })).status).toBe(204);
      expect((await call(lib.getSubject, `/s/${s.id}`, { cookie: a }, { id: s.id })).status).toBe(404);
    });
  });

  describe("cross-user isolation", () => {
    it("another user's subject and material are indistinguishable from unknown ones, on every endpoint", async () => {
      const s = await mkSubject(a, "Private subject");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      const ids = { id: s.id };
      const mid = { id: m.id };
      const statuses = [
        (await call(lib.getSubject, "/", { cookie: b }, ids)).status,
        (await call(lib.updateSubject, "/", { method: "PATCH", cookie: b, json: { title: "hijack" } }, ids)).status,
        (await call(lib.deleteSubject, "/?confirm=yes", { method: "DELETE", cookie: b }, ids)).status,
        (await call(lib.listMaterials, "/", { cookie: b }, ids)).status,
        (await pasted(b, s.id)).status,
        (await call(lib.declareUpload, "/", { method: "POST", cookie: b, json: { filename: "a.txt", contentType: "text/plain", size: 10 } }, ids)).status,
        (await call(lib.getMaterial, "/", { cookie: b }, mid)).status,
        (await call(lib.getMaterialText, "/", { cookie: b }, mid)).status,
        (await call(lib.retryMaterial, "/", { method: "POST", cookie: b }, mid)).status,
        (await call(lib.cancelMaterial, "/", { method: "POST", cookie: b }, mid)).status,
        (await call(lib.uploadContent, "/", { method: "PUT", cookie: b, raw: utf8("x".repeat(30)) }, mid)).status,
        (await call(lib.deleteMaterial, "/", { method: "DELETE", cookie: b }, mid)).status,
      ];
      expect(statuses).toEqual(Array(statuses.length).fill(404));
      const listB = await (await call(lib.listSubjects, "/", { cookie: b })).json();
      expect(listB.subjects).toEqual([]);
      // Nothing of A's changed, and B left nothing behind.
      expect(subjectSchema.parse(await (await call(lib.getSubject, "/", { cookie: a }, ids)).json()).title).toBe("Private subject");
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 1 });
      expect(store.size).toBe(1);
    });
    it("a user may reuse another user's subject title; the database refuses cross-user rows outright", async () => {
      await mkSubject(a, "Chemistry");
      await mkSubject(b, "Chemistry");
      const s = await mkSubject(a, "Mine");
      const bId = (await one("select id from users where email='b@example.com'")).id;
      await expect(h.pool.query("insert into materials (id,user_id,subject_id,kind,title) values (gen_random_uuid(),$1,$2,'pasted_text','x')", [bId, s.id])).rejects.toThrow(/materials_subject_owner_fk/);
    });
    it("rejects state-changing requests without the client header", async () => {
      const res = await call(lib.createSubject, "/s", { method: "POST", cookie: a, json: { title: "x" }, csrf: false });
      expect(res.status).toBe(403);
      const s = await mkSubject(a, "S");
      const intent = uploadIntentSchema.parse(await (await call(lib.declareUpload, "/", { method: "POST", cookie: a, json: { filename: "a.txt", contentType: "text/plain", size: 30 } }, { id: s.id })).json());
      const put = await call(lib.uploadContent, "/", { method: "PUT", cookie: a, raw: utf8("x".repeat(30)), csrf: false }, { id: intent.material.id });
      expect(put.status).toBe(403);
    });
  });

  describe("pasted text through the pipeline", () => {
    it("is queued, then processed into text, sections and chunks that map back to the text", async () => {
      const s = await mkSubject(a, "Biology");
      const res = await pasted(a, s.id, "Cells", `# Cells\n${LOREM}\n\n# Energy\n${LOREM.repeat(3)}`);
      expect(res.status).toBe(201);
      const m = materialSchema.parse(await res.json());
      expect([m.status, m.kind, m.format]).toEqual(["queued", "pasted_text", "text"]);
      expect(queued).toEqual([{ materialId: m.id, userId: aId, pipelineVersion: PIPELINE_VERSION }]);
      expect(await work(aId, m.id)).toBe("done");
      expect((await one("select pipeline_version v from materials where id=$1", [m.id])).v).toBe(PIPELINE_VERSION); // recorded so older extractions can be found later
      const t = materialTextSchema.parse(await (await call(lib.getMaterialText, "/", { cookie: a }, { id: m.id })).json());
      expect(t.material.status).toBe("ready");
      expect(t.sections.map((x) => x.heading)).toEqual(["Cells", "Energy"]);
      const bad = await one("select count(*)::int n from chunks c join material_texts t on t.material_id=c.material_id where substr(t.text, c.char_start+1, c.char_end-c.char_start) <> c.text");
      expect(bad.n).toBe(0);
      expect(subjectSchema.parse(await (await call(lib.getSubject, "/", { cookie: a }, { id: s.id })).json()).materialCount).toBe(1);
    });
    it("re-running replaces earlier output (idempotent) and a finished material is skipped", async () => {
      const s = await mkSubject(a, "Biology");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      expect(await work(aId, m.id)).toBe("done");
      await h.pool.query("update materials set status='processing' where id=$1", [m.id]); // simulate a crash-retry
      expect(await work(aId, m.id)).toBe("done");
      expect(await one("select count(*)::int n from material_texts")).toEqual({ n: 1 });
      expect(await work(aId, m.id)).toBe("skipped");
    });
    it("rejects the same content twice in one subject (but allows it in another)", async () => {
      const s = await mkSubject(a, "One");
      const s2 = await mkSubject(a, "Two");
      expect((await pasted(a, s.id)).status).toBe(201);
      expect(await code(await pasted(a, s.id, "Again"))).toBe("conflict");
      expect((await pasted(a, s2.id)).status).toBe(201);
      expect(store.size).toBe(2); // the rejected one left no stored file
    });
    it("a deleted or cancelled material makes its queued job a harmless no-op", async () => {
      const s = await mkSubject(a, "Biology");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      expect(materialSchema.parse(await (await call(lib.cancelMaterial, "/", { method: "POST", cookie: a }, { id: m.id })).json()).status).toBe("cancelled");
      expect(await work(aId, m.id)).toBe("skipped");
      expect((await call(lib.deleteMaterial, "/", { method: "DELETE", cookie: a }, { id: m.id })).status).toBe(204);
      expect(await work(aId, m.id)).toBe("skipped");
      expect(store.size).toBe(0);
    });
    it("validates input", async () => {
      const s = await mkSubject(a, "Biology");
      expect(await code(await pasted(a, s.id, "t", "short"))).toBe("validation_failed");
      expect(await code(await pasted(a, s.id, "", "x".repeat(50)))).toBe("validation_failed");
      expect(await code(await call(lib.addPastedText, "/", { method: "POST", cookie: a, json: { title: "t", text: "x".repeat(50), subjectId: "other" } }, { id: s.id }))).toBe("validation_failed");
      expect((await call(lib.addPastedText, "/", { method: "POST", cookie: a, json: { title: "t", text: "x".repeat(50) } }, { id: "not-a-uuid" })).status).toBe(404);
    });
  });

  describe("file uploads", () => {
    it("PDF: declare, upload, queue, process; pages are kept; the list says whether a worker is running", async () => {
      const s = await mkSubject(a, "Biology");
      const { put, id } = await upload(a, s.id, "chapter.pdf", "application/pdf", makePdf([`Page one. ${LOREM}`, `Page two. ${LOREM}`]));
      expect(put!.status).toBe(200);
      const m = materialSchema.parse(await put!.json());
      expect([m.status, m.format, m.title]).toEqual(["queued", "pdf", "chapter"]);
      expect(await work(aId, id!)).toBe("done");
      const t = materialTextSchema.parse(await (await call(lib.getMaterialText, "/", { cookie: a }, { id: id! })).json());
      expect([t.material.pageCount, t.sections.map((x) => x.pageStart)]).toEqual([2, [1, 2]]);
      const list = materialListSchema.parse(await (await call(lib.listMaterials, "/", { cookie: a }, { id: s.id })).json());
      expect([list.materials[0].status, list.workerAlive]).toEqual(["ready", false]);
    });
    it("DOCX and PPTX are processed", async () => {
      const s = await mkSubject(a, "Mixed");
      const d = await upload(a, s.id, "notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", await makeDocx([{ heading: 1, text: "Cells" }, { text: LOREM }]));
      const p = await upload(a, s.id, "deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", await makePptx([["Intro", LOREM], ["More", LOREM]]));
      expect(await work(aId, d.id!)).toBe("done");
      expect(await work(aId, p.id!)).toBe("done");
      const rows = (await h.pool.query("select title, page_count from materials order by title")).rows;
      expect(rows).toEqual([{ title: "deck", page_count: 2 }, { title: "notes", page_count: null }]);
    });
    it("refuses a bad declaration before any bytes: unsupported type, wrong declared type, too large", async () => {
      const s = await mkSubject(a, "Biology");
      const bad = (json: object) => call(lib.declareUpload, "/", { method: "POST", cookie: a, json }, { id: s.id });
      expect(await code(await bad({ filename: "x.exe", contentType: "", size: 10 }))).toBe("unsupported_file");
      expect(await code(await bad({ filename: "x.pdf", contentType: "image/png", size: 10 }))).toBe("unsupported_file");
      expect(await code(await bad({ filename: "x.pdf", contentType: "application/pdf", size: limits.maxBytes + 1 }))).toBe("payload_too_large");
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 0 });
    });
    it("refuses a file whose real bytes disagree with its name and leaves nothing behind", async () => {
      const s = await mkSubject(a, "Biology");
      const { put } = await upload(a, s.id, "fake.pdf", "application/pdf", utf8("MZ this is really a program, not a pdf"));
      expect(put!.status).toBe(415);
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 0 });
      expect(store.size).toBe(0);
      expect(queued).toHaveLength(0);
    });
    it("refuses a body longer or shorter than declared, and a second upload to the same material", async () => {
      const s = await mkSubject(a, "Biology");
      const pdf = makePdf([`x ${LOREM}`]);
      expect((await upload(a, s.id, "a.pdf", "application/pdf", pdf, { declaredSize: pdf.byteLength - 5 })).put!.status).toBe(400);
      expect((await upload(a, s.id, "b.pdf", "application/pdf", pdf, { declaredSize: pdf.byteLength + 5 })).put!.status).toBe(400);
      expect(store.size).toBe(0);
      const ok = await upload(a, s.id, "c.pdf", "application/pdf", pdf);
      expect(ok.put!.status).toBe(200);
      const again = await call(lib.uploadContent, "/", { method: "PUT", cookie: a, raw: pdf }, { id: ok.id! });
      expect(again.status).toBe(409);
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 1 }); // the first upload survived the second attempt
    });
    it("refuses the same file twice in one subject", async () => {
      const s = await mkSubject(a, "Biology");
      const pdf = makePdf([`x ${LOREM}`]);
      expect((await upload(a, s.id, "a.pdf", "application/pdf", pdf)).put!.status).toBe(200);
      expect((await upload(a, s.id, "copy.pdf", "application/pdf", pdf)).put!.status).toBe(409);
      expect(store.size).toBe(1);
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 1 });
    });
    it("a scanned PDF fails honestly with a stable code and stage, and can be retried (still failing, with the same reason)", async () => {
      const s = await mkSubject(a, "Biology");
      const { id } = await upload(a, s.id, "scan.pdf", "application/pdf", makeBlankPdf());
      expect(await work(aId, id!)).toBe("failed");
      const m = materialSchema.parse(await (await call(lib.getMaterial, "/", { cookie: a }, { id: id! })).json());
      expect([m.status, m.errorCode, m.stage]).toEqual(["failed", "unsupported_file", "extracting"]);
      expect(m.errorMessage).toMatch(/OCR/);
      expect(await one("select count(*)::int n from chunks")).toEqual({ n: 0 });
      const retried = materialSchema.parse(await (await call(lib.retryMaterial, "/", { method: "POST", cookie: a }, { id: id! })).json());
      expect([retried.status, retried.errorCode]).toEqual(["queued", null]);
      expect(queued).toHaveLength(2);
      expect(await work(aId, id!)).toBe("failed");
      expect(await code(await call(lib.retryMaterial, "/", { method: "POST", cookie: a }, { id: aId }))).toBe("not_found");
    });
    it("a file that is corrupted after upload is caught again by the worker", async () => {
      const s = await mkSubject(a, "Biology");
      const { id } = await upload(a, s.id, "ok.pdf", "application/pdf", makePdf([`x ${LOREM}`]));
      await store.put(`u/${aId}/m/${id}/original`, utf8("MZ replaced after upload"), "application/pdf");
      expect(await work(aId, id!)).toBe("failed");
      expect((await one("select error_code from materials where id=$1", [id])).error_code).toBe("unsupported_file");
    });
    it("a plain-text material whose stored bytes turn out to be a real PDF is refused by the worker's own check", async () => {
      const s = await mkSubject(a, "Biology");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      await store.put(`u/${aId}/m/${m.id}/original`, makePdf([`swapped ${LOREM}`]), "text/plain");
      expect(await work(aId, m.id)).toBe("failed");
      const r = await one("select error_code, error_message from materials where id=$1", [m.id]);
      expect([r.error_code, r.error_message]).toEqual(["unsupported_file", expect.stringMatching(/not plain text/)]);
      expect((await one("select count(*)::int n from chunks")).n).toBe(0);
    });
    it("a body that is longer or shorter than declared is refused even with no Content-Length (chunked)", async () => {
      const s = await mkSubject(a, "Biology");
      const pdf = makePdf([`x ${LOREM}`]);
      const declare = async (size: number, name: string) => uploadIntentSchema.parse(await (await call(lib.declareUpload, "/", { method: "POST", cookie: a, json: { filename: name, contentType: "application/pdf", size } }, { id: s.id })).json()).material.id;
      const longer = await declare(pdf.byteLength - 10, "long.pdf");
      expect((await call(lib.uploadContent, "/", { method: "PUT", cookie: a, raw: pdf, noLength: true }, { id: longer })).status).toBe(413);
      const shorter = await declare(pdf.byteLength + 10, "short.pdf");
      expect((await call(lib.uploadContent, "/", { method: "PUT", cookie: a, raw: pdf, noLength: true }, { id: shorter })).status).toBe(400);
      expect(store.size).toBe(0);
      expect(await one("select count(*)::int n from materials")).toEqual({ n: 0 });
    });
    it("a missing stored original fails clearly", async () => {
      const s = await mkSubject(a, "Biology");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      await store.delete(`u/${aId}/m/${m.id}/original`);
      expect(await work(aId, m.id)).toBe("failed");
      expect((await one("select error_message from materials where id=$1", [m.id])).error_message).toMatch(/missing/);
    });
  });

  describe("library snapshot", () => {
    it("returns only the caller's subjects and materials, in one call", async () => {
      const sa = await mkSubject(a, "A subject");
      const sb = await mkSubject(b, "B subject");
      await pasted(a, sa.id, "A note");
      await pasted(b, sb.id, "B note", `Different text. ${LOREM}`);
      const snap = librarySnapshotSchema.parse(await (await call(lib.getLibrary, "/api/v1/library", { cookie: a })).json());
      expect(snap.subjects.map((s) => s.title)).toEqual(["A subject"]);
      expect(snap.materials.map((m) => m.title)).toEqual(["A note"]);
      expect(snap.materials[0].subjectId).toBe(sa.id);
      expect((await call(lib.getLibrary, "/api/v1/library")).status).toBe(401);
    });
  });

  describe("queue trouble and deletion", () => {
    it("if the queue is unreachable the material is marked failed (never stuck 'queued'), and retry works once it is back", async () => {
      const s = await mkSubject(a, "Biology");
      queueDown = true;
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      expect([m.status, m.stage, m.errorCode]).toEqual(["failed", "queue", "processing_failed"]);
      queueDown = false;
      const r = materialSchema.parse(await (await call(lib.retryMaterial, "/", { method: "POST", cookie: a }, { id: m.id })).json());
      expect(r.status).toBe("queued");
      expect(await work(aId, m.id)).toBe("done");
    });
    it("deleting a subject removes its materials, text, sections, chunks and stored files", async () => {
      const s = await mkSubject(a, "Biology");
      const other = await mkSubject(a, "Keep me");
      const m1 = materialSchema.parse(await (await pasted(a, s.id, "One", `One. ${LOREM}`)).json());
      const up = await upload(a, s.id, "two.pdf", "application/pdf", makePdf([`two ${LOREM}`]));
      const keep = materialSchema.parse(await (await pasted(a, other.id, "Keep", `Keep. ${LOREM}`)).json());
      await work(aId, m1.id);
      await work(aId, up.id!);
      await work(aId, keep.id);
      expect(store.size).toBe(3);
      expect((await call(lib.deleteSubject, "/?confirm=yes", { method: "DELETE", cookie: a }, { id: s.id })).status).toBe(204);
      expect(store.size).toBe(1);
      for (const t of ["materials", "material_texts", "material_sections", "chunks"]) {
        const n = (await one(`select count(*)::int n from ${t} where ${t === "materials" ? "id" : "material_id"} = any($1)`, [[m1.id, up.id]])).n;
        expect(n, t).toBe(0);
      }
      expect((await one("select count(*)::int n from chunks")).n).toBeGreaterThan(0); // the other subject is intact
    });
    it("deleting a user removes everything they own", async () => {
      const s = await mkSubject(a, "Biology");
      const m = materialSchema.parse(await (await pasted(a, s.id)).json());
      await work(aId, m.id);
      await h.pool.query("delete from users where id=$1", [aId]);
      for (const t of ["subjects", "materials", "material_texts", "material_sections", "chunks"]) expect((await one(`select count(*)::int n from ${t}`)).n, t).toBe(0);
    });
    it("a stored file that cannot be removed does not undo the deletion (it is logged for later cleanup)", async () => {
      const s = await mkSubject(a, "Biology");
      await pasted(a, s.id);
      store.delete = async () => { throw new Error("disk error"); };
      expect((await call(lib.deleteSubject, "/?confirm=yes", { method: "DELETE", cookie: a }, { id: s.id })).status).toBe(204);
      expect((await one("select count(*)::int n from materials")).n).toBe(0);
    });
  });
});
