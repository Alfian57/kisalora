import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { acceptTeamInvitation, acceptTeamInviteInput } from "@/modules/teams/service";

export function POST(request: Request) {
  return accountMutation(request, async (userId) => {
    await enforceDbRateLimit({
      key: `team-accept:${userId}`,
      max: 15,
      windowSeconds: 900,
    });
    const input = acceptTeamInviteInput.parse(await readJson(request));
    return acceptTeamInvitation(userId, input.token);
  });
}
