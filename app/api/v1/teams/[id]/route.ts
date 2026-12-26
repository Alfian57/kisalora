import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { deleteTeam, updateTeam, updateTeamInput } from "@/modules/teams/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    const orgId = z.uuid().parse((await params).id);
    const input = updateTeamInput.parse(await readJson(request));
    return updateTeam(actorId, orgId, input);
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const orgId = z.uuid().parse((await params).id);
    return deleteTeam(ownerId, orgId);
  });
}
