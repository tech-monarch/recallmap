import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const PATCH = (req: Request, c?: unknown) => getAuthRuntime().graph.updateConcept(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().graph.deleteConcept(req, c);
