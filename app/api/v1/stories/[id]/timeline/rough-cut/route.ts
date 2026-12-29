import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { runAutomatedRoughCut } from "@/modules/timeline/rough-cut";
import { universeId } from "@/modules/universe/schemas";

const roughCutInput = z.strictObject({
  revision: z.number().int().min(0),
  trimContactShotLead: z.boolean().optional(),
  trimDeadSpace: z.boolean().optional(),
  tightenV1Gaps: z.boolean().optional(),
  duckBgmUnderDialogue: z.boolean().optional(),
  applyActionSpeedRamp: z.boolean().optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/rough-cut">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:rough-cut:${actorId}`,
      max: 20,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const body = roughCutInput.parse(await readJson(request));
    return runAutomatedRoughCut(actorId, storyId, body);
  });
}
