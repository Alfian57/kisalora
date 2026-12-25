import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { restoreRelationshipMapHistory } from "@/modules/history/graph-asset-history";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/relationships/history/[historyId]/restore">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const id = universeId.parse(params.id);
    const historyId = z.uuid().parse(params.historyId);
    return restoreRelationshipMapHistory(actorId, id, historyId);
  });
}
