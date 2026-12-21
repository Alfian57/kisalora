import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { restoreInput } from "@/modules/timeline/contracts";
import { restoreCheckpoint } from "@/modules/timeline/service";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline/checkpoints/[checkpointId]/restore">) {
  return accountMutation(request, async (actorId) => {
    const { id, checkpointId } = await context.params;
    const { revision } = restoreInput.parse(await readJson(request));
    return restoreCheckpoint(actorId, z.uuid().parse(id), z.uuid().parse(checkpointId), revision);
  });
}
