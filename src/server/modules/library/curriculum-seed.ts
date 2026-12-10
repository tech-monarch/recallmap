import { and, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { curriculumNodes, curriculumTemplates, curriculumVersions } from "../../db/schema";
import { SEED_TEMPLATES, type SeedNode, type SeedTemplate } from "./curriculum-seed-data";

/**
 * Operator-only: learners cannot author or change templates. Idempotent: a (template, version) that already exists is
 * left alone, so published versions are never touched (the database also refuses it). A new outline revision is a new
 * version number. Run with `npm run db:seed`.
 */
export async function seedCurriculum(db: Db, templates: SeedTemplate[] = SEED_TEMPLATES): Promise<{ created: string[]; skipped: string[] }> {
  const created: string[] = [];
  const skipped: string[] = [];
  for (const t of templates) {
    await db.transaction(async (tx) => {
      let [tpl] = await tx.select().from(curriculumTemplates).where(eq(curriculumTemplates.slug, t.slug)).limit(1);
      tpl ??= (
        await tx
          .insert(curriculumTemplates)
          .values({ slug: t.slug, title: t.title, description: t.description, audience: t.audience, region: t.region ?? null, sourceNote: t.sourceNote, status: "published" })
          .returning()
      )[0];
      const [existing] = await tx.select().from(curriculumVersions).where(and(eq(curriculumVersions.templateId, tpl.id), eq(curriculumVersions.version, t.version))).limit(1);
      if (existing) {
        skipped.push(`${t.slug}@${t.version}`);
        return;
      }
      const [v] = await tx.insert(curriculumVersions).values({ templateId: tpl.id, version: t.version, status: "draft" }).returning();
      const insertNodes = async (nodes: SeedNode[], parentId: string | null) => {
        for (const [position, n] of nodes.entries()) {
          const [row] = await tx
            .insert(curriculumNodes)
            .values({ versionId: v.id, parentId, kind: n.kind, code: n.code ?? null, title: n.title, description: n.description ?? "", levelLabel: n.levelLabel ?? null, periodLabel: n.periodLabel ?? null, position })
            .returning({ id: curriculumNodes.id });
          if (n.children?.length) await insertNodes(n.children, row.id);
        }
      };
      await insertNodes(t.nodes, null);
      await tx.update(curriculumVersions).set({ status: "published", publishedAt: new Date() }).where(eq(curriculumVersions.id, v.id));
      created.push(`${t.slug}@${t.version}`);
    });
  }
  return { created, skipped };
}
