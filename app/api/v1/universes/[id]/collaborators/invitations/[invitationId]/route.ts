import { accountMutation } from "@/lib/auth/api";
import { universeId } from "@/modules/universe/schemas";
import { revokeInvitation } from "@/modules/universe/collaboration";

export function DELETE(request: Request, context: RouteContext<"/api/v1/universes/[id]/collaborators/invitations/[invitationId]">) {
  return accountMutation(request, async (ownerId) => {
    const { id, invitationId } = await context.params;
    return revokeInvitation(ownerId, universeId.parse(id), universeId.parse(invitationId));
  });
}
