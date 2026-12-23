import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { locationConnectionIdSchema, locationConnectionUpdate } from "@/modules/world/place-contracts";
import { deleteLocationConnection, updateLocationConnection } from "@/modules/world/places";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/place-connections/[connectionId]">) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const id = universeId.parse(params.id);
    const connectionId = locationConnectionIdSchema.parse(params.connectionId);
    const input = locationConnectionUpdate.parse(await readJson(request, 256_000));
    return updateLocationConnection(actorId, id, connectionId, input);
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/place-connections/[connectionId]">) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const id = universeId.parse(params.id);
    const connectionId = locationConnectionIdSchema.parse(params.connectionId);
    return deleteLocationConnection(actorId, id, connectionId);
  });
}
