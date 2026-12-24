import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { listEntityHistory } from "@/modules/history/entity-history";
import type { PlaceMapHistorySnapshot } from "@/modules/history/graph-asset-history";
import { universeId } from "@/modules/universe/schemas";

export function GET(_request: Request, context: RouteContext<"/api/v1/universes/[id]/places/history">) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const id = universeId.parse((await context.params).id);
    return listEntityHistory<PlaceMapHistorySnapshot>(account.id, "place_map", id);
  });
}
