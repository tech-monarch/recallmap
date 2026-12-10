import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().phases.b7.handlers.misconceptions(req, c);
