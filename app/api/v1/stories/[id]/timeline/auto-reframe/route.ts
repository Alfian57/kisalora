import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { aspectRatios } from "@/modules/timeline/composition";
import { runTimelineAutoReframe } from "@/modules/timeline/auto-reframe";
import { universeId } from "@/modules/universe/schemas";

const autoReframeInput = z.strictObject({
  revision: z.number().int().min(0),
  targetAspect: z.enum(aspectRatios),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/auto-reframe">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:auto-reframe:${actorId}`,
      max: 20,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const body = autoReframeInput.parse(await readJson(request, 16_000));
    return runTimelineAutoReframe(actorId, storyId, body);
  });
}
