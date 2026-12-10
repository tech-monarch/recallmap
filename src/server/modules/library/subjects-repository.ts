import { and, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { curriculumTemplates, curriculumVersions, materials, subjects } from "../../db/schema";
import type { SubjectContext, SubjectDto } from "../../../contracts/library";
import type { UserContext } from "../../platform/request-context";
import { requireUser } from "../shared";

export type NewSubject = {
  title: string;
  description: string;
  context: SubjectContext;
  levelLabel: string | null;
  periodLabel: string | null;
  curriculumVersionId: string | null;
  curriculumNodeId: string | null;
};
export type SubjectPatch = Partial<Pick<NewSubject, "title" | "description" | "context" | "levelLabel" | "periodLabel">> & { status?: "active" | "archived" };

const base = (db: Db) =>
  db
    .select({
      s: subjects,
      templateTitle: curriculumTemplates.title,
      materialCount: sql<number>`(select count(*)::int from ${materials} where ${materials.subjectId} = ${subjects.id} and ${materials.userId} = ${subjects.userId})`,
    })
    .from(subjects)
    .leftJoin(curriculumVersions, eq(subjects.curriculumVersionId, curriculumVersions.id))
    .leftJoin(curriculumTemplates, eq(curriculumVersions.templateId, curriculumTemplates.id));

type Row = Awaited<ReturnType<ReturnType<typeof base>["limit"]>>[number];
const toDto = (r: Row): SubjectDto => ({
  id: r.s.id,
  title: r.s.title,
  description: r.s.description,
  context: r.s.context as SubjectContext,
  levelLabel: r.s.levelLabel,
  periodLabel: r.s.periodLabel,
  curriculumNodeId: r.s.curriculumNodeId,
  curriculumTemplateTitle: r.templateTitle,
  status: r.s.status as "active" | "archived",
  materialCount: Number(r.materialCount),
  createdAt: r.s.createdAt.toISOString(),
  updatedAt: r.s.updatedAt.toISOString(),
});

export class SubjectsRepository {
  constructor(private readonly db: Db) {}

  async list(ctx: UserContext): Promise<SubjectDto[]> {
    const userId = requireUser(ctx);
    const rows = await base(this.db).where(eq(subjects.userId, userId)).orderBy(desc(subjects.createdAt)).limit(200);
    return rows.map(toDto);
  }

  async get(ctx: UserContext, id: string): Promise<SubjectDto | null> {
    const userId = requireUser(ctx);
    const [r] = await base(this.db).where(and(eq(subjects.userId, userId), eq(subjects.id, id))).limit(1);
    return r ? toDto(r) : null;
  }

  async count(ctx: UserContext): Promise<number> {
    const userId = requireUser(ctx);
    const [r] = await this.db.select({ n: count() }).from(subjects).where(eq(subjects.userId, userId));
    return Number(r?.n ?? 0);
  }

  async create(ctx: UserContext, v: NewSubject): Promise<SubjectDto> {
    const userId = requireUser(ctx);
    const [row] = await this.db.insert(subjects).values({ ...v, userId }).returning({ id: subjects.id });
    return (await this.get(ctx, row.id))!;
  }

  async update(ctx: UserContext, id: string, patch: SubjectPatch): Promise<SubjectDto | null> {
    const userId = requireUser(ctx);
    const rows = await this.db
      .update(subjects)
      .set({ ...patch, updatedAt: sql`now()` })
      .where(and(eq(subjects.userId, userId), eq(subjects.id, id)))
      .returning({ id: subjects.id });
    return rows.length ? this.get(ctx, id) : null;
  }

  /** Deletes the subject and everything under it (materials, text, sections, chunks) in one transaction. Returns the stored-file keys to remove. */
  async delete(ctx: UserContext, id: string): Promise<{ storageKeys: string[] } | null> {
    const userId = requireUser(ctx);
    return this.db.transaction(async (tx) => {
      const [owned] = await tx.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, id))).for("update").limit(1);
      if (!owned) return null;
      const mats = await tx.select({ key: materials.storageKey }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, id)));
      await tx.delete(subjects).where(and(eq(subjects.userId, userId), eq(subjects.id, id)));
      return { storageKeys: mats.map((m) => m.key).filter((k): k is string => Boolean(k)) };
    });
  }
}
