import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().graph.getEvidence(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().graph.clearRemovedEvidence(req, c);
