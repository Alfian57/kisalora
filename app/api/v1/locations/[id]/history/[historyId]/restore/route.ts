import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { restoreLocationHistory } from "@/modules/history/entity-history";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/locations/[id]/history/[historyId]/restore">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const locationId = universeId.parse(params.id);
    const historyId = z.uuid().parse(params.historyId);
    return restoreLocationHistory(actorId, locationId, historyId);
  });
}
