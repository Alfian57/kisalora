import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { restoreAssetHistory } from "@/modules/history/graph-asset-history";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/assets/[id]/history/[historyId]/restore">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const assetId = universeId.parse(params.id);
    const historyId = z.uuid().parse(params.historyId);
    return restoreAssetHistory(actorId, assetId, historyId);
  });
}
