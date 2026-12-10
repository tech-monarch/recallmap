import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().handlers.me(req, c);
export const PATCH = (req: Request, c?: unknown) => getAuthRuntime().handlers.updateMe(req, c);
