import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().phases.b8.handlers.deleteGoal(req, c);
