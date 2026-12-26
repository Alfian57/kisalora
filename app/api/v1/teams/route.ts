import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { createTeam, createTeamInput, listUserTeams } from "@/modules/teams/service";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    const items = await listUserTeams(id);
    return { items };
  });
}

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      const input = createTeamInput.parse(await readJson(request));
      return createTeam(ownerId, input);
    },
    201,
  );
}
