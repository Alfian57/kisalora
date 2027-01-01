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
  trimVisualTailFreeze: z.boolean().optional(),
  tightenV1Gaps: z.boolean().optional(),
  duckBgmUnderDialogue: z.boolean().optional(),
  applyActionSpeedRamp: z.boolean().optional(),
  applyAudioCrossfades: z.boolean().optional(),
  cleanCropBurnedText: z.boolean().optional(),
  applyCinemaPolish: z.boolean().optional(),
  deSlowMoClips: z.boolean().optional(),
  beatGrid: z.strictObject({
    bpm: z.number().min(40).max(240),
    beatsPerBar: z.union([z.literal(2), z.literal(4), z.literal(8)]).optional(),
    offsetMs: z.number().int().min(0).max(600_000).optional(),
    snapV1Cuts: z.boolean().optional(),
  }).optional(),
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
