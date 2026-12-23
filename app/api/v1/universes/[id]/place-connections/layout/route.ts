import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { placeMapLayoutInput } from "@/modules/world/place-contracts";
import { savePlaceMapLayout } from "@/modules/world/places";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/place-connections/layout">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = placeMapLayoutInput.parse(await readJson(request, 128_000));
    return savePlaceMapLayout(actorId, id, input);
  });
}
