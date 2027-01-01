import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { inspectNeighborCut } from "@/modules/timeline/cut-inspect";
import { universeId } from "@/modules/universe/schemas";

const cutInspectInput = z.strictObject({
  clipId: z.string().trim().min(1).max(80),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/cut-inspect">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:cut-inspect:${actorId}`,
      max: 60,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const { clipId } = cutInspectInput.parse(await readJson(request));
    return inspectNeighborCut(actorId, storyId, clipId);
  });
}
