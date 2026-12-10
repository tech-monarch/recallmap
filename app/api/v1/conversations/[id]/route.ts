import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().companion.getConversation(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().companion.deleteConversation(req, c);
