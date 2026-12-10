import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().library.getMaterial(req, c);
export const DELETE = (req: Request, c?: unknown) => getAuthRuntime().library.deleteMaterial(req, c);
