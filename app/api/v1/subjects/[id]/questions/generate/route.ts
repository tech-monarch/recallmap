import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const POST = (req: Request, c?: unknown) => getAuthRuntime().phases.b6.handlers.generateQuestions(req, c);
