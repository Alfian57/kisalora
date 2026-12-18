import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { serveAsset } from "@/modules/asset/service";
import { universeId } from "@/modules/universe/schemas";

export async function GET(request: Request, context: RouteContext<"/api/v1/assets/[id]/content">) {
  try {
    const { id: ownerId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return await serveAsset(ownerId, id, new URL(request.url).searchParams.has("download"), request.method === "HEAD", undefined, request.headers.get("range"));
  } catch (error) {
    return apiResponse(() => { throw error; });
  }
}

export const HEAD = GET;
