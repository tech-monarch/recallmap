import { createSubjectSchema, updateSubjectSchema, type SubjectDto, type SubjectContext } from "../../../contracts/library";
import { AppError } from "../../platform/errors";
import type { Logger } from "../../platform/logger";
import type { UserContext } from "../../platform/request-context";
import type { ObjectStore } from "../../providers/storage/types";
import { MAX_SUBJECTS_PER_USER } from "../ingestion/limits";
import type { CurriculumRepository } from "./curriculum-repository";
import type { SubjectsRepository } from "./subjects-repository";

const AUDIENCE_TO_CONTEXT: Record<string, SubjectContext> = { school: "school", tertiary: "tertiary", general: "independent" };
const STARTABLE_KINDS = new Set(["subject", "course", "module"]);

export class SubjectsService {
  constructor(
    private readonly repo: SubjectsRepository,
    private readonly curriculum: CurriculumRepository,
    private readonly store: ObjectStore,
    private readonly logger: Logger,
  ) {}

  async list(ctx: UserContext): Promise<{ subjects: SubjectDto[] }> {
    return { subjects: await this.repo.list(ctx) };
  }

  async get(ctx: UserContext, id: string): Promise<SubjectDto> {
    const s = await this.repo.get(ctx, id);
    if (!s) throw new AppError("not_found", "Subject not found.");
    return s;
  }

  async create(ctx: UserContext, input: unknown): Promise<SubjectDto> {
    const v = createSubjectSchema.parse(input);
    if ((await this.repo.count(ctx)) >= MAX_SUBJECTS_PER_USER) throw new AppError("conflict", `You can have up to ${MAX_SUBJECTS_PER_USER} subjects. Delete one to add another.`);
    let { context, levelLabel, periodLabel } = v;
    let curriculumVersionId: string | null = null;
    if (v.curriculumNodeId) {
      const r = await this.curriculum.resolveNode(v.curriculumNodeId);
      if (!r || !STARTABLE_KINDS.has(r.node.kind)) throw new AppError("validation_failed", "Choose a subject, course or module from the curriculum list.");
      curriculumVersionId = r.versionId;
      context ??= AUDIENCE_TO_CONTEXT[r.template.audience];
      levelLabel ??= r.levelLabel;
      periodLabel ??= r.periodLabel;
    }
    return this.repo.create(ctx, {
      title: v.title,
      description: v.description,
      context: context ?? "independent",
      levelLabel: levelLabel ?? null,
      periodLabel: periodLabel ?? null,
      curriculumVersionId,
      curriculumNodeId: v.curriculumNodeId,
    });
  }

  async update(ctx: UserContext, id: string, input: unknown): Promise<SubjectDto> {
    const patch = updateSubjectSchema.parse(input);
    const s = await this.repo.update(ctx, id, patch);
    if (!s) throw new AppError("not_found", "Subject not found.");
    return s;
  }

  /** Requires an explicit confirmation. Rows go in one transaction; stored files are removed afterwards (best effort, logged). */
  async delete(ctx: UserContext, id: string, confirmed: boolean): Promise<void> {
    if (!confirmed) throw new AppError("validation_failed", "Confirm the deletion to continue.");
    const r = await this.repo.delete(ctx, id);
    if (!r) throw new AppError("not_found", "Subject not found.");
    await removeObjects(this.store, r.storageKeys, this.logger);
  }
}

export async function removeObjects(store: ObjectStore, keys: string[], logger: Logger): Promise<void> {
  for (const key of keys) {
    try {
      await store.delete(key);
    } catch (err) {
      // The learner's rows are already gone. An orphaned file is reconciled later (DEFERRED_ENGINEERING).
      logger.warn("stored file could not be removed", { err });
    }
  }
}
