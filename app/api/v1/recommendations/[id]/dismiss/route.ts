import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const POST = (req: Request, c?: unknown) => getAuthRuntime().phases.b8.handlers.dismiss(req, c);
