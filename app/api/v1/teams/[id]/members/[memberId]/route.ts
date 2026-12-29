import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { removeTeamMember, updateTeamMemberRole, updateTeamMemberRoleInput } from "@/modules/teams/service";

export function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; memberId: string }> },
) {
  return accountMutation(request, async (actorId) => {
    const { id, memberId } = await params;
    const input = updateTeamMemberRoleInput.parse(await readJson(request));
    return updateTeamMemberRole(actorId, z.uuid().parse(id), z.uuid().parse(memberId), input);
  });
}

export function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; memberId: string }> },
) {
  return accountMutation(request, async (actorId) => {
    const { id, memberId } = await params;
    return removeTeamMember(actorId, z.uuid().parse(id), z.uuid().parse(memberId));
  });
}
