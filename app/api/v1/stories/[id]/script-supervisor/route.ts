import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getStoryScriptSupervisorBoard } from "@/modules/story/script-supervisor";
import { universeId } from "@/modules/universe/schemas";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/v1/stories/[id]/script-supervisor">,
) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const storyId = universeId.parse((await context.params).id);
    return getStoryScriptSupervisorBoard(account.id, storyId);
  });
}
