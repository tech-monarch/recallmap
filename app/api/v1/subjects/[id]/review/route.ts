import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

// POST is the baseline (B4) bulk concept review and is unchanged. GET is B9's retention overview, which the specification
// places at this path (the same handler is also served at /review/overview).
export const POST = (req: Request, c?: unknown) => getAuthRuntime().graph.bulkReview(req, c);
export const GET = (req: Request, c?: unknown) => getAuthRuntime().phases.b9.handlers.overview(req, c);
