import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { revokeTeamInvitation } from "@/modules/teams/service";

export function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; invitationId: string }> },
) {
  return accountMutation(request, async (actorId) => {
    const { id, invitationId } = await params;
    return revokeTeamInvitation(actorId, z.uuid().parse(id), z.uuid().parse(invitationId));
  });
}
