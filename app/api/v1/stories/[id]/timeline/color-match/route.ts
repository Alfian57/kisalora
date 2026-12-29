import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { filterPresets } from "@/modules/timeline/color";
import { applyTimelineColorMatch } from "@/modules/timeline/color-match";
import { universeId } from "@/modules/universe/schemas";

const colorMatchInput = z.strictObject({
  revision: z.number().int().min(0),
  mode: z.enum(["match_reference", "global_lut"]).default("match_reference"),
  referenceClipId: z.uuid().optional(),
  targetClipIds: z.array(z.uuid()).max(200).optional(),
  filter: z.enum(filterPresets).optional(),
  filterStrength: z.number().min(0).max(1).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/stories/[id]/timeline/color-match">,
) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `timeline:color-match:${actorId}`,
      max: 20,
      windowSeconds: 300,
    });
    const storyId = universeId.parse((await context.params).id);
    const body = colorMatchInput.parse(await readJson(request));
    return applyTimelineColorMatch(actorId, storyId, body);
  });
}
