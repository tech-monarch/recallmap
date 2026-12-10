import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const PUT = (req: Request, c?: unknown) => getAuthRuntime().phases.b6.handlers.saveAnswer(req, c);
