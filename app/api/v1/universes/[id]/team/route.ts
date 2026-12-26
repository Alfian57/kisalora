import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { assignUniverseTeamInput, assignUniverseToTeam } from "@/modules/teams/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const universeId = z.uuid().parse((await params).id);
    const input = assignUniverseTeamInput.parse(await readJson(request));
    return assignUniverseToTeam(ownerId, universeId, input.organizationId);
  });
}
