import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().phases.b8.handlers.listGoals(req, c);
export const POST = (req: Request, c?: unknown) => getAuthRuntime().phases.b8.handlers.createGoal(req, c);
