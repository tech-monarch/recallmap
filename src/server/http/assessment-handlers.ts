import { AppError } from "../platform/errors";
import type { AssessmentService } from "../modules/assessment/assessment-service";
import type { QuestionService } from "../modules/assessment/question-service";
import type { Authed } from "../phases/types";
import { body, created, idParam } from "./library-handlers";
import type { RateLimiter } from "./rate-limiter";

export type AssessmentHandlerDeps = {
  authed: Authed;
  questions: QuestionService;
  assessments: AssessmentService;
  limiters: { generate: RateLimiter; compose: RateLimiter; attempt: RateLimiter; answer: RateLimiter; submit: RateLimiter; flag: RateLimiter };
};

const query = (req: Request) => Object.fromEntries(new URL(req.url).searchParams);
async function positionParam(rc: unknown): Promise<number> {
  const params = await (rc as { params?: Promise<{ position?: string }> } | undefined)?.params;
  const n = Number(params?.position);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new AppError("not_found", "Question not found in this attempt.");
  return n;
}

/** Thin HTTP layer for B6. Identity comes from the session only; foreign ids are 404, exactly like unknown ones. Errors use the standard body. */
export function createAssessmentHandlers(d: AssessmentHandlerDeps) {
  const { authed } = d;
  return {
    generateQuestions: authed(async (req, ctx, rc) => {
      d.limiters.generate.check(`b6gen:${ctx.userId}`);
      return d.questions.generate(ctx, await idParam(rc, "id"), await body(req).catch(() => ({})));
    }),
    listQuestions: authed(async (req, ctx, rc) => d.questions.list(ctx, await idParam(rc, "id"), query(req))),
    getQuestion: authed(async (_req, ctx, rc) => d.questions.detail(ctx, await idParam(rc, "id"))),
    flagQuestion: authed(async (req, ctx, rc) => {
      d.limiters.flag.check(`b6flag:${ctx.userId}`);
      return d.questions.flag(ctx, await idParam(rc, "id"), await body(req));
    }),
    coverage: authed(async (_req, ctx, rc) => d.questions.coverage(ctx, await idParam(rc, "id"))),
    compose: authed(async (req, ctx, rc) => {
      d.limiters.compose.check(`b6compose:${ctx.userId}`);
      return created(await d.assessments.composeHttp(ctx, await idParam(rc, "id"), await body(req)));
    }),
    listAssessments: authed(async (req, ctx, rc) => d.assessments.history(ctx, await idParam(rc, "id"), query(req))),
    getAssessment: authed(async (_req, ctx, rc) => d.assessments.getAssessment(ctx, await idParam(rc, "id"))),
    startAttempt: authed(async (_req, ctx, rc) => {
      d.limiters.attempt.check(`b6attempt:${ctx.userId}`);
      return created(await d.assessments.startAttempt(ctx, await idParam(rc, "id")));
    }),
    getAttempt: authed(async (_req, ctx, rc) => d.assessments.getAttempt(ctx, await idParam(rc, "id"))),
    saveAnswer: authed(async (req, ctx, rc) => {
      d.limiters.answer.check(`b6answer:${ctx.userId}`);
      return d.assessments.saveAnswer(ctx, await idParam(rc, "id"), await positionParam(rc), await body(req));
    }),
    submit: authed(async (_req, ctx, rc) => {
      d.limiters.submit.check(`b6submit:${ctx.userId}`);
      return d.assessments.submit(ctx, await idParam(rc, "id"));
    }),
    abandon: authed(async (_req, ctx, rc) => {
      d.limiters.submit.check(`b6abandon:${ctx.userId}`);
      return d.assessments.abandon(ctx, await idParam(rc, "id"));
    }),
  };
}
export type AssessmentHandlers = ReturnType<typeof createAssessmentHandlers>;
