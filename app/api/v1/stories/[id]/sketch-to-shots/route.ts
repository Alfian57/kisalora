import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  sketchToShotsInputSchema,
  translateStoryboardSketchToShots,
} from "@/modules/generation/casting-funnel";

const storyIdSchema = z.uuid();

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/sketch-to-shots">,
) {
  return accountMutation(request, async (actorId) => {
    const storyId = storyIdSchema.parse((await context.params).id);
    const body = sketchToShotsInputSchema.parse(await readJson(request, 10_000_000));
    return translateStoryboardSketchToShots(actorId, storyId, body);
  });
}
