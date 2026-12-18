import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, requireSameOrigin } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { setUniverseState } from "@/modules/universe/service";

export function POST(request: Request, context: RouteContext<"/api/v1/universes/[id]/restore">) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    const { id: ownerId } = await requireApiAccount();
    return setUniverseState(ownerId, universeId.parse((await context.params).id), "restore");
  });
}
