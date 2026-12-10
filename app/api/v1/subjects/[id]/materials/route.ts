import { getAuthRuntime } from "@/src/server/composition";

export const dynamic = "force-dynamic";

export const GET = (req: Request, c?: unknown) => getAuthRuntime().library.listMaterials(req, c);
export const POST = (req: Request, c?: unknown) => getAuthRuntime().library.addPastedText(req, c);
