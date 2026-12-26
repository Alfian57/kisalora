import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { removeTeamMember } from "@/modules/teams/service";

export function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; memberId: string }> },
) {
  return accountMutation(request, async (actorId) => {
    const { id, memberId } = await params;
    return removeTeamMember(actorId, z.uuid().parse(id), z.uuid().parse(memberId));
  });
}
