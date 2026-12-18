import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { universeId, universeUpdate } from "@/modules/universe/schemas";
import { getUniverse, setUniverseState, updateUniverse } from "@/modules/universe/service";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]">) {
  return apiResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    return getUniverse(ownerId, universeId.parse((await context.params).id));
  });
}

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]">) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    const { id: ownerId } = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return updateUniverse(ownerId, id, universeUpdate.parse(await readJson(request)));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]">) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    const { id: ownerId } = await requireApiAccount();
    return setUniverseState(ownerId, universeId.parse((await context.params).id), "delete");
  });
}
