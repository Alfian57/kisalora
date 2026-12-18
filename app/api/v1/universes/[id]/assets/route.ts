import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse } from "@/lib/http";
import { listImages } from "@/modules/asset/service";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/assets">) {
  return apiListResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return { items: await listImages(ownerId, id), nextCursor: null };
  });
}
