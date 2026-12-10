import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().handlers.revokeSession(req, c);
