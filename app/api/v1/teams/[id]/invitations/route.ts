import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { inviteTeamMember, inviteTeamMemberInput, listTeamInvitations } from "@/modules/teams/service";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const orgId = z.uuid().parse((await params).id);
    return listTeamInvitations(actorId, orgId);
  });
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(
    request,
    async (actorId) => {
      await enforceDbRateLimit({
        key: `team-invite:${actorId}`,
        max: 20,
        windowSeconds: 3600,
      });
      const orgId = z.uuid().parse((await params).id);
      const input = inviteTeamMemberInput.parse(await readJson(request));
      return inviteTeamMember(actorId, orgId, input);
    },
    201,
  );
}
