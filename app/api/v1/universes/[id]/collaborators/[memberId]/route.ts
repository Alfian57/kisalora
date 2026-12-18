import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { removeCollaborator } from "@/modules/universe/collaboration";

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators/[memberId]">) {
  return accountMutation(request, async (ownerId) => {
    const { id, memberId } = await context.params;
    return removeCollaborator(ownerId, universeId.parse(id), universeId.parse(memberId));
  });
}
