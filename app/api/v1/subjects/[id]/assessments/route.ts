import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().phases.b6.handlers.listAssessments(req, c);
export const POST = (req: Request, c?: unknown) => getAuthRuntime().phases.b6.handlers.compose(req, c);
