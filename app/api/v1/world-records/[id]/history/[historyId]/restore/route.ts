import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { restoreWorldRecordHistory } from "@/modules/history/entity-history";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/world-records/[id]/history/[historyId]/restore">,
) {
  return accountMutation(request, async (actorId) => {
    const params = await context.params;
    const recordId = universeId.parse(params.id);
    const historyId = z.uuid().parse(params.historyId);
    return restoreWorldRecordHistory(actorId, recordId, historyId);
  });
}
