import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { graphEvidence, materials } from "../../db/schema";
import { looksLikeExample, overlap, splitSentences, stems } from "./text";
import type { Passage } from "./types";

const MAX_QUOTE_CHARS = 500;

type Hit = { id: string; materialId: string; materialTitle: string; sectionHeading: string | null; page: number | null; text: string; charStart: number; rank: number };

/**
 * Finds passages in the learner's OWN processed materials. Every query filters by user_id and subject_id; there is no
 * unscoped read. Retrieval is lexical (Postgres full-text search): no embeddings exist yet (gated, DR-18).
 */
export class CompanionRetrieval {
  constructor(private readonly db: Db) {}

  /** Chunks matching any of the terms, best first. `terms` must come from searchTerms() (letters and digits only). */
  async search(userId: string, subjectId: string, terms: string[], o: { materialId?: string; limit: number }): Promise<Hit[]> {
    const safe = terms.filter((t) => /^[a-z0-9]{2,30}$/.test(t));
    if (!safe.length) return [];
    const query = safe.join(" | ");
    const rows = await this.db.execute(sql`
      select c.id, c.material_id as "materialId", m.title as "materialTitle", s.heading as "sectionHeading", c.page, c.text, c.char_start as "charStart",
             ts_rank_cd(to_tsvector('english', c.text), q.query) as rank
      from chunks c
      join materials m on m.id = c.material_id and m.user_id = c.user_id
      join material_sections s on s.id = c.section_id and s.user_id = c.user_id
      cross join (select to_tsquery('english', ${query}) as query) q
      where c.user_id = ${userId} and c.subject_id = ${subjectId} and m.status = 'ready'
        and to_tsvector('english', c.text) @@ q.query
        ${o.materialId ? sql`and c.material_id = ${o.materialId}` : sql``}
      order by rank desc, c.ordinal asc
      limit ${o.limit}
    `);
    return (rows.rows as Array<Omit<Hit, "rank"> & { rank: number | string }>).map((r) => ({ ...r, rank: Number(r.rank) }));
  }

  /**
   * Turns chunk hits into short passages. Each candidate is a sentence plus the one after it; the best window by term overlap wins
   * (with a bonus for example wording when the learner asked for an example). Never longer than 500 characters, always an exact slice.
   */
  toPassages(hits: Hit[], terms: string[], max: number, o: { preferExamples?: boolean } = {}): Passage[] {
    const termStems = stems(terms);
    // A passage must match enough of the question to be about it. One common word ("work") must not make an unrelated sentence a source:
    // short questions need every term, longer ones at least 60%. An honest "not found" beats a misleading citation.
    const n = termStems.length;
    const needed = n <= 2 ? n : Math.ceil(n * 0.6);
    const out: Passage[] = [];
    for (const h of hits) {
      const sentences = splitSentences(h.text);
      let best: { i: number; j: number; topical: number; score: number } | null = null;
      for (let i = 0; i < sentences.length; i++) {
        for (const j of [i, i + 1]) {
          if (j >= sentences.length || (j > i && h.text.slice(sentences[i].end, sentences[j].start).trim() !== "")) continue;
          const text = h.text.slice(sentences[i].start, sentences[j].end);
          if (text.length > MAX_QUOTE_CHARS && j > i) continue;
          const topical = overlap(text, termStems);
          if (topical < needed) continue;
          const score = topical + (o.preferExamples && looksLikeExample(text) ? 2 : 0) - (j > i ? 0.01 : 0);
          if (!best || score > best.score) best = { i, j, topical, score };
        }
      }
      if (!best) continue;
      const start = sentences[best.i].start;
      let end = sentences[best.j].end;
      if (end - start > MAX_QUOTE_CHARS) {
        // A single long sentence: cut at the last space inside the limit. The result is still an exact slice of the text.
        const cut = h.text.lastIndexOf(" ", start + MAX_QUOTE_CHARS);
        end = cut > start + 100 ? cut : start + MAX_QUOTE_CHARS;
      }
      const quote = h.text.slice(start, end).trimEnd();
      if (quote.length < 8) continue;
      const absStart = start + h.charStart;
      const absEnd = absStart + quote.length;
      if (out.some((p) => p.materialId === h.materialId && absStart < p.charEnd && absEnd > p.charStart)) continue;
      out.push({ label: 0, chunkId: h.id, materialId: h.materialId, materialTitle: h.materialTitle, sectionHeading: h.sectionHeading, page: h.page, quote, charStart: absStart, charEnd: absEnd, score: best.score * 10 + h.rank, conceptIds: [] });
      if (out.length >= max) break;
    }
    return out;
  }

  /**
   * Verified evidence the graph already holds for confirmed concepts. Re-checked against the current text here, so a quote that no
   * longer exists is never offered. Only evidence of the given (confirmed) concepts is read.
   */
  async conceptEvidence(userId: string, subjectId: string, conceptIds: string[], perConcept: number): Promise<Passage[]> {
    if (!conceptIds.length) return [];
    const rows = await this.db
      .select({
        id: graphEvidence.id, conceptId: graphEvidence.conceptId, materialId: graphEvidence.materialId, chunkId: graphEvidence.chunkId, title: graphEvidence.materialTitle,
        heading: graphEvidence.sectionHeading, page: graphEvidence.page, quote: graphEvidence.quote, start: graphEvidence.charStart, end: graphEvidence.charEnd,
      })
      .from(graphEvidence)
      .innerJoin(materials, and(eq(materials.id, graphEvidence.materialId), eq(materials.userId, graphEvidence.userId)))
      .where(and(eq(graphEvidence.userId, userId), eq(graphEvidence.subjectId, subjectId), inArray(graphEvidence.conceptId, conceptIds), eq(graphEvidence.state, "verified"), eq(materials.status, "ready")))
      .orderBy(graphEvidence.createdAt);
    const taken = new Map<string, number>();
    const candidates = rows.filter((r) => {
      if (!r.conceptId || !r.materialId || !r.quote || r.start === null || r.end === null) return false;
      const n = taken.get(r.conceptId) ?? 0;
      if (n >= perConcept) return false;
      taken.set(r.conceptId, n + 1);
      return true;
    });
    const ok = await this.quotesExist(userId, candidates.map((r) => ({ materialId: r.materialId!, quote: r.quote! })));
    const out: Passage[] = [];
    candidates.forEach((r, i) => {
      if (!ok[i]) return;
      const dup = out.find((p) => p.materialId === r.materialId && p.charStart === r.start && p.charEnd === r.end);
      if (dup) {
        if (r.conceptId && !dup.conceptIds.includes(r.conceptId)) dup.conceptIds.push(r.conceptId);
        return;
      }
      out.push({ label: 0, chunkId: r.chunkId, materialId: r.materialId!, materialTitle: r.title, sectionHeading: r.heading, page: r.page, quote: r.quote!, charStart: r.start!, charEnd: r.end!, score: 100, conceptIds: [r.conceptId!] });
    });
    return out;
  }

  /** For each item: is the quote still in that material's text? One query, comparison done in the database. Foreign materials never match. */
  async quotesExist(userId: string, items: Array<{ materialId: string; quote: string }>): Promise<boolean[]> {
    if (!items.length) return [];
    const payload = JSON.stringify(items.map((it, idx) => ({ idx, mid: it.materialId, q: it.quote })));
    const rows = await this.db.execute(sql`
      select i.idx, strpos(mt.text, i.q) > 0 as ok
      from jsonb_to_recordset(${payload}::jsonb) as i(idx int, mid uuid, q text)
      join material_texts mt on mt.material_id = i.mid and mt.user_id = ${userId}
    `);
    const ok = new Array<boolean>(items.length).fill(false);
    for (const r of rows.rows as Array<{ idx: number; ok: boolean }>) ok[Number(r.idx)] = r.ok === true;
    return ok;
  }

  /** The learner's materials in a subject that can be searched. */
  async readyMaterialCount(userId: string, subjectId: string): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId), eq(materials.status, "ready")));
    return r?.n ?? 0;
  }

  async ownsMaterial(userId: string, subjectId: string, materialId: string): Promise<boolean> {
    const [r] = await this.db.select({ id: materials.id }).from(materials).where(and(eq(materials.userId, userId), eq(materials.subjectId, subjectId), eq(materials.id, materialId))).limit(1);
    return Boolean(r);
  }
}
