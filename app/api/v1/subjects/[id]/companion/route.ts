import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().companion.overview(req, c);
export const POST = (req: Request, c?: unknown) => getAuthRuntime().companion.createConversation(req, c);
