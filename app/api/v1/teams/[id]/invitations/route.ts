import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { inviteTeamMember, inviteTeamMemberInput } from "@/modules/teams/service";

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
