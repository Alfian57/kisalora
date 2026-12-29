import { accountMutation } from "@/lib/auth/api";
import { deleteLocation } from "@/modules/story/references";
import { universeId } from "@/modules/universe/schemas";

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/locations/[id]">,
) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    return deleteLocation(actorId, id);
  });
}
