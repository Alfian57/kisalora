import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { deleteCheckpoint } from "@/modules/timeline/service";

export function DELETE(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline/checkpoints/[checkpointId]">) {
  return accountMutation(request, async (actorId) => {
    const { id, checkpointId } = await context.params;
    return deleteCheckpoint(actorId, z.uuid().parse(id), z.uuid().parse(checkpointId));
  });
}
