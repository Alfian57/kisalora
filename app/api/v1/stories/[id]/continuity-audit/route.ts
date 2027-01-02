import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { auditStoryContinuity } from "@/modules/story/continuity-audit";
import { universeId } from "@/modules/universe/schemas";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/v1/stories/[id]/continuity-audit">,
) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const storyId = universeId.parse((await context.params).id);
    return auditStoryContinuity(account.id, storyId);
  });
}
