import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { curriculumNodes, curriculumTemplates, curriculumVersions } from "../../db/schema";
import type { CurriculumNodeDto, CurriculumTemplateDto, CurriculumTreeDto } from "../../../contracts/library";

type TemplateRow = typeof curriculumTemplates.$inferSelect;

function toTemplate(t: TemplateRow, version: number): CurriculumTemplateDto {
  return { id: t.id, slug: t.slug, title: t.title, description: t.description, audience: t.audience as CurriculumTemplateDto["audience"], region: t.region, sourceNote: t.sourceNote, version };
}
const toNode = (n: typeof curriculumNodes.$inferSelect): CurriculumNodeDto => ({
  id: n.id,
  parentId: n.parentId,
  kind: n.kind as CurriculumNodeDto["kind"],
  code: n.code,
  title: n.title,
  description: n.description,
  levelLabel: n.levelLabel,
  periodLabel: n.periodLabel,
  position: n.position,
});

/** Templates are shared, read-only reference data (not user-owned), so these reads take no UserContext. */
export class CurriculumRepository {
  constructor(private readonly db: Db) {}

  private async latestPublished(templateId: string) {
    const [v] = await this.db
      .select()
      .from(curriculumVersions)
      .where(and(eq(curriculumVersions.templateId, templateId), eq(curriculumVersions.status, "published")))
      .orderBy(desc(curriculumVersions.version))
      .limit(1);
    return v ?? null;
  }

  async listTemplates(): Promise<CurriculumTemplateDto[]> {
    const templates = await this.db.select().from(curriculumTemplates).where(eq(curriculumTemplates.status, "published")).orderBy(asc(curriculumTemplates.title));
    const out: CurriculumTemplateDto[] = [];
    for (const t of templates) {
      const v = await this.latestPublished(t.id);
      if (v) out.push(toTemplate(t, v.version));
    }
    return out;
  }

  async getTree(slug: string): Promise<CurriculumTreeDto | null> {
    const [t] = await this.db.select().from(curriculumTemplates).where(and(eq(curriculumTemplates.slug, slug), eq(curriculumTemplates.status, "published"))).limit(1);
    if (!t) return null;
    const v = await this.latestPublished(t.id);
    if (!v) return null;
    const nodes = await this.db.select().from(curriculumNodes).where(eq(curriculumNodes.versionId, v.id)).orderBy(asc(curriculumNodes.position));
    return { template: toTemplate(t, v.version), nodes: nodes.map(toNode) };
  }

  /** A node of a published version, with the labels inherited from its ancestors, for starting a subject from it. */
  async resolveNode(nodeId: string) {
    const [n] = await this.db.select().from(curriculumNodes).where(eq(curriculumNodes.id, nodeId)).limit(1);
    if (!n) return null;
    const [v] = await this.db.select().from(curriculumVersions).where(and(eq(curriculumVersions.id, n.versionId), eq(curriculumVersions.status, "published"))).limit(1);
    if (!v) return null;
    const [t] = await this.db.select().from(curriculumTemplates).where(and(eq(curriculumTemplates.id, v.templateId), eq(curriculumTemplates.status, "published"))).limit(1);
    if (!t) return null;
    let levelLabel = n.levelLabel;
    let periodLabel = n.periodLabel;
    let parentId = n.parentId;
    for (let depth = 0; parentId && depth < 10 && (!levelLabel || !periodLabel); depth++) {
      const [p] = await this.db.select().from(curriculumNodes).where(eq(curriculumNodes.id, parentId)).limit(1);
      if (!p) break;
      levelLabel ??= p.levelLabel ?? (p.kind === "level" ? p.title : null);
      periodLabel ??= p.periodLabel;
      parentId = p.parentId;
    }
    return { node: toNode(n), versionId: v.id, template: toTemplate(t, v.version), levelLabel, periodLabel };
  }
}
