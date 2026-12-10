import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbHandle } from "../../../src/server/db/client";
import { assessmentEvidenceSchema } from "../../../src/contracts/learning/evidence";
import { attemptSchema, composeResponse, coverageSchema, generateQuestionsResponse, questionDetailSchema, questionListSchema, assessmentListSchema } from "../../../src/contracts/assessment";
import { AssessmentRepository } from "../../../src/server/modules/assessment/repository";
import { buildB6, type B6Stack } from "../assessment/b6-stack";
import { hasDb, resetAndMigrate } from "./helpers";

/**
 * B6 database tests. This file is organised in sections (the registry gives B6 exactly one DB test file):
 *   1. database guarantees: constraints and the three triggers (raw SQL, no application code)
 *   2.. the engine (added with the services)
 */
describe.skipIf(!hasDb)("B6 database guarantees (real PostgreSQL, raw SQL)", () => {
  let h: DbHandle;
  beforeAll(async () => { h = await resetAndMigrate(); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => { await h.pool.query("truncate users cascade"); });

  const q = (sql: string, p: unknown[] = []) => h.pool.query(sql, p);
  const one = async (sql: string, p: unknown[] = []) => (await q(sql, p)).rows[0];
  const rejects = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);

  /** A full chain by SQL: user, subject, question, version, source, assessment, item, attempt, answer, evidence. */
  async function chain(email = "a@example.com") {
    const u = (await one("insert into users (email) values ($1) returning id", [email])).id as string;
    const s = (await one("insert into subjects (user_id, title) values ($1,'S') returning id", [u])).id as string;
    const c = "11111111-1111-4111-8111-111111111111";
    const question = (await one(`insert into assessment_questions (user_id, subject_id, concept_id, concept_name, origin, generator_version, dedupe_key) values ($1,$2,$3,'Atomicity','rule_based','rule-1','k1') returning id`, [u, s, c])).id as string;
    const version = (await one(`insert into assessment_question_versions (user_id, subject_id, question_id, version_no, format, difficulty, prompt, options, answer_key, validation) values ($1,$2,$3,1,'true_false','easy','True or false: something about atomicity',null,'{"value":true}','["shape"]') returning id`, [u, s, question])).id as string;
    const material = "22222222-2222-4222-8222-222222222222";
    const source = (await one(`insert into assessment_question_sources (user_id, subject_id, version_id, role, material_id, material_title, quote, char_start, char_end, state) values ($1,$2,$3,'stem',$4,'Notes','Atomicity is the guarantee.',0,27,'verified') returning id`, [u, s, version, material])).id as string;
    const assessment = (await one(`insert into assessments (user_id, subject_id, kind, title, size, concepts) values ($1,$2,'check','Check',1,'[]') returning id`, [u, s])).id as string;
    await q(`insert into assessment_items (assessment_id, user_id, subject_id, position, question_id, question_version_id, concept_id) values ($1,$2,$3,1,$4,$5,$6)`, [assessment, u, s, question, version, c]);
    const attempt = (await one(`insert into assessment_attempts (user_id, subject_id, assessment_id, attempt_no, seed) values ($1,$2,$3,1,7) returning id`, [u, s, assessment])).id as string;
    const answer = (await one(`insert into assessment_answers (user_id, subject_id, attempt_id, position, question_id, question_version_id, status, observation, score, grading_method, response) values ($1,$2,$3,1,$4,$5,'graded','correct',1,'deterministic','{"kind":"boolean","value":true}') returning id`, [u, s, attempt, question, version])).id as string;
    const evidence = (await one(`insert into assessment_evidence (user_id, subject_id, concept_id, concept_name, attempt_id, assessment_id, answer_id, question_id, question_version_id, observation, score, format, grading_method, grading_confidence, difficulty, presentation_number, context, response, origin, source_grounded, generator_version) values ($1,$2,$3,'Atomicity',$4,$5,$6,$7,$8,'correct',1,'true_false','deterministic',1,'easy',1,'check','{"kind":"boolean","value":true}','rule_based',true,'rule-1') returning id`, [u, s, c, attempt, assessment, answer, question, version])).id as string;
    return { u, s, c, question, version, source, assessment, attempt, answer, evidence, material };
  }

  describe("trigger: assessment_question_versions_immutable", () => {
    it("refuses any change to live content, format, difficulty, validation or identity", async () => {
      const x = await chain();
      await rejects(q("update assessment_question_versions set prompt='changed' where id=$1", [x.version]), /live question version cannot change/);
      await rejects(q(`update assessment_question_versions set answer_key='{"value":false}' where id=$1`, [x.version]), /live question version cannot change/);
      await rejects(q("update assessment_question_versions set explanation='x' where id=$1", [x.version]), /live question version cannot change/);
      await rejects(q("update assessment_question_versions set difficulty='hard' where id=$1", [x.version]), /immutable/);
      await rejects(q("update assessment_question_versions set format='short_answer' where id=$1", [x.version]), /immutable/);
      await rejects(q(`update assessment_question_versions set validation='[]' where id=$1`, [x.version]), /immutable/);
      await rejects(q("update assessment_question_versions set version_no=2 where id=$1", [x.version]), /immutable/);
      expect((await one("select prompt from assessment_question_versions where id=$1", [x.version])).prompt).toMatch(/^True or false/);
    });
    it("allows exactly live -> scrubbed with the content cleared, and then nothing else", async () => {
      const x = await chain();
      // The check constraint refuses a 'scrubbed' state that still holds content.
      await rejects(q("update assessment_question_versions set content_state='scrubbed' where id=$1", [x.version]), /scrubbed_chk/);
      await q(`update assessment_question_versions set content_state='scrubbed', prompt='', options=null, answer_key='{}'::jsonb, explanation=null where id=$1`, [x.version]);
      expect(await one("select content_state, prompt from assessment_question_versions where id=$1", [x.version])).toEqual({ content_state: "scrubbed", prompt: "" });
      await rejects(q("update assessment_question_versions set content_state='live' where id=$1", [x.version]), /scrubbed/);
      await rejects(q("update assessment_question_versions set prompt='back again' where id=$1", [x.version]), /scrubbed|cannot change/);
    });
  });

  describe("trigger: assessment_evidence_immutable", () => {
    it("refuses a change to any fact of an evidence row", async () => {
      const x = await chain();
      for (const set of ["observation='incorrect', score=0", "score=0.5", "concept_id=gen_random_uuid()", "response='{\"kind\":\"boolean\",\"value\":false}'", "presentation_number=2", "observed_at=now() + interval '1 day'", "context='practice'", "difficulty='hard'"]) {
        await rejects(q(`update assessment_evidence set ${set} where id=$1`, [x.evidence]), /immutable|_chk/);
      }
      expect((await one("select observation, score::float as score from assessment_evidence where id=$1", [x.evidence]))).toEqual({ observation: "correct", score: 1 });
    });
    it("allows an exclusion to be set once, and never changed or cleared", async () => {
      const x = await chain();
      await q("update assessment_evidence set excluded_reason='question_flagged', excluded_at=now() where id=$1", [x.evidence]);
      expect((await one("select excluded_reason from assessment_evidence where id=$1", [x.evidence])).excluded_reason).toBe("question_flagged");
      await rejects(q("update assessment_evidence set excluded_reason=null, excluded_at=null where id=$1", [x.evidence]), /cannot be changed or cleared/);
      await rejects(q("update assessment_evidence set excluded_reason='question_invalid' where id=$1", [x.evidence]), /cannot be changed or cleared/);
      await rejects(q("update assessment_evidence set excluded_at=now() + interval '1 hour' where id=$1", [x.evidence]), /cannot be changed or cleared/);
    });
    it("refuses a half exclusion (reason without time) at the check constraint", async () => {
      const x = await chain();
      await rejects(q("update assessment_evidence set excluded_reason='question_flagged' where id=$1", [x.evidence]), /exclusion_pair_chk/);
    });
  });

  describe("trigger: assessment_evidence_no_direct_delete", () => {
    it("refuses a direct delete, but deleting the subject removes everything (cascade), and so does deleting the account", async () => {
      const x = await chain();
      await rejects(q("delete from assessment_evidence where id=$1", [x.evidence]), /cannot be deleted directly/);
      expect((await one("select count(*)::int n from assessment_evidence")).n).toBe(1);
      await q("delete from subjects where id=$1", [x.s]);
      for (const t of ["assessment_questions", "assessment_question_versions", "assessment_question_sources", "assessments", "assessment_items", "assessment_attempts", "assessment_answers", "assessment_evidence"]) {
        expect((await one(`select count(*)::int n from ${t}`)).n, t).toBe(0);
      }
      const y = await chain("b@example.com");
      await q("delete from users where id=$1", [y.u]);
      expect((await one("select count(*)::int n from assessment_evidence")).n).toBe(0);
    });
  });

  describe("constraints that carry the product rules", () => {
    it("evidence from an ungrounded question cannot exist (PD-3), and observation must agree with score", async () => {
      const x = await chain();
      // a second answer is needed because answer_id is unique: use a new answer row
      const a2 = (await one(`insert into assessment_answers (user_id, subject_id, attempt_id, position, question_id, question_version_id) values ($1,$2,$3,2,$4,$5) returning id`, [x.u, x.s, x.attempt, x.question, x.version])).id;
      const ins2 = (obs: string, score: string, grounded: string, method = "deterministic", conf = "1") => q(`insert into assessment_evidence (user_id, subject_id, concept_id, concept_name, attempt_id, assessment_id, answer_id, question_id, question_version_id, observation, score, format, grading_method, grading_confidence, difficulty, presentation_number, context, response, origin, source_grounded, generator_version) values ($1,$2,$3,'A',$4,$5,$6,$7,$8,$9,${score},'true_false',$10,${conf},'easy',1,'check','{"kind":"boolean","value":true}','rule_based',${grounded},'rule-1')`, [x.u, x.s, x.c, x.attempt, x.assessment, a2, x.question, x.version, obs, method]);
      await rejects(ins2("correct", "1", "false"), /grounded_chk/);
      await rejects(ins2("correct", "0.5", "true"), /score_chk/);
      await rejects(ins2("partial", "1", "true"), /score_chk/);
      await rejects(ins2("incorrect", "0", "true", "deterministic", "0.9"), /confidence_chk/);
      await ins2("partial", "0.5", "true");
    });
    it("one evidence row per answer, and one open attempt per assessment", async () => {
      const x = await chain();
      await rejects(q(`insert into assessment_evidence (user_id, subject_id, concept_id, concept_name, attempt_id, assessment_id, answer_id, question_id, question_version_id, observation, score, format, grading_method, grading_confidence, difficulty, presentation_number, context, response, origin, source_grounded, generator_version) select user_id, subject_id, concept_id, concept_name, attempt_id, assessment_id, answer_id, question_id, question_version_id, observation, score, format, grading_method, grading_confidence, difficulty, presentation_number, context, response, origin, source_grounded, generator_version from assessment_evidence where id=$1`, [x.evidence]), /answer_uq/);
      await rejects(q(`insert into assessment_attempts (user_id, subject_id, assessment_id, attempt_no, seed) values ($1,$2,$3,2,1)`, [x.u, x.s, x.assessment]), /open_uq/);
    });
    it("a graded answer needs observation, score and method that agree; a graded attempt needs a summary", async () => {
      const x = await chain();
      await rejects(q("update assessment_answers set score=0.5 where id=$1", [x.answer]), /graded_chk/);
      await rejects(q("update assessment_attempts set status='graded' where id=$1", [x.attempt]), /graded_chk/);
    });
    it("an erased source cannot keep a quote, and a verified source must have one", async () => {
      const x = await chain();
      await rejects(q("update assessment_question_sources set state='source_removed' where id=$1", [x.source]), /removed_chk/);
      await q("update assessment_question_sources set state='source_removed', quote=null, char_start=null, char_end=null, material_id=null, chunk_id=null, section_heading=null where id=$1", [x.source]);
      await rejects(q("update assessment_question_sources set state='verified' where id=$1", [x.source]), /verified_chk/);
    });
    it("a question is retired if and only if it has a retired reason; dedupe keys are unique per learner and subject", async () => {
      const x = await chain();
      await rejects(q("update assessment_questions set status='retired' where id=$1", [x.question]), /retired_chk/);
      await rejects(q("update assessment_questions set retired_reason='quality_flag' where id=$1", [x.question]), /retired_chk/);
      await rejects(q(`insert into assessment_questions (user_id, subject_id, concept_id, concept_name, origin, generator_version, dedupe_key) values ($1,$2,gen_random_uuid(),'X','rule_based','rule-1','k1')`, [x.u, x.s]), /dedupe_uq/);
    });
    it("a row cannot point at another learner's parent (composite owner keys)", async () => {
      const a = await chain();
      const b = await chain("b@example.com");
      await rejects(q(`insert into assessment_items (assessment_id, user_id, subject_id, position, question_id, question_version_id, concept_id) values ($1,$2,$3,2,$4,$5,gen_random_uuid())`, [a.assessment, b.u, b.s, b.question, b.version]), /_fk/);
      await rejects(q(`insert into assessment_attempts (user_id, subject_id, assessment_id, attempt_no, seed, status) values ($1,$2,$3,9,1,'abandoned')`, [b.u, b.s, a.assessment]), /_fk/);
    });
  });
});

describe.skipIf(!hasDb)("B6 engine: generation, composition, answering, grading and evidence (real PostgreSQL, real runtime)", () => {
  let h: DbHandle;
  let b: B6Stack;
  beforeAll(async () => { h = await resetAndMigrate(); b = await buildB6(h); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => { await h.pool.query("truncate users cascade"); });
  const q = (sql: string, p: unknown[] = []) => h.pool.query(sql, p);
  const count = async (t: string, where = "true") => (await q(`select count(*)::int n from ${t} where ${where}`)).rows[0].n as number;

  async function composed(learner: Awaited<ReturnType<B6Stack["learnerWithConfirmedSample"]>>, body: object = {}) {
    const A = b.api(learner.cookie);
    const res = await A.compose(learner.subjectId, { kind: "check", conceptIds: learner.conceptIds.slice(0, 4), size: 8, ...body });
    expect(res.status).toBe(201);
    return composeResponse.parse(await res.json());
  }

  describe("question generation", () => {
    it("builds validated, grounded questions for every confirmed concept of the sample, and states honestly how they were made", async () => {
      const a = await b.learnerWithConfirmedSample("g-a", "a@example.com");
      const res = await b.api(a.cookie).generate(a.subjectId, {});
      expect(res.status).toBe(200);
      const r = generateQuestionsResponse.parse(await res.json());
      expect(r.generator).toMatchObject({ kind: "rule_based", isAi: false });
      expect(r.generator.description).toMatch(/not written by AI/);
      expect(r.validated).toBeGreaterThanOrEqual(a.conceptIds.length * 2);
      expect(r.rejected).toBe(0);
      expect(r.concepts).toHaveLength(a.conceptIds.length);
      expect(await count("assessment_questions", `user_id='${a.id}' and status='validated' and origin='rule_based' and generator_version='rule-1'`)).toBe(r.validated);
      // every stored question has a verified source whose quote is really in the learner's material, and recorded checks
      const bad = await q(`select v.id from assessment_question_versions v where v.user_id=$1 and not exists (select 1 from assessment_question_sources s join material_texts mt on mt.material_id=s.material_id where s.version_id=v.id and s.state='verified' and strpos(mt.text, s.quote) > 0)`, [a.id]);
      expect(bad.rows).toEqual([]);
      expect((await q(`select jsonb_array_length(validation) n from assessment_question_versions where user_id=$1 limit 1`, [a.id])).rows[0].n).toBe(8);
    });
    it("is idempotent: a repeat creates nothing new and reports the existing questions, not rejections", async () => {
      const a = await b.learnerWithConfirmedSample("g-b", "b@example.com");
      const first = generateQuestionsResponse.parse(await (await b.api(a.cookie).generate(a.subjectId)).json());
      const before = await count("assessment_questions");
      const again = generateQuestionsResponse.parse(await (await b.api(a.cookie).generate(a.subjectId)).json());
      expect(again).toMatchObject({ validated: 0, rejected: 0, existing: first.validated });
      expect(await count("assessment_questions")).toBe(before);
    });
    it("concurrent generation does not create duplicates (advisory lock and dedupe key)", async () => {
      const a = await b.learnerWithConfirmedSample("g-c", "c@example.com");
      const rs = await Promise.all([1, 2, 3].map(() => b.api(a.cookie).generate(a.subjectId, { conceptIds: a.conceptIds.slice(0, 6) })));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
      const dupes = await q(`select dedupe_key from assessment_questions group by 1 having count(*) > 1`);
      expect(dupes.rows).toEqual([]);
      const total = (await Promise.all(rs.map(async (r) => generateQuestionsResponse.parse(await r.json()).validated))).reduce((x, y) => x + y, 0);
      expect(total).toBe(await count("assessment_questions"));
    });
    it("only confirmed concepts: a proposed or unknown concept is reported per concept and creates nothing", async () => {
      const a = await b.learnerWithConfirmedSample("g-d", "d@example.com");
      const one = a.conceptIds[0];
      await q("update concepts set review_status='proposed' where id=$1", [one]);
      const r = generateQuestionsResponse.parse(await (await b.api(a.cookie).generate(a.subjectId, { conceptIds: [one, "00000000-0000-4000-8000-0000000000aa"] })).json());
      expect(r.validated).toBe(0);
      expect(r.concepts.map((c) => c.reasons)).toEqual([["concept_not_confirmed"], ["concept_not_confirmed"]]);
      expect(await count("assessment_questions")).toBe(0);
    });
    it("a concept whose material has no usable sentence is reported, not an error, and others still succeed", async () => {
      const a = await b.learnerWithConfirmedSample("g-e", "e@example.com");
      await q(`update graph_evidence set quote='Too short.' where concept_id=$1`, [a.conceptIds[0]]);
      const r = generateQuestionsResponse.parse(await (await b.api(a.cookie).generate(a.subjectId, {})).json());
      expect(r.concepts.find((c) => c.conceptId === a.conceptIds[0])).toMatchObject({ validated: 0, reasons: ["no_usable_passage"] });
      expect(r.validated).toBeGreaterThan(10);
    });
    it("rejects an unknown field, a bad perConcept, and another learner's subject", async () => {
      const a = await b.learnerWithConfirmedSample("g-f", "f@example.com");
      const other = await b.s.signIn("g-f2", "f2@example.com");
      expect((await b.api(a.cookie).generate(a.subjectId, { surprise: 1 })).status).toBe(400);
      expect((await b.api(a.cookie).generate(a.subjectId, { perConcept: 99 })).status).toBe(400);
      expect((await b.api(other.cookie).generate(a.subjectId, {})).status).toBe(404);
      expect(await count("assessment_questions")).toBe(0);
    });
    it("lists, filters and pages the bank; the detail shows the verified source and never an answer key", async () => {
      const a = await b.learnerWithConfirmedSample("g-g", "g@example.com");
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: a.conceptIds.slice(0, 3) });
      const all = questionListSchema.parse(await (await b.api(a.cookie).questions(a.subjectId, "?limit=4")).json());
      expect(all.items).toHaveLength(4);
      expect(all.nextCursor).toBeTruthy();
      const next = questionListSchema.parse(await (await b.api(a.cookie).questions(a.subjectId, `?limit=50&cursor=${all.nextCursor}`)).json());
      expect(new Set([...all.items, ...next.items].map((i) => i.id)).size).toBe(all.items.length + next.items.length);
      const one = questionListSchema.parse(await (await b.api(a.cookie).questions(a.subjectId, `?conceptId=${a.conceptIds[0]}`)).json());
      expect(one.items.every((i) => i.conceptId === a.conceptIds[0])).toBe(true);
      const d = questionDetailSchema.parse(await (await b.api(a.cookie).question(one.items[0].id)).json());
      expect(d.sourceDetail).toMatchObject({ state: "verified" });
      expect(d.sourceDetail!.quote).toBeTruthy();
      expect(d.sourceDetail!.href).toMatch(/^\/dashboard\/sessions\?material=/);
      expect(JSON.stringify(d)).not.toMatch(/answerKey|optionKey|accepted|isCorrect/);
      expect((await b.api(a.cookie).questions(a.subjectId, "?limit=999")).status).toBe(400);
    });
    it("reports coverage per concept without ever calling an unassessed concept a weakness", async () => {
      const a = await b.learnerWithConfirmedSample("g-h", "h@example.com");
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: a.conceptIds.slice(0, 2) });
      const c = coverageSchema.parse(await (await b.api(a.cookie).coverage(a.subjectId)).json());
      expect(c.concepts).toHaveLength(a.conceptIds.length);
      expect(c.generator.isAi).toBe(false);
      expect(c.readyMaterials).toBeGreaterThan(0);
      const withQ = c.concepts.filter((x) => x.validated.total > 0);
      expect(withQ).toHaveLength(2);
      expect(c.concepts.every((x) => x.answers === 0 && x.sittings === 0)).toBe(true);
      expect(JSON.stringify(c)).not.toMatch(/weak|gap|struggl/i);
    });
  });

  describe("composition", () => {
    it("generates what is missing, then selects round robin across the concepts, never more than asked", async () => {
      const a = await b.learnerWithConfirmedSample("c-a", "ca@example.com");
      const r = await composed(a, { conceptIds: a.conceptIds.slice(0, 4), size: 8 });
      expect(r.generated).toBeGreaterThan(0);
      expect(r.attempt.items).toHaveLength(8);
      expect(r.assessment).toMatchObject({ kind: "check", size: 8, origin: { type: "learner", id: null } });
      expect(r.attempt).toMatchObject({ status: "in_progress", attemptNo: 1, results: null });
      const perConcept = new Map<string, number>();
      for (const it of r.attempt.items!) perConcept.set(it.concept.id, (perConcept.get(it.concept.id) ?? 0) + 1);
      expect([...perConcept.values()].every((n) => n === 2)).toBe(true); // 4 concepts, 8 questions, round robin
      const positions = r.attempt.items!.map((i) => i.concept.id);
      expect(positions.some((c, i) => i > 0 && c === positions[i - 1])).toBe(false); // separated where possible
      expect(r.assessment.concepts).toHaveLength(4);
    });
    it("serves no answer key, no feedback and no quote while the attempt is in progress (checked on the RAW response: a parsed schema would hide extra fields)", async () => {
      const a = await b.learnerWithConfirmedSample("c-b", "cb@example.com");
      const A = b.api(a.cookie);
      const res = await A.compose(a.subjectId, { kind: "check", conceptIds: a.conceptIds.slice(0, 4), size: 8 });
      expect(res.status).toBe(201);
      const raw = await res.text();
      const r = composeResponse.parse(JSON.parse(raw));
      const leak = /answerKey|isCorrect|"score"|observation|"quote"|accepted|chosenConceptId|conceptId|correctAnswer|feedback|"source"/;
      expect(raw).not.toMatch(leak);
      // the same on a later read of the attempt, and after answering (a saved draft still carries no verdict)
      await b.answerAll(a.cookie, r.attempt.id, "right");
      const again = await (await A.attempt(r.attempt.id)).text();
      expect(again).not.toMatch(leak);
      expect(JSON.parse(again).results).toBeNull();
      const mc = r.attempt.items!.find((i) => i.format === "multiple_choice");
      if (mc) expect(mc.options!.length).toBeGreaterThanOrEqual(3);
      for (const it of r.attempt.items!) if (it.format !== "multiple_choice") expect(it.options).toBeNull();
    });
    it("fails with validation_failed and a reason when nothing can be asked, and stores nothing", async () => {
      const a = await b.learnerWithConfirmedSample("c-c", "cc@example.com");
      await q("update concepts set review_status='proposed'");
      const res = await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: a.conceptIds.slice(0, 2), size: 5 });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error.code).toBe("validation_failed");
      expect(body.error.details).toMatchObject({ reason: "concept_not_confirmed" });
      expect(body.error.details.skipped).toHaveLength(2);
      expect(await count("assessments")).toBe(0);
      await q("update concepts set review_status='confirmed'");
      await q(`update graph_evidence set quote='Too short.'`);
      const none = await b.api(a.cookie).compose(a.subjectId, { kind: "practice", conceptIds: [a.conceptIds[0]], size: 5 });
      expect(none.status).toBe(400);
      expect((await none.json()).error.details).toMatchObject({ reason: "no_validated_questions", skipped: [{ conceptId: a.conceptIds[0], reason: "no_validated_questions" }] });
      expect(await count("assessments")).toBe(0);
    });
    it("covers what it can and lists what it could not (never silently dropped)", async () => {
      const a = await b.learnerWithConfirmedSample("c-d", "cd@example.com");
      await q("update concepts set review_status='proposed' where id=$1", [a.conceptIds[1]]);
      const r = await composed(a, { conceptIds: [a.conceptIds[0], a.conceptIds[1]], size: 4 });
      expect(r.skipped).toEqual([{ conceptId: a.conceptIds[1], reason: "concept_not_confirmed" }]);
      expect(r.attempt.items!.every((i) => i.concept.id === a.conceptIds[0])).toBe(true);
    });
    it("caps the size at 20 with a reason, rejects unknown fields and the retention_check kind over HTTP", async () => {
      const a = await b.learnerWithConfirmedSample("c-e", "ce@example.com");
      const big = await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: a.conceptIds, size: 21 });
      expect(big.status).toBe(400);
      expect((await big.json()).error.details).toMatchObject({ reason: "assessment_too_large" });
      expect((await b.api(a.cookie).compose(a.subjectId, { kind: "retention_check", conceptIds: a.conceptIds, size: 5 })).status).toBe(400);
      expect((await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: a.conceptIds, size: 5, extra: true })).status).toBe(400);
      expect((await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: [], size: 5 })).status).toBe(400);
      expect(await count("assessments")).toBe(0);
      const twenty = await composed(a, { conceptIds: a.conceptIds, size: 20 });
      expect(twenty.attempt.items).toHaveLength(20);
    });
    it("prefers questions the learner has seen least on a later composition", async () => {
      const a = await b.learnerWithConfirmedSample("c-f", "cf@example.com");
      const first = await composed(a, { conceptIds: [a.conceptIds[0]], size: 2 });
      await b.answerAll(a.cookie, first.attempt.id, "right");
      await b.api(a.cookie).submit(first.attempt.id);
      const second = await composed(a, { conceptIds: [a.conceptIds[0]], size: 1 });
      expect(first.attempt.items!.map((i) => i.questionId)).not.toContain(second.attempt.items![0].questionId);
    });
  });

  describe("answering", () => {
    it("saves and clears drafts, validates against what was served, and refuses a foreign option, a wrong type and long text", async () => {
      const a = await b.learnerWithConfirmedSample("a-a", "aa@example.com");
      const r = await composed(a, { size: 12, conceptIds: a.conceptIds.slice(0, 6) });
      const A = b.api(a.cookie);
      const att = r.attempt;
      const mc = att.items!.find((i) => i.format === "multiple_choice")!;
      const tf = att.items!.find((i) => i.format === "true_false")!;
      const sa = att.items!.find((i) => i.format === "short_answer")!;
      const ok = await A.answer(att.id, mc.position, { kind: "option", optionKey: mc.options![0].key });
      expect(ok.status).toBe(200);
      expect((await ok.json()).response).toEqual({ kind: "option", optionKey: mc.options![0].key });
      const bad = async (res: Response) => { expect(res.status).toBe(400); expect((await res.json()).error.details).toMatchObject({ reason: "invalid_response" }); };
      await bad(await A.answer(att.id, mc.position, { kind: "option", optionKey: "zzz" }));
      await bad(await A.answer(att.id, mc.position, { kind: "boolean", value: true }));
      await bad(await A.answer(att.id, tf.position, { kind: "text", text: "true" }));
      await bad(await A.answer(att.id, sa.position, { kind: "text", text: "x".repeat(301) }));
      expect((await A.answer(att.id, sa.position, { kind: "text", text: "  lock  " })).status).toBe(200);
      expect((await q("select response from assessment_answers where attempt_id=$1 and position=$2", [att.id, sa.position])).rows[0].response).toEqual({ kind: "text", text: "lock" });
      expect((await A.answer(att.id, sa.position, { kind: "text", text: "   " })).status).toBe(200);
      expect((await q("select response from assessment_answers where attempt_id=$1 and position=$2", [att.id, sa.position])).rows[0].response).toBeNull();
      expect((await A.answer(att.id, mc.position, null)).status).toBe(200);
      expect((await A.answer(att.id, 99, null)).status).toBe(404);
      expect((await A.answer(att.id, mc.position, { kind: "option", optionKey: "a", optionText: "cheat" })).status).toBe(400);
    });
    it("the option order is fixed per attempt and differs on a retake; keys are not given away by position", async () => {
      const a = await b.learnerWithConfirmedSample("a-b", "ab@example.com");
      const r = await composed(a, { size: 12, conceptIds: a.conceptIds.slice(0, 8) });
      const A = b.api(a.cookie);
      const again = attemptSchema.parse(await (await A.attempt(r.attempt.id)).json());
      expect(again.items!.map((i) => i.options?.map((o) => o.key))).toEqual(r.attempt.items!.map((i) => i.options?.map((o) => o.key)));
      await A.abandon(r.attempt.id);
      const retake = attemptSchema.parse(await (await A.retake(r.assessment.id)).json());
      expect(retake.attemptNo).toBe(2);
      expect(retake.items!.map((i) => i.questionId)).toEqual(r.attempt.items!.map((i) => i.questionId));
      const orders = (x: typeof retake) => x.items!.filter((i) => i.options).map((i) => i.options!.map((o) => o.key).join());
      expect(orders(retake)).not.toEqual(orders(r.attempt));
    });
    it("one attempt in progress at a time: starting another is a 409 that names the open one", async () => {
      const a = await b.learnerWithConfirmedSample("a-c", "ac@example.com");
      const r = await composed(a);
      const res = await b.api(a.cookie).retake(r.assessment.id);
      expect(res.status).toBe(409);
      expect((await res.json()).error.details).toMatchObject({ reason: "attempt_already_in_progress", attemptId: r.attempt.id });
    });
  });

  describe("submit, grading and evidence", () => {
    it("grades, writes one evidence row per graded answer in the frozen contract shape, and emits one event", async () => {
      const a = await b.learnerWithConfirmedSample("s-a", "sa@example.com");
      const r = await composed(a, { size: 6, conceptIds: a.conceptIds.slice(0, 3) });
      await b.answerAll(a.cookie, r.attempt.id, (pos) => (pos % 2 ? "right" : "wrong"));
      const res = await b.api(a.cookie).submit(r.attempt.id);
      expect(res.status).toBe(200);
      const att = attemptSchema.parse(await res.json());
      expect(att).toMatchObject({ status: "graded", items: null });
      expect(att.summary).toMatchObject({ total: 6, answered: 6, skipped: 0, correct: 3, incorrect: 3, ungraded: 0, earned: 3, possible: 6 });
      expect(att.results).toHaveLength(6);
      for (const it of att.results!) { expect(["correct", "incorrect"]).toContain(it.outcome); expect(it.correctAnswer).toBeTruthy(); expect(it.feedback.source?.state).toBe("verified"); expect(it.canFlag).toBe(true); }
      const reader = b.ports.require("evidence");
      const ev = await reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds });
      expect(ev).toHaveLength(6);
      for (const e of ev) assessmentEvidenceSchema.parse(e);
      expect(ev.every((e) => e.context === "check" && e.gradingMethod === "deterministic" && e.gradingConfidence === 1 && e.presentationNumber === 1 && e.provenance.sourceGrounded && e.provenance.origin === "rule_based" && e.exclusion === null)).toBe(true);
      expect(new Set(ev.map((e) => e.attemptId))).toEqual(new Set([r.attempt.id]));
      const events = (await q("select type, payload, dedupe_key from learning_events where user_id=$1", [a.id])).rows;
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "evidence.recorded", dedupe_key: `attempt:${r.attempt.id}` });
      expect(events[0].payload).toMatchObject({ attemptId: r.attempt.id, assessmentId: r.assessment.id, assessmentKind: "check" });
      expect(events[0].payload.evidenceIds).toHaveLength(6);
      expect(events[0].payload.maxSeq).toBe(Math.max(...ev.map((e) => e.seq)));
      // a multiple-choice answer records what was chosen, and which concept it names when it names one
      const mcRows = await q(`select response from assessment_evidence where user_id=$1 and format='multiple_choice' and observation='incorrect'`, [a.id]);
      for (const row of mcRows.rows) { expect(row.response.optionText).toBeTruthy(); expect(row.response.chosenConceptId).toMatch(/^[0-9a-f-]{36}$/); }
    });
    it("is idempotent: a second submit returns the same result and writes no second evidence or event", async () => {
      const a = await b.learnerWithConfirmedSample("s-b", "sb@example.com");
      const r = await composed(a, { size: 4 });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      const one = await (await b.api(a.cookie).submit(r.attempt.id)).json();
      const two = await (await b.api(a.cookie).submit(r.attempt.id)).json();
      expect(two).toEqual(one);
      expect(await count("assessment_evidence")).toBe(4);
      expect(await count("learning_events")).toBe(1);
    });
    it("concurrent submits of one attempt write the evidence exactly once", async () => {
      const a = await b.learnerWithConfirmedSample("s-c", "sc@example.com");
      const r = await composed(a, { size: 6 });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      const rs = await Promise.all([1, 2, 3, 4].map(() => b.api(a.cookie).submit(r.attempt.id)));
      expect(rs.map((x) => x.status)).toEqual([200, 200, 200, 200]);
      expect(await count("assessment_evidence")).toBe(6);
      expect(await count("learning_events")).toBe(1);
      const bodies = await Promise.all(rs.map((x) => x.json()));
      expect(new Set(bodies.map((x) => JSON.stringify(x))).size).toBe(1);
    });
    it("a skipped or blank answer creates no evidence, is not wrong, and a skipped-only attempt creates nothing at all", async () => {
      const a = await b.learnerWithConfirmedSample("s-d", "sd@example.com");
      const r = await composed(a, { size: 4 });
      const res = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      expect(res.summary).toMatchObject({ total: 4, answered: 0, skipped: 4, correct: 0, incorrect: 0, possible: 0, earned: 0 });
      expect(res.results!.every((x) => x.outcome === "skipped" && x.score === null)).toBe(true);
      expect(await count("assessment_evidence")).toBe(0);
      expect(await count("learning_events")).toBe(0);
      expect(JSON.stringify(res)).not.toMatch(/weak|gap|wrong/i);
    });
    it("a half-answered attempt records evidence only for what was answered", async () => {
      const a = await b.learnerWithConfirmedSample("s-e", "se@example.com");
      const r = await composed(a, { size: 6 });
      await b.answerAll(a.cookie, r.attempt.id, (pos) => (pos <= 2 ? "right" : "skip"));
      const res = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      expect(res.summary).toMatchObject({ answered: 2, skipped: 4, correct: 2 });
      expect(await count("assessment_evidence")).toBe(2);
    });
    it("short answers: typing tolerance is accepted with fuzzyMatch, and partial credit never exceeds what was earned", async () => {
      const a = await b.learnerWithConfirmedSample("s-f", "sf@example.com");
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: [a.nameOf("Atomicity")] });
      const r = await composed(a, { size: 3, conceptIds: [a.nameOf("Atomicity")] });
      const sa = r.attempt.items!.find((i) => i.format === "short_answer")!;
      expect(sa).toBeDefined();
      await b.api(a.cookie).answer(r.attempt.id, sa.position, { kind: "text", text: "Atomicty" });
      const res = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      const item = res.results!.find((x) => x.position === sa.position)!;
      expect(item).toMatchObject({ outcome: "correct", score: 1, feedback: { fuzzyMatch: true } });
      expect(item.feedback.note).toMatch(/spelling/);
    });
    it("evidence records repeat presentations: the second sitting of the same question is presentation 2", async () => {
      const a = await b.learnerWithConfirmedSample("s-g", "sg@example.com");
      const r = await composed(a, { size: 3 });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      await b.api(a.cookie).submit(r.attempt.id);
      const retake = attemptSchema.parse(await (await b.api(a.cookie).retake(r.assessment.id)).json());
      await b.answerAll(a.cookie, retake.id, "wrong");
      await b.api(a.cookie).submit(retake.id);
      const rows = (await q(`select presentation_number p, count(*)::int n, count(distinct attempt_id)::int sittings from assessment_evidence group by 1 order by 1`)).rows;
      expect(rows).toEqual([{ p: 1, n: 3, sittings: 1 }, { p: 2, n: 3, sittings: 1 }]);
      expect(await count("learning_events")).toBe(2);
      const assessment = (await (await b.api(a.cookie).assessment(r.assessment.id)).json());
      expect(assessment.attempts.map((x: { status: string }) => x.status)).toEqual(["graded", "graded"]);
    });
    it("abandoning writes no evidence; graded cannot be abandoned; abandoned cannot be submitted or answered; abandon is idempotent", async () => {
      const a = await b.learnerWithConfirmedSample("s-h", "sh@example.com");
      const A = b.api(a.cookie);
      const r = await composed(a, { size: 3 });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      expect((await A.abandon(r.attempt.id)).status).toBe(200);
      expect((await A.abandon(r.attempt.id)).status).toBe(200);
      expect((await A.submit(r.attempt.id)).status).toBe(409);
      expect((await A.answer(r.attempt.id, 1, null)).status).toBe(409);
      expect(await count("assessment_evidence")).toBe(0);
      const att = attemptSchema.parse(await (await A.attempt(r.attempt.id)).json());
      expect(att).toMatchObject({ status: "abandoned", items: null, results: null });
      const r2 = await composed(a, { size: 2 });
      await A.submit(r2.attempt.id);
      expect((await A.abandon(r2.attempt.id)).status).toBe(409);
      expect((await A.answer(r2.attempt.id, 1, null)).status).toBe(409);
    });
    it("history lists assessments newest first with their attempts, and pages", async () => {
      const a = await b.learnerWithConfirmedSample("s-i", "si@example.com");
      for (let i = 0; i < 3; i++) { const r = await composed(a, { size: 2, conceptIds: [a.conceptIds[i]] }); await b.api(a.cookie).abandon(r.attempt.id); }
      const p1 = assessmentListSchema.parse(await (await b.api(a.cookie).history(a.subjectId, "?limit=2")).json());
      expect(p1.items).toHaveLength(2);
      const p2 = assessmentListSchema.parse(await (await b.api(a.cookie).history(a.subjectId, `?limit=2&cursor=${p1.nextCursor}`)).json());
      expect(p2.items).toHaveLength(1);
      expect(p2.nextCursor).toBeNull();
      expect(p1.items[0].createdAt >= p1.items[1].createdAt).toBe(true);
      expect(p1.items[0].attempts[0]).toMatchObject({ status: "abandoned", attemptNo: 1 });
    });
  });
});

describe.skipIf(!hasDb)("B6 engine: evidence ordering, the EvidenceReader and AssessmentComposer ports, flagging, deletion, drift and isolation", () => {
  let h: DbHandle;
  let b: B6Stack;
  beforeAll(async () => { h = await resetAndMigrate(); b = await buildB6(h); });
  afterAll(async () => void (await h?.close()));
  beforeEach(async () => { await h.pool.query("truncate users cascade"); });
  const q = (sql: string, p: unknown[] = []) => h.pool.query(sql, p);
  const count = async (t: string, where = "true") => (await q(`select count(*)::int n from ${t} where ${where}`)).rows[0].n as number;
  type L = Awaited<ReturnType<B6Stack["learnerWithConfirmedSample"]>>;
  const compose = async (l: L, body: object = {}) => composeResponse.parse(await (await b.api(l.cookie).compose(l.subjectId, { kind: "check", conceptIds: l.conceptIds.slice(0, 4), size: 8, ...body })).json());
  const sit = async (l: L, how: "right" | "wrong" = "right", body: object = {}) => { const r = await compose(l, body); await b.answerAll(l.cookie, r.attempt.id, how); await b.api(l.cookie).submit(r.attempt.id); return r; };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  describe("evidence ordering under concurrency", () => {
    it("submits for one learner and subject serialise on the evidence-stream lock, so seq order is commit order", async () => {
      const a = await b.learnerWithConfirmedSample("o-a", "oa@example.com");
      const r = await compose(a, { size: 3 });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      const repo = new AssessmentRepository(h.db);
      let release!: () => void;
      const gate = new Promise<void>((res) => (release = res));
      let locked!: () => void;
      const hasLock = new Promise<void>((res) => (locked = res));
      const holder = h.db.transaction(async (tx) => { await repo.lockEvidenceStream(tx, a.id, a.subjectId); locked(); await gate; });
      await hasLock;
      let done = false;
      const submit = b.api(a.cookie).submit(r.attempt.id).then((x) => { done = true; return x; });
      await sleep(500);
      expect(done).toBe(false); // blocked behind the lock holder: nothing was written yet
      expect(await count("assessment_evidence")).toBe(0);
      release();
      await holder;
      expect((await submit).status).toBe(200);
      expect(await count("assessment_evidence")).toBe(3);
    });
    it("the lock is per learner and subject: another learner is not blocked", async () => {
      const a = await b.learnerWithConfirmedSample("o-b", "ob@example.com");
      const c = await b.learnerWithConfirmedSample("o-c", "oc@example.com");
      const r = await compose(c, { size: 2 });
      await b.answerAll(c.cookie, r.attempt.id, "right");
      const repo = new AssessmentRepository(h.db);
      let release!: () => void;
      const gate = new Promise<void>((res) => (release = res));
      let locked!: () => void;
      const hasLock = new Promise<void>((res) => (locked = res));
      const holder = h.db.transaction(async (tx) => { await repo.lockEvidenceStream(tx, a.id, a.subjectId); locked(); await gate; });
      await hasLock;
      const res = await Promise.race([b.api(c.cookie).submit(r.attempt.id), sleep(3000).then(() => null)]);
      release();
      await holder;
      expect(res?.status).toBe(200);
    });
    it("two attempts submitted at once for one learner get distinct, strictly increasing seq values with no interleaving between attempts", async () => {
      const a = await b.learnerWithConfirmedSample("o-d", "od@example.com");
      const x = await compose(a, { size: 4, conceptIds: a.conceptIds.slice(0, 2) });
      const y = await compose(a, { size: 4, conceptIds: a.conceptIds.slice(2, 4) });
      await b.answerAll(a.cookie, x.attempt.id, "right");
      await b.answerAll(a.cookie, y.attempt.id, "wrong");
      const rs = await Promise.all([b.api(a.cookie).submit(x.attempt.id), b.api(a.cookie).submit(y.attempt.id)]);
      expect(rs.map((r) => r.status)).toEqual([200, 200]);
      const rows = (await q("select seq::int, attempt_id from assessment_evidence order by seq")).rows;
      expect(rows).toHaveLength(8);
      expect(new Set(rows.map((r) => r.seq)).size).toBe(8);
      const runs = rows.filter((r, i) => i === 0 || r.attempt_id !== rows[i - 1].attempt_id).length;
      expect(runs).toBe(2); // each attempt's evidence is contiguous: the transactions did not interleave
    });
  });

  describe("EvidenceReader port (B6 provides, B7 and B9 consume)", () => {
    it("lists oldest first, pages with a cursor, returns only evidence of the learner and subject, and validates its input", async () => {
      const a = await b.learnerWithConfirmedSample("r-a", "ra@example.com");
      await sit(a, "right", { size: 6 });
      const reader = b.ports.require("evidence");
      const since = await reader.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: 0, limit: 4 });
      expect(since.items).toHaveLength(4);
      expect(since.items.map((e) => e.seq)).toEqual([...since.items.map((e) => e.seq)].sort((x, y) => x - y));
      expect(since.nextCursor).toBe(since.items[3].seq);
      const rest = await reader.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: since.nextCursor!, limit: 4 });
      expect(rest.items).toHaveLength(2);
      expect(await reader.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: rest.nextCursor!, limit: 4 })).toEqual({ items: [], nextCursor: null });
      const newest = await reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds, limit: 2 });
      expect(newest.map((e) => e.seq)).toEqual(rest.items.map((e) => e.seq)); // the newest 2, oldest first
      const counts = await reader.countsBySubject({ userId: a.id, subjectId: a.subjectId });
      expect(counts.reduce((n, c) => n + c.observed, 0)).toBe(6);
      for (const c of counts) { expect(c.sittings).toBe(1); expect(c.distinctQuestions).toBeLessThanOrEqual(c.observed); expect(c.lastObservedAt).toBeTruthy(); }
      await expect(reader.listForConcepts({ userId: "nope", subjectId: a.subjectId, conceptIds: [a.conceptIds[0]] })).rejects.toThrow();
      await expect(reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: [] })).rejects.toThrow();
    });
    it("never returns another learner's evidence, whatever ids are passed", async () => {
      const a = await b.learnerWithConfirmedSample("r-b", "rb@example.com");
      const other = await b.s.signIn("r-b2", "rb2@example.com");
      await sit(a, "right", { size: 4 });
      const reader = b.ports.require("evidence");
      expect(await reader.listForConcepts({ userId: other.id, subjectId: a.subjectId, conceptIds: a.conceptIds })).toEqual([]);
      expect((await reader.listSince({ userId: other.id, subjectId: a.subjectId, afterSeq: 0, limit: 50 })).items).toEqual([]);
      expect(await reader.countsBySubject({ userId: other.id, subjectId: a.subjectId })).toEqual([]);
    });
    it("hides excluded evidence unless asked, in lists, increments and counts", async () => {
      const a = await b.learnerWithConfirmedSample("r-c", "rc@example.com");
      await sit(a, "right", { size: 4 });
      const reader = b.ports.require("evidence");
      const qid = (await reader.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: 0, limit: 1 })).items[0].questionId;
      const flagged = await (await b.api(a.cookie).flag(qid)).json();
      expect(flagged.excludedEvidence).toBe(1);
      expect(await reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds })).toHaveLength(3);
      const all = await reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds, includeExcluded: true });
      expect(all).toHaveLength(4);
      expect(all.filter((e) => e.exclusion)).toHaveLength(1);
      expect(all.find((e) => e.exclusion)!.exclusion).toMatchObject({ reason: "question_flagged" });
      expect((await reader.listSince({ userId: a.id, subjectId: a.subjectId, afterSeq: 0, limit: 50 })).items).toHaveLength(3);
      expect((await reader.countsBySubject({ userId: a.id, subjectId: a.subjectId })).reduce((n, c) => n + c.observed, 0)).toBe(3);
    });
  });

  describe("flagging a question (spec 9.10)", () => {
    it("retires the question, excludes its evidence, tells B7, never offers it again, and is idempotent", async () => {
      const a = await b.learnerWithConfirmedSample("f-a", "fa@example.com");
      const r = await sit(a, "right", { size: 4 });
      const target = r.attempt.items![0];
      const res = await b.api(a.cookie).flag(target.questionId, { reason: "unclear" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ questionId: target.questionId, status: "retired", excludedEvidence: 1 });
      expect((await q("select status, retired_reason, flag_reason from assessment_questions where id=$1", [target.questionId])).rows[0]).toEqual({ status: "retired", retired_reason: "quality_flag", flag_reason: "unclear" });
      const ev = (await q("select type, payload, dedupe_key from learning_events where type='evidence.exclusion_changed'")).rows;
      expect(ev).toHaveLength(1);
      expect(ev[0].payload).toMatchObject({ reason: "question_flagged", conceptIds: [target.concept.id] });
      expect(ev[0].payload.evidenceIds).toHaveLength(1);
      expect(ev[0].dedupe_key).toBe(`flag:${target.questionId}`);
      const again = await (await b.api(a.cookie).flag(target.questionId)).json();
      expect(again).toEqual({ questionId: target.questionId, status: "retired", excludedEvidence: 0 });
      expect(await count("learning_events", "type='evidence.exclusion_changed'")).toBe(1);
      for (let i = 0; i < 3; i++) { const next = await compose(a, { size: 8, conceptIds: [target.concept.id] }); expect(next.attempt.items!.map((x) => x.questionId)).not.toContain(target.questionId); await b.api(a.cookie).abandon(next.attempt.id); }
      expect((await b.api(a.cookie).question(target.questionId)).status).toBe(200);
    });
    it("flagging a question that was never answered excludes nothing and emits no event", async () => {
      const a = await b.learnerWithConfirmedSample("f-b", "fb@example.com");
      const r = await compose(a, { size: 2 });
      const res = await (await b.api(a.cookie).flag(r.attempt.items![0].questionId, { reason: "incorrect" })).json();
      expect(res.excludedEvidence).toBe(0);
      expect(await count("learning_events")).toBe(0);
    });
    it("in an open attempt a flagged question is shown as removed, cannot be answered, and is ungradable at submit while the rest still counts", async () => {
      const a = await b.learnerWithConfirmedSample("f-c", "fc@example.com");
      const r = await compose(a, { size: 4 });
      const [first, second] = r.attempt.items!;
      await b.api(a.cookie).answer(r.attempt.id, first.position, first.format === "true_false" ? { kind: "boolean", value: true } : first.format === "multiple_choice" ? { kind: "option", optionKey: first.options![0].key } : { kind: "text", text: "x" });
      await b.api(a.cookie).flag(first.questionId);
      const open = attemptSchema.parse(await (await b.api(a.cookie).attempt(r.attempt.id)).json());
      expect(open.items![0]).toMatchObject({ removed: true, options: null, response: null });
      expect(open.items![0].prompt).not.toBe(first.prompt);
      expect((await b.api(a.cookie).answer(r.attempt.id, first.position, null)).status).toBe(409);
      await b.answerAll(a.cookie, r.attempt.id, (pos) => (pos === first.position ? "skip" : "right"));
      const done = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      expect(done.results![0]).toMatchObject({ outcome: "removed", score: null, canFlag: false });
      expect(done.summary).toMatchObject({ total: 4, ungraded: 1, answered: 3, correct: 3 });
      expect(await count("assessment_evidence")).toBe(3);
      void second;
    });
    it("is the learner's own: another learner gets 404 and nothing changes", async () => {
      const a = await b.learnerWithConfirmedSample("f-d", "fd@example.com");
      const other = await b.s.signIn("f-d2", "fd2@example.com");
      const r = await sit(a, "right", { size: 2 });
      expect((await b.api(other.cookie).flag(r.attempt.items![0].questionId)).status).toBe(404);
      expect(await count("assessment_evidence", "excluded_reason is not null")).toBe(0);
      expect((await b.api(a.cookie).flag(r.attempt.items![0].questionId, { reason: "bogus" })).status).toBe(400);
    });
  });

  describe("material deletion (spec 9.11, PD-2)", () => {
    it("erases every quote and every question text derived from the material, in the deletion transaction, and keeps the evidence", async () => {
      const a = await b.learnerWithConfirmedSample("d-a", "da@example.com");
      await b.api(a.cookie).generate(a.subjectId);
      const r = await sit(a, "right", { size: 8 });
      const before = await count("assessment_evidence");
      expect(before).toBe(8);
      const materialId = (await q(`select material_id from assessment_question_sources where user_id=$1 and material_id is not null group by 1 order by count(*) desc limit 1`, [a.id])).rows[0].material_id as string;
      const quotes = (await q(`select quote from assessment_question_sources where material_id=$1`, [materialId])).rows.map((x) => x.quote as string);
      const prompts = (await q(`select v.prompt from assessment_question_versions v join assessment_question_sources s on s.version_id=v.id where s.material_id=$1`, [materialId])).rows.map((x) => x.prompt as string);
      expect(quotes.length).toBeGreaterThan(5);
      const res = await b.s.call(b.lib.deleteMaterial, `/m/${materialId}`, { method: "DELETE", cookie: a.cookie }, { id: materialId });
      expect(res.status).toBeLessThan(300);
      // no source of that material keeps anything
      expect(await count("assessment_question_sources", `material_id='${materialId}'`)).toBe(0);
      expect((await q(`select count(*)::int n from assessment_question_sources where state='source_removed' and (quote is not null or char_start is not null or chunk_id is not null)`)).rows[0].n).toBe(0);
      // the sample's material gave every question one source, so every one of those versions is scrubbed and retired
      expect(await count("assessment_question_versions", "content_state='scrubbed' and (prompt <> '' or options is not null or explanation is not null)")).toBe(0);
      expect(await count("assessment_question_versions", "content_state='scrubbed'")).toBe(prompts.length);
      expect(await count("assessment_questions", "status='retired' and retired_reason='source_removed'")).toBe(prompts.length);
      // nothing derived from the material survives in ANY B6 table
      const tables = ["assessment_questions", "assessment_question_versions", "assessment_question_sources", "assessments", "assessment_items", "assessment_attempts", "assessment_answers", "assessment_evidence"];
      for (const t of tables) {
        const dump = (await q(`select coalesce(string_agg(to_jsonb(x)::text, ' '), '') s from ${t} x`)).rows[0].s as string;
        for (const text of [...quotes.filter((s) => s.length > 30), ...prompts.filter((s) => s.length > 40)]) expect(dump.includes(text), `${t} still holds "${text.slice(0, 40)}"`).toBe(false);
      }
      // evidence is untouched (PD-2) and the graded attempt still reads, with the questions shown as removed
      expect(await count("assessment_evidence")).toBe(before);
      expect(await count("assessment_evidence", "excluded_reason is not null")).toBe(0);
      const att = attemptSchema.parse(await (await b.api(a.cookie).attempt(r.attempt.id)).json());
      expect(att.summary).toMatchObject({ correct: 8 });
      expect(att.results!.every((x) => x.outcome === "removed" || x.outcome === "correct")).toBe(true);
      expect(JSON.stringify(att)).not.toContain(quotes[0]);
      const reader = b.ports.require("evidence");
      expect(await reader.listForConcepts({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds })).toHaveLength(8);
    });
    it("an open attempt shows deleted-material questions as removed and submits them as ungradable, never as incorrect", async () => {
      const a = await b.learnerWithConfirmedSample("d-b", "db@example.com");
      const r = await compose(a, { size: 4 });
      await b.answerAll(a.cookie, r.attempt.id, "wrong");
      const mids = (await q(`select distinct material_id from assessment_question_sources where user_id=$1`, [a.id])).rows.map((x) => x.material_id as string);
      for (const m of mids) await b.s.call(b.lib.deleteMaterial, `/m/${m}`, { method: "DELETE", cookie: a.cookie }, { id: m });
      const open = attemptSchema.parse(await (await b.api(a.cookie).attempt(r.attempt.id)).json());
      expect(open.items!.every((i) => i.removed && i.options === null)).toBe(true);
      const done = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      expect(done.summary).toMatchObject({ ungraded: 4, answered: 0, incorrect: 0 });
      expect(await count("assessment_evidence")).toBe(0);
    });
    it("deleting a material of another learner changes nothing for this learner", async () => {
      const a = await b.learnerWithConfirmedSample("d-c", "dc@example.com");
      const c = await b.learnerWithConfirmedSample("d-d", "dd@example.com");
      await b.api(a.cookie).generate(a.subjectId);
      const before = await count("assessment_question_versions", `user_id='${a.id}' and content_state='live'`);
      await b.s.call(b.lib.deleteMaterial, `/m/${c.materialIds[0]}`, { method: "DELETE", cookie: c.cookie }, { id: c.materialIds[0] });
      expect(await count("assessment_question_versions", `user_id='${a.id}' and content_state='live'`)).toBe(before);
    });
  });

  describe("drift: material text, merges and deleted concepts", () => {
    it("a quote that is no longer in the material retires the question (source_changed) and it is not offered", async () => {
      const a = await b.learnerWithConfirmedSample("x-a", "xa@example.com");
      const c = a.conceptIds[0];
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: [c] });
      const src = (await q(`select s.material_id, s.quote from assessment_question_sources s join assessment_question_versions v on v.id=s.version_id join assessment_questions k on k.id=v.question_id where k.concept_id=$1 limit 1`, [c])).rows[0];
      await q(`update material_texts set text = replace(text, $2, 'REWRITTEN') where material_id=$1`, [src.material_id, src.quote]);
      const res = await b.api(a.cookie).compose(a.subjectId, { kind: "practice", conceptIds: [c], size: 3 });
      expect(res.status).toBe(400);
      expect((await res.json()).error.details.reason).toBe("no_validated_questions");
      expect(await count("assessment_questions", "status='retired' and retired_reason='source_changed'")).toBeGreaterThan(0);
    });
    it("a quote that leaves the material between composing and submitting makes that answer ungradable, not evidence (PD-3)", async () => {
      const a = await b.learnerWithConfirmedSample("x-b", "xb@example.com");
      const r = await compose(a, { size: 3, conceptIds: [a.conceptIds[0]] });
      await b.answerAll(a.cookie, r.attempt.id, "right");
      const mid = (await q(`select material_id from assessment_question_sources where user_id=$1 limit 1`, [a.id])).rows[0].material_id;
      await q(`update material_texts set text = 'Nothing of the original remains.' where material_id=$1`, [mid]);
      const done = attemptSchema.parse(await (await b.api(a.cookie).submit(r.attempt.id)).json());
      expect(done.summary).toMatchObject({ answered: 0, ungraded: 3, correct: 0 });
      expect(await count("assessment_evidence")).toBe(0);
    });
    it("a merged concept: its questions are offered for the survivor, old evidence keeps the recorded id, new evidence uses the survivor", async () => {
      const a = await b.learnerWithConfirmedSample("x-c", "xc@example.com");
      const [x, y] = [a.nameOf("Atomicity"), a.nameOf("Durability")];
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: [x, y] });
      await sit(a, "right", { size: 3, conceptIds: [x] });
      const old = (await q("select distinct concept_id from assessment_evidence")).rows.map((r) => r.concept_id);
      expect(old).toEqual([x]);
      const m = await b.s.call(b.s.graph.mergeConcept, "/m", { method: "POST", cookie: a.cookie, json: { intoId: y } }, { id: x });
      expect(m.status).toBeLessThan(300);
      const r = await compose(a, { size: 20, conceptIds: [y] });
      expect(r.attempt.items!.every((i) => i.concept.id === y)).toBe(true);
      expect(r.attempt.items!.length).toBeGreaterThan(3); // includes the merged concept's questions
      const recordedAsX = await count("assessment_questions", `concept_id='${x}'`);
      expect(recordedAsX).toBeGreaterThan(0);
      await b.answerAll(a.cookie, r.attempt.id, "right");
      await b.api(a.cookie).submit(r.attempt.id);
      expect(await count("assessment_evidence", `concept_id='${x}'`)).toBe(3);
      expect(await count("assessment_evidence", `concept_id='${y}'`)).toBe(r.attempt.items!.length);
      // asking for the merged id directly is served by the survivor
      const viaOld = await compose(a, { size: 2, conceptIds: [x] });
      expect(viaOld.attempt.items!.every((i) => i.concept.id === y)).toBe(true);
    });
    it("a deleted concept: its questions are retired (concept_removed) and its evidence stays, outside progress", async () => {
      const a = await b.learnerWithConfirmedSample("x-d", "xd@example.com");
      const [x, y] = [a.nameOf("Atomicity"), a.nameOf("Durability")];
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: [x, y] });
      await sit(a, "right", { size: 3, conceptIds: [x] });
      await q("delete from concepts where id=$1", [x]); // the baseline lets a learner delete only concepts they created; this is the deleted state
      const r = await compose(a, { size: 3, conceptIds: [y] });
      expect(r.attempt.items!.every((i) => i.concept.id === y)).toBe(true);
      expect(await count("assessment_questions", `concept_id='${x}' and status='retired' and retired_reason='concept_removed'`)).toBeGreaterThan(0);
      expect(await count("assessment_evidence", `concept_id='${x}'`)).toBe(3);
      const res = await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: [x], size: 2 });
      expect(res.status).toBe(400);
    });
  });

  describe("a rejected concept", () => {
    it("is not offered (concept_not_confirmed) but its questions are kept, and come back if the concept is confirmed again", async () => {
      const a = await b.learnerWithConfirmedSample("x-e", "xe@example.com");
      const x = a.nameOf("Atomicity");
      await b.api(a.cookie).generate(a.subjectId, { conceptIds: [x] });
      const n = await count("assessment_questions", `concept_id='${x}'`);
      await b.s.call(b.s.graph.bulkReview, "/b", { method: "POST", cookie: a.cookie, json: { action: "reject", conceptIds: [x], edgeIds: [] } }, { id: a.subjectId });
      const res = await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: [x], size: 3 });
      expect((await res.json()).error.details.reason).toBe("concept_not_confirmed");
      expect(await count("assessment_questions", `concept_id='${x}' and status='validated'`)).toBe(n);
      await q("update concepts set review_status='confirmed' where id=$1", [x]);
      expect((await b.api(a.cookie).compose(a.subjectId, { kind: "check", conceptIds: [x], size: 3 })).status).toBe(201);
    });
  });

  describe("AssessmentComposer port (B6 provides, B9 consumes)", () => {
    it("composes a retention_check with the caller's origin, gradable through the attempt endpoints, evidence contexted retention_check", async () => {
      const a = await b.learnerWithConfirmedSample("p-a", "pa@example.com");
      const composer = b.ports.require("assessmentComposer");
      const sessionId = "11111111-2222-4333-8444-555555555555";
      const out = await composer.compose({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds.slice(0, 3), kind: "retention_check", size: 6, origin: { type: "review_session", id: sessionId } });
      expect(out).toMatchObject({ kind: "retention_check", questionCount: 6, skipped: [] });
      expect((await q("select kind, origin_type, origin_id from assessments where id=$1", [out.assessmentId])).rows[0]).toEqual({ kind: "retention_check", origin_type: "review_session", origin_id: sessionId });
      await b.answerAll(a.cookie, out.attemptId, "right");
      expect((await b.api(a.cookie).submit(out.attemptId)).status).toBe(200);
      expect((await q("select distinct context from assessment_evidence")).rows).toEqual([{ context: "retention_check" }]);
      expect((await q("select payload from learning_events")).rows[0].payload.assessmentKind).toBe("retention_check");
      expect(assessmentListSchema.parse(await (await b.api(a.cookie).history(a.subjectId)).json()).items[0]).toMatchObject({ kind: "retention_check", origin: { type: "review_session", id: sessionId } });
    });
    it("validates its input with the frozen schema, fails (and stores nothing) when nothing can be asked, and reports concepts it skipped", async () => {
      const a = await b.learnerWithConfirmedSample("p-b", "pb@example.com");
      const composer = b.ports.require("assessmentComposer");
      await expect(composer.compose({ userId: a.id, subjectId: a.subjectId, conceptIds: a.conceptIds, kind: "check", size: 21 })).rejects.toThrow();
      await expect(composer.compose({ userId: a.id, subjectId: a.subjectId, conceptIds: [], kind: "check" })).rejects.toThrow();
      await expect(composer.compose({ userId: a.id, subjectId: a.subjectId, conceptIds: ["00000000-0000-4000-8000-0000000000aa"], kind: "check" })).rejects.toMatchObject({ code: "validation_failed", details: { reason: "concept_not_confirmed" } });
      expect(await count("assessments")).toBe(0);
      await q("update concepts set review_status='proposed' where id=$1", [a.conceptIds[1]]);
      const out = await composer.compose({ userId: a.id, subjectId: a.subjectId, conceptIds: [a.conceptIds[0], a.conceptIds[1]], kind: "follow_up" });
      expect(out.skipped).toEqual([{ conceptId: a.conceptIds[1], reason: "concept_not_confirmed" }]);
      expect(out.questionCount).toBe(3); // default size 8 but only 3 questions exist for one concept
    });
    it("cannot be used across learners: another learner's subject is not found", async () => {
      const a = await b.learnerWithConfirmedSample("p-c", "pc@example.com");
      const other = await b.s.signIn("p-c2", "pc2@example.com");
      await expect(b.ports.require("assessmentComposer").compose({ userId: other.id, subjectId: a.subjectId, conceptIds: a.conceptIds.slice(0, 1), kind: "check" })).rejects.toMatchObject({ code: "not_found" });
      expect(await count("assessments")).toBe(0);
    });
  });

  describe("learner isolation (every endpoint, learner B probing learner A's ids)", () => {
    it("answers 404 or nothing for every endpoint and changes nothing", async () => {
      const a = await b.learnerWithConfirmedSample("i-a", "ia@example.com");
      const other = await b.learnerWithConfirmedSample("i-b", "ib@example.com");
      const r = await sit(a, "right", { size: 4 });
      const open = await compose(a, { size: 3 });
      const B = b.api(other.cookie);
      const snapshot = async () => JSON.stringify((await q(`select (select count(*) from assessment_questions where user_id='${a.id}') q, (select count(*) from assessment_evidence where user_id='${a.id}') e, (select count(*) from assessment_attempts where user_id='${a.id}' and status='in_progress') o, (select count(*) from assessment_answers where user_id='${a.id}' and response is not null) r`)).rows[0]);
      const before = await snapshot();
      const statuses = await Promise.all([
        B.generate(a.subjectId), B.questions(a.subjectId), B.question(r.attempt.items![0].questionId), B.flag(r.attempt.items![0].questionId), B.coverage(a.subjectId),
        B.compose(a.subjectId, { kind: "check", conceptIds: a.conceptIds.slice(0, 2), size: 3 }), B.history(a.subjectId), B.assessment(r.assessment.id), B.retake(r.assessment.id),
        B.attempt(open.attempt.id), B.answer(open.attempt.id, 1, { kind: "boolean", value: true }), B.submit(open.attempt.id), B.abandon(open.attempt.id),
      ].map(async (p) => (await p).status));
      expect(statuses).toEqual(new Array(13).fill(404));
      expect(await snapshot()).toBe(before);
      // B composing in B's own subject with A's concept ids gets nothing of A's
      const res = await B.compose(other.subjectId, { kind: "check", conceptIds: a.conceptIds.slice(0, 2), size: 3 });
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).not.toContain(a.id);
      // signed-out requests are refused
      const anon = await b.s.call(b.hd.getAttempt, "/t", {}, { id: open.attempt.id });
      expect(anon.status).toBe(401);
    });
    it("every B6 table carries user_id and subject_id, and every repository function takes a user id", async () => {
      const cols = (await q(`select table_name from information_schema.columns where table_name like 'assessment%' and column_name in ('user_id') intersect select table_name from information_schema.columns where table_name like 'assessment%' and column_name='subject_id'`)).rows.map((x) => x.table_name);
      expect(cols.length).toBe(8);
      const src = (await import("node:fs")).readFileSync("src/server/modules/assessment/repository.ts", "utf8");
      const fns = [...src.matchAll(/^\s{2}async (\w+)\(([^)]*)\)/gm)].map((m) => ({ name: m[1], args: m[2] }));
      expect(fns.length).toBeGreaterThan(30);
      // These take row objects whose type carries userId (the column is NOT NULL and composite-keyed to the learner).
      const exempt = new Set(["insertEvidence", "insertItems", "insertAnswers"]);
      for (const f of fns) if (!exempt.has(f.name)) expect(f.args, `${f.name} has no userId`).toMatch(/userId|v: \{ userId/);
    });
  });

  describe("deleting a subject or account removes everything beneath it", () => {
    it("cascades through all eight tables, including evidence, through the real subject deletion", async () => {
      const a = await b.learnerWithConfirmedSample("z-a", "za@example.com");
      await sit(a, "right", { size: 6 });
      expect(await count("assessment_evidence")).toBe(6);
      const res = await b.s.call(b.lib.deleteSubject, `/s/${a.subjectId}?confirm=yes`, { method: "DELETE", cookie: a.cookie }, { id: a.subjectId });
      expect(res.status).toBeLessThan(300);
      for (const t of ["assessment_questions", "assessment_question_versions", "assessment_question_sources", "assessments", "assessment_items", "assessment_attempts", "assessment_answers", "assessment_evidence"]) expect(await count(t), t).toBe(0);
    });
  });
});
