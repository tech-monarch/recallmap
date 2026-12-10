import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const PUT = (req: Request, c?: unknown) => getAuthRuntime().handlers.updateLearningPreferences(req, c);
