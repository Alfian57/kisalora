import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { placeProfileUpdateInput } from "@/modules/world/place-contracts";
import { updatePlaceProfile } from "@/modules/world/places";

export function PATCH(request: Request, context: RouteContext<"/api/v1/locations/[id]/profile">) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const input = placeProfileUpdateInput.parse(await readJson(request, 256_000));
    return updatePlaceProfile(actorId, id, input);
  });
}
