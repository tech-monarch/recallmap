import { z } from "zod";
import type { UserContext } from "../platform/request-context";
import { AppError } from "../platform/errors";
import type { Logger } from "../platform/logger";
import type { CurriculumRepository } from "../modules/library/curriculum-repository";
import type { MaterialsService } from "../modules/library/materials-service";
import type { SubjectsService } from "../modules/library/subjects-service";
import { parseJsonBody, route } from "./route";
import type { AuthHandlers } from "./auth-handlers";
import type { RateLimiter } from "./rate-limiter";

export type LibraryHandlerDeps = {
  authed: AuthHandlers["authed"];
  subjects: SubjectsService;
  materials: MaterialsService;
  curriculum: CurriculumRepository;
  /** Per-user limiter for uploads and job creation (per process: KI-32). */
  limiter: RateLimiter;
  logger: Logger;
};

type RouteParams = { params?: Promise<Record<string, string>> | Record<string, string> };
const bodySchema = z.record(z.string(), z.unknown());
const uuid = z.string().uuid();

export async function idParam(routeCtx: unknown, name: string): Promise<string> {
  const p = ((await (routeCtx as RouteParams | undefined)?.params) ?? {}) as Record<string, string>;
  const parsed = uuid.safeParse(p[name]);
  // A malformed id is indistinguishable from an unknown one.
  if (!parsed.success) throw new AppError("not_found", "Not found.");
  return parsed.data;
}
export const body = (req: Request) => parseJsonBody(req, bodySchema);
export const noContent = () => new Response(null, { status: 204 });
export const created = (data: unknown) => Response.json(data, { status: 201 });

/**
 * Thin HTTP layer for subjects, materials and curriculum. Everything goes through `authed` (origin + client-header check
 * for state changes, identity from the server-side session only). Ids in paths are untrusted: services take a UserContext
 * and the repositories filter by it, so a foreign id behaves exactly like an unknown id (404).
 */
export function createLibraryHandlers(d: LibraryHandlerDeps) {
  const { authed } = d;
  const limit = (ctx: UserContext, what: string) => d.limiter.check(`${what}:${ctx.userId}`);

  return {
    getLibrary: authed((_req, ctx) => d.materials.snapshot(ctx)),
    listSubjects: authed((_req, ctx) => d.subjects.list(ctx)),
    createSubject: authed(async (req, ctx) => created(await d.subjects.create(ctx, await body(req)))),
    getSubject: authed(async (_req, ctx, rc) => d.subjects.get(ctx, await idParam(rc, "id"))),
    updateSubject: authed(async (req, ctx, rc) => d.subjects.update(ctx, await idParam(rc, "id"), await body(req))),
    deleteSubject: authed(async (req, ctx, rc) => {
      await d.subjects.delete(ctx, await idParam(rc, "id"), new URL(req.url).searchParams.get("confirm") === "yes");
      return noContent();
    }),

    listMaterials: authed(async (_req, ctx, rc) => d.materials.list(ctx, await idParam(rc, "id"))),
    addPastedText: authed(async (req, ctx, rc) => {
      limit(ctx, "material-add");
      return created(await d.materials.addPastedText(ctx, await idParam(rc, "id"), await body(req)));
    }),
    declareUpload: authed(async (req, ctx, rc) => {
      limit(ctx, "material-add");
      return created(await d.materials.declareUpload(ctx, await idParam(rc, "id"), await body(req)));
    }),
    uploadContent: authed(async (req, ctx, rc) => {
      limit(ctx, "material-upload");
      const id = await idParam(rc, "id");
      const len = req.headers.get("content-length");
      const n = len === null ? null : Number(len);
      return d.materials.receiveUpload(ctx, id, req.body, n !== null && Number.isInteger(n) ? n : null);
    }),
    getMaterial: authed(async (_req, ctx, rc) => d.materials.get(ctx, await idParam(rc, "id"))),
    getMaterialText: authed(async (_req, ctx, rc) => d.materials.getText(ctx, await idParam(rc, "id"))),
    retryMaterial: authed(async (_req, ctx, rc) => {
      limit(ctx, "material-add");
      return d.materials.retry(ctx, await idParam(rc, "id"));
    }),
    cancelMaterial: authed(async (_req, ctx, rc) => d.materials.cancel(ctx, await idParam(rc, "id"))),
    // Plain DELETE answers 204. With ?concepts=keep|remove the learner has chosen what happens to graph concepts that came only
    // from this material, and the answer is the report (200). Evidence from the material is always erased.
    deleteMaterial: authed(async (req, ctx, rc) => {
      const choice = new URL(req.url).searchParams.get("concepts");
      if (choice !== null && choice !== "keep" && choice !== "remove") throw new AppError("validation_failed", "concepts must be keep or remove.");
      const report = await d.materials.delete(ctx, await idParam(rc, "id"), { removeConcepts: choice === "remove" });
      return choice === null ? noContent() : Response.json(report);
    }),

    listCurriculumTemplates: authed(async () => ({ templates: await d.curriculum.listTemplates() })),
    getCurriculumTemplate: authed(async (_req, _ctx, rc) => {
      const p = ((await (rc as RouteParams | undefined)?.params) ?? {}) as Record<string, string>;
      const slug = z.string().regex(/^[a-z0-9-]{1,80}$/).safeParse(p.slug);
      const tree = slug.success ? await d.curriculum.getTree(slug.data) : null;
      if (!tree) throw new AppError("not_found", "Curriculum template not found.");
      return tree;
    }),
  };
}

export type LibraryHandlers = ReturnType<typeof createLibraryHandlers>;

export function createDisabledLibraryHandlers(logger: Logger): LibraryHandlers {
  const off = route(async () => {
    throw new AppError("not_configured", "The library is not configured on this server.");
  }, { logger });
  return {
    getLibrary: off, listSubjects: off, createSubject: off, getSubject: off, updateSubject: off, deleteSubject: off,
    listMaterials: off, addPastedText: off, declareUpload: off, uploadContent: off, getMaterial: off, getMaterialText: off,
    retryMaterial: off, cancelMaterial: off, deleteMaterial: off, listCurriculumTemplates: off, getCurriculumTemplate: off,
  };
}

