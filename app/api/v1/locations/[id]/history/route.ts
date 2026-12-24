import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listEntityHistory, type LocationHistorySnapshot } from "@/modules/history/entity-history";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/locations/[id]/history">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return listEntityHistory<LocationHistorySnapshot>(account.id, "location", id);
  });
}
