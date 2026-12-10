import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().library.getSubject(req, c);
export const PATCH = (req: Request, c?: unknown) => getAuthRuntime().library.updateSubject(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().library.deleteSubject(req, c);
