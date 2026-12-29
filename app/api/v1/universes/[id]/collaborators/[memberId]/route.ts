import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { universeId } from "@/modules/universe/schemas";
import { removeCollaborator, updateCollaboratorRole } from "@/modules/universe/collaboration";

export function PATCH(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators/[memberId]">) {
  return accountMutation(request, async (ownerId) => {
    const { id, memberId } = await context.params;
    return updateCollaboratorRole(ownerId, universeId.parse(id), universeId.parse(memberId), await readJson(request));
  });
}

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators/[memberId]">) {
  return accountMutation(request, async (actorId) => {
    const { id, memberId } = await context.params;
    const resolvedMemberId = memberId === "me" ? actorId : universeId.parse(memberId);
    return removeCollaborator(actorId, universeId.parse(id), resolvedMemberId);
  });
}
