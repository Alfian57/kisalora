import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { checkpointInput } from "@/modules/timeline/contracts";
import { createCheckpoint } from "@/modules/timeline/service";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/timeline/checkpoints">) {
  return accountMutation(request, async (actorId) => createCheckpoint(actorId, z.uuid().parse((await context.params).id),
    checkpointInput.parse(await readJson(request))), 201);
}
