import { accountMutation } from "@/lib/auth/api";
import { deleteUniverseTrailer } from "@/modules/trailer/service";
import { universeId } from "@/modules/universe/schemas";

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/trailer/[trailerId]">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    return deleteUniverseTrailer(
      actorId,
      universeId.parse(params.id),
      universeId.parse(params.trailerId),
    );
  });
}
