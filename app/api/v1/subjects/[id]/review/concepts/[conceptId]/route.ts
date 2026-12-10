import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const PUT = (req: Request, c?: unknown) => getAuthRuntime().phases.b9.handlers.optIn(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().phases.b9.handlers.optOut(req, c);
