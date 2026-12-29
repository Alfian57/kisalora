import { accountMutation } from "@/lib/auth/api";
import { deleteCharacter } from "@/modules/story/references";
import { universeId } from "@/modules/universe/schemas";

export function DELETE(
  request: Request,
  context: RouteContext<"/api/v1/characters/[id]">,
) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    return deleteCharacter(actorId, id);
  });
}
