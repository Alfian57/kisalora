import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listEntityHistory, type StoryHistorySnapshot } from "@/modules/history/entity-history";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/stories/[id]/history">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return listEntityHistory<StoryHistorySnapshot>(account.id, "story", id);
  });
}
