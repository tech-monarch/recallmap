import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const POST = (req: Request, c?: unknown) => getAuthRuntime().handlers.completeOnboarding(req, c);
